import { describe, expect, it } from 'vitest';
import { savesAsNewLabel } from '../src/renderer/state/saveRules';
import { clearEdges, compatibleLabels, editorSize, findLabelByBarcode, findWrapLabel, hasConfirmedLabels, LABELS, physicalSize, rollSizeOk } from '../src/printer/labels';
import { validateTemplate } from '../src/renderer/editor/validate';
import { findModelByName, MODELS } from '../src/printer/models';

const model = (name: string) => {
  const m = findModelByName(name);
  if (!m) throw new Error(`No model ${name}`);
  return m;
};

const has = (name: string, w: number, l: number) => compatibleLabels(model(name)).some((r) => r.widthMm === w && r.lengthMm === l);

describe('label catalogue', () => {
  it('names only series and models that exist', () => {
    const known = new Set([...MODELS.map((m) => m.series), ...MODELS.map((m) => m.name)]);
    for (const l of LABELS) for (const s of l.series) expect(known, `${s} in ${l.widthMm}x${l.lengthMm}`).toContain(s);
  });

  it('links each barcode to one roll only', () => {
    const seen = new Map<string, string>();
    for (const l of LABELS) {
      for (const b of l.barcodes ?? []) {
        expect(seen.has(b), b).toBe(false);
        seen.set(b, `${l.widthMm}x${l.lengthMm}`);
      }
    }
  });

  it('lists rolls for every NIIMBOT protocol model that takes labels', () => {
    // Card and tube printers take PVC tags and tube only. No roll sizes are sourced for them.
    const empty = MODELS.filter((m) => m.protocol === 'niimbot' && compatibleLabels(m).length === 0).map((m) => m.name);
    expect(empty.sort()).toEqual(['P1', 'P18', 'P1S']);
  });

  it('marks models without sourced rolls', () => {
    expect(hasConfirmedLabels(model('B1'))).toBe(true);
    expect(hasConfirmedLabels(model('C1'))).toBe(false);
  });

  it('gives each printer family its own rolls', () => {
    expect(has('D110', 12, 40)).toBe(true);
    expect(has('D110', 50, 30)).toBe(false);
    expect(has('B1', 50, 30)).toBe(true);
    expect(has('B1', 12, 40)).toBe(false);
    expect(has('B3S', 70, 100)).toBe(true);
    expect(has('D101', 25, 60)).toBe(true);
    expect(has('B4', 100, 150)).toBe(true);
  });

  it('leaves out label types that a model cannot use', () => {
    // The A1 Pro takes continuous and perforated media only.
    for (const l of compatibleLabels(model('A1 Pro'))) expect([3, 4]).toContain(l.type);
  });

  it('finds a roll by its RFID barcode', () => {
    expect(findLabelByBarcode('6972842743589')).toMatchObject({ widthMm: 15, lengthMm: 30 });
    expect(findLabelByBarcode('0000000000000')).toBeUndefined();
  });

  it('turns the label on screen for printers that feed sideways', () => {
    expect(editorSize(12, 40, model('D110'))).toEqual({ widthMm: 40, heightMm: 12 });
    expect(editorSize(50, 30, model('B1'))).toEqual({ widthMm: 50, heightMm: 30 });
    expect(physicalSize(40, 12, model('D110'))).toEqual({ widthMm: 12, lengthMm: 40 });
  });
});

describe('saving a renamed label', () => {
  it('saves a new label when the name of a saved label changed', () => {
    expect(savesAsNewLabel('abc', 'Freezer v2', 'Freezer')).toBe(true);
    expect(savesAsNewLabel('abc', 'Freezer', 'Freezer')).toBe(false);
    expect(savesAsNewLabel('abc', ' Freezer ', 'Freezer')).toBe(false);
  });

  it('saves a label that was never saved with its own new id', () => {
    expect(savesAsNewLabel('', 'Freezer', undefined)).toBe(false);
    expect(savesAsNewLabel('', 'Freezer v2', 'Freezer')).toBe(false);
  });
});

describe('saved roll sizes', () => {
  it('accepts only sizes inside the printer limits', () => {
    expect(rollSizeOk(50, 30)).toBe(true);
    expect(rollSizeOk(300, 500)).toBe(true);
    expect(rollSizeOk(1e9, 30)).toBe(false);
    expect(rollSizeOk(50, 501)).toBe(false);
    expect(rollSizeOk(0, 30)).toBe(false);
    expect(rollSizeOk(Number.NaN, 30)).toBe(false);
    expect(rollSizeOk('50', 30)).toBe(false);
  });
});

describe('self-laminating wrap labels', () => {
  it('have a clear part shorter than the label', () => {
    for (const l of LABELS.filter((x) => x.clearMm !== undefined)) {
      expect(l.clearMm).toBeGreaterThan(0);
      expect(l.clearMm!).toBeLessThan((l.clearAcross ? l.widthMm : l.lengthMm) - 3);
    }
  });

  it('put the clear part along the length or across the width', () => {
    const m2 = findModelByName('M2 H')!;
    const d110 = findModelByName('D110')!;
    expect(clearEdges({ clearMm: 21 }, m2)).toEqual({ bottom: 21 });
    expect(clearEdges({ clearMm: 21 }, d110)).toEqual({ right: 21 });
    // On the M2 H the 34 × 25 mm wrap label prints on the right and the left 21 mm is clear (issue 2).
    expect(clearEdges({ clearMm: 21, clearAcross: true }, m2)).toEqual({ left: 21 });
    // The D110 turns the image by 90°, so the first dot of the head is at the bottom of the screen.
    expect(clearEdges({ clearMm: 21, clearAcross: true }, d110)).toEqual({ bottom: 21 });
    expect(clearEdges({}, m2)).toBeUndefined();
  });

  it('are found for a roll that the printer reports', () => {
    expect(findWrapLabel(34, 25)).toMatchObject({ clearMm: 21, clearAcross: true });
    // The same wrap label in white and in yellow.
    expect(findWrapLabel(42, 30)).toMatchObject({ clearMm: 27 });
    expect(findWrapLabel(50, 30)).toBeUndefined();
    expect(findWrapLabel(24, 20)).toBeUndefined();
  });

  it('keep valid clear edges in a label file and drop bad ones', () => {
    const base = { widthMm: 25, heightMm: 34, canvas: { objects: [] } };
    expect(validateTemplate({ ...base, clearMm: { bottom: 21 } }).clearMm).toEqual({ bottom: 21 });
    expect(validateTemplate({ ...base, clearMm: { bottom: 40, top: -1, left: 'x', right: 5 } }).clearMm).toEqual({ right: 5 });
    expect(validateTemplate({ ...base, clearMm: [21] }).clearMm).toBeUndefined();
    expect(validateTemplate(base).clearMm).toBeUndefined();
  });
});
