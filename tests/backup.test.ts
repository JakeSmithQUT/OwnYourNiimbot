import { describe, expect, it } from 'vitest';
import { BACKUP_FORMAT, BACKUP_VERSION, BackupError, checkBackup, makeBackup, type BackupCollection, type BackupItem } from '../src/main/backup';
import { appSettingsDiffer, assistantNotImported, cleanSettings, existingCount, itemsToWrite, planImport, safeAssistantPatch } from '../src/renderer/state/dataTransfer';
import type { BackupFile } from '../src/main/preload';

const LIMITS = { maxItemBytes: 25 * 1024 * 1024, maxItems: 5000, idPattern: /^[A-Za-z0-9_-]{1,100}$/ };
const TOKEN = 'b'.repeat(43);

const text = { type: 'Textbox', left: 10, top: 10, width: 200, fontSize: 30, text: 'Hello', fill: '#000000' };
const label = (name = 'Shelf') => ({ id: 'x', name, widthMm: 50, heightMm: 30, labelType: 1, canvas: { version: '7', objects: [text] }, createdAt: 1, updatedAt: 2 });

function file(collections: Partial<Record<BackupCollection, BackupItem[]>>, extra: Record<string, unknown> = {}) {
  return makeBackup({
    appVersion: '1.12.0',
    createdAt: '2026-12-01T00:00:00.000Z',
    collections: { templates: [], history: [], settings: [], rolls: [], labels: [], ...collections },
    ...extra,
  });
}

function opened(raw: unknown, existing: Partial<Record<BackupCollection, string[]>> = {}): BackupFile {
  const { backup, skipped } = checkBackup(JSON.parse(JSON.stringify(raw)), LIMITS);
  return { name: 'data.json', backup, skipped, existing: { templates: [], history: [], settings: [], rolls: [], labels: [], ...existing } };
}

describe('data file form', () => {
  it('has a format name and a version', () => {
    const b = file({});
    expect(b.format).toBe(BACKUP_FORMAT);
    expect(b.version).toBe(BACKUP_VERSION);
  });

  it('refuses files that are not data files, and files from a newer version', () => {
    for (const raw of [null, [], 'text', { format: 'other', version: 1, collections: {} }, { format: BACKUP_FORMAT, version: 0, collections: {} }, { format: BACKUP_FORMAT, version: 1 }]) {
      expect(() => checkBackup(raw, LIMITS)).toThrow(BackupError);
    }
    expect(() => checkBackup({ ...file({}), version: BACKUP_VERSION + 1 }, LIMITS)).toThrow(expect.objectContaining({ code: 'newer' }));
    // A label file is not a data file.
    expect(() => checkBackup(label(), LIMITS)).toThrow(expect.objectContaining({ code: 'notBackup' }));
  });

  it('never takes a path from the file: IDs must match the store pattern', () => {
    const bad = ['../settings/app', '..\\..\\x', 'a/b', 'C:\\x', '', 'x'.repeat(101), 'name.json', 'a b'];
    const raw = file({ templates: [...bad.map((id) => ({ id, value: label() })), { id: 'good_1', value: label() }] });
    const { backup, skipped } = checkBackup(raw, LIMITS);
    expect(backup.collections.templates.map((i) => i.id)).toEqual(['good_1']);
    expect(skipped).toBe(bad.length);
  });

  it('keeps only the known folders and leaves out duplicates, values that are not objects and items over the limits', () => {
    const raw = {
      ...file({
        templates: [
          { id: 'a', value: label() },
          { id: 'a', value: label('second') },
          { id: 'b', value: 'text' as unknown as Record<string, unknown> },
          { id: 'c', value: [1] as unknown as Record<string, unknown> },
        ],
      }),
    } as unknown as Record<string, unknown>;
    (raw.collections as Record<string, unknown>).unknown = [{ id: 'z', value: {} }];
    const { backup, skipped } = checkBackup(raw, LIMITS);
    expect(backup.collections.templates).toHaveLength(1);
    expect(backup.collections.templates[0].value.name).toBe('Shelf');
    expect(Object.keys(backup.collections)).not.toContain('unknown');
    expect(skipped).toBe(3);
    const small = checkBackup(file({ history: [{ id: 'h', value: { pad: 'x'.repeat(200) } }] }), { ...LIMITS, maxItemBytes: 100 });
    expect(small.backup.collections.history).toHaveLength(0);
    const few = checkBackup(file({ rolls: [1, 2, 3].map((n) => ({ id: `r${n}`, value: {} })) }), { ...LIMITS, maxItems: 2 });
    expect(few.backup.collections.rolls).toHaveLength(2);
    expect(few.skipped).toBe(1);
  });

  it('keeps the AI assistant token only when it has the app format', () => {
    expect(checkBackup(file({}, { assistant: { enabled: true, confirmPrint: false, token: TOKEN } }), LIMITS).backup.assistant).toEqual({ enabled: true, confirmPrint: false, token: TOKEN });
    expect(checkBackup(file({}, { assistant: { enabled: true, confirmPrint: true, token: 'x' } }), LIMITS).backup.assistant).toEqual({ enabled: true, confirmPrint: true });
    expect(checkBackup(file({}, { assistant: { enabled: 'yes', confirmPrint: true } }), LIMITS).backup.assistant).toBeUndefined();
    expect(checkBackup(file({}, { updates: { checkOnLaunch: false } }), LIMITS).backup.updates).toEqual({ checkOnLaunch: false });
  });
});

