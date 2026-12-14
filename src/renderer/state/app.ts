import { api, newId } from '../api';
import { createStore } from './store';
import { savesAsNewLabel } from './saveRules';
import { cleanSettings, droppedSettings, settingsToSave } from './dataTransfer';
import { clampLabelSize } from './newLabel';
import { emptyTemplate, type Dataset, type LabelTemplate } from '../editor/template';
import { editor } from '../editor/EditorController';
import { validateTemplate } from '../editor/validate';
import { renderLabel } from '../editor/render';
import type { TabCommand } from '../editor/shortcuts';
import {
  copyName,
  INACTIVE_HISTORY,
  isUntouchedBlank,
  MAX_CLOSED_TABS,
  MAX_TABS,
  nextActiveAfterClose,
  moveItem,
  tabForLabelId,
  trimHistory,
  type LabelTab,
  type TabEditorState,
} from './tabs';
import type { PrintVariant } from '../../printer/models';
import type { NoPrintEdges } from '../../printer/printArea';
import type { RollNoPrint } from '../../printer/labels';
import { logEvent, recordEvent } from './diagnostics';
import type { LanguageCode } from '../../i18n/languages';
import { setLanguage, t, tn } from '../i18n';

export type View = 'design' | 'library' | 'templates' | 'data' | 'printer' | 'history' | 'settings';

export interface Settings {
  theme: 'system' | 'light' | 'dark';
  modelName: string;
  variant: 'auto' | PrintVariant;
  flip180: boolean;
  threshold: number;
  gridMm: number;
  snap: boolean;
  densityByModel: Record<string, number>;
  /** Give a blank label the size of the roll that is loaded in the printer. */
  autoLabelSize: boolean;
  /** Shade the parts of the label that the print head cannot reach. */
  printArea: boolean;
  /**
   * The language that the user chose. Until the user chooses one, the app uses
   * the language of the system if it has it, else English.
   */
  language?: LanguageCode;
  /**
   * Parts that do not print, saved by the user for a roll size (labelKey of
   * the physical size, without the type). They replace the parts from the roll
   * list. An empty object means none.
   */
  noPrintBySize?: Record<string, RollNoPrint>;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  modelName: 'B1',
  variant: 'auto',
  flip180: false,
  threshold: 127,
  gridMm: 0.5,
  snap: true,
  densityByModel: {},
  autoLabelSize: true,
  printArea: true,
};

export interface AppState {
  view: View;
  /**
   * The label of the active tab. `template`, `dirty`, `savedName` and
   * `dataset` are the live copy of the active tab; its entry in `tabs` gets
   * them when another tab becomes active. While the design view is open, the
   * editor has the newest content (see captureTemplate).
   */
  template: LabelTemplate;
  dirty: boolean;
  /** The name of the open label when it was opened or saved. Save with another name makes a new saved label. */
  savedName?: string;
  dataset?: Dataset;
  /** The open labels, in the order of the tab strip. */
  tabs: LabelTab[];
  activeTab: string;
  /** Tabs that close after the user answers "Save the changes?". */
  closing?: string[];
  settings: Settings;
  printOpen: boolean;
  connectOpen: boolean;
  /** The New label dialog is open. */
  newLabel?: 'size';
  toast?: { text: string; kind: 'info' | 'error' | 'success'; id: number };
}

const firstTab: LabelTab = { key: newId(), template: emptyTemplate(), dirty: false, placeholder: true };

export const appStore = createStore<AppState>({
  view: 'design',
  template: firstTab.template,
  dirty: false,
  tabs: [firstTab],
  activeTab: firstTab.key,
  settings: DEFAULT_SETTINGS,
  printOpen: false,
  connectOpen: false,
});

export function toast(text: string, kind: 'info' | 'error' | 'success' = 'info'): void {
  if (kind === 'error') recordEvent('message', text);
  const id = Date.now();
  appStore.set({ toast: { text, kind, id } });
  setTimeout(() => {
    if (appStore.get().toast?.id === id) appStore.set({ toast: undefined });
  }, kind === 'error' ? 6000 : 3000);
}

