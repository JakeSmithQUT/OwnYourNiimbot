// The settings file in the data folder can hold values that an older version of
// the app wrote. loadSettings must check them like an import, so that a stale
// value does not reach the print job or the print dialog.

import { describe, expect, it, vi } from 'vitest';

const saved: { value: unknown; written?: Record<string, unknown> } = { value: undefined };

vi.mock('../src/renderer/api', () => ({
  api: {
    store: {
      get: async () => saved.value,
      put: async (_c: string, _id: string, value: Record<string, unknown>) => {
        saved.written = value;
      },
      list: async () => [],
      delete: async () => undefined,
    },
    app: { onFlush: () => () => undefined, setLanguage: async () => undefined },
  },
  newId: () => `id${Math.random().toString(36).slice(2)}`,
}));

import { appStore, DEFAULT_SETTINGS, loadSettings, updateSettings } from '../src/renderer/state/app';

describe('the settings file at start-up', () => {
  it('keeps the values of this version', async () => {
    saved.value = { variant: 'd110', modelName: 'M2 H', densityByModel: { 'M2 H': 4 }, threshold: 100, gridMm: 1, flip180: true, theme: 'dark', snap: false, autoLabelSize: false, printArea: false, language: 'de' };
    await loadSettings();
    const s = appStore.get().settings;
    expect(s.variant).toBe('d110');
    expect(s.modelName).toBe('M2 H');
    expect(s.densityByModel).toEqual({ 'M2 H': 4 });
    expect(s.threshold).toBe(100);
    expect(s.gridMm).toBe(1);
    expect(s.flip180).toBe(true);
    expect(s.theme).toBe('dark');
    expect(s.snap).toBe(false);
    expect(s.autoLabelSize).toBe(false);
    expect(s.printArea).toBe(false);
    expect(s.language).toBe('de');
  });

  it('falls back to the defaults for values that an older version could have written', async () => {
    saved.value = {
      variant: 'evil',
      modelName: 'M2_H',
      densityByModel: { 'M2 H': 99, 'No Such Model': 3, B1: 2 },
      threshold: 999,
      gridMm: -5,
      flip180: 'yes',
      theme: 'pink',
      autoLabelSize: 1,
      language: 'xx',
    };
    await loadSettings();
    const s = appStore.get().settings;
    expect(s.variant).toBe(DEFAULT_SETTINGS.variant);
    expect(s.modelName).toBe(DEFAULT_SETTINGS.modelName);
    expect(s.densityByModel).toEqual({ B1: 2 });
    expect(s.threshold).toBe(DEFAULT_SETTINGS.threshold);
    expect(s.gridMm).toBe(DEFAULT_SETTINGS.gridMm);
    expect(s.flip180).toBe(DEFAULT_SETTINGS.flip180);
    expect(s.theme).toBe(DEFAULT_SETTINGS.theme);
    expect(s.autoLabelSize).toBe(DEFAULT_SETTINGS.autoLabelSize);
    expect(s.language).toBeUndefined();
  });

  it('uses the defaults when the file is not an object', async () => {
    saved.value = 'not the settings';
    await loadSettings();
    expect(appStore.get().settings).toEqual(DEFAULT_SETTINGS);
  });
});

describe('saving settings after start-up', () => {
  it('writes back the values that this version does not use, until the user changes that setting', async () => {
    saved.value = { variant: 'future', threshold: 300, newerSetting: 'x', densityByModel: { B1: 3, 'Z9 Future': 5 }, theme: 'light' };
    await loadSettings();
    expect(appStore.get().settings.variant).toBe(DEFAULT_SETTINGS.variant);
    updateSettings({ theme: 'dark' });
    expect(saved.written).toMatchObject({ theme: 'dark', variant: 'future', threshold: 300, newerSetting: 'x', densityByModel: { B1: 3, 'Z9 Future': 5 } });
    updateSettings({ threshold: 120, densityByModel: { B1: 4 } });
    expect(saved.written).toMatchObject({ threshold: 120, variant: 'future', densityByModel: { B1: 4, 'Z9 Future': 5 } });
  });
});

describe('settings map keys with the names of object properties', () => {
  it('writes back a map key such as constructor that this version does not use', async () => {
    saved.value = { densityByModel: { B1: 3, constructor: 2 } };
    await loadSettings();
    updateSettings({ theme: 'dark' });
    expect(Object.prototype.hasOwnProperty.call(saved.written?.densityByModel, 'constructor')).toBe(true);
    expect((saved.written?.densityByModel as Record<string, unknown>).constructor).toBe(2);
  });
});
