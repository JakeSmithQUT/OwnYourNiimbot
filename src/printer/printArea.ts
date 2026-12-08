// The part of a label that the print head can reach. The print image is
// turned for printers that feed the label sideways and is then cropped to the
// print head width (see rotateMono and fitToPrinthead in encoder.ts). This
// file gives the same area in label coordinates, as the label shows on screen.

import { isRotated, pixelsPerMm, printheadDots, type PrinterModel } from './models';

export interface PrintArea {
  /** Printable rectangle in millimetres, from the top-left corner of the label as it shows on screen. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** True when part of the label is outside the print head and does not print. */
  clipped: boolean;
  /** Width of the print head in millimetres. */
  headMm: number;
  /** True when the label edge across the print head is its height (the label is fed sideways). */
  sideways: boolean;
}

/**
 * Edges of a label that do not print, in millimetres from each side of the
 * label as it shows on screen without "Turn the print 180°". For example, a
 * self-laminating wrap label has a white part that takes the print and a clear
 * part that wraps over it. The roll list gives them for known rolls, and the
 * user can set them for any label.
 */
export interface NoPrintEdges {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}

/**
 * The printable area of a label on a printer model. `flip180` is the "Turn the
 * print 180°" option. Edges that do not print are given as the label shows
 * without that option.
 */
/**
 * Edges that are numbers of millimetres inside a label of this size. Other
 * values are dropped, and no edges at all give undefined.
 */
export function cleanNoPrintEdges(v: unknown, widthMm: number, heightMm: number): NoPrintEdges | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const raw = v as Record<string, unknown>;
  const out: NoPrintEdges = {};
  const side = (key: keyof NoPrintEdges, max: number) => {
    const n = raw[key];
    if (typeof n === 'number' && Number.isFinite(n) && n > 0 && n < max) out[key] = n;
  };
  side('top', heightMm);
  side('bottom', heightMm);
  side('left', widthMm);
  side('right', widthMm);
  return Object.keys(out).length ? out : undefined;
}

/** The edges as they show on screen, with "Turn the print 180°" on or off. Mirroring twice gives the edges back. */
export function shownNoPrintEdges(edges: NoPrintEdges | undefined, flip180: boolean): NoPrintEdges | undefined {
  if (!edges || !flip180) return edges;
  const out: NoPrintEdges = {};
  if (edges.right) out.left = edges.right;
  if (edges.left) out.right = edges.left;
  if (edges.bottom) out.top = edges.bottom;
  if (edges.top) out.bottom = edges.top;
  return out;
}

export function printArea(widthMm: number, heightMm: number, model: PrinterModel, flip180 = false, noPrintEdges?: NoPrintEdges): PrintArea {
  const head = headArea(widthMm, heightMm, model, flip180);
  if (!noPrintEdges) return head;
  // The parts that do not print belong to the roll. Turning the print by 180° moves them to the other side of the label on screen.
  const clear = shownNoPrintEdges(noPrintEdges, flip180)!;
  const left = Math.max(head.x, clear.left ?? 0);
  const top = Math.max(head.y, clear.top ?? 0);
  const right = Math.min(head.x + head.width, widthMm - (clear.right ?? 0));
  const bottom = Math.min(head.y + head.height, heightMm - (clear.bottom ?? 0));
  // Edges that leave nothing to print are ignored, so that a bad value cannot hide the whole label.
  if (right - left < 1 || bottom - top < 1) return head;
  const clipped = head.clipped || left > 0 || top > 0 || right < widthMm || bottom < heightMm;
  return { ...head, x: left, y: top, width: right - left, height: bottom - top, clipped };
}

function headArea(widthMm: number, heightMm: number, model: PrinterModel, flip180: boolean): PrintArea {
  const dpm = pixelsPerMm(model.dpi);
  const head = printheadDots(model);
  const headMm = head / dpm;
  const rotation = (((isRotated(model) ? model.printDirection : 0) + (flip180 ? 180 : 0)) % 360 + 360) % 360;
  const sideways = rotation === 90 || rotation === 270;
  const acrossDots = Math.round((sideways ? heightMm : widthMm) * dpm);
  if (acrossDots <= head) return { x: 0, y: 0, width: widthMm, height: heightMm, clipped: false, headMm, sideways };

  // The columns that fitToPrinthead keeps, in the turned image.
  const start = model.align === 'left' ? 0 : model.align === 'right' ? acrossDots - head : Math.floor((acrossDots - head) / 2);
  // Turning by 90 or 180 degrees reverses the order of the columns against the label.
  const reversed = rotation === 90 || rotation === 180;
  const offset = (reversed ? acrossDots - start - head : start) / dpm;
  return sideways
    ? { x: 0, y: offset, width: widthMm, height: headMm, clipped: true, headMm, sideways }
    : { x: offset, y: 0, width: headMm, height: heightMm, clipped: true, headMm, sideways };
}

/** True when a rectangle (millimetres) goes outside the printable area by more than `toleranceMm`. */
export function outsideArea(r: { x: number; y: number; width: number; height: number }, a: PrintArea, toleranceMm = 0.2): boolean {
  if (!a.clipped) return false;
  return r.x < a.x - toleranceMm || r.y < a.y - toleranceMm || r.x + r.width > a.x + a.width + toleranceMm || r.y + r.height > a.y + a.height + toleranceMm;
}
