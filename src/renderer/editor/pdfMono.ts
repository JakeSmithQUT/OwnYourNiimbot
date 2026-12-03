import type { ImageSettings } from './imageProcessing';

/**
 * Black and white for PDF pages ("Automatic").
 *
 * A PDF page mostly has text and lines on white paper, often in grey or colour.
 * A plain threshold drops light marks: small grey text breaks into dots. Here
 * any mark counts in full whatever its colour, so grey and coloured text
 * print solid black. Large flat areas (a grey box, a photo, a gradient) are
 * shaded with an ordered dot pattern instead, and marks on them are cut at
 * the middle between the two tones, so text on a grey box keeps its weight.
 *
 * The input is the page drawn `k` times larger than the output on each side.
 * `scale` is output pixels per printer dot (more than 1 for the screen). The
 * page is looked at in cells of about one dot: tones and areas come from the
 * cells, so the screen and the print agree, and only the last step works on
 * each output pixel.
 */
export function autoMono(rgba: Uint8ClampedArray, w: number, h: number, k: number, s: ImageSettings, scale = 1): Uint8Array {
  const iw = w * k;
  const ih = h * k;

  // Ink of each input pixel, 0 (white) to 255 (black), after brightness, contrast and invert.
  const c = (s.contrast / 100) * 255;
  const factor = (259 * (c + 255)) / (255 * (259 - c));
  const lift = s.brightness * 2.55;
  const curve = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    let g = factor * (v - 128) + 128 + lift;
    if (s.invert) g = 255 - g;
    curve[v] = 255 - Math.max(0, Math.min(255, Math.round(g)));
  }
  const ink = new Uint8Array(iw * ih);
  for (let i = 0, o = 0; i < ink.length; i++, o += 4) ink[i] = curve[(77 * rgba[o] + 150 * rgba[o + 1] + 29 * rgba[o + 2]) >> 8];

  // Cells of b x b output pixels, about one printer dot each.
  const b = Math.max(1, Math.floor(scale));
  const cw = Math.ceil(w / b);
  const ch = Math.ceil(h / b);
  const cn = cw * ch;
  const cs = b * k;
  const mean = new Uint8Array(cn);
  const lo = new Uint8Array(cn);
  const hi = new Uint8Array(cn);
  for (let cy = 0; cy < ch; cy++) {
    const y0 = cy * cs;
    const y1 = Math.min(ih, y0 + cs);
    for (let cx = 0; cx < cw; cx++) {
      const x0 = cx * cs;
      const x1 = Math.min(iw, x0 + cs);
      let sum = 0;
      let a = 255;
      let z = 0;
      for (let y = y0; y < y1; y++) {
        for (let i = y * iw + x0, e = y * iw + x1; i < e; i++) {
          const v = ink[i];
          sum += v;
          if (v < a) a = v;
          if (v > z) z = v;
        }
      }
      const d = cy * cw + cx;
      mean[d] = Math.round(sum / ((y1 - y0) * (x1 - x0)));
      lo[d] = a;
      hi[d] = z;
    }
  }

  // Darkest and lightest ink in the 3 x 3 cells around each cell.
  const top = near3(hi, cw, ch, true);
  const base = near3(lo, cw, ch, false);

  // Areas: flat fills at least 7 dots across (an opening of the flat cells),
  // and cells with no white paper within 4 dots (the inside of a box, with
  // the text on it).
  const flat = new Uint8Array(cn);
  const tinted = new Uint8Array(cn);
  for (let d = 0; d < cn; d++) {
    flat[d] = mean[d] > 10 && hi[d] - lo[d] < 26 ? 1 : 0;
    tinted[d] = lo[d] >= 10 ? 1 : 0;
  }
  const area = dilate(erode(flat, cw, ch, 3), cw, ch, 3);
  const inside = erode(tinted, cw, ch, 4);
  for (let d = 0; d < cn; d++) area[d] |= inside[d];

  const out = new Uint8Array(w * h);
  const sub = k * k;
  for (let y = 0; y < h; y++) {
    const by = (y & 7) * 8;
    const crow = Math.floor(y / b) * cw;
    for (let x = 0; x < w; x++) {
      const d = crow + Math.floor(x / b);
      const t = top[d];
      const bg = base[d];
      if (area[d]) {
        // Ink of this output pixel: the mean of its input pixels.
        let sum = 0;
        for (let j = 0; j < k; j++) for (let i = (y * k + j) * iw + x * k, e = i + k; i < e; i++) sum += ink[i];
        const m = sum / sub;
        const limit = BAYER[by + (x & 7)];
        if (t - bg < 51 || t < 77) out[y * w + x] = shadeLevel(m) > limit ? 1 : 0;
        else if (m * 2 >= t + bg) out[y * w + x] = 1;
        else out[y * w + x] = m <= bg + 5 && shadeLevel(bg) > limit ? 1 : 0;
      } else if (t >= 38) {
        // On white paper: a pixel is black when half of its input pixels have a mark.
        const cut = Math.round(0.1 * Math.max(t, 89));
        let marked = 0;
        for (let j = 0; j < k; j++) for (let i = (y * k + j) * iw + x * k, e = i + k; i < e; i++) if (ink[i] >= cut) marked++;
        out[y * w + x] = marked * 2 >= sub ? 1 : 0;
      }
    }
  }
  return out;
}

