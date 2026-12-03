// Reads PDF files with pdf.js and draws parts of their pages for PDF elements.
//
// The app's Content Security Policy lets scripts load only from the app
// itself. pdf.js therefore runs in this window (the "fake worker" of pdf.js),
// from the app's own bundle, and all the data that it can ask for (the
// standard fonts, the character maps and the image decoders) is in the app.
// Nothing is loaded from the network. PDF scripts, forms (XFA) and system
// fonts are off.

import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { isPdfDataUrl, MAX_PAGE_PT, MAX_PDF_PAGES, pdfBytes, PdfError, type PdfData, type PdfPageSize, type PdfRect } from './pdfData';
import { convertCanvas, MAX_IMAGE_PX, monoToDataUrl } from './imageProcessing';
import { autoMono } from './pdfMono';

/** The largest picture that pdf.js decodes from a PDF, in pixels. */
const MAX_PDF_IMAGE_PIXELS = 50_000_000;
/** The largest area that the app draws a page into, in pixels. */
export const MAX_RENDER_PIXELS = 40_000_000;
const RENDER_TIMEOUT_MS = 20_000;
const OPEN_TIMEOUT_MS = 20_000;

// ---------- pdf.js set-up ----------

type PdfJs = typeof import('pdfjs-dist');
let pdfjsReady: Promise<PdfJs> | undefined;

/** Font and character map files, loaded only when a PDF needs them. */
const FONT_FILES = import.meta.glob('../../../node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}', { query: '?inline', import: 'default' }) as Record<string, () => Promise<string>>;
const CMAP_FILES = import.meta.glob('../../../node_modules/pdfjs-dist/cmaps/*.bcmap', { query: '?inline', import: 'default' }) as Record<string, () => Promise<string>>;

function byName(files: Record<string, () => Promise<string>>): Map<string, () => Promise<string>> {
  return new Map(Object.entries(files).map(([path, load]) => [path.slice(path.lastIndexOf('/') + 1), load]));
}

function dataUrlBytes(url: string): Uint8Array {
  const comma = url.indexOf(',');
  const bin = atob(url.slice(comma + 1));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function loadPdfJs(): Promise<PdfJs> {
  pdfjsReady ??= (async () => {
    const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.mjs')]);
    // pdf.js uses this instead of starting a worker from a file.
    (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;
    return pdfjs;
  })();
  return pdfjsReady;
}

/** Gives pdf.js the font and character map files from the app bundle. */
class BundledData {
  private static fonts = byName(FONT_FILES);
  private static cmaps = byName(CMAP_FILES);

  // pdf.js makes this with its options and calls fetch() for each file.
  constructor(_opts: unknown) {}

  async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    const files = kind === 'standardFontDataUrl' ? BundledData.fonts : kind === 'cMapUrl' ? BundledData.cmaps : undefined;
    const load = files?.get(filename);
    if (!load) throw new Error(`No bundled PDF data: ${kind} ${filename}`);
    return dataUrlBytes(await load());
  }
}

/** The folder of the image decoders for JBIG2 and JPEG 2000 pictures. See vite.config.mts. */
function decoderUrl(): string {
  return new URL(__PDF_DECODERS__, document.baseURI).href;
}

// ---------- documents ----------

export interface PdfDoc {
  pageCount: number;
  pageSize(page: number): Promise<PdfPageSize>;
  /** Draws `rect` of a page into a new canvas of `outW` × `outH` pixels, on white. */
  render(page: number, rect: PdfRect, outW: number, outH: number): Promise<HTMLCanvasElement>;
}

const cache = new Map<string, Promise<PdfDoc>>();
const CACHE_SIZE = 4;

/** Opens a PDF data URL. Recent documents stay open, so a second call is fast. */
export function openPdf(dataUrl: string): Promise<PdfDoc> {
  const hit = cache.get(dataUrl);
  if (hit) {
    cache.delete(dataUrl);
    cache.set(dataUrl, hit);
    return hit;
  }
  const doc = open(dataUrl);
  cache.set(dataUrl, doc);
  doc.catch(() => cache.delete(dataUrl));
  while (cache.size > CACHE_SIZE) {
    const [oldKey, old] = cache.entries().next().value as [string, Promise<PdfDoc>];
    cache.delete(oldKey);
    void old.then((d) => (d as Doc).destroy()).catch(() => undefined);
  }
  return doc;
}

function withTimeout<T>(p: Promise<T>, ms: number, onTimeout: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    p.finally(() => clearTimeout(timer)),
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => {
        onTimeout();
        reject(new PdfError('timeout'));
      }, ms);
    }),
  ]);
}

