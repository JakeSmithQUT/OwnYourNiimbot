import { describe, expect, it } from 'vitest';
import { Rect } from 'fabric';
import { element, MAX_IMAGE_BASE64 } from '../src/main/mcp/tools';
import { checkAssistantImage, MAX_ASSISTANT_IMAGE_PIXELS, turn } from '../src/renderer/mcp/spec';
import { mmToUnits as u } from '../src/renderer/editor/units';

// The start of a PDF file, as base64. The schema checks only the form of the data.
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\n').toString('base64');
// A 1 x 1 PNG.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

describe('MCP element schema', () => {
  it('accepts the new codes, rotation, text options and pictures', () => {
    const ok = [
      { type: 'aztec', value: 'A1', x: 1, y: 1, size: 10, rotation: 90 },
      { type: 'pdf417', value: 'A1', x: 1, y: 1, width: 30, height: 10 },
      { type: 'qrcode', value: 'A1', x: 1, y: 1, size: 10, error_correction: 'H' },
      { type: 'text', text: 'Hi there', x: 0, y: 0, width: 20, height: 5, underline: true, strikethrough: true, align: 'justify', line_height: 1.4, letter_spacing: 50, rotation: -90, styles: [{ find: 'there', bold: true }] },
      { type: 'image', data: PNG, mime_type: 'image/png', x: 0, y: 0, width: 10, height: 10, mode: 'threshold', threshold: 100 },
      { type: 'pdf', data: PDF, x: 0, y: 0, width: 50, height: 30 },
      { type: 'pdf', data: PDF, page: 2, crop_mm: { x: 5, y: 5, width: 40, height: 20 }, mode: 'auto', x: 0, y: 0, width: 50, height: 30, rotation: 90 },
      { type: 'pdf', data: PDF, trim: true, mode: 'threshold', threshold: 140, x: 0, y: 0, width: 50, height: 30 },
      { type: 'date', x: 0, y: 0, width: 30, height: 8, format: 'DD/MM/YYYY HH:mm', offset_days: 7, update_on_print: false, timezone: 'Australia/Sydney' },
    ];
    for (const e of ok) expect(element.safeParse(e).success, JSON.stringify(e)).toBe(true);
  });

  it('refuses picture data that is a URL, a data URL, SVG or too large', () => {
    const base = { type: 'image', x: 0, y: 0, width: 10, height: 10 };
    expect(element.safeParse({ ...base, data: `data:image/png;base64,${PNG}`, mime_type: 'image/png' }).success).toBe(false);
    expect(element.safeParse({ ...base, data: 'file:///etc/passwd', mime_type: 'image/png' }).success).toBe(false);
    expect(element.safeParse({ ...base, data: PNG, mime_type: 'image/svg+xml' }).success).toBe(false);
    expect(element.safeParse({ ...base, data: 'A'.repeat(MAX_IMAGE_BASE64 + 4), mime_type: 'image/png' }).success).toBe(false);
  });

  it('refuses PDF data that is a URL, a data URL or too large, and bad pages or crops', () => {
    const base = { type: 'pdf', x: 0, y: 0, width: 50, height: 30 };
    expect(element.safeParse({ ...base, data: `data:application/pdf;base64,${PDF}` }).success).toBe(false);
    expect(element.safeParse({ ...base, data: 'file:///C:/secret.pdf' }).success).toBe(false);
    expect(element.safeParse({ ...base, data: 'A'.repeat(MAX_IMAGE_BASE64 + 4) }).success).toBe(false);
    expect(element.safeParse({ ...base, data: PDF, page: 0 }).success).toBe(false);
    expect(element.safeParse({ ...base, data: PDF, page: 1.5 }).success).toBe(false);
    expect(element.safeParse({ ...base, data: PDF, crop_mm: { x: -1, y: 0, width: 10, height: 10 } }).success).toBe(false);
    expect(element.safeParse({ ...base, data: PDF, mode: 'sepia' }).success).toBe(false);
  });

  it('refuses rotation outside one turn', () => {
    expect(element.safeParse({ type: 'rect', x: 0, y: 0, width: 5, height: 5, rotation: 400 }).success).toBe(false);
  });

  it('refuses a date format or time zone that is too long', () => {
    const base = { type: 'date', x: 0, y: 0, width: 10, height: 5 };
    expect(element.safeParse({ ...base, format: 'D'.repeat(41) }).success).toBe(false);
    expect(element.safeParse({ ...base, timezone: 'Z'.repeat(61) }).success).toBe(false);
  });

  it('refuses a time zone that the system does not know', () => {
    const base = { type: 'date', x: 0, y: 0, width: 10, height: 5 };
    expect(element.safeParse({ ...base, timezone: 'Mars/Olympus' }).success).toBe(false);
    expect(element.safeParse({ ...base, timezone: 'UTC' }).success).toBe(true);
  });
});

describe('turning an element', () => {
  it('turns round the middle of the box', () => {
    const r = new Rect({ originX: 'left', originY: 'top', left: u(10), top: u(20), width: u(30), height: u(10), strokeWidth: 0 });
    const [out] = turn([r], { x: 10, y: 20, width: 30, height: 10 }, 90) as Rect[];
    expect(out.angle).toBe(90);
    const c = out.getCenterPoint();
    expect(c.x).toBeCloseTo(u(25), 6);
    expect(c.y).toBeCloseTo(u(25), 6);
  });

  it('moves a part that is not in the middle with the turn', () => {
    // A 10 mm square in the top-left corner of a 40 x 20 box, turned 180 degrees, ends in the bottom-right corner.
    const r = new Rect({ originX: 'left', originY: 'top', left: 0, top: 0, width: u(10), height: u(10), strokeWidth: 0 });
    const [out] = turn([r], { x: 0, y: 0, width: 40, height: 20 }, 180) as Rect[];
    const c = out.getCenterPoint();
    expect(c.x).toBeCloseTo(u(35), 6);
    expect(c.y).toBeCloseTo(u(15), 6);
  });

  it('leaves the parts alone without a rotation', () => {
    const r = new Rect({ left: 1, top: 2, width: 3, height: 4 });
    expect(turn([r], { x: 0, y: 0, width: 1, height: 1 }, 360)[0]).toBe(r);
    expect(r.angle).toBe(0);
  });
});

describe('pictures from assistants', () => {
  const b64 = (bytes: number[]) => btoa(String.fromCharCode(...bytes));
  const u32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
  const pngClaiming = (w: number, h: number) =>
    `data:image/png;base64,${b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...u32(w), ...u32(h), 8, 6, 0, 0, 0, 0, 0, 0, 0])}`;

  it('refuses a picture whose header claims too many pixels, before it is decoded', () => {
    expect(checkAssistantImage(pngClaiming(5000, 5000))).toEqual({ width: 5000, height: 5000 });
    expect(5001 * 5000).toBeGreaterThan(MAX_ASSISTANT_IMAGE_PIXELS);
    expect(() => checkAssistantImage(pngClaiming(5001, 5000))).toThrow(/too large/);
    expect(() => checkAssistantImage(pngClaiming(10000, 10000))).toThrow(/too large/);
  });

  it('refuses data that is not a picture', () => {
    expect(() => checkAssistantImage('data:image/png;base64,AAAAAAAA')).toThrow(/not a PNG/);
  });
});
