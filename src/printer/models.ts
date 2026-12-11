import modelData from './models.json';
import type { MessageKey } from '../i18n/translate';

export type PrinterProtocol = 'niimbot' | 'zicox' | 'daozhen' | 'snbc' | 'unknown';

/**
 * The model name to keep in the settings after a printer connects, so that
 * the app designs for that printer after a restart until another printer
 * connects. Undefined when there is nothing to change: no model, a model that
 * this app cannot print to, or the model that the settings already have.
 */
export function modelToRemember(connected: { name: string; protocol: PrinterProtocol } | undefined, saved: string): string | undefined {
  if (!connected || connected.protocol !== 'niimbot' || connected.name === saved) return undefined;
  return connected.name;
}

export interface PrinterModel {
  name: string;
  ids: number[];
  series: string;
  protocol: PrinterProtocol;
  dpi: number;
  /** Rotation in degrees that the official app applies to the label image. */
  printDirection: number;
  align: 'left' | 'center' | 'right';
  printWidthMm: { min: number | null; max: number | null };
  maxLabelMm: { width: number | null; length: number | null };
  density: { min: number; max: number; default: number };
  paperTypes: number[];
  defaultLabelMm: { width: number; height: number };
  rfid: boolean;
  wifi: boolean;
  cutter: string | null;
  calibration: boolean;
}

/**
 * Print command sequences. Printer firmware families expect different packets
 * at the start of a job and for the page size.
 *
 * - legacy: PrintStart(1 byte), SetPageSize(rows, cols), PrintQuantity
 * - d110:   as legacy, with PrintClear before each page
 * - b21s:   PrintStart(2 bytes with the page count), SetPageSize(rows, cols, 1),
 *           one page for each copy, and Print end only after the print status
 *           stops changing
 * - modern: PrintStart(7 bytes with total count), SetPageSize(rows, cols, copies)
 */
export type PrintVariant = 'legacy' | 'd110' | 'b21s' | 'modern';

/**
 * `label` and `hint` are English, for scripts/printer-table.mjs. The windows
 * show t(labelKey) and t(hintKey). This file does not import the text lookup,
 * so that the script can load it in Node.
 */
export const PRINT_VARIANTS: { value: PrintVariant; label: string; hint: string; labelKey: MessageKey; hintKey: MessageKey }[] = [
  {
    value: 'legacy',
    label: 'Legacy (D11, B21, B3S)',
    hint: 'Older D11, B21 and B3S firmware',
    labelKey: 'device.variant.legacy',
    hintKey: 'device.variant.legacyHint',
  },
  { value: 'd110', label: 'D110 family', hint: 'D110, B18 and similar', labelKey: 'device.variant.d110', hintKey: 'device.variant.d110Hint' },
  {
    value: 'b21s',
    label: 'B21S (one label for each page)',
    hint: 'B21S firmware 102.x, which feeds an extra gap without the page count',
    labelKey: 'device.variant.b21s',
    hintKey: 'device.variant.b21sHint',
  },
  {
    value: 'modern',
    label: 'Modern (B1 and newer)',
    hint: 'B1, B2, B31, B32, K3, M2, M3, P1 and newer models',
    labelKey: 'device.variant.modern',
    hintKey: 'device.variant.modernHint',
  },
];

export const MODELS: PrinterModel[] = modelData as PrinterModel[];

const LEGACY = new Set([
  'D11', 'D11S', 'Hi-NB-D11', 'Fust', 'D41', 'D61', 'Dxx',
  'B21', 'B21-L2B', 'B21-C2B',
  'B3S', 'JCB3S', 'A8', 'S6',
  'D101', 'Betty', 'H1', 'B16',
]);
// The H1S (model ID 4352) uses the modern sequence. With the D110 sequence it
// ignores the copy count, and the first job after a connection does not print.
const D110 = new Set([
  'D110', 'Hi-D110', 'B21S-C2B', 'D11 H', 'D11 Pro',
  'B18', 'B18S', 'N1', 'B203', 'A20', 'A203',
]);

/** The B21S feeds an extra label with the D110 sequence. See docs/protocol.md. */
const B21S = new Set(['B21S']);

/** Newer models with low model IDs that still use the modern sequence. */
const MODERN = new Set([
  'B32', 'B32R', 'Z401', 'A63', 'T8S',
  'B3S P', 'B3S A', 'A8 P', 'S6 P',
  'B21 Pro', 'D110 M', 'P1', 'P1S', 'P18',
]);

