// Builds a label from the layout that an AI assistant sends through MCP.
// The input is already checked by the schema in the main process. The
// result goes through validateTemplate like any other label from outside.

import { Ellipse, FabricImage, Line, Point, Textbox, util, type FabricObject } from 'fabric';
import { aztec, barcode, box, datamatrix, date, icon, pdf417, qr, rect, serial, table, text, type Part, type TextOptions } from '../templates/layout';
import { area, stack, withCode, type Line as KitLine } from '../templates/kit';
import type { Box } from '../templates/layout';
import { ICONS, iconSvg } from '../editor/icons';
import { emptyTemplate, type LabelTemplate } from '../editor/template';
import { LIMITS, validateTemplate } from '../editor/validate';
import { mmToUnits as u } from '../editor/units';
import { loadBundledFonts } from '../editor/bundledFonts';
import type { OynData } from '../editor/render';
import { dateParts, isValidTimeZone, partsToStamp } from '../editor/placeholders';
import { DEFAULT_IMAGE_SETTINGS, processImage, type ImageMode, type ImageSettings } from '../editor/imageProcessing';
import { fitInside } from '../editor/imageFit';
import { imageSize } from '../editor/imageSize';
import { contentBounds, openPdf, pdfBitmap } from '../editor/pdf';
import { clampRect, DEFAULT_PDF_SETTINGS, PdfError, pdfDataUrl, type PdfData, type PdfRect } from '../editor/pdfData';

type Align = 'left' | 'center' | 'right';

interface Turn {
  /** Clockwise, in degrees, round the middle of the box. */
  rotation?: number;
}

interface TextStyle extends Turn {
  font?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  align?: Align | 'justify';
  size_pt?: number;
  line_height?: number;
  letter_spacing?: number;
  invert?: boolean;
}

