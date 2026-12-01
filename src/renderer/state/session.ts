// The open tabs, with changes that are not saved, come back at the next start
// and after an update. They are in the "session" folder of the data folder:
// the item "tabs" has the order and the active tab, and each tab has its own
// item, so that each file stays under the size limit of the store.

import { api } from '../api';
import { editor } from '../editor/EditorController';
import { validateTemplate, validDataset } from '../editor/validate';
import { appStore, currentTabs, restoreTabs } from './app';
import { readSession, SESSION_INDEX_ID, sessionFromList, sessionIndex, sessionTab, sessionTabId, type LabelTab, type SessionTab } from './tabs';

const COLLECTION = 'session';
/** Writes wait until nothing changed for this time. */
const DELAY_MS = 1500;
const KEY_PATTERN = /^[A-Za-z0-9_-]{1,90}$/;

/** The JSON of each item in the store, so that items that did not change are not written again. */
const written = new Map<string, string>();
/** The JSON of inactive tabs, by tab object. Tab objects do not change; a change makes a new object. */
const jsonOf = new WeakMap<LabelTab, string>();
let timer: ReturnType<typeof setTimeout> | undefined;
let writing: Promise<void> = Promise.resolve();
let started = false;

/** The keys of the tab items that the start found, so that the items of tabs that are no longer open can be removed. */
let foundKeys: string[] = [];

/**
 * Reads the tabs of the last session. Call before the first render. The
 * whole folder is read with the store list, which has a size limit for each
 * file and for all files together. A tab whose file is over the limits does
 * not come back.
 */
export async function restoreSession(): Promise<void> {
  try {
    const values = await api.store.list<unknown>(COLLECTION);
    const { index, items } = sessionFromList(values);
    foundKeys = [...items.keys()];
    // The writer knows these items from the start, so that it removes the item of a tab that closes
    // before its first write. An empty text is never the JSON of an item, so each one is written again.
    for (const key of foundKeys) if (KEY_PATTERN.test(key)) written.set(sessionTabId(key), '');
    const { tabs, active } = readSession(index, (key) => items.get(key), validateTemplate, validDataset);
    restoreTabs(tabs, active);
  } catch (err) {
    console.warn(`The open tabs of the last session did not load: ${String(err)}`);
  }
}

/** Writes the tabs after changes, and removes items of tabs that are no longer open. Call once after restoreSession. */
export function startSessionSaving(): void {
  if (started) return;
  started = true;
  let openKeys = appStore.get().tabs.map((tab) => tab.key);
  appStore.subscribe(() => {
    const keys = appStore.get().tabs.map((tab) => tab.key);
    const closed = openKeys.some((key) => !keys.includes(key));
    openKeys = keys;
    // The file of a closed tab goes at once, so that changes that the user did not save do not stay on the disk.
    if (closed) void flushSession();
    else schedule();
  });
  editor.subscribe(schedule);
  api.app.onFlush(flushSession);
  void removeOldItems();
  schedule();
}

function schedule(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void flushSession(), DELAY_MS);
}

/** Writes the tabs now, for example before the window closes or an update installs. */
export function flushSession(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = undefined;
  writing = writing.then(write, write);
  return writing;
}

async function put(id: string, value: unknown, json: string): Promise<void> {
  if (written.get(id) === json) return;
  try {
    await api.store.put(COLLECTION, id, value);
    written.set(id, json);
  } catch (err) {
    // For example a label with very large pictures. The other tabs are still written.
    console.warn(`The tab ${id} was not written: ${String(err)}`);
  }
}

async function write(): Promise<void> {
  const { activeTab } = appStore.get();
  const tabs = currentTabs(true);
  // First remove the items of closed tabs, then write the open tabs.
  const open = new Set(tabs.map((tab) => sessionTabId(tab.key)));
  for (const id of [...written.keys()]) {
    if (id === SESSION_INDEX_ID || open.has(id)) continue;
    await api.store.delete(COLLECTION, id).catch(() => undefined);
    written.delete(id);
  }
  for (const tab of tabs) {
    const value: SessionTab = sessionTab(tab);
    // An inactive tab is the same object until it changes, so its JSON is made once.
    const inactive = tab.key !== activeTab;
    const json = (inactive ? jsonOf.get(tab) : undefined) ?? JSON.stringify(value);
    if (inactive) jsonOf.set(tab, json);
    await put(sessionTabId(tab.key), value, json);
  }
  const index = sessionIndex(tabs, activeTab);
  await put(SESSION_INDEX_ID, index, JSON.stringify(index));
}

/** Removes the items of tabs from earlier sessions that are not open now. */
async function removeOldItems(): Promise<void> {
  const open = new Set(appStore.get().tabs.map((tab) => tab.key));
  for (const key of foundKeys) {
    if (!KEY_PATTERN.test(key) || open.has(key)) continue;
    await api.store.delete(COLLECTION, sessionTabId(key)).catch(() => undefined);
  }
  foundKeys = [];
}