async function open(dataUrl: string): Promise<PdfDoc> {
  if (!isPdfDataUrl(dataUrl)) throw new PdfError('notPdf');
  const pdfjs = await loadPdfJs();
  const task = pdfjs.getDocument({
    data: pdfBytes(dataUrl),
    BinaryDataFactory: BundledData as never,
    useWorkerFetch: false,
    cMapPacked: true,
    wasmUrl: decoderUrl(),
    // WebAssembly needs a looser Content Security Policy. The decoders also come as plain scripts.
    useWasm: false,
    useSystemFonts: false,
    // Draw text from the glyph shapes, so that no fonts from the file are added to the page.
    disableFontFace: true,
    enableXfa: false,
    disableRange: true,
    disableStream: true,
    disableAutoFetch: true,
    maxImageSize: MAX_PDF_IMAGE_PIXELS,
    verbosity: 0,
  } as Parameters<PdfJs['getDocument']>[0]);
  // Without this, pdf.js waits for a password that nobody gives.
  task.onPassword = () => {
    void task.destroy();
  };
  let pdf: PDFDocumentProxy;
  try {
    pdf = await withTimeout(task.promise, OPEN_TIMEOUT_MS, () => void task.destroy());
  } catch (err) {
    if (err instanceof PdfError) throw err;
    const name = (err as { name?: string })?.name;
    if (name === 'PasswordException') throw new PdfError('password');
    // A destroyed task after onPassword gives an AbortException or a "destroyed" error.
    if (/password/i.test(String((err as Error)?.message)) || name === 'AbortException') throw new PdfError('password');
    throw new PdfError('damaged');
  }
  return new Doc(pdf);
}

class Doc implements PdfDoc {
  private sizes = new Map<number, PdfPageSize>();
  constructor(private pdf: PDFDocumentProxy) {}

  /** The PDF says how many pages it has, so the count is limited. */
  get pageCount(): number {
    return Math.max(1, Math.min(this.pdf.numPages, MAX_PDF_PAGES));
  }

  private async page(n: number): Promise<PDFPageProxy> {
    const index = Math.min(Math.max(1, Math.round(n)), this.pageCount);
    return this.pdf.getPage(index);
  }

  async pageSize(n: number): Promise<PdfPageSize> {
    const known = this.sizes.get(n);
    if (known) return known;
    const vp = (await this.page(n)).getViewport({ scale: 1 });
    if (!(vp.width > 0 && vp.height > 0 && vp.width <= MAX_PAGE_PT && vp.height <= MAX_PAGE_PT)) throw new PdfError('pageSize');
    const size = { w: vp.width, h: vp.height };
    this.sizes.set(n, size);
    return size;
  }

  async render(n: number, rect: PdfRect, outW: number, outH: number): Promise<HTMLCanvasElement> {
    const page = await this.page(n);
    let w = Math.max(1, Math.round(outW));
    let h = Math.max(1, Math.round(outH));
    if (w * h > MAX_RENDER_PIXELS) {
      const f = Math.sqrt(MAX_RENDER_PIXELS / (w * h));
      w = Math.max(1, Math.floor(w * f));
      h = Math.max(1, Math.floor(h * f));
    }
    const sx = w / Math.max(1e-6, rect.w);
    const sy = h / Math.max(1e-6, rect.h);
    const viewport = page.getViewport({ scale: 1 });
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const task = page.render({
      canvas,
      viewport,
      // Scale and move the page so that `rect` fills the canvas. The page keeps its rotation.
      transform: [sx, 0, 0, sy, -rect.x * sx, -rect.y * sy],
      intent: 'print',
      background: 'white',
    });
    await withTimeout(task.promise, RENDER_TIMEOUT_MS, () => task.cancel());
    return canvas;
  }

  destroy(): Promise<void> {
    return this.pdf.loadingTask.destroy();
  }
}

/**
 * The part of a page that has marks on it, with a small margin, or null for
 * an empty page. Used to crop a page to its content.
 */