/** Values of the settings file that this version does not use. See droppedSettings. */
let droppedFromFile: Record<string, unknown> = {};

export async function loadSettings(): Promise<void> {
  const saved = await api.store.get<Partial<Settings>>('settings', 'app');
  // The file can hold values that an older version wrote, so it is checked with the same
  // rules as an import: a value that this version does not know falls back to the default,
  // instead of changing what the print job sends to the printer.
  const clean = cleanSettings(saved);
  // Those values stay in the file until the user changes that setting.
  droppedFromFile = droppedSettings(saved, clean);
  const settings = { ...DEFAULT_SETTINGS, ...clean };
  appStore.set({ settings });
  editor.snapToGrid = settings.snap;
  editor.gridMm = settings.gridMm;
}

export function updateSettings(patch: Partial<Settings>): void {
  logEvent('info', `Settings: ${Object.entries(patch).map(([k, v]) => `${k}=${v !== null && typeof v === 'object' ? '(changed)' : String(v)}`).join(', ')}`);
  const settings = { ...appStore.get().settings, ...patch };
  // A setting that the user changes replaces the value from the file. The maps keep their other entries.
  for (const key of Object.keys(patch)) if (key !== 'densityByModel' && key !== 'noPrintBySize') delete droppedFromFile[key];
  appStore.set({ settings });
  editor.snapToGrid = settings.snap;
  editor.gridMm = settings.gridMm;
  void api.store.put('settings', 'app', settingsToSave(settings, droppedFromFile));
}

/**
 * New labels that still have the default name of one language get the
 * default name of the language that is now active.
 */
export function renameUntitled(oldName: string): void {
  const name = t('labels.untitled');
  if (name === oldName) return;
  const rename = (label: LabelTemplate) => (!label.id && label.name === oldName ? { ...label, name } : label);
  const { template, tabs } = appStore.get();
  appStore.set({ template: rename(template), tabs: tabs.map((tab) => ({ ...tab, template: rename(tab.template) })) });
}

/** Changes the language of the app and keeps it for the next start. */
export async function chooseLanguage(language: LanguageCode): Promise<void> {
  const untitled = t('labels.untitled');
  await setLanguage(language);
  renameUntitled(untitled);
  updateSettings({ language });
  await api.app.setLanguage(language).catch(() => undefined);
}

export function markDirty(): void {
  if (!appStore.get().dirty) appStore.set({ dirty: true });
}

// ---------- the editor and the active tab ----------

/**
 * The key of the tab whose content the editor canvas shows. Undefined while
 * a label loads into the editor and while the design view is closed, so that
 * nothing reads a canvas that shows another tab or half a label.
 */
let editorShows: string | undefined;
/** Labels load into the editor one after the other. */
let editorQueue: Promise<void> = Promise.resolve();
/** The scroll area of the design view, for the scroll position of each tab. */
let stageEl: HTMLElement | undefined;

/** True when the editor shows the content of the active tab. */
function editorIsLive(): boolean {
  return Boolean(editor.canvas) && editorShows === appStore.get().activeTab;
}

/** The design view gives its scroll area while it is open. */
export function registerStage(el: HTMLElement): () => void {
  stageEl = el;
  return () => {
    if (stageEl === el) stageEl = undefined;
  };
}

/**
 * The design view opened: loads the active tab into the new editor canvas.
 * A tab that was open before gets its undo steps, zoom and scroll back; a tab
 * that shows for the first time fits the window.
 */
export function editorAttached(): Promise<void> {
  return loadActiveIntoEditor();
}

/** The design view closes: the active tab keeps the content, undo steps and view of the editor. */
export function editorDetaching(): void {
  if (editorIsLive()) leaveActiveTab(false);
  editorShows = undefined;
}

