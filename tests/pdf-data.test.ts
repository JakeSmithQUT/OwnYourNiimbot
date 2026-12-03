import { describe, expect, it } from 'vitest';
import { clampRect, cleanPdfFields, isPdfDataUrl, MAX_PDF_BYTES, PdfError, pdfDataUrl } from '../src/renderer/editor/pdfData';
import { validateTemplate } from '../src/renderer/editor/validate';

const PDF = `data:application/pdf;base64,${btoa('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n')}`;
const ONE_PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const SETTINGS = { mode: 'threshold', threshold: 128, brightness: 0, contrast: 0, invert: false };
const pdfElement = (oyn: Record<string, unknown>) => ({ type: 'Image', left: 0, top: 0, width: 1, height: 1, src: ONE_PIXEL, oyn });
const label = (objects: unknown[]) => ({ name: 'T', widthMm: 50, heightMm: 30, labelType: 1, canvas: { version: '7', objects } });
const goodData = { kind: 'pdf', pdf: PDF, name: 'Label', page: 1, pageCount: 2, crop: { x: 10, y: 20, w: 100, h: 50 }, settings: SETTINGS };

describe('PDF data URLs', () => {
  it('accepts a PDF and refuses other files', () => {
    expect(isPdfDataUrl(PDF)).toBe(true);
    expect(isPdfDataUrl(`data:application/pdf;base64,${btoa('GIF89a not a pdf')}`)).toBe(false);
    expect(isPdfDataUrl(ONE_PIXEL)).toBe(false);
    expect(isPdfDataUrl(`${PDF}<script>`)).toBe(false);
    expect(isPdfDataUrl(42)).toBe(false);
  });

  it('finds the header after a few bytes of other data', () => {
    expect(isPdfDataUrl(`data:application/pdf;base64,${btoa('ï»¿  %PDF-1.7\n')}`)).toBe(true);
  });

  it('refuses a file over the size limit', () => {
    const big = btoa('%PDF-1.4\n') + 'A'.repeat(Math.ceil(MAX_PDF_BYTES / 3) * 4);
    expect(() => pdfDataUrl(big)).toThrow(PdfError);
    expect(isPdfDataUrl(`data:application/pdf;base64,${big}`)).toBe(false);
  });

  it('makes a data URL from base64 text with line breaks', () => {
    const b64 = btoa('%PDF-1.4\nhello');
    expect(pdfDataUrl(`${b64.slice(0, 8)}\r\n${b64.slice(8)}`)).toBe(`data:application/pdf;base64,${b64}`);
    expect(() => pdfDataUrl(btoa('not a pdf'))).toThrow(PdfError);
  });
});

describe('PDF crop rectangles', () => {
  const page = { w: 288, h: 432 };

  it('keeps a crop inside the page', () => {
    expect(clampRect({ x: 250, y: -10, w: 100, h: 50 }, page)).toEqual({ x: 188, y: 0, w: 100, h: 50 });
    expect(clampRect({ x: 0, y: 0, w: 1000, h: 1000 }, page)).toEqual({ x: 0, y: 0, w: 288, h: 432 });
    expect(clampRect({ x: 5, y: 5, w: 0, h: -3 }, page)).toEqual({ x: 5, y: 5, w: 1, h: 1 });
    expect(clampRect({ x: NaN, y: Infinity, w: NaN, h: 10 }, page)).toEqual({ x: 0, y: 0, w: 288, h: 10 });
  });

  it('cleans the PDF fields of a label file', () => {
    expect(cleanPdfFields({ ...goodData, page: 9, pageCount: 2.4 })).toEqual({ pdf: PDF, page: 2, pageCount: 2, crop: { x: 10, y: 20, w: 100, h: 50 } });
    expect(cleanPdfFields({ ...goodData, crop: { x: 0, y: 0, w: 'big', h: 10 } })).toBeNull();
    expect(cleanPdfFields({ ...goodData, crop: [1, 2, 3, 4] })).toBeNull();
    expect(cleanPdfFields({ ...goodData, pdf: 'https://example.com/a.pdf' })).toBeNull();
  });
});

describe('PDF elements in label files', () => {
  it('keeps the PDF, page, crop and settings', () => {
    const t = validateTemplate(label([pdfElement({ ...goodData, extra: 'dropped' })]));
    const data = (t.canvas.objects?.[0] as { oyn: Record<string, unknown> }).oyn;
    expect(data).toEqual(goodData);
  });

  it('refuses a PDF element without a valid PDF or crop', () => {
    expect(() => validateTemplate(label([pdfElement({ ...goodData, pdf: undefined })]))).toThrow();
    expect(() => validateTemplate(label([pdfElement({ ...goodData, pdf: `data:application/pdf;base64,${btoa('plain text')}` })]))).toThrow();
    expect(() => validateTemplate(label([pdfElement({ ...goodData, crop: undefined })]))).toThrow();
  });

  it('allows PDF data only on image elements', () => {
    expect(() => validateTemplate(label([{ type: 'Rect', left: 0, top: 0, width: 5, height: 5, oyn: goodData }]))).toThrow();
  });

  it('limits the number of PDF elements in a label', () => {
    const one = pdfElement(goodData);
    expect(() => validateTemplate(label(Array(50).fill(one)))).not.toThrow();
    expect(() => validateTemplate(label(Array(51).fill(one)))).toThrow();
  });

  it('counts the saved pictures of PDF elements together', () => {
    // A PNG header that claims 6000 x 6000 pixels. The image data is not needed for the check.
    const u32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
    const header = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...u32(6000), ...u32(6000), 8, 6, 0, 0, 0, 0, 0, 0, 0];
    const big = `data:image/png;base64,${btoa(String.fromCharCode(...header))}`;
    const one = { ...pdfElement(goodData), src: big };
    expect(() => validateTemplate(label([one, one]))).not.toThrow();
    expect(() => validateTemplate(label([one, one, one]))).toThrow();
  });

  it('limits the PDF data of all elements together', () => {
    // About 10 MB of base64 each: three are more than the limit for a label.
    const bigPdf = `data:application/pdf;base64,${btoa('%PDF-1.4\n')}${'A'.repeat(10_000_000)}`;
    const one = pdfElement({ ...goodData, pdf: bigPdf });
    expect(() => validateTemplate(label([one, one]))).not.toThrow();
    expect(() => validateTemplate(label([one, one, one, one]))).toThrow();
  });
});
