// Import data in Settings: checks every item of a data file with the same
// rules as files from outside the app, then writes the items through the
// store. The main process reads the file, checks its form and IDs, and finds
// the items that are already on this computer (see src/main/backup.ts).

import type { Backup, BackupCollection } from '../../main/backup';
import type { BackupFile } from '../../main/preload';
import { isPreview, validateTemplate } from '../editor/validate';
import type { LabelTemplate } from '../editor/template';
import { MODELS, PRINT_VARIANTS } from '../../printer/models';
import { cleanRollNoPrint, rollSizeOk, type RollNoPrint } from '../../printer/labels';
import { isLanguage } from '../../i18n/languages';
import type { Settings } from './app';

export interface ImportItem {
  collection: BackupCollection;
  id: string;
  value: unknown;
  /** An item with this ID is on this computer. */
  exists: boolean;
}

export interface ImportPlan {
  name: string;
  appVersion: string;
  createdAt: string;
  items: ImportItem[];
  /** Items that the checks left out. */
  invalid: number;
  labels: number;
  history: number;
  rolls: number;
  /** The file has app settings, AI assistant settings or update settings. */
  settings: boolean;
  /** The settings of this computer would change. */
  settingsExist: boolean;
  assistant?: Backup['assistant'];
  updates?: Backup['updates'];
}

const SETTINGS_ID = 'app';
const THEMES = new Set(['system', 'light', 'dark']);
const VARIANTS = new Set<string>(['auto', ...PRINT_VARIANTS.map((v) => v.value)]);
const MODEL_NAMES = new Set(MODELS.map((m) => m.name));

const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isNumberIn = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

/** The app settings that the file may set. Values of the wrong type or out of range are left out. */
export function cleanSettings(v: unknown): Partial<Settings> | undefined {
  if (!isObject(v)) return undefined;
  const out: Partial<Settings> = {};
  if (typeof v.theme === 'string' && THEMES.has(v.theme)) out.theme = v.theme as Settings['theme'];
  if (typeof v.modelName === 'string' && MODEL_NAMES.has(v.modelName)) out.modelName = v.modelName;
  if (typeof v.variant === 'string' && VARIANTS.has(v.variant)) out.variant = v.variant as Settings['variant'];
  if (isNumberIn(v.threshold, 40, 220)) out.threshold = Math.round(v.threshold);
  if (isNumberIn(v.gridMm, 0.05, 20)) out.gridMm = v.gridMm;
  for (const key of ['flip180', 'snap', 'autoLabelSize', 'printArea'] as const) if (typeof v[key] === 'boolean') out[key] = v[key];
  if (isObject(v.densityByModel)) {
    const density: Record<string, number> = Object.create(null) as Record<string, number>;
    for (const [model, value] of Object.entries(v.densityByModel).slice(0, 500)) {
      if (MODEL_NAMES.has(model) && isNumberIn(value, 1, 20) && Number.isInteger(value)) density[model] = value;
    }
    out.densityByModel = { ...density };
  }
  if (isLanguage(v.language)) out.language = v.language;
  if (isObject(v.noPrintBySize)) {
    const saved: Record<string, RollNoPrint> = Object.create(null) as Record<string, RollNoPrint>;
    for (const [key, value] of Object.entries(v.noPrintBySize).slice(0, 500)) {
      const parts = cleanRollNoPrint(value);
      if (/^\d{1,3}(\.\d{1,2})?x\d{1,3}(\.\d{1,2})?$/.test(key) && parts) saved[key] = parts;
    }
    out.noPrintBySize = { ...saved };
  }
  return out;
}

/** Settings that hold one value for each model or size. A value that is left out of one entry must not remove the others. */
const SETTING_MAPS = new Set(['densityByModel', 'noPrintBySize']);

/**
 * The values of the settings file that `cleanSettings` leaves out: values from
 * a newer version, or written by hand, that this version does not accept. The
 * app does not use them, but writes them back unchanged, so that a downgrade
 * or a hand edit does not lose a value that the user set.
 */
export function droppedSettings(raw: unknown, clean: Partial<Settings> | undefined): Record<string, unknown> {
  if (!isObject(raw)) return {};
  const kept = clean as Record<string, unknown> | undefined;
  const dropped: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    const used = kept?.[key];
    if (used === undefined) dropped[key] = value;
    else if (SETTING_MAPS.has(key) && isObject(value) && isObject(used)) {
      const entries = Object.entries(value).filter(([k]) => !Object.prototype.hasOwnProperty.call(used, k));
      if (entries.length) dropped[key] = Object.fromEntries(entries);
    }
  }
  return dropped;
}

/** The settings to write to the file: the values of the app, with the dropped values of the file kept. */
export function settingsToSave(settings: Settings, dropped: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...settings };
  for (const [key, value] of Object.entries(dropped)) {
    const current = out[key];
    out[key] = SETTING_MAPS.has(key) && isObject(value) && isObject(current) ? { ...value, ...current } : value;
  }
  return out;
}

/** A saved label with the ID of its store file. */
function cleanLabel(v: unknown, id: string): LabelTemplate {
  return { ...validateTemplate(v), id };
}

