import { api } from '../api';
import { createStore } from './store';
import { printer, activeModel } from './printer';
import { appStore, applyLabelSize, isTemplateBlank, toast, updateSettings } from './app';
import { noPrintEdges, editorSize, findLabelByBarcode, findNoPrintLabel, labelName, physicalSize, reportedLength, rollNoPrint, rollSizeOk, type RollNoPrint } from '../../printer/labels';
import type { NoPrintEdges } from '../../printer/printArea';
import { turnedModel, type PrinterModel } from '../../printer/models';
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
  labelType?: number;
  source: RollSource;
}

export interface RememberedRoll {
  barcode: string;
  widthMm: number;
  lengthMm: number;
  labelType?: number;
  updatedAt: number;
  /** Saved from the size that a printer reported. Only such an entry may be replaced by a printer. */
  fromPrinter?: boolean;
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
export async function rememberRoll(barcode: string, widthMm: number, lengthMm: number, labelType?: number, fromPrinter = false): Promise<void> {
  const entry: RememberedRoll = { barcode, widthMm, lengthMm, labelType, updatedAt: Date.now(), ...(fromPrinter ? { fromPrinter: true } : {}) };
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
  if (paper) {
    const lengthMm = reportedLength(paper.widthMm, paper.lengthMm, paper.gapMm, activeModel());
    return { ...base, widthMm: paper.widthMm, lengthMm, gapMm: paper.gapMm, tailMm: paper.tailMm || undefined, source: 'printer' };
  }
  const saved = base.barcode ? rollStore.get().remembered[base.barcode] : undefined;
  if (saved) return { ...base, widthMm: saved.widthMm, lengthMm: saved.lengthMm, labelType: saved.labelType ?? base.labelType, source: 'remembered' };
  const known = findLabelByBarcode(base.barcode);
  if (known) return { ...base, widthMm: known.widthMm, lengthMm: known.lengthMm, tailMm: known.tailMm, labelType: known.type, source: 'catalogue' };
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

/**
 * The model for the layout of the open label: the active printer model, turned
 * when the label has "Turn the design 90°".
 */
export function openLabelModel(): PrinterModel {
  return turnedModel(activeModel(), appStore.get().template.turned);
}

/** Editor size of a roll, for the active printer model or the model of a label (see openLabelModel). */
export function rollEditorSize(r: LoadedRoll, model: PrinterModel = activeModel()): { widthMm: number; heightMm: number } | undefined {
  if (!r.widthMm || !r.lengthMm) return undefined;
  return editorSize(r.widthMm, r.lengthMm, model);
}

export function rollLabel(r: LoadedRoll): string {
  if (!r.widthMm || !r.lengthMm) return t('state.roll.unknownSize');
  return labelName({ widthMm: r.widthMm, lengthMm: r.lengthMm, tailMm: r.tailMm, shape: r.tailMm ? 'cable' : undefined });
}

/** The edges of the loaded roll that do not print, on screen: saved by the user for its size, else from the roll list. */
export function rollNoPrintEdges(r: LoadedRoll | undefined, model: PrinterModel = activeModel()): NoPrintEdges | undefined {
  if (!r?.widthMm || !r.lengthMm) return undefined;
  return physicalNoPrintEdges(r.widthMm, r.lengthMm, model, r.barcode);
}

/** The key of a physical roll size in the saved parts that do not print. */
function noPrintKey(widthMm: number, lengthMm: number): string {
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return `${r2(widthMm)}x${r2(lengthMm)}`;
}

function physicalNoPrintEdges(widthMm: number, lengthMm: number, model: PrinterModel, barcode?: string): NoPrintEdges | undefined {
  const saved = appStore.get().settings.noPrintBySize?.[noPrintKey(widthMm, lengthMm)];
  if (saved) return noPrintEdges({ noPrintMm: saved }, model);
  const known = findNoPrintLabel(widthMm, lengthMm, barcode);
  return known ? noPrintEdges(known, model) : undefined;
}

/**
 * The edges that do not print for a label of this size on screen, as a new
 * label of that size gets them: saved by the user, else from the roll list.
 */
export function defaultNoPrintEdges(editorWidthMm: number, editorHeightMm: number, model: PrinterModel = activeModel()): NoPrintEdges | undefined {
  const p = physicalSize(editorWidthMm, editorHeightMm, model);
  const roll = rollStore.get().roll;
  const isRoll = roll?.widthMm !== undefined && Math.abs(roll.widthMm - p.widthMm) < 0.3 && Math.abs((roll.lengthMm ?? 0) - p.lengthMm) < 0.3;
  return physicalNoPrintEdges(p.widthMm, p.lengthMm, model, isRoll ? roll?.barcode : undefined);
}

/**
 * Saves the edges as the default for labels of this size. Edges that are the
 * same as the roll list gives remove the saved default.
 */
export function saveNoPrintForSize(editorWidthMm: number, editorHeightMm: number, edges: NoPrintEdges | undefined, model: PrinterModel = activeModel()): void {
  const p = physicalSize(editorWidthMm, editorHeightMm, model);
  const key = noPrintKey(p.widthMm, p.lengthMm);
  const parts = rollNoPrint(edges, model);
  const known = findNoPrintLabel(p.widthMm, p.lengthMm);
  const saved = { ...appStore.get().settings.noPrintBySize };
  if (sameParts(parts, known?.noPrintMm ?? {})) delete saved[key];
  else saved[key] = parts;
  updateSettings({ noPrintBySize: saved });
}

function sameParts(a: RollNoPrint, b: RollNoPrint): boolean {
  return (['headStart', 'headEnd', 'front', 'back'] as const).every((k) => (a[k] ?? 0) === (b[k] ?? 0));
}

/** True when two sets of edges are the same. */
export function sameNoPrintEdges(a: NoPrintEdges | undefined, b: NoPrintEdges | undefined): boolean {
  return (['top', 'right', 'bottom', 'left'] as const).every((k) => (a?.[k] ?? 0) === (b?.[k] ?? 0));
}

/** `changed`: false when the app gives a new, empty label the roll size by itself, so that the label still counts as unchanged. */
export function applyRollSize(r: LoadedRoll, changed = true): void {
  const model = openLabelModel();
  const size = rollEditorSize(r, model);
  if (!size) return;
  applyLabelSize(size.widthMm, size.heightMm, r.labelType, changed, rollNoPrintEdges(r, model));
  rollStore.set({ suggestion: undefined });
}

/**
 * A new roll with a known size was found. A blank label takes the roll size
 * at once. A label with content keeps its size and the design view offers
 * the roll size instead.
 */
function onRollDetected(r: LoadedRoll): void {
  // A printer that reports its size also remembers it for the barcode, for later use without that command.
  // It never replaces a size that the user saved, or an entry from before 1.15.3, which can be one.
  if (r.source === 'printer' && r.barcode && r.widthMm && r.lengthMm) {
    const saved = rollStore.get().remembered[r.barcode];
    const differs = !saved || saved.widthMm !== r.widthMm || saved.lengthMm !== r.lengthMm;
    if (differs && (!saved || saved.fromPrinter)) void rememberRoll(r.barcode, r.widthMm, r.lengthMm, r.labelType, true);
  }
  const size = rollEditorSize(r, openLabelModel());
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
