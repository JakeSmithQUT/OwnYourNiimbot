import { describe, expect, it } from 'vitest';
import {
  copyName,
  isUntouchedBlank,
  MAX_TABS,
  moveItem,
  nextActiveAfterClose,
  readSession,
  sessionFromList,
  sessionIndex,
  sessionTab,
  tabForLabelId,
  tabsToClose,
  trimHistory,
  type LabelTab,
} from '../src/renderer/state/tabs';
import { tabShortcut } from '../src/renderer/editor/shortcuts';
import { validateTemplate, validDataset } from '../src/renderer/editor/validate';
import type { LabelTemplate } from '../src/renderer/editor/template';

const format = (name: string, n?: number) => (n === undefined ? `${name} - Copy` : `${name} - Copy (${n})`);

function label(patch: Partial<LabelTemplate> = {}): LabelTemplate {
  return {
    id: '',
    name: 'Shelf',
    widthMm: 50,
    heightMm: 30,
    cornerRadiusMm: 1.5,
    labelType: 1,
    canvas: { version: '7', objects: [] },
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  };
}

const tab = (key: string, patch: Partial<LabelTab> = {}): LabelTab => ({ key, template: label(), dirty: false, ...patch });

describe('names of copies', () => {
  it('adds " - Copy", then a number, as Windows does', () => {
    expect(copyName('Shelf', ['Shelf'], format)).toBe('Shelf - Copy');
    expect(copyName('Shelf', ['Shelf', 'Shelf - Copy'], format)).toBe('Shelf - Copy (2)');
    expect(copyName('Shelf', ['Shelf', 'Shelf - Copy', 'Shelf - Copy (2)'], format)).toBe('Shelf - Copy (3)');
  });

  it('compares names without case and outer spaces', () => {
    expect(copyName('Shelf', ['shelf - copy ', 'SHELF - COPY (2)'], format)).toBe('Shelf - Copy (3)');
  });

  it('copies a copy with its own name', () => {
    expect(copyName('Shelf - Copy', ['Shelf', 'Shelf - Copy'], format)).toBe('Shelf - Copy - Copy');
  });
});

describe('closing tabs', () => {
  const order = ['a', 'b', 'c', 'd'];

  it('keeps the active tab when it stays open', () => {
    expect(nextActiveAfterClose(order, new Set(['a', 'd']), 'b')).toBe('b');
  });

  it('goes to the right of the closed active tab, else to the left', () => {
    expect(nextActiveAfterClose(order, new Set(['b']), 'b')).toBe('c');
    expect(nextActiveAfterClose(order, new Set(['b', 'c', 'd']), 'c')).toBe('a');
    expect(nextActiveAfterClose(order, new Set(order), 'a')).toBeUndefined();
  });

  it('finds the tabs of each close command', () => {
    const dirty = (key: string) => key === 'a' || key === 'c';
    expect(tabsToClose(order, 'b', 'this', dirty)).toEqual(['b']);
    expect(tabsToClose(order, 'b', 'others', dirty)).toEqual(['a', 'c', 'd']);
    expect(tabsToClose(order, 'c', 'left', dirty)).toEqual(['a', 'b']);
    expect(tabsToClose(order, 'b', 'right', dirty)).toEqual(['c', 'd']);
    expect(tabsToClose(order, 'a', 'left', dirty)).toEqual([]);
    expect(tabsToClose(order, 'd', 'right', dirty)).toEqual([]);
    expect(tabsToClose(order, 'b', 'saved', dirty)).toEqual(['b', 'd']);
    expect(tabsToClose(order, 'b', 'all', dirty)).toEqual(order);
    expect(tabsToClose(order, 'x', 'this', dirty)).toEqual([]);
  });
});

