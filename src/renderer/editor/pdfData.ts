// The data of a PDF element, and the checks for it. pdf.js is not needed
// here, so label files can be checked without loading it.

import type { ImageSettings } from './imageProcessing';

/** The largest PDF file that the app opens. A label file keeps the PDF. */
export const MAX_PDF_BYTES = 8 * 1024 * 1024;
/** PDF pages are at most 14 400 pt (200 in) on each side. */
export const MAX_PAGE_PT = 14_400;
export const MAX_PDF_PAGES = 10_000;

/** A rectangle on a PDF page in points, from the top-left corner of the page as it shows. */
export interface PdfRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PdfPageSize {
  w: number;
  h: number;
}

/**
 * The editor data ("oyn") of a PDF element. The element shows `crop` of
 * `page`, converted to black and white with `settings`. The PDF and the full
 * page stay in the element, so the crop can change again later.
 */
export interface PdfData {
  kind: 'pdf';
  /** The PDF file as a data URL. */
  pdf: string;
  /** The file name, for the properties panel. */
  name?: string;
  /** Page number, from 1. */
  page: number;
  pageCount: number;
  crop: PdfRect;
  settings: ImageSettings;
  locked?: boolean;
}

/** Automatic mode prints text and lines of any colour solid and shades large areas. */
export const DEFAULT_PDF_SETTINGS: ImageSettings = {
  mode: 'auto',
  threshold: 128,
  brightness: 0,
  contrast: 0,
  invert: false,
};

/** A PDF that could not be opened. `reason` names the problem for the message to the user. */
export class PdfError extends Error {
  constructor(readonly reason: 'notPdf' | 'tooLarge' | 'password' | 'damaged' | 'pageSize' | 'timeout') {
    super(`PDF: ${reason}`);
  }
}

const PREFIX = 'data:application/pdf;base64,';
const MAX_CHARS = PREFIX.length + Math.ceil(MAX_PDF_BYTES / 3) * 4;

/** True for a data URL of a PDF file that is not too large. Decodes only the start of the file. */
export function isPdfDataUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !value.startsWith(PREFIX) || value.length > MAX_CHARS) return false;
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value.slice(PREFIX.length))) return false;
  // Some files have a few bytes before "%PDF-". Readers look in the first 1024 bytes.
  const head = value.slice(PREFIX.length, PREFIX.length + 1400);
  try {
    return atob(head.slice(0, head.length - (head.length % 4))).includes('%PDF-');
  } catch {
    return false;
  }
}

/** Makes the data URL that a PDF element keeps, from the base64 text of a file. */
export function pdfDataUrl(base64: string): string {
  const clean = base64.replace(/\s/g, '');
  if (PREFIX.length + clean.length > MAX_CHARS) throw new PdfError('tooLarge');
  const url = PREFIX + clean;
  if (!isPdfDataUrl(url)) throw new PdfError('notPdf');
  return url;
}

/** The bytes of a PDF data URL. */
export function pdfBytes(dataUrl: string): Uint8Array {
  const bin = atob(dataUrl.slice(PREFIX.length));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Keeps a crop rectangle inside a page and at least 1 pt on each side. */
export function clampRect(r: PdfRect, page: PdfPageSize): PdfRect {
  const num = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);
  const w = Math.min(page.w, Math.max(1, num(r.w, page.w)));
  const h = Math.min(page.h, Math.max(1, num(r.h, page.h)));
  const x = Math.min(page.w - w, Math.max(0, num(r.x, 0)));
  const y = Math.min(page.h - h, Math.max(0, num(r.y, 0)));
  return { x, y, w, h };
}

function clamp(v: unknown, min: number, max: number, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
}

/**
 * Checks the PDF fields of element data from a label file. Returns the clean
 * fields, or null when the PDF or the crop is not valid.
 */
export function cleanPdfFields(d: Record<string, unknown>): Pick<PdfData, 'pdf' | 'page' | 'pageCount' | 'crop'> | null {
  if (!isPdfDataUrl(d.pdf)) return null;
  const pageCount = Math.round(clamp(d.pageCount, 1, MAX_PDF_PAGES, 1));
  const page = Math.round(clamp(d.page, 1, pageCount, 1));
  const c = d.crop;
  if (!c || typeof c !== 'object' || Array.isArray(c)) return null;
  const r = c as Record<string, unknown>;
  const x = clamp(r.x, 0, MAX_PAGE_PT, NaN);
  const y = clamp(r.y, 0, MAX_PAGE_PT, NaN);
  const w = clamp(r.w, 1, MAX_PAGE_PT, NaN);
  const h = clamp(r.h, 1, MAX_PAGE_PT, NaN);
  if (![x, y, w, h].every(Number.isFinite)) return null;
  return { pdf: d.pdf, page, pageCount, crop: { x, y, w, h } };
}
