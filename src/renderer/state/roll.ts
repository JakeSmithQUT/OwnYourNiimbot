import { api } from '../api';
import { createStore } from './store';
import { printer, activeModel } from './printer';
import { appStore, applyLabelSize, isTemplateBlank, toast } from './app';
import { editorSize, findLabelByBarcode, labelName, rollSizeOk } from '../../printer/labels';
import { isRotated, type PrinterModel } from '../../printer/models';
import { printArea, type PrintArea } from '../../printer/printArea';
import { t } from '../i18n';

/** Where the size of the loaded roll comes from. */
export type RollSource = 'printer' | 'remembered' | 'catalogue' | 'unknown';

export interface LoadedRoll {
  barcode?: string;
  serial?: string;
  total?: number;
  used?: number;
  /** Across the print head. */
  widthMm?: number;
  /** Along the feed. */
  lengthMm?: number;
  gapMm?: number;
  tailMm?: number;
  printableArea?: { xMm: number; yMm: number; widthMm: number; lengthMm: number };
  printRotation?: 90 | 270;
  labelType?: number;
  source: RollSource;
}

export interface RememberedRoll {
  barcode: string;
  widthMm: number;
  lengthMm: number;
  labelType?: number;
  updatedAt: number;
}

interface RollState {
  roll?: LoadedRoll;
  remembered: Record<string, RememberedRoll>;
  /** A detected roll whose size differs from the open label, offered in the design view. */
  suggestion?: LoadedRoll;
}

/** A lookup object without a prototype, so a barcode such as "__proto__" is an ordinary key. */
function rollMap(from?: Record<string, RememberedRoll>): Record<string, RememberedRoll> {
  return Object.assign(Object.create(null) as Record<string, RememberedRoll>, from);
}

export const rollStore = createStore<RollState>({ remembered: rollMap() });

const storeId = (barcode: string) => barcode.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 100);

export async function loadRememberedRolls(): Promise<void> {
  const list = await api.store.list<RememberedRoll>('rolls');
  const remembered = rollMap();
  for (const r of list) {
    if (r && typeof r.barcode === 'string' && rollSizeOk(r.widthMm, r.lengthMm)) remembered[r.barcode] = r;
  }
  rollStore.set({ remembered });
  update();
}

/** Saves the size of a roll so that it is found the next time the roll is loaded. */
export async function rememberRoll(barcode: string, widthMm: number, lengthMm: number, labelType?: number): Promise<void> {
  const entry: RememberedRoll = { barcode, widthMm, lengthMm, labelType, updatedAt: Date.now() };
  await api.store.put('rolls', storeId(barcode), entry);
  const remembered = rollMap(rollStore.get().remembered);
  remembered[barcode] = entry;
  rollStore.set({ remembered });
  update();
}

export async function forgetRoll(barcode: string): Promise<void> {
  await api.store.delete('rolls', storeId(barcode));
  const remembered = rollMap(rollStore.get().remembered);
  delete remembered[barcode];
  rollStore.set({ remembered });
  update();
}

function resolve(): LoadedRoll | undefined {
  if (!printer.connected) return undefined;
  const rfid = printer.rfid?.present ? printer.rfid : undefined;
  const paper = printer.paper;
  if (!rfid && !paper) return undefined;
  const base: LoadedRoll = {
    barcode: rfid?.barcode || undefined,
    serial: rfid?.serial || undefined,
    total: rfid?.totalLabels,
    used: rfid?.usedLabels,
    labelType: paper?.labelType || rfid?.type,
    source: 'unknown',
  };
  // A barcode-specific catalogue entry describes special label geometry that
  // the printer's generic paper-size response cannot express (for example a
  // self-laminating label's opaque printable patch and clear tail).
  const known = findLabelByBarcode(base.barcode);
  if (known) return { ...base, widthMm: known.widthMm, lengthMm: known.lengthMm, tailMm: known.tailMm, printableArea: known.printableArea, printRotation: known.printRotation, labelType: known.type, source: 'catalogue' };
  if (paper) {
    return { ...base, widthMm: paper.widthMm, lengthMm: paper.lengthMm, gapMm: paper.gapMm, tailMm: paper.tailMm || undefined, source: 'printer' };
  }
  const saved = base.barcode ? rollStore.get().remembered[base.barcode] : undefined;
  if (saved) return { ...base, widthMm: saved.widthMm, lengthMm: saved.lengthMm, labelType: saved.labelType ?? base.labelType, source: 'remembered' };
  return base;
}

const sizeKey = (r?: LoadedRoll) => (r ? `${r.barcode ?? ''}|${r.serial ?? ''}|${r.widthMm ?? ''}x${r.lengthMm ?? ''}|${r.labelType ?? ''}` : '');

function update(): void {
  const prev = rollStore.get().roll;
  const next = resolve();
  if (sizeKey(prev) === sizeKey(next)) {
    if (prev && next && (prev.used !== next.used || prev.total !== next.total)) rollStore.set({ roll: next });
    return;
  }
  rollStore.set({ roll: next, suggestion: undefined });
  if (next?.widthMm && next.lengthMm) onRollDetected(next);
}

/** Editor size of a roll for the active printer model. */
export function rollEditorSize(r: LoadedRoll): { widthMm: number; heightMm: number } | undefined {
  if (!r.widthMm || !r.lengthMm) return undefined;
  return editorSize(r.widthMm, r.lengthMm, activeModel());
}