export async function contentBounds(doc: PdfDoc, page: number): Promise<PdfRect | null> {
  const size = await doc.pageSize(page);
  const scale = 1000 / Math.max(size.w, size.h);
  const w = Math.max(1, Math.round(size.w * scale));
  const h = Math.max(1, Math.round(size.h * scale));
  const canvas = await doc.render(page, { x: 0, y: 0, w: size.w, h: size.h }, w, h);
  const px = canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h).data;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2] < 235) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  canvas.width = canvas.height = 0;
  if (maxX < 0) return null;
  const margin = 2;
  const x0 = Math.max(0, minX - margin) / scale;
  const y0 = Math.max(0, minY - margin) / scale;
  const x1 = Math.min(w, maxX + 1 + margin) / scale;
  const y1 = Math.min(h, maxY + 1 + margin) / scale;
  return { x: x0, y: y0, w: Math.min(size.w, x1) - x0, h: Math.min(size.h, y1) - y0 };
}

/**
 * Supersampling: the page is drawn this many times larger on each side and
 * each block of pixels becomes one dot with its average. Tests with text and
 * barcodes gave dots much nearer to the true ink cover than drawing at the dot
 * size, where pdf.js makes thin lines at least one pixel wide.
 */
const SUPERSAMPLE = 4;
const SUPERSAMPLE_MAX_PIXELS = 24_000_000;

/** Makes a canvas `k` times smaller with the average of each k × k block. */
function boxDown(big: HTMLCanvasElement, w: number, h: number, k: number): HTMLCanvasElement {
  const src = big.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, big.width, big.height).data;
  const bw = big.width;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d', { willReadFrequently: true })!;
  const img = ctx.createImageData(w, h);
  const px = img.data;
  const area = k * k;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let j = 0; j < k; j++) {
        let i = ((y * k + j) * bw + x * k) * 4;
        for (let n = 0; n < k; n++, i += 4) {
          r += src[i];
          g += src[i + 1];
          b += src[i + 2];
        }
      }
      const o = (y * w + x) * 4;
      px[o] = r / area;
      px[o + 1] = g / area;
      px[o + 2] = b / area;
      px[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

/**
 * Draws the crop of a PDF page at `outW` × `outH` pixels and converts it to
 * black and white. Returns a PNG data URL.
 *
 * `dotScale` is pixels per printer dot: 1 for printing, more for a sharper
 * picture on screen. Automatic mode uses it to keep its area sizes in dots.
 * On screen the pixels are already small, so they get less supersampling.
 */
export function pdfBitmap(data: Pick<PdfData, 'pdf' | 'page' | 'crop' | 'settings'>, outW: number, outH: number, dotScale = 1): Promise<string> {
  // pdf.js runs on this thread, so two pictures at once are not faster. One at
  // a time also limits the memory that many requests together can use.
  const job = bitmapQueue.then(() => drawBitmap(data, outW, outH, dotScale));
  bitmapQueue = job.catch(() => undefined);
  return job;
}

/** The largest PDF picture. A 300 × 500 mm label at 300 dpi is about 21 million pixels. */
const MAX_BITMAP_PIXELS = 25_000_000;
let bitmapQueue: Promise<unknown> = Promise.resolve();

async function drawBitmap(data: Pick<PdfData, 'pdf' | 'page' | 'crop' | 'settings'>, outW: number, outH: number, dotScale: number): Promise<string> {
  const sideW = Number.isFinite(outW) ? Math.max(1, outW) : 1;
  const sideH = Number.isFinite(outH) ? Math.max(1, outH) : 1;
  const fit = Math.min(1, MAX_IMAGE_PX / Math.max(sideW, sideH), Math.sqrt(MAX_BITMAP_PIXELS / (sideW * sideH)));
  const w = Math.max(1, Math.round((Number.isFinite(outW) ? outW : 1) * fit));
  const h = Math.max(1, Math.round((Number.isFinite(outH) ? outH : 1) * fit));
  const doc = await openPdf(data.pdf);
  const most = Math.max(1, Math.floor(SUPERSAMPLE / Math.max(1, dotScale)));
  const k = Math.max(1, Math.min(most, Math.floor(Math.sqrt(SUPERSAMPLE_MAX_PIXELS / (w * h)))));
  const big = await doc.render(data.page, data.crop, w * k, h * k);
  if (data.settings.mode === 'auto' && big.width === w * k && big.height === h * k) {
    const px = big.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, big.width, big.height).data;
    big.width = big.height = 0;
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    return monoToDataUrl(out, autoMono(px, w, h, k, data.settings, Math.max(1, dotScale * fit)));
  }
  let canvas = big;
  if (big.width !== w || big.height !== h) {
    if (big.width === w * k && big.height === h * k) canvas = boxDown(big, w, h, k);
    else {
      canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(big, 0, 0, w, h);
    }
    big.width = big.height = 0;
  }
  return convertCanvas(canvas, data.settings);
}