export function findModelById(id: number): PrinterModel | undefined {
  return MODELS.find((m) => m.ids.includes(id));
}

export function findModelByName(name: string): PrinterModel | undefined {
  const n = name.trim().toLowerCase();
  return MODELS.find((m) => m.name.toLowerCase() === n);
}

/** Guess the model from a Bluetooth name such as "D110-H123456789" or "B1-G1234". */
export function guessModelFromDeviceName(deviceName: string): PrinterModel | undefined {
  const prefix = deviceName.split(/[-_\s]/)[0]?.toUpperCase();
  if (!prefix) return undefined;
  return (
    MODELS.find((m) => m.name.toUpperCase() === prefix) ??
    MODELS.find((m) => m.name.replace(/\s/g, '').toUpperCase() === prefix) ??
    // Names such as "M2_H-…" keep the space of the model name "M2 H" as an underscore.
    nameWithSuffix(deviceName)
  );
}

/** The first two parts of the device name together must be the name of exactly one model. */
function nameWithSuffix(deviceName: string): PrinterModel | undefined {
  const [first, second] = deviceName.split(/[-_\s]/);
  if (!first || !second || first.length < 2) return undefined;
  const joined = (first + second).toUpperCase();
  const matches = MODELS.filter((m) => m.name.replace(/\s/g, '').toUpperCase() === joined);
  return matches.length === 1 ? matches[0] : undefined;
}

export function defaultVariant(model: PrinterModel | undefined): PrintVariant {
  if (!model) return 'modern';
  if (LEGACY.has(model.name)) return 'legacy';
  if (B21S.has(model.name)) return 'b21s';
  if (D110.has(model.name)) return 'd110';
  if (MODERN.has(model.name)) return 'modern';
  const id = model.ids[0] ?? 0;
  return id >= 0x1000 || id === 0 ? 'modern' : 'd110';
}

/** Dots per millimetre. A "203 dpi" head is 8 dots/mm (203.2 dpi). */
export function pixelsPerMm(dpi: number): number {
  return dpi === 203 ? 8 : dpi / 25.4;
}

/** Width of the print head in dots. */
export function printheadDots(model: PrinterModel): number {
  const mm = model.printWidthMm.max ?? model.maxLabelMm.width ?? 48;
  return Math.round(mm * pixelsPerMm(model.dpi));
}

export function isSupportedProtocol(model: PrinterModel | undefined): boolean {
  return !model || model.protocol === 'niimbot';
}

/** True when the label is fed sideways, so the image must be turned before printing. */
export function isRotated(model: PrinterModel): boolean {
  return model.printDirection === 90 || model.printDirection === 270;
}

/** The clockwise turn of the screen image before it goes to the print head: 0, 90, 180 or 270. */
export function printRotation(model: PrinterModel): 0 | 90 | 180 | 270 {
  const d = ((model.printDirection % 360) + 360) % 360;
  return d === 90 || d === 180 || d === 270 ? d : 0;
}

const turnedModels = new WeakMap<PrinterModel, PrinterModel>();

/**
 * The model for a label that is designed turned by 90° ("Turn the design 90°").
 * The screen image turns 90° more before it prints, which is the same as a
 * printer that feeds the label 90° further round. So the sizes, the print area,
 * the edges that do not print and the print image all follow from the print
 * direction, with no other code. Only the print direction changes: use the
 * model itself for everything that is not about the layout.
 */
export function turnedModel(model: PrinterModel, turned: boolean | undefined): PrinterModel {
  if (!turned) return model;
  let m = turnedModels.get(model);
  if (!m) {
    m = { ...model, printDirection: (printRotation(model) + 90) % 360 };
    turnedModels.set(model, m);
  }
  return m;
}

/** Bluetooth name prefixes of known models, longest first. */
export const KNOWN_NAME_PREFIXES = [...new Set(MODELS.map((m) => m.name.replace(/\s/g, '').toUpperCase()))]
  .sort((a, b) => b.length - a.length);

export function looksLikeNiimbot(deviceName: string | undefined): boolean {
  if (!deviceName) return false;
  const upper = deviceName.toUpperCase();
  return KNOWN_NAME_PREFIXES.some((p) => upper.startsWith(p)) || upper.includes('NIIMBOT');
}