/**
 * Resolves the material geometry for an open label. A profile stored on the
 * label takes precedence over live RFID data: it represents an explicit
 * catalogue choice and must keep working while the printer is disconnected.
 */
function rollForLabel(profileBarcode?: string, loaded = rollStore.get().roll): LoadedRoll | undefined {
  const profile = findLabelByBarcode(profileBarcode);
  if (!profile) return loaded;
  return {
    barcode: profileBarcode,
    widthMm: profile.widthMm,
    lengthMm: profile.lengthMm,
    tailMm: profile.tailMm,
    printableArea: profile.printableArea,
    printRotation: profile.printRotation,
    labelType: profile.type,
    source: 'catalogue',
  };
}

/** Automatic clockwise print rotation for a matching special roll. */
export function rollPrintRotation(
  widthMm: number,
  heightMm: number,
  r: LoadedRoll | undefined = rollStore.get().roll,
  profileBarcode?: string,
): 0 | 90 | 270 {
  r = rollForLabel(profileBarcode, r);
  if (!r?.printRotation || !r.widthMm || !r.lengthMm) return 0;
  const size = editorSize(r.widthMm, r.lengthMm, activeModel());
  return Math.abs(size.widthMm - widthMm) <= 0.2 && Math.abs(size.heightMm - heightMm) <= 0.2 ? r.printRotation : 0;
}

/** Turns an editor-coordinate rectangle clockwise with the print image. */
export function rotateAreaForPrint(a: PrintArea, widthMm: number, heightMm: number, rotation: 0 | 90 | 270): PrintArea {
  if (rotation === 90) return { ...a, x: heightMm - a.y - a.height, y: a.x, width: a.height, height: a.width, sideways: !a.sideways };
  if (rotation === 270) return { ...a, x: a.y, y: widthMm - a.x - a.width, width: a.height, height: a.width, sideways: !a.sideways };
  return a;
}

/** Printable design area, constrained by both the print head and an optional material zone on the loaded roll. */
export function rollPrintArea(
  widthMm: number,
  heightMm: number,
  model: PrinterModel,
  flip180 = false,
  r: LoadedRoll | undefined = rollStore.get().roll,
  profileBarcode?: string,
): PrintArea {
  r = rollForLabel(profileBarcode, r);
  const head = printArea(widthMm, heightMm, model, flip180);
  const z = r?.printableArea;
  if (!z || !r?.widthMm || !r.lengthMm) return head;
  const size = editorSize(r.widthMm, r.lengthMm, model);
  if (Math.abs(size.widthMm - widthMm) > 0.2 || Math.abs(size.heightMm - heightMm) > 0.2) return head;

  const material = isRotated(model)
    ? { x: z.yMm, y: z.xMm, width: z.lengthMm, height: z.widthMm }
    : { x: z.xMm, y: z.yMm, width: z.widthMm, height: z.lengthMm };
  const x = Math.max(head.x, material.x);
  const y = Math.max(head.y, material.y);
  const right = Math.min(head.x + head.width, material.x + material.width);
  const bottom = Math.min(head.y + head.height, material.y + material.height);
  return {
    x,
    y,
    width: Math.max(0, right - x),
    height: Math.max(0, bottom - y),
    clipped: head.clipped || x > 0 || y > 0 || right < widthMm || bottom < heightMm,
    headMm: head.headMm,
    sideways: head.sideways,
  };
}

export function rollLabel(r: LoadedRoll): string {
  if (!r.widthMm || !r.lengthMm) return t('state.roll.unknownSize');
  return labelName({ widthMm: r.widthMm, lengthMm: r.lengthMm, tailMm: r.tailMm, shape: r.tailMm ? 'cable' : undefined });
}

/** `changed`: false when the app gives a new, empty label the roll size by itself, so that the label still counts as unchanged. */
export function applyRollSize(r: LoadedRoll, changed = true): void {
  const size = rollEditorSize(r);
  if (!size) return;
  applyLabelSize(size.widthMm, size.heightMm, r.labelType, changed);
  rollStore.set({ suggestion: undefined });
}

/**
 * A new roll with a known size was found. A blank label takes the roll size
 * at once. A label with content keeps its size and the design view offers
 * the roll size instead.
 */
function onRollDetected(r: LoadedRoll): void {
  // A printer that reports its size also remembers it for the barcode, for later use without that command.
  if (r.source === 'printer' && r.barcode && r.widthMm && r.lengthMm) {
    const saved = rollStore.get().remembered[r.barcode];
    if (!saved || saved.widthMm !== r.widthMm || saved.lengthMm !== r.lengthMm) void rememberRoll(r.barcode, r.widthMm, r.lengthMm, r.labelType);
  }
  const size = rollEditorSize(r);
  if (!size) return;
  const { template, settings, dirty } = appStore.get();
  const same = Math.abs(template.widthMm - size.widthMm) < 0.5 && Math.abs(template.heightMm - size.heightMm) < 0.5;
  if (same) return;
  if (settings.autoLabelSize && isTemplateBlank()) {
    // A new label that nobody changed stays unchanged, so that the next label that opens takes its tab.
    applyRollSize(r, Boolean(template.id) || dirty);
    toast(t('state.roll.sizeSet', { width: size.widthMm, height: size.heightMm }), 'success');
  } else {
    rollStore.set({ suggestion: r });
  }
}

let started = false;

/** Starts roll tracking. Call once at start-up. */
export function startRollTracking(): void {
  if (started) return;
  started = true;
  printer.subscribe(update);
  void loadRememberedRolls();
}