describe('opening labels in tabs', () => {
  it("replaces only the app's own blank tab while nobody changed it", () => {
    const blank = (patch: Partial<LabelTab> = {}) => tab('a', { placeholder: true, ...patch });
    expect(isUntouchedBlank(blank(), 0)).toBe(true);
    expect(isUntouchedBlank(blank(), 1)).toBe(false);
    expect(isUntouchedBlank(blank({ dirty: true }), 0)).toBe(false);
    expect(isUntouchedBlank(blank({ template: label({ id: 'saved' }) }), 0)).toBe(false);
    // A tab from New label stays, also while it is empty.
    expect(isUntouchedBlank(tab('a'), 0)).toBe(false);
  });

  it('finds the tab of a saved label, but not of new labels', () => {
    const tabs = [tab('a'), tab('b', { template: label({ id: 'x1' }) })];
    expect(tabForLabelId(tabs, 'x1')?.key).toBe('b');
    expect(tabForLabelId(tabs, '')).toBeUndefined();
    expect(tabForLabelId(tabs, 'x2')).toBeUndefined();
  });

  it('moves a tab to another place', () => {
    expect(moveItem(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveItem(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveItem(['a', 'b'], 5, 0)).toEqual(['a', 'b']);
  });

  it('keeps the last undo steps of an inactive tab', () => {
    const state = { history: ['1', '2', '3', '4', '5'], index: 3, zoom: 2 };
    expect(trimHistory(state, 3)).toEqual({ history: ['3', '4', '5'], index: 1, zoom: 2 });
    expect(trimHistory({ ...state, index: 0 }, 3).index).toBe(0);
    expect(trimHistory(state, 10)).toBe(state);
  });
});

describe('tabs of the last session', () => {
  const tabs = [tab('t1', { template: label({ id: 'x1', name: 'One' }), savedName: 'One' }), tab('t2', { dirty: true, dataset: { name: 'Data', columns: ['A'], rows: [['1']] } })];
  const stored = new Map<string, unknown>(tabs.map((item) => [item.key, JSON.parse(JSON.stringify(sessionTab(item)))]));

  it('reads back the tabs, the active tab and the changes', () => {
    const index = JSON.parse(JSON.stringify(sessionIndex(tabs, 't2')));
    const read = readSession(index, (key) => stored.get(key), validateTemplate, validDataset);
    expect(read.active).toBe('t2');
    expect(read.tabs.map((item) => item.key)).toEqual(['t1', 't2']);
    expect(read.tabs[0].template.id).toBe('x1');
    expect(read.tabs[0].savedName).toBe('One');
    expect(read.tabs[1].dirty).toBe(true);
    expect(read.tabs[1].dataset?.rows).toEqual([['1']]);
    // The undo history is not kept between sessions.
    expect(read.tabs[0].editor).toBeUndefined();
  });

  it('keeps the blank tab of the app replaceable after a restart', () => {
    const blank = tab('b1', { placeholder: true });
    const read = readSession({ version: 1, order: ['b1', 't1'], active: 'b1' }, (key) => (key === 'b1' ? JSON.parse(JSON.stringify(sessionTab(blank))) : stored.get(key)), validateTemplate, validDataset);
    expect(read.tabs[0].placeholder).toBe(true);
    expect(read.tabs[1].placeholder).toBeUndefined();
  });

  it('leaves out tabs that are not valid', () => {
    const bad = new Map<string, unknown>([
      ...stored,
      ['t3', { key: 't3', template: { name: 'No size' }, dirty: true }],
      ['t4', 'text'],
      ['../x', { key: '../x', template: label(), dirty: false }],
    ]);
    const read = readSession({ version: 1, order: ['t1', 't3', 't4', '../x', 't1', 7, 't2'], active: 't3' }, (key) => bad.get(key), validateTemplate, validDataset);
    expect(read.tabs.map((item) => item.key)).toEqual(['t1', 't2']);
    // The active tab is not valid: the first tab becomes active.
    expect(read.active).toBe('t1');
  });

  it('removes data that is not valid, and keeps the label', () => {
    const odd = new Map<string, unknown>([['t1', { key: 't1', template: label(), dirty: false, dataset: { columns: 'A', rows: [] } }]]);
    const read = readSession({ version: 1, order: ['t1'], active: 't1' }, (key) => odd.get(key), validateTemplate, validDataset);
    expect(read.tabs[0].dataset).toBeUndefined();
  });

  it('finds the list and the tabs among the items of the session folder', () => {
    const index = sessionIndex(tabs, 't2');
    const found = sessionFromList(['text', null, 7, index, ...tabs.map(sessionTab), { key: 't1', template: label({ name: 'Second copy' }) }, { order: ['x'] }]);
    expect(found.index).toBe(index);
    expect([...found.items.keys()]).toEqual(['t1', 't2']);
    // The first item with a key counts.
    expect((found.items.get('t1') as { template: LabelTemplate }).template.name).toBe('One');
    const read = readSession(found.index, (key) => found.items.get(key), validateTemplate, validDataset);
    expect(read.tabs.map((item) => item.key)).toEqual(['t1', 't2']);
    expect(sessionFromList([]).index).toBeUndefined();
  });

  it('reads at most the tab limit, and nothing from a broken list', () => {
    const many = new Map<string, unknown>();
    const order: string[] = [];
    for (let i = 0; i < MAX_TABS + 5; i++) {
      order.push(`k${i}`);
      many.set(`k${i}`, sessionTab(tab(`k${i}`)));
    }
    expect(readSession({ version: 1, order, active: 'k0' }, (key) => many.get(key), validateTemplate, validDataset).tabs).toHaveLength(MAX_TABS);
    expect(readSession(null, () => undefined, validateTemplate, validDataset).tabs).toEqual([]);
    expect(readSession({ order: 'k0' }, () => undefined, validateTemplate, validDataset).tabs).toEqual([]);
  });
});

describe('tab shortcuts', () => {
  const key = (k: string, mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>> = {}, code?: string) => ({
    key: k,
    code: code ?? (/^[a-z]$/i.test(k) ? `Key${k.toUpperCase()}` : /^[0-9]$/.test(k) ? `Digit${k}` : k),
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...mods,
  });

  it('changes the tab with Ctrl+Tab and Ctrl+Page Up or Down', () => {
    expect(tabShortcut(key('Tab', { ctrlKey: true }), false)).toEqual({ type: 'next' });
    expect(tabShortcut(key('Tab', { ctrlKey: true, shiftKey: true }), false)).toEqual({ type: 'previous' });
    expect(tabShortcut(key('PageDown', { ctrlKey: true }), false)).toEqual({ type: 'next' });
    expect(tabShortcut(key('PageUp', { ctrlKey: true }), false)).toEqual({ type: 'previous' });
    // Ctrl+Tab is also the key on macOS, as in browsers.
    expect(tabShortcut(key('Tab', { ctrlKey: true }), true)).toEqual({ type: 'next' });
    expect(tabShortcut(key('Tab'), false)).toBeUndefined();
  });

  it('closes, reopens and goes to a tab by number', () => {
    expect(tabShortcut(key('w', { ctrlKey: true }), false)).toEqual({ type: 'close' });
    expect(tabShortcut(key('T', { ctrlKey: true, shiftKey: true }), false)).toEqual({ type: 'reopen' });
    expect(tabShortcut(key('1', { ctrlKey: true }), false)).toEqual({ type: 'go', index: 0 });
    expect(tabShortcut(key('8', { ctrlKey: true }), false)).toEqual({ type: 'go', index: 7 });
    expect(tabShortcut(key('9', { ctrlKey: true }), false)).toEqual({ type: 'last' });
    // Ctrl+0 fits the label, and Ctrl+Shift+W closes the window.
    expect(tabShortcut(key('0', { ctrlKey: true }), false)).toBeUndefined();
    expect(tabShortcut(key('W', { ctrlKey: true, shiftKey: true }), false)).toBeUndefined();
    expect(tabShortcut(key('t', { ctrlKey: true }), false)).toBeUndefined();
  });

  it('uses Cmd on macOS, with Cmd+Shift+] and Cmd+Shift+[', () => {
    expect(tabShortcut(key('w', { metaKey: true }), true)).toEqual({ type: 'close' });
    expect(tabShortcut(key('w', { ctrlKey: true }), true)).toBeUndefined();
    expect(tabShortcut(key('}', { metaKey: true, shiftKey: true }, 'BracketRight'), true)).toEqual({ type: 'next' });
    expect(tabShortcut(key('{', { metaKey: true, shiftKey: true }, 'BracketLeft'), true)).toEqual({ type: 'previous' });
    expect(tabShortcut(key('2', { metaKey: true }), true)).toEqual({ type: 'go', index: 1 });
  });

  it('finds the keys on other keyboard layouts, and ignores AltGr', () => {
    // Russian layout: the W key types ц.
    expect(tabShortcut({ ...key('ц', { ctrlKey: true }), code: 'KeyW' }, false)).toEqual({ type: 'close' });
    // AltGr is Ctrl+Alt on Windows. It types characters.
    expect(tabShortcut(key('w', { ctrlKey: true, altKey: true }), false)).toBeUndefined();
  });
});
