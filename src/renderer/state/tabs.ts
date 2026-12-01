// Rules of the label tabs in the design view. No editor import, so that the
// tests can use this file. state/app.ts keeps the tabs and does the work.

import type { Dataset, LabelTemplate } from '../editor/template';

/** The undo history and view of a tab, kept while another tab is open. */
export interface TabEditorState {
  history: string[];
  index: number;
  zoom: number;
  scroll?: { left: number; top: number };
}

export interface LabelTab {
  /** The tab's own key. A saved label also has its id in `template.id`. */
  key: string;
  /** The content. For the active tab, appStore and the editor have the newest copy. */
  template: LabelTemplate;
  dirty: boolean;
  /** The name of the label when it was opened or saved. Saving with another name makes a new label. */
  savedName?: string;
  dataset?: Dataset;
  /** Undefined until the tab was shown. Then the design view fits the label to the window. */
  editor?: TabEditorState;
  /**
   * A blank tab that the app made by itself: at the start, or after the last
   * tab closed. A label that opens takes its place while nobody changed it.
   * Tabs from New label never have it.
   */
  placeholder?: boolean;
}

/** Most open tabs, so that the undo histories do not use too much memory. */
export const MAX_TABS = 30;
/** Closed tabs that Ctrl+Shift+T can open again. */
export const MAX_CLOSED_TABS = 10;
/** Undo steps that a tab keeps while another tab is open. */
export const INACTIVE_HISTORY = 30;

const normal = (name: string) => name.trim().toLocaleLowerCase();

/**
 * A name for a copy that no saved label or open tab has: "Shelf - Copy", then
 * "Shelf - Copy (2)", "Shelf - Copy (3)", as Windows names copies. `format`
 * gives the words of the language.
 */
export function copyName(name: string, taken: Iterable<string>, format: (name: string, n?: number) => string): string {
  const used = new Set([...taken].map(normal));
  let candidate = format(name);
  for (let n = 2; used.has(normal(candidate)); n++) candidate = format(name, n);
  return candidate;
}

/**
 * The tab that becomes active when tabs close: the active tab if it stays
 * open, else the nearest open tab to its right, else to its left. Undefined
 * when no tab stays open.
 */
export function nextActiveAfterClose(order: string[], closing: Set<string>, active: string): string | undefined {
  if (!closing.has(active)) return active;
  const at = order.indexOf(active);
  for (let i = at + 1; i < order.length; i++) if (!closing.has(order[i])) return order[i];
  for (let i = at - 1; i >= 0; i--) if (!closing.has(order[i])) return order[i];
  return undefined;
}

/** The keys that a close command closes. */
export function tabsToClose(order: string[], key: string, which: 'this' | 'others' | 'left' | 'right' | 'saved' | 'all', dirty: (key: string) => boolean): string[] {
  const at = order.indexOf(key);
  switch (which) {
    case 'this':
      return at < 0 ? [] : [key];
    case 'others':
      return order.filter((k) => k !== key);
    case 'left':
      return at < 0 ? [] : order.slice(0, at);
    case 'right':
      return at < 0 ? [] : order.slice(at + 1);
    case 'saved':
      return order.filter((k) => !dirty(k));
    case 'all':
      return [...order];
  }
}

/**
 * A label that opens takes the place of the active tab when that tab is the
 * app's own blank tab and nobody changed it. Tabs from New label stay.
 */
export function isUntouchedBlank(tab: Pick<LabelTab, 'template' | 'dirty' | 'placeholder'>, objectCount: number): boolean {
  return tab.placeholder === true && !tab.template.id && !tab.dirty && objectCount === 0;
}

/** The open tab of a saved label. */
export function tabForLabelId(tabs: LabelTab[], id: string): LabelTab | undefined {
  return id ? tabs.find((tab) => tab.template.id === id) : undefined;
}

/** Moves the item at `from` to `to` and returns a new list. */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, item);
  return next;
}

/** Keeps the last `max` undo steps and moves the index with them. */
export function trimHistory(state: TabEditorState, max = INACTIVE_HISTORY): TabEditorState {
  if (state.history.length <= max) return state;
  const drop = state.history.length - max;
  return { ...state, history: state.history.slice(drop), index: Math.max(0, state.index - drop) };
}

// ---------- tabs that come back at the next start ----------

/** Store ids in the "session" folder: the list, and one item per tab (each item stays under the store size limit). */
export const SESSION_INDEX_ID = 'tabs';
export const sessionTabId = (key: string) => `tab-${key}`;
const KEY_PATTERN = /^[A-Za-z0-9_-]{1,90}$/;

export interface SessionIndex {
  version: 1;
  order: string[];
  active: string;
}

export interface SessionTab {
  key: string;
  template: LabelTemplate;
  dirty: boolean;
  savedName?: string;
  dataset?: Dataset;
  placeholder?: boolean;
}

/**
 * Finds the list and the tab items among the items of the session folder.
 * The folder is read with the store list, which has a limit for each file and
 * for all files together, so that large or many files cannot fill the memory
 * at the start.
 */
export function sessionFromList(values: unknown[]): { index: unknown; items: Map<string, unknown> } {
  let index: unknown;
  const items = new Map<string, unknown>();
  for (const value of values) {
    if (!value || typeof value !== 'object') continue;
    const { key, order } = value as { key?: unknown; order?: unknown };
    if (typeof key === 'string') {
      if (!items.has(key)) items.set(key, value);
    } else if (Array.isArray(order) && index === undefined) {
      index = value;
    }
  }
  return { index, items };
}

export function sessionIndex(tabs: LabelTab[], active: string): SessionIndex {
  return { version: 1, order: tabs.map((tab) => tab.key), active };
}

export function sessionTab(tab: LabelTab): SessionTab {
  return { key: tab.key, template: tab.template, dirty: tab.dirty, savedName: tab.savedName, dataset: tab.dataset, placeholder: tab.placeholder || undefined };
}

/**
 * Reads the saved tabs. The files are in the app's data folder, but another
 * program could have changed them, so every label goes through the label
 * checks (`validate`) and every dataset through `validData`. Tabs that are
 * not valid are left out.
 */
export function readSession(
  index: unknown,
  item: (key: string) => unknown,
  validate: (label: unknown) => LabelTemplate,
  validData: (data: unknown) => Dataset | undefined,
): { tabs: LabelTab[]; active?: string } {
  if (!index || typeof index !== 'object') return { tabs: [] };
  const { order, active } = index as Partial<SessionIndex>;
  if (!Array.isArray(order)) return { tabs: [] };
  const tabs: LabelTab[] = [];
  const seen = new Set<string>();
  for (const key of order.slice(0, MAX_TABS)) {
    if (typeof key !== 'string' || !KEY_PATTERN.test(key) || seen.has(key)) continue;
    const raw = item(key);
    if (!raw || typeof raw !== 'object') continue;
    const saved = raw as Partial<SessionTab>;
    let template: LabelTemplate;
    try {
      template = validate(saved.template);
    } catch {
      continue;
    }
    seen.add(key);
    tabs.push({
      key,
      template,
      dirty: saved.dirty === true,
      savedName: typeof saved.savedName === 'string' ? saved.savedName.slice(0, 200) : undefined,
      dataset: validData(saved.dataset),
      placeholder: saved.placeholder === true || undefined,
    });
  }
  return { tabs, active: typeof active === 'string' && seen.has(active) ? active : tabs[0]?.key };
}