function loadActiveIntoEditor(): Promise<void> {
  editorShows = undefined;
  const task = editorQueue.then(async () => {
    if (!editor.canvas) return;
    const { activeTab, tabs, template } = appStore.get();
    const state = tabs.find((tab) => tab.key === activeTab)?.editor;
    try {
      await editor.load(template.canvas, template.widthMm, template.heightMm, state);
    } catch (err) {
      console.error(`The label did not load: ${String(err)}`);
    }
    // Another tab became active while this label loaded. The next task in the queue loads that tab.
    if (!editor.canvas || appStore.get().activeTab !== activeTab) return;
    // The size can change while the label loads, for example to the roll in the printer.
    const now = appStore.get().template;
    if (now.widthMm !== editor.widthMm || now.heightMm !== editor.heightMm) editor.setLabelSize(now.widthMm, now.heightMm);
    editorShows = activeTab;
    showView(state);
  });
  editorQueue = task.catch(() => undefined);
  return task;
}

/** Puts back the scroll position of a tab, or fits a tab that shows for the first time. */
function showView(state: TabEditorState | undefined): void {
  if (!state) {
    window.dispatchEvent(new Event('oyn-fit'));
    return;
  }
  const scroll = state.scroll;
  if (!scroll) return;
  // After React has drawn the canvas at the zoom of the tab.
  requestAnimationFrame(() => {
    if (!stageEl) return;
    stageEl.scrollLeft = scroll.left;
    stageEl.scrollTop = scroll.top;
  });
}

/** The active tab's label, with the newest content of the editor. */
function liveTemplate(): LabelTemplate {
  const { template } = appStore.get();
  if (!editorIsLive()) return template;
  return { ...template, widthMm: editor.widthMm, heightMm: editor.heightMm, canvas: editor.toJSON() };
}

/** The tabs with the live copy of the active tab. `withContent` also reads the editor canvas. */
export function currentTabs(withContent = false): LabelTab[] {
  const s = appStore.get();
  const template = withContent ? liveTemplate() : s.template;
  return s.tabs.map((tab) => (tab.key === s.activeTab ? { ...tab, template, dirty: s.dirty, savedName: s.savedName, dataset: s.dataset } : tab));
}

/** One tab with its newest content. */
export function tabContent(key: string): LabelTab | undefined {
  return currentTabs(true).find((tab) => tab.key === key);
}

/**
 * Stores the live copy and the editor state of the active tab in its entry,
 * before another tab becomes active or the design view closes. Ends text
 * editing and runs a waiting undo step first, so that nothing is lost.
 */
function leaveActiveTab(trim = true): void {
  let state: TabEditorState | undefined;
  const live = editorIsLive();
  if (live) {
    const exported = editor.exportTabState();
    state = { ...exported, scroll: stageEl ? { left: stageEl.scrollLeft, top: stageEl.scrollTop } : undefined };
    if (trim) state = trimHistory(state, INACTIVE_HISTORY);
  }
  const s = appStore.get();
  const template = liveTemplate();
  const tabs = s.tabs.map((tab) =>
    tab.key === s.activeTab ? { ...tab, template, dirty: s.dirty, savedName: s.savedName, dataset: s.dataset, editor: live ? state : tab.editor } : tab,
  );
  appStore.set({ tabs, template });
}

/** Makes a tab active. Its entry in `tabs` must already have its newest content. */
function setActive(key: string, extra: Partial<AppState> = {}): void {
  const tab = appStore.get().tabs.find((item) => item.key === key);
  if (!tab) return;
  appStore.set({ activeTab: key, template: tab.template, dirty: tab.dirty, savedName: tab.savedName, dataset: tab.dataset, ...extra });
  // While the design view is closed, it loads the tab when it opens.
  if (editor.canvas) void loadActiveIntoEditor();
  else editorShows = undefined;
}

/** Shows a tab in the design view. */
export function activateTab(key: string): void {
  const s = appStore.get();
  if (!s.tabs.some((tab) => tab.key === key)) return;
  if (key === s.activeTab) {
    if (s.view !== 'design') appStore.set({ view: 'design' });
    return;
  }
  leaveActiveTab();
  setActive(key, { view: 'design' });
}

/** Changes the order of the tabs (drag and drop). */
export function moveTab(from: number, to: number): void {
  appStore.set({ tabs: moveItem(appStore.get().tabs, from, to) });
}