/** 8 x 8 ordered dither, as levels 0 to 255. */
const BAYER = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21].map((v) => v * 4 + 2);

/** Shading of a tone: very light grey is white, and 65 % grey or darker is solid. */
function shadeLevel(inkValue: number): number {
  return Math.max(0, Math.min(255, ((inkValue - 10) * 255) / 153));
}

/** The largest (or smallest) value in the 3 x 3 pixels around each pixel. */
function near3(src: Uint8Array, w: number, h: number, max: boolean): Uint8Array {
  const tmp = new Uint8Array(src.length);
  const out = new Uint8Array(src.length);
  const pass = (from: Uint8Array, to: Uint8Array, count: number, step: number, length: number, stride: number) => {
    for (let line = 0; line < count; line++) {
      const first = line * stride;
      for (let i = 0; i < length; i++) {
        const at = first + i * step;
        let v = from[at];
        if (i > 0) {
          const a = from[at - step];
          if (max ? a > v : a < v) v = a;
        }
        if (i < length - 1) {
          const b = from[at + step];
          if (max ? b > v : b < v) v = b;
        }
        to[at] = v;
      }
    }
  };
  pass(src, tmp, h, 1, w, w);
  pass(tmp, out, w, w, h, 1);
  return out;
}

/**
 * 1 where every pixel within `r` (a square) is 1. Pixels outside the image
 * count as `edge`.
 */
function erode(mask: Uint8Array, w: number, h: number, r: number, edge = 0): Uint8Array {
  const tmp = new Uint8Array(mask.length);
  const out = new Uint8Array(mask.length);
  // Runs of 1s: a pixel stays 1 when the runs to its left and right (then
  // above and below) are both longer than r. An open edge starts a long run.
  const start = edge ? r + 1 : 0;
  const left = new Int32Array(w);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let run = start;
    for (let x = 0; x < w; x++) {
      run = mask[row + x] ? run + 1 : 0;
      left[x] = run;
    }
    run = start;
    for (let x = w - 1; x >= 0; x--) {
      run = mask[row + x] ? run + 1 : 0;
      tmp[row + x] = left[x] > r && run > r ? 1 : 0;
    }
  }
  const up = new Int32Array(w).fill(start);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      up[x] = tmp[row + x] ? up[x] + 1 : 0;
      out[row + x] = up[x] > r ? 1 : 0;
    }
  }
  const down = new Int32Array(w).fill(start);
  for (let y = h - 1; y >= 0; y--) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      down[x] = tmp[row + x] ? down[x] + 1 : 0;
      if (down[x] <= r) out[row + x] = 0;
    }
  }
  return out;
}

/** 1 where any pixel within `r` (a square) is 1. */
function dilate(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const inv = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) inv[i] = mask[i] ? 0 : 1;
  const grown = erode(inv, w, h, r, 1);
  for (let i = 0; i < grown.length; i++) grown[i] = grown[i] ? 0 : 1;
  return grown;
}
