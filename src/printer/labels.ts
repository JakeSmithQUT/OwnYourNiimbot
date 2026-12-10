import catalogue from './labels.json';
import { isRotated, printRotation, type PrinterModel } from './models';
import type { NoPrintEdges } from './printArea';
import { t } from '../renderer/i18n';

/**
 * A NIIMBOT label roll. Sizes are physical: width is across the print head,
 * length is along the feed direction.
 */
export interface LabelProduct {
  widthMm: number;
  lengthMm: number;
  /** Label type code, the same as the SetLabelType value. */
  type: number;
  shape?: 'rect' | 'round' | 'cable';
  /** Tail length of cable labels, included in lengthMm. */
  tailMm?: number;
  /** Printer series (as in models.json) that take this roll. */
  series: string[];
  note?: string;
  /** Parts of the label that do not take print, such as the clear film of a self-laminating wrap label. */
  noPrintMm?: RollNoPrint;
  /** Roll barcodes from the RFID tag, where known. */
  barcodes?: string[];
}

/**
 * Parts of a roll's labels that do not take print, in millimetres from each
 * edge of the label as the printer sees it. They are part of the label size.
 *
 * - `headStart`: from the edge at the first dot of the print head.
 * - `headEnd`: from the edge at the last dot of the print head.
 * - `front`: from the end of the label that comes out of the printer first.
 * - `back`: from the other end.
 *
 * On a printer that does not turn the image (such as the M2 and B21), the
 * first dot is at the left of the label in the editor and the front is at the
 * top. noPrintEdges turns this to the label on screen for any printer.
 */
export interface RollNoPrint {
  headStart?: number;
  headEnd?: number;
  front?: number;
  back?: number;
}

export const LABELS: LabelProduct[] = catalogue as LabelProduct[];

/** Largest roll size in mm that the app uses, the same as the printer check and the label file limits. */
const MAX_ROLL_MM = { width: 300, length: 500 };

/**
 * True for a roll size that the app can use. Saved rolls come from the data
 * folder, where another program can change them.
 */
export function rollSizeOk(widthMm: unknown, lengthMm: unknown): boolean {
  const ok = (v: unknown, max: number) => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= max;
  return ok(widthMm, MAX_ROLL_MM.width) && ok(lengthMm, MAX_ROLL_MM.length);
}

/** Editor size (width × height as shown on screen) for a physical label on a model. */
export function editorSize(widthMm: number, lengthMm: number, model: PrinterModel): { widthMm: number; heightMm: number } {
  return isRotated(model) ? { widthMm: lengthMm, heightMm: widthMm } : { widthMm, heightMm: lengthMm };
}

/** Physical size (across the head × along the feed) from an editor size. */
export function physicalSize(editorWidthMm: number, editorHeightMm: number, model: PrinterModel): { widthMm: number; lengthMm: number } {
  return isRotated(model) ? { widthMm: editorHeightMm, lengthMm: editorWidthMm } : { widthMm: editorWidthMm, lengthMm: editorHeightMm };
}

export function labelKey(widthMm: number, lengthMm: number, type?: number): string {
  return `${widthMm}x${lengthMm}${type ? `-${type}` : ''}`;
}

/** The name of a roll in the language of the app. The note comes from the label list and stays in English. */
export function labelName(l: Pick<LabelProduct, 'widthMm' | 'lengthMm' | 'shape' | 'tailMm' | 'note'>): string {
  const size = l.shape === 'round' ? t('device.roll.round', { width: l.widthMm }) : t('device.roll.size', { width: l.widthMm, length: l.lengthMm });
  const extra = [l.shape === 'cable' && l.tailMm ? t('device.roll.cable', { tail: l.tailMm }) : '', l.note ?? ''].filter(Boolean).join(', ');
  return extra ? t('device.roll.withDetails', { size, details: extra }) : size;
}

/**
 * Rolls that suit a model. Rolls listed for the model's series come first.
 * If the series has no listed rolls, rolls that fit the print head are used.
 */