/** Copies the editor content into the template object. */
export function captureTemplate(): LabelTemplate {
  const { template, dataset } = appStore.get();
  const live = editorIsLive();
  return {
    ...liveTemplate(),
    dataset: dataset && dataset.rows.length <= 5000 ? dataset : undefined,
    updatedAt: Date.now(),
    thumbnail: live ? editor.thumbnail() : template.thumbnail,
  };
}

/** A small picture of a label for the Labels and History pages, made without the editor. */
export async function labelThumbnail(label: Pick<LabelTemplate, 'canvas' | 'widthMm' | 'heightMm'>): Promise<string | undefined> {
  try {
    const canvas = await renderLabel(label, 320 / Math.max(label.widthMm, label.heightMm));
    return canvas.toDataURL('image/png');
  } catch {
    return undefined;
  }
}

// ---------- open, new and close ----------

/** True when the active tab is the app's own blank tab and nobody changed it, so that a label that opens can take its place. */
function activeIsUntouchedBlank(): boolean {
  const s = appStore.get();
  const active = currentTabs().find((tab) => tab.key === s.activeTab);
  return Boolean(active && isUntouchedBlank(active, isTemplateBlank() ? 0 : 1));
}

/**
 * Puts a tab right of the active tab (or of `after`) and shows it. A label
 * that opens takes the place of the app's own blank tab while nobody changed
 * it; `replace: false` (New label, Duplicate) always adds a tab. Returns false
 * when all tabs are in use.
 */
function addTab(tab: LabelTab, opts: { after?: string; replace?: boolean } = {}): boolean {
  const { after } = opts;
  const replace = opts.replace !== false && after === undefined && activeIsUntouchedBlank();
  if (!replace && appStore.get().tabs.length >= MAX_TABS) {
    toast(t('tabs.limit', { max: MAX_TABS }), 'error');
    return false;
  }
  leaveActiveTab();
  const { tabs, activeTab } = appStore.get();
  let next: LabelTab[];
  if (replace) next = tabs.map((item) => (item.key === activeTab ? tab : item));
  else {
    const at = tabs.findIndex((item) => item.key === (after ?? activeTab));
    next = at < 0 ? [...tabs, tab] : [...tabs.slice(0, at + 1), tab, ...tabs.slice(at + 1)];
  }
  appStore.set({ tabs: next });
  setActive(tab.key, { view: 'design' });
  return true;
}

/**
 * Opens a label in a tab of the design view. Labels from files or the data
 * folder are checked first. A saved label that is already open shows its tab.
 */
export async function openInTab(label: LabelTemplate): Promise<boolean> {
  let safe: LabelTemplate;
  try {
    safe = validateTemplate(label);
  } catch (err) {
    toast(t('state.cannotOpen', { error: (err as Error).message }), 'error');
    return false;
  }
  const open = tabForLabelId(currentTabs(), safe.id);
  if (open) {
    activateTab(open.key);
    return true;
  }
  return addTab({ key: newId(), template: safe, dirty: false, savedName: safe.id ? safe.name : undefined, dataset: safe.dataset ?? appStore.get().dataset });
}

/** True when a saved label is open in a tab. */
export function isLabelOpen(id: string): boolean {
  return Boolean(tabForLabelId(currentTabs(), id));
}

/** A new, empty label in a new tab, from the New label dialog. */
export async function newTemplate(widthMm: number, heightMm: number, labelType?: number, cornerRadiusMm?: number, name?: string, noPrintMm?: NoPrintEdges, turned?: boolean): Promise<void> {
  const size = clampLabelSize(widthMm, heightMm);
  const label = emptyTemplate(size.widthMm, size.heightMm, labelType);
  if (noPrintMm) label.noPrintMm = noPrintMm;
  if (turned) label.turned = true;
  if (cornerRadiusMm !== undefined) label.cornerRadiusMm = cornerRadiusMm;
  if (name?.trim()) label.name = name.trim().slice(0, 200);
  // A new label always gets its own tab, also next to the app's own blank tab.
  addTab({ key: newId(), template: label, dirty: false, dataset: appStore.get().dataset }, { replace: false });
}

