import catalogue from './labels.json';
import { isRotated, type PrinterModel } from './models';
import type { ClearEdges } from './printArea';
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
  /**
   * Clear film of a self-laminating wrap label, included in the label size. It
   * does not take the print: it wraps over the printed part. It is at the end
   * of the length, or at one side of the width when `clearAcross` is set.
   */
  clearMm?: number;
  clearAcross?: boolean;
  /** Roll barcodes from the RFID tag, where known. */
  barcodes?: string[];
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
 * The clear edge of a wrap label as it shows on screen, before "Turn the print
 * 180°" (printArea mirrors it for that option).
 *
 * A clear part across the width is on the side of the first dot of the print
 * head. On the M2 H, the 34 × 25 mm wrap label takes the print on the right of
 * the screen and the left 21 mm is clear film. Printers that feed the label
 * sideways turn the image by their print direction, so that side is the bottom
 * (90°) or the top (270°) of the screen. A clear part along the length is at the
 * end of the label.
 */
export function clearEdges(l: Pick<LabelProduct, 'clearMm' | 'clearAcross'>, model: PrinterModel): ClearEdges | undefined {
  if (!l.clearMm) return undefined;
  const direction = isRotated(model) ? model.printDirection : 0;
  if (!l.clearAcross) return direction === 0 ? { bottom: l.clearMm } : { right: l.clearMm };
  return direction === 90 ? { bottom: l.clearMm } : direction === 270 ? { top: l.clearMm } : { left: l.clearMm };
}

/**
 * The wrap label for a roll that the printer reports, found by its barcode,
 * else by its size when every roll of that size in the list is a wrap label
 * with the same clear part (for example the same label in two colours).
 */
export function findWrapLabel(widthMm: number, lengthMm: number, barcode?: string): LabelProduct | undefined {
  const byCode = findLabelByBarcode(barcode);
  if (byCode) return byCode.clearMm ? byCode : undefined;
  const near = (a: number, b: number) => Math.abs(a - b) < 0.3;
  const same = LABELS.filter((l) => near(l.widthMm, widthMm) && near(l.lengthMm, lengthMm));
  const first = same[0];
  if (!first?.clearMm) return undefined;
  return same.every((l) => l.clearMm === first.clearMm && Boolean(l.clearAcross) === Boolean(first.clearAcross)) ? first : undefined;
}

export function findLabelByBarcode(barcode: string | undefined): LabelProduct | undefined {
  if (!barcode) return undefined;
  return LABELS.find((l) => l.barcodes?.includes(barcode));
}
