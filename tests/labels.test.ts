import { describe, expect, it } from 'vitest';
import { savesAsNewLabel } from '../src/renderer/state/saveRules';
import { noPrintEdges, compatibleLabels, editorSize, findLabelByBarcode, findNoPrintLabel, hasConfirmedLabels, LABELS, physicalSize, reportedLength, rollNoPrint, rollSizeOk } from '../src/printer/labels';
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

describe('parts of a label that do not print', () => {
  it('are inside the label in the roll list', () => {
    for (const l of LABELS.filter((x) => x.noPrintMm)) {
      const p = l.noPrintMm!;
      expect((p.headStart ?? 0) + (p.headEnd ?? 0)).toBeLessThan(l.widthMm - 3);
      expect((p.front ?? 0) + (p.back ?? 0)).toBeLessThan(l.lengthMm - 3);
      for (const v of Object.values(p)) expect(v).toBeGreaterThan(0);
    }
  });

  it('turn to the screen by the print direction of the model', () => {
    const roll = { noPrintMm: { headStart: 1, headEnd: 2, front: 3, back: 4 } };
    // Printers that do not turn the image (direction 0).
    expect(noPrintEdges(roll, findModelByName('M2 H')!)).toEqual({ left: 1, right: 2, top: 3, bottom: 4 });
    expect(noPrintEdges(roll, findModelByName('B21')!)).toEqual({ left: 1, right: 2, top: 3, bottom: 4 });
    // Printers that feed the label sideways.
    expect(noPrintEdges(roll, { ...findModelByName('D110')!, printDirection: 90 })).toEqual({ bottom: 1, top: 2, left: 3, right: 4 });
    expect(noPrintEdges(roll, { ...findModelByName('D110')!, printDirection: 270 })).toEqual({ top: 1, bottom: 2, right: 3, left: 4 });
    // A design turned 90° on a printer that feeds sideways (see turnedModel).
    expect(noPrintEdges(roll, { ...findModelByName('D110')!, printDirection: 180 })).toEqual({ right: 1, left: 2, bottom: 3, top: 4 });
    expect(noPrintEdges({}, findModelByName('M2 H')!)).toBeUndefined();
    expect(noPrintEdges({ noPrintMm: {} }, findModelByName('M2 H')!)).toBeUndefined();
  });

  it('turn back from the screen to the printer side for every print direction', () => {
    const roll = { headStart: 1, headEnd: 2, front: 3, back: 4 };
    for (const direction of [0, 90, 180, 270]) {
      const model = { ...findModelByName('D110')!, printDirection: direction };
      expect(rollNoPrint(noPrintEdges({ noPrintMm: roll }, model), model)).toEqual(roll);
    }
    expect(rollNoPrint(undefined, findModelByName('M2 H')!)).toEqual({});
  });

  it('put the clear film of the M2 wrap labels at the left of the label', () => {
    expect(noPrintEdges(findNoPrintLabel(34, 25)!, findModelByName('M2 H')!)).toEqual({ left: 21 });
    expect(noPrintEdges(findNoPrintLabel(42, 30)!, findModelByName('M3')!)).toEqual({ left: 27 });
  });

  it('know the 34 × 25 mm wrap roll by its RFID barcode', () => {
    expect(findLabelByBarcode('072026180')).toMatchObject({ widthMm: 34, lengthMm: 25, noPrintMm: { headStart: 21 }, series: ['M2', 'M3'] });
  });

  it('are found for a roll that the printer reports', () => {
    expect(findNoPrintLabel(34, 25)).toMatchObject({ noPrintMm: { headStart: 21 } });
    // The same wrap label in white and in yellow.
    expect(findNoPrintLabel(42, 30)).toMatchObject({ noPrintMm: { headStart: 27 } });
    expect(findNoPrintLabel(50, 30)).toBeUndefined();
    expect(findNoPrintLabel(24, 20)).toBeUndefined();
  });

  it('take the gap off a reported length only when that gives a roll of the model', () => {
    const b21 = findModelByName('B21')!;
    const m2 = findModelByName('M2 H')!;
    expect(reportedLength(50, 33, 3, b21)).toBe(30);
    expect(reportedLength(34, 28, 3, m2)).toBe(25);
    // A real roll size stays as it is.
    expect(reportedLength(50, 30, 3, b21)).toBe(30);
    // A size that is not a roll either way stays as it is.
    expect(reportedLength(47, 61, 3, b21)).toBe(61);
    expect(reportedLength(50, 33, 0, b21)).toBe(33);
  });

  it('keep valid edges in a label file and drop bad ones', () => {
    const base = { widthMm: 25, heightMm: 34, canvas: { objects: [] } };
    expect(validateTemplate({ ...base, noPrintMm: { bottom: 21 } }).noPrintMm).toEqual({ bottom: 21 });
    expect(validateTemplate({ ...base, noPrintMm: { bottom: 40, top: -1, left: 'x', right: 5 } }).noPrintMm).toEqual({ right: 5 });
    expect(validateTemplate({ ...base, noPrintMm: [21] }).noPrintMm).toBeUndefined();
    expect(validateTemplate(base).noPrintMm).toBeUndefined();
  });

  it('keep a design turned 90° only when the file says true', () => {
    const base = { widthMm: 25, heightMm: 34, canvas: { objects: [] } };
    expect(validateTemplate({ ...base, turned: true }).turned).toBe(true);
    expect(validateTemplate({ ...base, turned: 'yes' }).turned).toBeUndefined();
    expect(validateTemplate(base).turned).toBeUndefined();
  });
});