/**
 * Starts a new label from the New label button, Ctrl+N, the + of the tab strip
 * or the File menu: asks for the size and type. Does nothing while a dialog is open.
 */
export function requestNewLabel(): void {
  const { newLabel, printOpen, connectOpen, closing } = appStore.get();
  if (newLabel || printOpen || connectOpen || closing) return;
  appStore.set({ newLabel: 'size' });
}

/** The saved label was deleted: its open tab becomes a label that is not saved. */
export function forgetSavedLabel(id: string): void {
  if (!id) return;
  const { template, tabs } = appStore.get();
  appStore.set({
    template: template.id === id ? { ...template, id: '' } : template,
    tabs: tabs.map((tab) => (tab.template.id === id ? { ...tab, template: { ...tab.template, id: '' } } : tab)),
  });
}

/** Closed tabs, newest last, for Reopen closed tab. */
const closedTabs: { tab: LabelTab; index: number }[] = [];

/** A new, empty label with the size and type of a label. */
function blankTab(like: LabelTemplate): LabelTab {
  const label = emptyTemplate(like.widthMm, like.heightMm, like.labelType);
  label.cornerRadiusMm = like.cornerRadiusMm;
  return { key: newId(), template: label, dirty: false, placeholder: true };
}

/**
 * Closes tabs. Tabs with changes that are not saved ask first (CloseTabsDialog).
 * The changes of the active tab that wait for the undo history count too.
 */
export function requestCloseTabs(keys: string[]): void {
  const s0 = appStore.get();
  if (!keys.length || s0.closing) return;
  if (keys.includes(s0.activeTab) && editorIsLive()) editor.flushPendingHistory();
  const unsaved = currentTabs().filter((tab) => keys.includes(tab.key) && tab.dirty);
  if (unsaved.length) appStore.set({ closing: keys });
  else closeTabsNow(keys);
}

/** Closes tabs without asking. The last tab that closes leaves a new, empty label. */
export function closeTabsNow(keys: string[]): void {
  const s0 = appStore.get();
  const closing = new Set(keys.filter((key) => s0.tabs.some((tab) => tab.key === key)));
  if (!closing.size) {
    appStore.set({ closing: undefined });
    return;
  }
  if (closing.has(s0.activeTab)) leaveActiveTab(false);
  const s = appStore.get();
  s.tabs.forEach((tab, index) => {
    if (!closing.has(tab.key) || isUntouchedBlank(tab, tab.template.canvas.objects?.length ?? 0)) return;
    closedTabs.push({ tab: { ...tab, editor: tab.editor && trimHistory(tab.editor, INACTIVE_HISTORY) }, index });
    if (closedTabs.length > MAX_CLOSED_TABS) closedTabs.shift();
  });
  const next = nextActiveAfterClose(
    s.tabs.map((tab) => tab.key),
    closing,
    s.activeTab,
  );
  if (!next) {
    const blank = blankTab(s.template);
    appStore.set({ tabs: [blank], closing: undefined });
    setActive(blank.key);
    return;
  }
  appStore.set({ tabs: s.tabs.filter((tab) => !closing.has(tab.key)), closing: undefined });
  if (next !== s.activeTab) setActive(next);
}

/** Opens the tab that closed last again, with its changes and undo steps. */
export function reopenClosedTab(): void {
  const entry = closedTabs.pop();
  if (!entry) return;
  const open = tabForLabelId(currentTabs(), entry.tab.template.id);
  if (open && !entry.tab.dirty) {
    activateTab(open.key);
    return;
  }
  // The saved label is open in another tab: the closed tab comes back as a label that is not saved.
  const tab = open ? { ...entry.tab, template: { ...entry.tab.template, id: '' }, savedName: undefined } : entry.tab;
  const replace = activeIsUntouchedBlank();
  if (!replace && appStore.get().tabs.length >= MAX_TABS) {
    closedTabs.push(entry);
    toast(t('tabs.limit', { max: MAX_TABS }), 'error');
    return;
  }
  leaveActiveTab();
  const { tabs, activeTab } = appStore.get();
  const rest = replace ? tabs.filter((item) => item.key !== activeTab) : tabs;
  const at = Math.min(entry.index, rest.length);
  appStore.set({ tabs: [...rest.slice(0, at), tab, ...rest.slice(at)] });
  setActive(tab.key, { view: 'design' });
}