describe('import plan', () => {
  const rolls = [{ id: 'X123', value: { barcode: 'X123', widthMm: 50, lengthMm: 30, updatedAt: 5 } }];
  const history = [{ id: 'h1', value: { id: 'h1', time: 10, name: 'Shelf', labels: 3, modelName: 'B1', template: label() } }];

  it('checks every label with the label file rules before anything is written', () => {
    const plan = planImport(
      opened(
        file({
          templates: [
            { id: 't1', value: label() },
            { id: 't2', value: { ...label(), widthMm: 9999 } },
            { id: 't3', value: { ...label(), canvas: { objects: [{ type: 'script' }] } } },
          ],
          history: [...history, { id: 'h2', value: { time: 1, template: { nope: true } } }],
          rolls: [...rolls, { id: 'other', value: { barcode: 'Y1', widthMm: 50, lengthMm: 30 } }, { id: 'Z9', value: { barcode: 'Z9', widthMm: -1, lengthMm: 30 } }],
          settings: [{ id: 'app', value: { theme: 'dark', threshold: 5000, language: 'de', unknown: 1 } }, { id: 'other', value: {} }],
        }),
      ),
    );
    expect(plan.labels).toBe(1);
    expect(plan.history).toBe(1);
    expect(plan.rolls).toBe(1);
    expect(plan.invalid).toBe(6);
    const tpl = plan.items.find((i) => i.id === 't1')?.value as { id: string; name: string };
    // The label gets the ID of its store file.
    expect(tpl).toMatchObject({ id: 't1', name: 'Shelf' });
    expect(plan.items.find((i) => i.collection === 'settings')?.value).toEqual({ theme: 'dark', language: 'de' });
  });

  it('asks before it replaces items that are on this computer', () => {
    const plan = planImport(
      opened(file({ templates: [{ id: 't1', value: label() }, { id: 't2', value: label() }], rolls, settings: [{ id: 'app', value: { theme: 'light' } }] }, { assistant: { enabled: true, confirmPrint: true } }), {
        templates: ['t1'],
        settings: ['app'],
      }),
    );
    expect(existingCount(plan)).toBe(2);
    const keep = itemsToWrite(plan, false);
    expect(keep.items.map((i) => i.id)).toEqual(['t2', 'X123']);
    expect(keep.settings).toBe(false);
    const replace = itemsToWrite(plan, true);
    expect(replace.items.map((i) => i.id).sort()).toEqual(['X123', 'app', 't1', 't2']);
    expect(replace.settings).toBe(true);
  });

  // A data file can come from another person. It must never turn on access with a token that its author knows.
  it('never turns AI assistant access on or print approval off', () => {
    const risky = { enabled: true, confirmPrint: false, token: TOKEN };
    expect(safeAssistantPatch(risky, { enabled: false, confirmPrint: true })).toEqual({});
    expect(safeAssistantPatch(risky, { enabled: true, confirmPrint: false })).toEqual({});
    expect(safeAssistantPatch({ enabled: false, confirmPrint: true }, { enabled: true, confirmPrint: false })).toEqual({ enabled: false, confirmPrint: true });
    expect(safeAssistantPatch(undefined, { enabled: true, confirmPrint: true })).toEqual({});
    expect(assistantNotImported(risky)).toBe(true);
    expect(assistantNotImported({ enabled: false, confirmPrint: true })).toBe(false);
  });

  it('asks before it changes the AI assistant or update settings of this computer', () => {
    const safer = planImport(opened(file({}, { assistant: { enabled: false, confirmPrint: true, token: TOKEN }, updates: { checkOnLaunch: true } })));
    const current = { enabled: false, confirmPrint: true, checkOnLaunch: true };
    expect(appSettingsDiffer(safer, current)).toBe(false);
    expect(appSettingsDiffer(safer, { ...current, enabled: true })).toBe(true);
    expect(appSettingsDiffer(safer, { ...current, confirmPrint: false })).toBe(true);
    expect(appSettingsDiffer(safer, { ...current, checkOnLaunch: false })).toBe(true);
    // Settings that an import never uses are no change.
    const risky = planImport(opened(file({}, { assistant: { enabled: true, confirmPrint: false, token: TOKEN } })));
    expect(appSettingsDiffer(risky, current)).toBe(false);
    safer.settingsExist = true;
    expect(existingCount(safer)).toBe(1);
    expect(itemsToWrite(safer, false).settings).toBe(false);
  });

  it('imports the settings on a computer that has none', () => {
    const plan = planImport(opened(file({ settings: [{ id: 'app', value: { theme: 'light' } }] }, { updates: { checkOnLaunch: false } })));
    expect(existingCount(plan)).toBe(0);
    expect(itemsToWrite(plan, false).settings).toBe(true);
  });
});