function cleanHistory(v: unknown, id: string): Record<string, unknown> {
  if (!isObject(v)) throw new Error('not an object');
  const template = validateTemplate(v.template);
  return {
    id,
    time: isNumberIn(v.time, 0, 8.64e15) ? v.time : Date.now(),
    name: typeof v.name === 'string' ? v.name.slice(0, 200) : template.name,
    labels: isNumberIn(v.labels, 0, 1e6) ? Math.round(v.labels) : 0,
    modelName: typeof v.modelName === 'string' ? v.modelName.slice(0, 50) : '',
    thumbnail: isPreview(v.thumbnail) ? v.thumbnail : undefined,
    template,
  };
}

/** The store ID of a roll barcode, as in state/roll.ts. */
const rollId = (barcode: string) => barcode.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 100);

function cleanRoll(v: unknown, id: string): Record<string, unknown> {
  if (!isObject(v) || typeof v.barcode !== 'string' || !v.barcode || v.barcode.length > 200 || rollId(v.barcode) !== id) throw new Error('not a roll');
  if (!rollSizeOk(v.widthMm, v.lengthMm)) throw new Error('roll size');
  const labelType = typeof v.labelType === 'number' && Number.isInteger(v.labelType) && v.labelType >= 0 && v.labelType <= 255 ? v.labelType : undefined;
  return { barcode: v.barcode, widthMm: v.widthMm, lengthMm: v.lengthMm, labelType, updatedAt: isNumberIn(v.updatedAt, 0, 8.64e15) ? v.updatedAt : Date.now(), ...(v.fromPrinter === true ? { fromPrinter: true } : {}) };
}

/**
 * Checks every item of a data file. Nothing is written here. Items that are
 * not valid are left out and counted.
 */
export function planImport(file: BackupFile): ImportPlan {
  const { backup } = file;
  const items: ImportItem[] = [];
  let invalid = file.skipped;
  const plan: ImportPlan = {
    name: file.name,
    appVersion: backup.appVersion,
    createdAt: backup.createdAt,
    items,
    invalid: 0,
    labels: 0,
    history: 0,
    rolls: 0,
    settings: false,
    settingsExist: false,
    assistant: backup.assistant,
    updates: backup.updates,
  };
  for (const [collection, list] of Object.entries(backup.collections) as [BackupCollection, Backup['collections'][BackupCollection]][]) {
    const existing = new Set(file.existing[collection] ?? []);
    for (const { id, value } of list) {
      let clean: unknown;
      try {
        if (collection === 'templates' || collection === 'labels') clean = cleanLabel(value, id);
        else if (collection === 'history') clean = cleanHistory(value, id);
        else if (collection === 'rolls') clean = cleanRoll(value, id);
        else if (collection === 'settings' && id === SETTINGS_ID) clean = cleanSettings(value);
      } catch {
        clean = undefined;
      }
      if (clean === undefined) {
        invalid++;
        continue;
      }
      items.push({ collection, id, value: clean, exists: existing.has(id) });
      if (collection === 'templates' || collection === 'labels') plan.labels++;
      else if (collection === 'history') plan.history++;
      else if (collection === 'rolls') plan.rolls++;
      else plan.settings = true;
    }
  }
  plan.invalid = invalid;
  if (backup.assistant || backup.updates) plan.settings = true;
  plan.settingsExist = items.some((i) => i.collection === 'settings' && i.exists) || Boolean(file.existing.settings?.length);
  return plan;
}

/**
 * The AI assistant settings that an import may change. A data file can come
 * from another person, so it can only make the app safer: turn access off and
 * turn print approval on. It never turns access on or approval off. The token
 * of a file is used only when the user selects it in the import dialog.
 */
export function safeAssistantPatch(fromFile: Backup['assistant'], current: { enabled: boolean; confirmPrint: boolean }): { enabled?: false; confirmPrint?: true } {
  const patch: { enabled?: false; confirmPrint?: true } = {};
  if (fromFile?.enabled === false && current.enabled) patch.enabled = false;
  if (fromFile?.confirmPrint === true && !current.confirmPrint) patch.confirmPrint = true;
  return patch;
}

/** True when the file has AI assistant settings that an import does not use: access on, or print approval off. */
export function assistantNotImported(fromFile: Backup['assistant']): boolean {
  return Boolean(fromFile && (fromFile.enabled || !fromFile.confirmPrint));
}

/**
 * True when the import would change the AI assistant or update settings of
 * this computer. Every computer has these settings, so the import asks before
 * it changes them, also when there is no app settings file yet.
 */
export function appSettingsDiffer(plan: ImportPlan, current: { enabled: boolean; confirmPrint: boolean; checkOnLaunch: boolean }): boolean {
  if (Object.keys(safeAssistantPatch(plan.assistant, current)).length) return true;
  return Boolean(plan.updates && plan.updates.checkOnLaunch !== current.checkOnLaunch);
}

/** The labels, history entries and roll sizes that are already on this computer. Settings count as one. */
export function existingCount(plan: ImportPlan): number {
  return plan.items.filter((i) => i.exists && i.collection !== 'settings').length + (plan.settingsExist ? 1 : 0);
}

/**
 * The items to write. With `replace` false, items that are on this computer
 * stay as they are, and so do the settings when this computer has settings.
 */
export function itemsToWrite(plan: ImportPlan, replace: boolean): { items: ImportItem[]; settings: boolean } {
  const settings = plan.settings && (replace || !plan.settingsExist);
  return { items: plan.items.filter((i) => (i.collection === 'settings' ? settings : replace || !i.exists)), settings };
}