export function compatibleLabels(model: PrinterModel): LabelProduct[] {
  const typeOk = (l: LabelProduct) => !model.paperTypes.length || model.paperTypes.includes(l.type);
  const own = LABELS.filter((l) => (l.series.includes(model.series) || l.series.includes(model.name)) && typeOk(l));
  const head = model.printWidthMm.max ?? model.maxLabelMm.width ?? 50;
  const minWidth = model.printWidthMm.min ?? 0;
  const pool = own.length ? own : LABELS.filter((l) => l.widthMm <= head + 2 && l.widthMm >= minWidth - 2 && typeOk(l));
  const seen = new Set<string>();
  return pool
    .filter((l) => {
      const k = labelKey(l.widthMm, l.lengthMm, l.type) + (l.shape ?? '');
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => a.widthMm - b.widthMm || a.lengthMm - b.lengthMm || a.type - b.type);
}

/** True when the catalogue lists rolls for the model's series. False means the list is only rolls that fit the head. */
export function hasConfirmedLabels(model: PrinterModel): boolean {
  return LABELS.some((l) => l.series.includes(model.series) || l.series.includes(model.name));
}

/**
 * The parts of a roll's labels that do not print, as edges of the label on
 * screen for a printer model, before "Turn the print 180°" (printArea mirrors
 * them for that option). The print image is turned by the print direction of
 * the model (see rotateMono in encoder.ts), so each edge of the printed label
 * comes from one edge of the screen.
 */
export function noPrintEdges(l: Pick<LabelProduct, 'noPrintMm'>, model: PrinterModel): NoPrintEdges | undefined {
  const p = l.noPrintMm;
  if (!p) return undefined;
  const side = screenSides(model);
  const edges: NoPrintEdges = {};
  for (const k of ROLL_SIDES) {
    const mm = p[k];
    if (mm && mm > 0) edges[side[k]] = mm;
  }
  return Object.keys(edges).length ? edges : undefined;
}

/** The parts that do not print as the printer sees the label, from edges on screen (the reverse of noPrintEdges). */
export function rollNoPrint(edges: NoPrintEdges | undefined, model: PrinterModel): RollNoPrint {
  const side = screenSides(model);
  const out: RollNoPrint = {};
  for (const k of ROLL_SIDES) {
    const mm = edges?.[side[k]];
    if (mm && mm > 0) out[k] = mm;
  }
  return out;
}

const ROLL_SIDES = ['headStart', 'headEnd', 'front', 'back'] as const;

/** The screen edge that becomes each edge of the printed label. */
function screenSides(model: PrinterModel): Record<keyof RollNoPrint, keyof NoPrintEdges> {
  const direction = printRotation(model);
  if (direction === 180) return { headStart: 'right', headEnd: 'left', front: 'bottom', back: 'top' };
  if (direction === 90) return { headStart: 'bottom', headEnd: 'top', front: 'left', back: 'right' };
  if (direction === 270) return { headStart: 'top', headEnd: 'bottom', front: 'right', back: 'left' };
  return { headStart: 'left', headEnd: 'right', front: 'top', back: 'bottom' };
}

/** A RollNoPrint from a settings file: sides that are numbers from 0 to 500 mm. Others are dropped. */
export function cleanRollNoPrint(v: unknown): RollNoPrint | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const raw = v as Record<string, unknown>;
  const out: RollNoPrint = {};
  for (const k of ROLL_SIDES) {
    const n = raw[k];
    if (typeof n === 'number' && Number.isFinite(n) && n > 0 && n < MAX_ROLL_MM.length) out[k] = n;
  }
  return out;
}

/**
 * The roll with parts that do not print, for a roll that the printer reports:
 * found by its barcode, else by its size when every roll of that size in the
 * list has the same parts (for example the same label in two colours).
 */
export function findNoPrintLabel(widthMm: number, lengthMm: number, barcode?: string): LabelProduct | undefined {
  const byCode = findLabelByBarcode(barcode);
  if (byCode) return byCode.noPrintMm ? byCode : undefined;
  const near = (a: number, b: number) => Math.abs(a - b) < 0.3;
  const same = LABELS.filter((l) => near(l.widthMm, widthMm) && near(l.lengthMm, lengthMm));
  const first = same[0];
  if (!first?.noPrintMm) return undefined;
  const key = (l: LabelProduct) => JSON.stringify(l.noPrintMm ?? {});
  return same.every((l) => key(l) === key(first)) ? first : undefined;
}

/**
 * The label length of a roll that the printer reports. Some printers include
 * the gap in the length. When the reported size is not a roll of the model but
 * the size without the gap is, the length without the gap is the right one.
 */
export function reportedLength(widthMm: number, lengthMm: number, gapMm: number, model: PrinterModel): number {
  if (!(gapMm > 0) || lengthMm - gapMm < 5) return lengthMm;
  const near = (a: number, b: number) => Math.abs(a - b) < 0.3;
  const rolls = compatibleLabels(model);
  const isRoll = (len: number) => rolls.some((l) => near(l.widthMm, widthMm) && near(l.lengthMm, len));
  return !isRoll(lengthMm) && isRoll(lengthMm - gapMm) ? lengthMm - gapMm : lengthMm;
}

export function findLabelByBarcode(barcode: string | undefined): LabelProduct | undefined {
  if (!barcode) return undefined;
  return LABELS.find((l) => l.barcodes?.includes(barcode));
}
