// Draws the application icon and writes build/icon.png (1024 x 1024).
// electron-builder makes the Windows .ico and macOS .icns files from it.
// It also writes src/renderer/logo.svg, the same artwork for the logo at the
// top of the side bar, and the warm-coloured build/icon-dev.png and
// src/renderer/logo-dev.svg of the dev build. The shapes are in
// scripts/icon-art.mjs.
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { BARCODE, BARS, HOLE, INK, LABEL, SIZE, TEXT_LINE, THEMES, TILE, iconSvg } from './icon-art.mjs';

const SS = 3; // samples per axis for anti-aliasing

function roundedRect(x, y, x0, y0, x1, y1, r) {
  const cx = Math.max(x0 + r, Math.min(x, x1 - r));
  const cy = Math.max(y0 + r, Math.min(y, y1 - r));
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r && x >= x0 && x <= x1 && y >= y0 && y <= y1;
}

const inRect = (x, y, b) => roundedRect(x, y, b.x0, b.y0, b.x1, b.y1, b.r);

function sample(x, y, colours) {
  // Background tile with a diagonal gradient.
  if (!inRect(x, y, TILE)) return null;
  const t = (x + y) / (2 * SIZE);
  let rgb = colours.from.map((from, i) => from + (colours.to[i] - from) * t);

  // White label with a punched hole on the left.
  const inLabel = inRect(x, y, LABEL);
  const inHole = (x - HOLE.cx) ** 2 + (y - HOLE.cy) ** 2 <= HOLE.r ** 2;
  if (inLabel && !inHole) {
    rgb = [255, 255, 255];
    // Barcode on the label.
    if (x >= BARCODE.x && x < BARCODE.x + BARS.length * BARCODE.barWidth && y >= BARCODE.y0 && y <= BARCODE.y1) {
      const i = Math.floor((x - BARCODE.x) / BARCODE.barWidth);
      if (BARS[i]) rgb = INK;
    }
    // Text line under the barcode.
    if (inRect(x, y, TEXT_LINE)) rgb = INK;
  }
  return rgb;
}

function drawPng(colours) {
  const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
  for (let y = 0; y < SIZE; y++) {
    raw[y * (SIZE * 4 + 1)] = 0;
    for (let x = 0; x < SIZE; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const c = sample(x + (sx + 0.5) / SS, y + (sy + 0.5) / SS, colours);
          if (c) {
            r += c[0];
            g += c[1];
            b += c[2];
            a++;
          }
        }
      }
      const o = y * (SIZE * 4 + 1) + 1 + x * 4;
      if (a) {
        raw[o] = Math.round(r / a);
        raw[o + 1] = Math.round(g / a);
        raw[o + 2] = Math.round(b / a);
      }
      raw[o + 3] = Math.round((a / (SS * SS)) * 255);
    }
  }

  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  function crc32(buf) {
    let c = 0xffffffff;
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  return png;
}

mkdirSync('build', { recursive: true });
for (const [theme, suffix] of [['release', ''], ['dev', '-dev']]) {
  const png = drawPng(THEMES[theme]);
  writeFileSync(`build/icon${suffix}.png`, png);
  console.log(`Wrote build/icon${suffix}.png (${png.length} bytes)`);
  writeFileSync(`src/renderer/logo${suffix}.svg`, iconSvg('oyn-logo', theme));
  console.log(`Wrote src/renderer/logo${suffix}.svg`);
}