interface Pos {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Style for every place where `find` occurs in a text. */
export interface WordStyle {
  find: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
}

export interface ImageElement extends Pos, Turn {
  type: 'image';
  /** Base64, without a data URL prefix. */
  data: string;
  mime_type: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' | 'image/bmp';
  mode?: ImageMode;
  threshold?: number;
  brightness?: number;
  contrast?: number;
  invert?: boolean;
}

export interface PdfElement extends Pos, Turn {
  type: 'pdf';
  /** The PDF file as base64, without a data URL prefix. */
  data: string;
  /** Page number, from 1. Default 1. */
  page?: number;
  /** The part of the page to show, in mm from the top-left corner of the page. Default: the whole page. */
  crop_mm?: { x: number; y: number; width: number; height: number };
  /** Crop to the printed content of the page (no white margins). Ignored with crop_mm. */
  trim?: boolean;
  mode?: ImageMode;
  threshold?: number;
  brightness?: number;
  contrast?: number;
  invert?: boolean;
}

export type SpecElement =
  | ({ type: 'text'; text: string; styles?: WordStyle[] } & Pos & TextStyle)
  | ({ type: 'barcode'; value: string; format?: string; show_text?: boolean } & Pos & Turn)
  | ({ type: 'qrcode'; value: string; x: number; y: number; size: number; error_correction?: 'L' | 'M' | 'Q' | 'H' } & Turn)
  | ({ type: 'datamatrix' | 'aztec'; value: string; x: number; y: number; size: number } & Turn)
  | ({ type: 'pdf417'; value: string } & Pos & Turn)
  | ({ type: 'rect'; fill?: boolean; stroke_mm?: number; radius_mm?: number } & Pos & Turn)
  | ({ type: 'ellipse'; fill?: boolean; stroke_mm?: number } & Pos & Turn)
  | { type: 'line'; x1: number; y1: number; x2: number; y2: number; width_mm?: number; dashed?: boolean }
  | ({ type: 'icon'; name: string; x: number; y: number; size: number } & Turn)
  | ImageElement
  | PdfElement
  | ({ type: 'date'; format?: string; offset_days?: number; update_on_print?: boolean; timezone?: string } & Pos & TextStyle)
  | ({ type: 'serial'; prefix?: string; suffix?: string; start?: number; step?: number; digits?: number } & Pos & TextStyle)
  | ({ type: 'table'; cells: string[][]; size_pt?: number; bold?: boolean; align?: Align } & Pos & Turn);

export interface LabelSpec {
  name?: string;
  label_type?: number;
  lines?: { text: string; weight?: number; bold?: boolean; italic?: boolean; font?: string; align?: Align; invert?: boolean }[];
  code?: { type: string; value: string; side?: 'left' | 'right' };
  elements?: SpecElement[];
}

function textOpts(s: TextStyle): TextOptions {
  return {
    font: s.font,
    bold: s.bold,
    italic: s.italic,
    underline: s.underline,
    linethrough: s.strikethrough,
    align: s.align,
    invert: s.invert,
    maxPt: s.size_pt,
    minPt: s.size_pt,
    lineHeight: s.line_height,
    spacing: s.letter_spacing,
  };
}

/** Gives words of a text their own style. */
export function styleWords(parts: Part[], value: string, styles: WordStyle[] | undefined): void {
  if (!styles?.length) return;
  const tb = parts.find((p): p is Textbox => p instanceof Textbox);
  if (!tb) return;
  for (const w of styles) {
    const style: Record<string, string | boolean> = {};
    if (w.bold !== undefined) style.fontWeight = w.bold ? 'bold' : 'normal';
    if (w.italic !== undefined) style.fontStyle = w.italic ? 'italic' : 'normal';
    if (w.underline !== undefined) style.underline = w.underline;
    if (w.strikethrough !== undefined) style.linethrough = w.strikethrough;
    if (!Object.keys(style).length) continue;
    for (let i = value.indexOf(w.find); i >= 0; i = value.indexOf(w.find, i + w.find.length)) {
      tb.setSelectionStyles(style, i, i + w.find.length);
    }
  }
}

/** Turns the parts of one element clockwise round the middle of its box (in mm). */
export function turn(parts: Part[], b: Pos, degrees: number | undefined): Part[] {
  const deg = (((degrees ?? 0) % 360) + 360) % 360;
  if (!deg) return parts;
  const centre = new Point(u(b.x + b.width / 2), u(b.y + b.height / 2));
  const rad = util.degreesToRadians(deg);
  const apply = (o: FabricObject): FabricObject => {
    o.setCoords();
    const c = o.getCenterPoint().rotate(rad, centre);
    o.set({ angle: ((o.angle ?? 0) + deg) % 360 });
    o.setPositionByOrigin(c, 'center', 'center');
    o.setCoords();
    return o;
  };
  return parts.map((p) => (p instanceof Promise ? p.then(apply) : apply(p)));
}

/** Largest picture from an assistant, in pixels. A small file can describe a very large picture. */
export const MAX_ASSISTANT_IMAGE_PIXELS = 25_000_000;
/** Largest number of pictures in one label from an assistant. */
export const MAX_ASSISTANT_IMAGES = 10;

// Pictures from assistants are converted one at a time, also across tool calls, so that
// several large pictures do not have to fit in memory at the same time.
let imageQueue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(fn: () => Promise<T>): Promise<T> {
  const next = imageQueue.then(fn, fn);
  imageQueue = next.catch(() => undefined);
  return next;
}

/** Checks the size in the file header before the picture is decoded. */
export function checkAssistantImage(src: string): { width: number; height: number } {
  const size = imageSize(src);
  if (!size || !size.width || !size.height) throw new Error('The image data is not a PNG, JPEG, WebP, GIF or BMP file.');
  if (size.width * size.height > Math.min(MAX_ASSISTANT_IMAGE_PIXELS, LIMITS.maxOriginalPixels)) {
    throw new Error(`The image is too large: ${size.width} x ${size.height} pixels. Send at most ${MAX_ASSISTANT_IMAGE_PIXELS / 1_000_000} million pixels.`);
  }
  return size;
}

/** Converts a picture to black and white at the printer resolution and fits it in the box. */
function imagePart(e: ImageElement, dotsPerMm: number): Promise<FabricObject> {
  const src = `data:${e.mime_type};base64,${e.data}`;
  const size = checkAssistantImage(src);
  return oneAtATime(() => convertImage(e, src, size, dotsPerMm));
}

async function convertImage(e: ImageElement, src: string, size: { width: number; height: number }, dotsPerMm: number): Promise<FabricObject> {
  // The shape comes from the header, so the picture is decoded only once, in processImage.
  const fit = fitInside(e.width, e.height, size.width, size.height);
  const settings: ImageSettings = {
    ...DEFAULT_IMAGE_SETTINGS,
    ...(e.mode ? { mode: e.mode } : {}),
    ...(e.threshold !== undefined ? { threshold: e.threshold } : {}),
    ...(e.brightness !== undefined ? { brightness: e.brightness } : {}),
    ...(e.contrast !== undefined ? { contrast: e.contrast } : {}),
    invert: e.invert ?? false,
  };
  const processed = await processImage(src, fit.width * dotsPerMm, fit.height * dotsPerMm, settings);
  const img = await FabricImage.fromURL(processed);
  img.set({ originX: 'left', originY: 'top', imageSmoothing: false, left: u(e.x + (e.width - fit.width) / 2), top: u(e.y + (e.height - fit.height) / 2) });
  img.scaleToWidth(u(fit.width));
  (img as unknown as { oyn: OynData }).oyn = { kind: 'image', original: src, settings: { ...settings } };
  return img;
}

/** A message in English for a PDF that cannot be used. The app's own messages are translated; these go to an assistant. */
function pdfProblem(err: unknown): Error {
  if (!(err instanceof PdfError)) return err instanceof Error ? err : new Error(String(err));
  const reasons: Record<PdfError['reason'], string> = {
    notPdf: 'The data is not a PDF file.',
    tooLarge: 'The PDF file is too large.',
    password: 'The PDF file has a password. Send a PDF without one.',
    damaged: 'The PDF file is damaged or cannot be read.',
    pageSize: 'The PDF page is too large or has no size.',
    timeout: 'The PDF file took too long to open or draw.',
  };
  return new Error(reasons[err.reason]);
}

const PT_PER_MM = 72 / 25.4;

/**
 * Puts a page of a PDF in the box: the crop (or the whole page) as large as
 * fits, in the middle of the box. The result is a normal PDF element: the user
 * can crop it again, change the page or replace the file in the editor.
 */
function pdfPart(e: PdfElement, dotsPerMm: number): Promise<FabricObject> {
  return oneAtATime(async () => {
    try {
      const dataUrl = pdfDataUrl(e.data);
      const doc = await openPdf(dataUrl);
      const page = Math.max(1, Math.round(e.page ?? 1));
      if (page > doc.pageCount) throw new Error(`The PDF has ${doc.pageCount} page${doc.pageCount === 1 ? '' : 's'}. Use a page from 1 to ${doc.pageCount}.`);
      const size = await doc.pageSize(page);
      let crop: PdfRect = { x: 0, y: 0, w: size.w, h: size.h };
      if (e.crop_mm) crop = clampRect({ x: e.crop_mm.x * PT_PER_MM, y: e.crop_mm.y * PT_PER_MM, w: e.crop_mm.width * PT_PER_MM, h: e.crop_mm.height * PT_PER_MM }, size);
      else if (e.trim) crop = (await contentBounds(doc, page)) ?? crop;
      const fit = fitInside(e.width, e.height, crop.w, crop.h);
      const settings: ImageSettings = {
        ...DEFAULT_PDF_SETTINGS,
        ...(e.mode ? { mode: e.mode } : {}),
        ...(e.threshold !== undefined ? { threshold: e.threshold } : {}),
        ...(e.brightness !== undefined ? { brightness: e.brightness } : {}),
        ...(e.contrast !== undefined ? { contrast: e.contrast } : {}),
        invert: e.invert ?? false,
      };
      const data: PdfData = { kind: 'pdf', pdf: dataUrl, name: 'PDF from assistant', page, pageCount: doc.pageCount, crop, settings };
      const src = await pdfBitmap(data, fit.width * dotsPerMm, fit.height * dotsPerMm);
      const img = await FabricImage.fromURL(src);
      img.set({ originX: 'left', originY: 'top', imageSmoothing: false, left: u(e.x + (e.width - fit.width) / 2), top: u(e.y + (e.height - fit.height) / 2) });
      img.set({ scaleX: u(fit.width) / img.width, scaleY: u(fit.height) / img.height });
      (img as unknown as { oyn: PdfData }).oyn = data;
      return img;
    } catch (err) {
      throw pdfProblem(err);
    }
  });
}

function shape<T extends { set: (k: Record<string, unknown>) => unknown }>(o: T): T {
  (o as unknown as { oyn: OynData }).oyn = { kind: 'shape' };
  return o;
}

function codeParts(type: string, value: string, b: ReturnType<typeof box>): Part[] {
  if (type === 'qrcode') return qr(b, value);
  if (type === 'datamatrix') return datamatrix(b, value);
  if (type === 'aztec') return aztec(b, value);
  return barcode(b, value, type, true);
}

function elementParts(e: SpecElement, dotsPerMm: number): Part[] {
  if (e.type === 'line') return shapeParts(e, dotsPerMm);
  const b: Pos = 'size' in e ? { x: e.x, y: e.y, width: e.size, height: e.size } : e;
  return turn(shapeParts(e, dotsPerMm), b, e.rotation);
}

function shapeParts(e: SpecElement, dotsPerMm: number): Part[] {
  switch (e.type) {
    case 'text': {
      const parts = text(box(e.x, e.y, e.width, e.height), e.text, textOpts(e));
      styleWords(parts, e.text, e.styles);
      return parts;
    }
    case 'barcode':
      return barcode(box(e.x, e.y, e.width, e.height), e.value, e.format ?? 'code128', e.show_text ?? true);
    case 'qrcode':
      return qr(box(e.x, e.y, e.size, e.size), e.value, 'center', e.error_correction ?? 'M');
    case 'datamatrix':
      return datamatrix(box(e.x, e.y, e.size, e.size), e.value);
    case 'aztec':
      return aztec(box(e.x, e.y, e.size, e.size), e.value);
    case 'pdf417':
      return pdf417(box(e.x, e.y, e.width, e.height), e.value);
    case 'image':
      return [imagePart(e, dotsPerMm)];
    case 'pdf':
      return [pdfPart(e, dotsPerMm)];
    case 'rect':
      return [rect(box(e.x, e.y, e.width, e.height), { fill: e.fill, stroke: e.fill ? e.stroke_mm : (e.stroke_mm ?? 0.4), radius: e.radius_mm })];
    case 'ellipse': {
      const stroke = e.fill ? (e.stroke_mm ?? 0) : (e.stroke_mm ?? 0.4);
      return [
        shape(
          new Ellipse({
            originX: 'left',
            originY: 'top',
            left: u(e.x),
            top: u(e.y),
            rx: u(e.width / 2),
            ry: u(e.height / 2),
            fill: e.fill ? '#000000' : 'transparent',
            stroke: stroke ? '#000000' : undefined,
            strokeWidth: u(stroke),
            strokeUniform: true,
          }),
        ),
      ];
    }
    case 'line': {
      const x = Math.min(e.x1, e.x2);
      const y = Math.min(e.y1, e.y2);
      return [
        shape(
          new Line([u(e.x1 - x), u(e.y1 - y), u(e.x2 - x), u(e.y2 - y)], {
            originX: 'left',
            originY: 'top',
            left: u(x),
            top: u(y),
            stroke: '#000000',
            strokeWidth: u(e.width_mm ?? 0.4),
            strokeDashArray: e.dashed ? [u(1), u(0.7)] : undefined,
          }),
        ),
      ];
    }
    case 'icon': {
      const found = ICONS.find((i) => i.name.toLowerCase() === e.name.toLowerCase());
      if (!found) throw new Error(`Unknown symbol "${e.name}". Symbols: ${ICONS.map((i) => i.name).join(', ')}.`);
      return icon(box(e.x, e.y, e.size, e.size), iconSvg(found.Icon));
    }
    case 'date': {
      const extra: Partial<OynData> = {};
      if (e.update_on_print !== undefined) extra.updateOnPrint = e.update_on_print;
      if (e.timezone) {
        if (!isValidTimeZone(e.timezone)) throw new Error(`Unknown time zone "${e.timezone}". Use an IANA name, for example Australia/Sydney or UTC.`);
        extra.timezone = e.timezone;
      }
      // A date that does not update on print keeps the date of today plus offset_days.
      if (e.update_on_print === false) extra.fixedDate = partsToStamp(dateParts(new Date(Date.now() + (e.offset_days ?? 0) * 86_400_000), extra.timezone));
      return date(box(e.x, e.y, e.width, e.height), e.format ?? 'DD/MM/YYYY', e.offset_days ?? 0, textOpts(e), extra);
    }
    case 'serial':
      return serial(
        box(e.x, e.y, e.width, e.height),
        { prefix: e.prefix ?? '', suffix: e.suffix ?? '', start: e.start ?? 1, step: e.step ?? 1, digits: e.digits ?? 4 },
        textOpts(e),
      );
    case 'table':
      return table(box(e.x, e.y, e.width, e.height), e.cells, { pt: e.size_pt, bold: e.bold, align: e.align });
  }
}

/**
 * Builds and checks a label of the given size from a spec. `printable` is the
 * part of the label that the printer can reach. The automatic layout for
 * "lines" and "code" stays inside it. Elements keep the positions they give.
 * `dotsPerMm` is the printer resolution, for pictures.
 */
export async function buildFromSpec(
  spec: LabelSpec,
  widthMm: number,
  heightMm: number,
  defaultType: number,
  printable?: { x: number; y: number; width: number; height: number },
  dotsPerMm = 8,
): Promise<LabelTemplate> {
  await loadBundledFonts();
  const parts: Part[] = [];
  const a: Box = printable ? offsetBox(area(printable.width, printable.height), printable.x, printable.y) : area(widthMm, heightMm);
  if (spec.lines?.length) {
    const lines: KitLine[] = spec.lines.map((l) => ({ t: l.text, weight: l.weight, bold: l.bold, italic: l.italic, font: l.font, align: l.align ?? 'center', invert: l.invert }));
    if (spec.code) {
      const code = spec.code;
      parts.push(...withCode(a, (sq) => codeParts(code.type, code.value, sq), (rest) => stack(rest, lines), code.side ?? 'right'));
    } else {
      parts.push(...stack(a, lines));
    }
  } else if (spec.code) {
    parts.push(...codeParts(spec.code.type, spec.code.value, a));
  }
  const images = (spec.elements ?? []).filter((e) => e.type === 'image' || e.type === 'pdf').length;
  if (images > MAX_ASSISTANT_IMAGES) throw new Error(`A label can have at most ${MAX_ASSISTANT_IMAGES} pictures and PDF pages together.`);
  for (const e of spec.elements ?? []) parts.push(...elementParts(e, dotsPerMm));
  if (!parts.length) throw new Error('The label is empty. Give "lines", "code" or "elements".');

  const objects = await Promise.all(parts);
  const t = emptyTemplate(widthMm, heightMm, spec.label_type ?? defaultType);
  t.name = spec.name?.trim() || 'Label from assistant';
  t.canvas = { version: '7', objects: objects.map((o) => o.toObject(['oyn'])) };
  return validateTemplate(t);
}

function offsetBox(b: Box, dx: number, dy: number): Box {
  return { x: b.x + dx, y: b.y + dy, w: b.w, h: b.h };
}

/** Replaces text in text boxes, barcodes, QR codes and tables. */
export function replaceText(t: LabelTemplate, pairs: { find: string; replace: string }[]): LabelTemplate {
  const swap = (s: string) => pairs.reduce((acc, p) => acc.split(p.find).join(p.replace), s);
  const copy = JSON.parse(JSON.stringify(t)) as LabelTemplate;
  const walk = (objs: unknown[] | undefined) => {
    for (const raw of objs ?? []) {
      const o = raw as Record<string, unknown>;
      if (typeof o.text === 'string') o.text = swap(o.text);
      if (typeof o.value === 'string') o.value = swap(o.value);
      if (Array.isArray(o.cells)) o.cells = (o.cells as string[][]).map((r) => r.map((c) => swap(c)));
      if (Array.isArray(o.objects)) walk(o.objects);
    }
  };
  walk(copy.canvas.objects);
  return validateTemplate(copy);
}
