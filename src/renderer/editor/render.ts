import { FabricImage, Group, StaticCanvas, Textbox, util, type FabricObject } from 'fabric';
import './objects';
import { LabelBarcode, LabelTable } from './objects';
import { dateElementText, formatSerial, hasPlaceholders, substitute, substituteStyled, type RecordContext, type SerialSettings } from './placeholders';
import { UNITS_PER_MM } from './units';
import { fitToPrinthead, rgbaToMono, rotateMono, type MonoImage } from '../../printer/encoder';
import { pixelsPerMm, printheadDots, type PrinterModel } from '../../printer/models';
import type { LabelTemplate } from './template';
import { loadBundledFonts } from './bundledFonts';
import { pdfBitmap } from './pdf';
import type { PdfData } from './pdfData';

export interface OynData {
  kind?: 'text' | 'datetime' | 'serial' | 'image' | 'shape' | 'icon' | 'pdf';
  format?: string;
  offsetDays?: number;
  /** A date element stamps the print time unless this is false. */
  updateOnPrint?: boolean;
  /** IANA time zone for the printed date, for example Australia/Sydney. The local zone when unset. */
  timezone?: string;
  /** The date that a date element shows when it does not update on print, YYYY-MM-DDTHH:mm:ss. */
  fixedDate?: string;
  serial?: SerialSettings;
  locked?: boolean;
  [key: string]: unknown;
}

export function oyn(obj: FabricObject): OynData {
  return ((obj as unknown as { oyn?: OynData }).oyn ??= {});
}

/** Fills placeholders, dates and serial numbers for one label. */
export function applyRecord(objects: FabricObject[], ctx: RecordContext): void {
  const now = ctx.now ?? new Date();
  for (const obj of objects) {
    const data = oyn(obj);
    if (obj instanceof Textbox) {
      if (data.kind === 'datetime') {
        // A date element that updates on print gets the print time in its time zone. Otherwise it keeps its text.
        const stamped = dateElementText(data, now);
        if (stamped !== undefined) {
          obj.styles = {};
          obj.set('text', stamped);
        }
      } else if (data.kind === 'serial' && data.serial) {
        obj.styles = {};
        obj.set('text', formatSerial(data.serial, ctx.index));
      } else if (hasPlaceholders(obj.text ?? '')) {
        // Bold or other styles on some characters move with the text when a placeholder gets its value.
        const ranges = util.stylesToArray(obj.styles ?? {}, obj.text ?? '');
        if (ranges.length) {
          const filled = substituteStyled(obj.text ?? '', ranges, ctx);
          obj.set('text', filled.text);
          obj.styles = util.stylesFromArray(filled.styles, filled.text);
        } else {
          obj.set('text', substitute(obj.text ?? '', ctx));
        }
      }
    } else if (obj instanceof LabelBarcode) {
      if (hasPlaceholders(obj.value)) obj.set('value', substitute(obj.value, ctx));
    } else if (obj instanceof LabelTable) {
      obj.cells = obj.cells.map((row) => row.map((cell) => (hasPlaceholders(cell) ? substitute(cell, ctx) : cell)));
    }
  }
}

/** Renders a template at the given resolution (dots per millimetre). */
export async function renderLabel(t: Pick<LabelTemplate, 'canvas' | 'widthMm' | 'heightMm'>, dotsPerMm: number, ctx?: RecordContext): Promise<HTMLCanvasElement> {
  await loadBundledFonts();
  const el = document.createElement('canvas');
  const sc = new StaticCanvas(el, {
    width: t.widthMm * UNITS_PER_MM,
    height: t.heightMm * UNITS_PER_MM,
    enableRetinaScaling: false,
    renderOnAddRemove: false,
  });
  await sc.loadFromJSON(t.canvas);
  sc.backgroundColor = '#ffffff';
  if (ctx) applyRecord(sc.getObjects(), ctx);
  await drawPdfs(sc.getObjects(), dotsPerMm / UNITS_PER_MM);
  const out = sc.toCanvasElement(dotsPerMm / UNITS_PER_MM);
  await sc.dispose();
  return out;
}

/**
 * Draws each PDF element again from its PDF at the output resolution, so a
 * print never uses the picture made for the zoom on screen. If the PDF cannot
 * be drawn, the element keeps the picture saved in the label.
 */
async function drawPdfs(objects: FabricObject[], dotsPerUnit: number): Promise<void> {
  for (const obj of objects) {
    if (obj instanceof Group) {
      await drawPdfs(obj.getObjects(), dotsPerUnit);
      continue;
    }
    if (!(obj instanceof FabricImage) || oyn(obj).kind !== 'pdf') continue;
    const data = oyn(obj) as unknown as PdfData;
    const m = obj.calcTransformMatrix();
    const w = obj.width * Math.hypot(m[0], m[1]) * dotsPerUnit;
    const h = obj.height * Math.hypot(m[2], m[3]) * dotsPerUnit;
    try {
      const src = await pdfBitmap(data, w, h);
      const oldW = obj.width;
      const oldH = obj.height;
      await obj.setSrc(src);
      obj.set({ scaleX: (obj.scaleX * oldW) / obj.width, scaleY: (obj.scaleY * oldH) / obj.height, imageSmoothing: false });
    } catch {
      // The saved picture is still a good print of the PDF.
    }
  }
}

export interface PrintImageOptions {
  threshold?: number;
  flip180?: boolean;
  /** Extra clockwise rotation for a special roll whose editor is portrait. */
  printRotation?: 0 | 90 | 270;
}

export interface PrintImage {
  mono: MonoImage;
  /** 1-bit image in label orientation, for the editor and exports. */
  preview: MonoImage;
  /** 1-bit image in physical print orientation, before print-head cropping. */
  printPreview: MonoImage;
}

export async function buildPrintImage(
  t: Pick<LabelTemplate, 'canvas' | 'widthMm' | 'heightMm'>,
  model: PrinterModel,
  ctx: RecordContext,
  opts: PrintImageOptions = {},
): Promise<PrintImage> {
  const canvas = await renderLabel(t, pixelsPerMm(model.dpi), ctx);
  const c2d = canvas.getContext('2d')!;
  const data = c2d.getImageData(0, 0, canvas.width, canvas.height);
  const preview = rgbaToMono(data.data, canvas.width, canvas.height, { threshold: opts.threshold ?? 127 });
  // Model rotation handles printers that feed sideways. A roll profile may add
  // 90/270 degrees so the editor can stay convenient while the physical bitmap
  // follows the real roll. The same rotated image is returned for print preview.
  let rotation = (model.printDirection === 90 || model.printDirection === 270 ? model.printDirection : 0) + (opts.printRotation ?? 0);
  if (opts.flip180) rotation += 180;
  const rotated = rotateMono(preview, rotation);
  const mono = fitToPrinthead(rotated, printheadDots(model), model.align);
  return { mono, preview, printPreview: rotated };
}

export function monoToCanvas(img: MonoImage): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = img.cols;
  canvas.height = img.rows;
  const ctx = canvas.getContext('2d')!;
  const out = ctx.createImageData(img.cols, img.rows);
  for (let y = 0; y < img.rows; y++) {
    for (let x = 0; x < img.cols; x++) {
      const black = (img.data[y * img.bytesPerRow + (x >> 3)] & (0x80 >> (x & 7))) !== 0;
      const i = (y * img.cols + x) * 4;
      const v = black ? 20 : 255;
      out.data[i] = out.data[i + 1] = out.data[i + 2] = v;
      out.data[i + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);
  return canvas;
}