/** The name of a copy in the language of the app: "Shelf - Copy", "Shelf - Copy (2)". */
export function copyNameFormat(name: string, n?: number): string {
  return n === undefined ? t('labels.copyName', { name }) : t('labels.copyNameNumbered', { name, n });
}

/** Names of saved labels and open tabs, so that a copy gets a name that nobody uses. */
export async function takenNames(): Promise<string[]> {
  const saved = await api.store.list<LabelTemplate>('templates').catch(() => [] as LabelTemplate[]);
  return [...saved.map((label) => label?.name).filter((name): name is string => typeof name === 'string'), ...currentTabs().map((tab) => tab.template.name)];
}

/**
 * The name for a new label: "Untitled label", or "Untitled label (2)" and so
 * on when a saved label or an open tab has that name.
 */
export async function nextUntitledName(): Promise<string> {
  return copyName(t('labels.untitled'), await takenNames(), (name, n) => (n === undefined ? name : `${name} (${n})`));
}

/** Opens a copy of a tab, with its changes, in a new tab right of it: "Shelf - Copy". */
export async function duplicateTab(key: string): Promise<void> {
  const source = tabContent(key);
  if (!source) return;
  if (appStore.get().tabs.length >= MAX_TABS) {
    toast(t('tabs.limit', { max: MAX_TABS }), 'error');
    return;
  }
  const name = copyName(source.template.name, await takenNames(), copyNameFormat);
  const now = Date.now();
  addTab(
    { key: newId(), template: { ...source.template, id: '', name, createdAt: now, updatedAt: now }, dirty: true, dataset: source.dataset },
    { after: appStore.get().tabs.some((tab) => tab.key === key) ? key : undefined, replace: false },
  );
}

// ---------- save ----------

/**
 * Saves the label of the active tab. A label with a new name is saved as a
 * new label, and the label that was opened stays as it was.
 */
export async function saveTemplate(opts: { quiet?: boolean } = {}): Promise<LabelTemplate> {
  const label = captureTemplate();
  const asNew = savesAsNewLabel(label.id, label.name, appStore.get().savedName);
  if (asNew) {
    label.id = newId();
    label.createdAt = label.updatedAt;
  }
  if (!label.id) label.id = newId();
  await api.store.put('templates', label.id, label);
  appStore.set({ template: label, dirty: false, savedName: label.name });
  if (!opts.quiet) toast(t(asNew ? 'state.savedAsNew' : 'state.saved', { name: label.name }), 'success');
  return label;
}

/** Saves the label of any tab. */
export async function saveTab(key: string, opts: { quiet?: boolean } = {}): Promise<LabelTemplate | undefined> {
  if (key === appStore.get().activeTab) return saveTemplate(opts);
  const tab = appStore.get().tabs.find((item) => item.key === key);
  if (!tab) return undefined;
  const label: LabelTemplate = {
    ...tab.template,
    dataset: tab.dataset && tab.dataset.rows.length <= 5000 ? tab.dataset : undefined,
    updatedAt: Date.now(),
  };
  label.thumbnail = (await labelThumbnail(label)) ?? label.thumbnail;
  const asNew = savesAsNewLabel(label.id, label.name, tab.savedName);
  if (asNew) {
    label.id = newId();
    label.createdAt = label.updatedAt;
  }
  if (!label.id) label.id = newId();
  await api.store.put('templates', label.id, label);
  const s = appStore.get();
  if (s.activeTab === key) {
    // The tab became active while it was saved.
    appStore.set({ template: { ...s.template, id: label.id, createdAt: label.createdAt, thumbnail: label.thumbnail }, dirty: false, savedName: label.name });
  } else {
    appStore.set({ tabs: s.tabs.map((item) => (item.key === key ? { ...item, template: label, dirty: false, savedName: label.name } : item)) });
  }
  if (!opts.quiet) toast(t(asNew ? 'state.savedAsNew' : 'state.saved', { name: label.name }), 'success');
  return label;
}