describe('imported settings', () => {
  it('keeps only known settings with valid values', () => {
    expect(
      cleanSettings({
        theme: 'dark',
        modelName: 'B1',
        variant: 'auto',
        flip180: true,
        threshold: 140,
        gridMm: 1,
        snap: false,
        densityByModel: { B1: 3, D11: 99, nope: 2, __proto__: 4 },
        autoLabelSize: false,
        printArea: false,
        language: 'fr',
      }),
    ).toEqual({ theme: 'dark', modelName: 'B1', variant: 'auto', flip180: true, threshold: 140, gridMm: 1, snap: false, densityByModel: { B1: 3 }, autoLabelSize: false, printArea: false, language: 'fr' });
    expect(cleanSettings({ theme: 'pink', modelName: 'X9', variant: 'evil', threshold: '1', language: 'xx', flip180: 'yes' })).toEqual({});
    expect(cleanSettings('text')).toBeUndefined();
  });

  it('keeps saved edges that do not print only for valid roll sizes and sides', () => {
    const out = cleanSettings({
      noPrintBySize: { '34x25': { headStart: 21, front: 'x', back: -2 }, '35.25x50': {}, 'nope': { headStart: 1 }, '1x1x1': { front: 1 }, '50x30': [3], __proto__: { headStart: 1 } },
    });
    expect(out).toEqual({ noPrintBySize: { '34x25': { headStart: 21 }, '35.25x50': {} } });
  });
});
