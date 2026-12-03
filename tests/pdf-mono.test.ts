import { describe, expect, it } from 'vitest';
import { autoMono } from '../src/renderer/editor/pdfMono';
import type { ImageSettings } from '../src/renderer/editor/imageProcessing';

const AUTO: ImageSettings = { mode: 'auto', threshold: 128, brightness: 0, contrast: 0, invert: false };

/** A white RGBA page of w x h pixels, with `paint(x, y)` giving the grey level (0 black, 255 white). */
function page(w: number, h: number, paint: (x: number, y: number) => number): Uint8ClampedArray {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = paint(x, y);
      const o = (y * w + x) * 4;
      px[o] = px[o + 1] = px[o + 2] = v;
      px[o + 3] = 255;
    }
  }
  return px;
}

const count = (bits: Uint8Array, w: number, x0: number, y0: number, x1: number, y1: number) => {
  let n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) n += bits[y * w + x];
  return n;
};

describe('Automatic black and white for PDFs', () => {
  it('prints a thin grey line solid black', () => {
    // 40 x 40 dots, 4 x 4 subpixels each. A mid grey line 1 dot wide at x = 20.
    const px = page(160, 160, (x) => (x >= 80 && x < 84 ? 140 : 255));
    const bits = autoMono(px, 40, 40, 4, AUTO);
    expect(count(bits, 40, 20, 0, 21, 40)).toBe(40);
    expect(count(bits, 40, 0, 0, 19, 40) + count(bits, 40, 22, 0, 40, 40)).toBe(0);
  });

  it('keeps white paper white', () => {
    const bits = autoMono(page(80, 80, () => 255), 20, 20, 4, AUTO);
    expect(count(bits, 20, 0, 0, 20, 20)).toBe(0);
  });

  it('shades a large light grey box instead of printing it solid', () => {
    // A 30 x 30 dot box of 80 % white in a 40 x 40 dot page.
    const px = page(40, 40, (x, y) => (x >= 5 && x < 35 && y >= 5 && y < 35 ? 204 : 255));
    const bits = autoMono(px, 40, 40, 1, AUTO);
    const inside = count(bits, 40, 10, 10, 30, 30) / 400;
    expect(inside).toBeGreaterThan(0.15);
    expect(inside).toBeLessThan(0.5);
  });

  it('prints a large dark area solid', () => {
    const px = page(40, 40, (x, y) => (x >= 5 && x < 35 && y >= 5 && y < 35 ? 40 : 255));
    const bits = autoMono(px, 40, 40, 1, AUTO);
    expect(count(bits, 40, 5, 5, 35, 35)).toBe(900);
  });

  it('keeps a black line on a grey box sharp and solid', () => {
    const px = page(40, 40, (x, y) => (x >= 5 && x < 35 && y >= 5 && y < 35 ? (x === 20 ? 0 : 204) : 255));
    const bits = autoMono(px, 40, 40, 1, AUTO);
    expect(count(bits, 40, 20, 10, 21, 30)).toBe(20);
    // Beside the line the box is shaded, not black.
    expect(count(bits, 40, 21, 10, 23, 30)).toBeLessThan(30);
  });

  it('gives the same areas on screen as in print', () => {
    // The same grey box drawn at 4 pixels per dot for the screen.
    const px = page(160, 160, (x, y) => (x >= 20 && x < 140 && y >= 20 && y < 140 ? 204 : 255));
    const bits = autoMono(px, 160, 160, 1, AUTO, 4);
    const inside = count(bits, 160, 40, 40, 120, 120) / 6400;
    expect(inside).toBeGreaterThan(0.15);
    expect(inside).toBeLessThan(0.5);
  });

  it('follows invert', () => {
    const bits = autoMono(page(80, 80, () => 255), 20, 20, 4, { ...AUTO, invert: true });
    expect(count(bits, 20, 0, 0, 20, 20)).toBe(400);
  });
});