/** Saves tabs one after the other. Returns false when a save failed; the error shows. */
export async function saveTabs(keys: string[]): Promise<boolean> {
  let saved = 0;
  for (const key of keys) {
    try {
      if (await saveTab(key, { quiet: keys.length > 1 })) saved++;
    } catch (err) {
      toast(t('tabs.saveFailed', { error: (err as Error).message }), 'error');
      return false;
    }
  }
  if (keys.length > 1) toast(tn('tabs.savedAll', saved), 'success');
  return true;
}

/** Save all: saves every tab with changes that are not saved. */
export async function saveAllTabs(): Promise<void> {
  const keys = currentTabs()
    .filter((tab) => tab.dirty)
    .map((tab) => tab.key);
  if (keys.length) await saveTabs(keys);
}

/** True when a tab has changes that are not saved. */
export function hasUnsavedTabs(): boolean {
  return currentTabs().some((tab) => tab.dirty);
}

// ---------- tab shortcuts and menu items ----------

let lastKeyCommand: { type: string; time: number } | undefined;

function runTabCommand(cmd: TabCommand): void {
  const s = appStore.get();
  // Not while a dialog is open.
  if (s.printOpen || s.connectOpen || s.newLabel || s.closing) return;
  const order = s.tabs.map((tab) => tab.key);
  const at = Math.max(0, order.indexOf(s.activeTab));
  switch (cmd.type) {
    case 'next':
      activateTab(order[(at + 1) % order.length]);
      break;
    case 'previous':
      activateTab(order[(at - 1 + order.length) % order.length]);
      break;
    case 'go':
      if (cmd.index < order.length) activateTab(order[cmd.index]);
      break;
    case 'last':
      activateTab(order[order.length - 1]);
      break;
    case 'close':
      // Only where the tabs show, so that Ctrl+W on another page does not close a label that the user cannot see.
      if (s.view === 'design') requestCloseTabs([s.activeTab]);
      break;
    case 'reopen':
      reopenClosedTab();
      break;
  }
}

/** A tab shortcut from the keyboard. */
export function tabKey(cmd: TabCommand): void {
  lastKeyCommand = { type: cmd.type, time: Date.now() };
  runTabCommand(cmd);
}

/**
 * A tab command from the application menu. The menu items have the same
 * shortcuts as the window, so a command that the keyboard just ran is not run again.
 */
export function tabMenu(cmd: TabCommand): void {
  if (lastKeyCommand && lastKeyCommand.type === cmd.type && Date.now() - lastKeyCommand.time < 300) return;
  runTabCommand(cmd);
}

/** Puts the tabs that were open at the last start back (state/session.ts). */
export function restoreTabs(tabs: LabelTab[], active: string | undefined): void {
  if (!tabs.length) return;
  const key = active && tabs.some((tab) => tab.key === active) ? active : tabs[0].key;
  appStore.set({ tabs });
  setActive(key);
}

// ---------- other label functions ----------

/** True when the open label has no elements. */
export function isTemplateBlank(): boolean {
  if (editorIsLive()) return editor.allObjects().length === 0;
  return (appStore.get().template.canvas.objects?.length ?? 0) === 0;
}

/** Changes the size (and optionally the label type) of the open label. `changed`: false when the app does it by itself. */
/** `noPrintMm`: the edges that do not print at the new size. Without them the label has none. */
export function applyLabelSize(widthMm: number, heightMm: number, labelType?: number, changed = true, noPrintMm?: NoPrintEdges): void {
  const { widthMm: w, heightMm: h } = clampLabelSize(widthMm, heightMm);
  if (editorIsLive()) editor.setLabelSize(w, h);
  const label = appStore.get().template;
  appStore.set({ template: { ...label, widthMm: w, heightMm: h, labelType: labelType ?? label.labelType, noPrintMm } });
  if (changed) markDirty();
  window.dispatchEvent(new Event('oyn-fit'));
}
