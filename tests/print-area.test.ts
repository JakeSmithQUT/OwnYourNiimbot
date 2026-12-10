import { describe, expect, it } from 'vitest';
import { cleanNoPrintEdges, outsideArea, printArea, shownNoPrintEdges } from '../src/printer/printArea';
import { noPrintEdges, editorSize, findNoPrintLabel, physicalSize, rollNoPrint } from '../src/printer/labels';
import { fitToPrinthead, getPixel, rotateMono, type MonoImage } from '../src/printer/encoder';
import { findModelByName, modelToRemember, pixelsPerMm, printheadDots, printRotation, turnedModel, type PrinterModel } from '../src/printer/models';

/** A label image that is black inside the computed print area and white outside it. */
function labelImage(widthMm: number, heightMm: number, model: PrinterModel, flip: boolean): { img: MonoImage; cols: number; rows: number } {
  const dpm = pixelsPerMm(model.dpi);
  const cols = Math.round(widthMm * dpm);
  const rows = Math.round(heightMm * dpm);
  const a = printArea(widthMm, heightMm, model, flip);
  const bytesPerRow = Math.ceil(cols / 8);
  const data = new Uint8Array(bytesPerRow * rows);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const inside = x >= Math.round(a.x * dpm) && x < Math.round((a.x + a.width) * dpm) && y >= Math.round(a.y * dpm) && y < Math.round((a.y + a.height) * dpm);
      if (inside) data[y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return { img: { cols, rows, bytesPerRow, data }, cols, rows };
}

/** Runs the real print pipeline and checks that every printed dot is black, so the area is exactly what prints. */
function printsWholeArea(widthMm: number, heightMm: number, model: PrinterModel, flip = false): boolean {
  const { img } = labelImage(widthMm, heightMm, model, flip);
  const rotation = printRotation(model) + (flip ? 180 : 0);
  const printed = fitToPrinthead(rotateMono(img, rotation), printheadDots(model), model.align);
  for (let y = 0; y < printed.rows; y++) for (let x = 0; x < printed.cols; x++) if (!getPixel(printed, x, y)) return false;
  return true;
}

describe('print area', () => {
  const h1s = findModelByName('H1S')!;
  const b1 = findModelByName('B1')!;

  it('gives the middle 12 mm of a 15 mm label on the H1S', () => {
    const a = printArea(51.1, 15, h1s);
    expect(a).toMatchObject({ x: 0, y: 1.5, width: 51.1, height: 12, clipped: true, headMm: 12, sideways: true });
  });

  it('gives the whole label when the label fits the head', () => {
    expect(printArea(30, 12, h1s).clipped).toBe(false);
    expect(printArea(40, 30, b1)).toMatchObject({ x: 0, y: 0, width: 40, height: 30, clipped: false });
  });

  it('gives the middle 48 mm of a 50 mm label on the B1', () => {
    expect(printArea(50, 30, b1)).toMatchObject({ x: 1, y: 0, width: 48, height: 30, clipped: true, sideways: false });
  });

  it('matches the real print pipeline for every alignment, direction and the 180° option', () => {
    const variants: PrinterModel[] = [];
    for (const base of [h1s, b1]) {
      for (const align of ['left', 'center', 'right'] as const) {
        for (const printDirection of [0, 90, 180, 270]) variants.push({ ...base, align, printDirection });
      }
    }
    // A wide and a tall label for each variant. Both are wider than the H1S head in one direction and wider than the B1 head in the other.
    for (const m of variants) {
      for (const flip of [false, true]) {
        for (const [w, h] of [[51.1, 15], [15, 51.1], [60, 52]]) {
          expect(printsWholeArea(w, h, m, flip), `${m.name} ${m.align} ${m.printDirection} flip=${flip} ${w}x${h}`).toBe(true);
        }
      }
    }
  });

  it('finds rectangles that go outside the area', () => {
    const a = printArea(51.1, 15, h1s);
    expect(outsideArea({ x: 5, y: 2, width: 20, height: 10 }, a)).toBe(false);
    expect(outsideArea({ x: 5, y: 0.5, width: 20, height: 5 }, a)).toBe(true);
    expect(outsideArea({ x: 5, y: 10, width: 20, height: 4.5 }, a)).toBe(true);
    expect(outsideArea({ x: 5, y: 0, width: 20, height: 15 }, printArea(30, 12, h1s))).toBe(false);
  });
});

describe('the last connected printer', () => {
  it('keeps the model of a connected NIIMBOT printer', () => {
    expect(modelToRemember({ name: 'H1S', protocol: 'niimbot' }, 'B1')).toBe('H1S');
    expect(modelToRemember({ name: 'H1S', protocol: 'niimbot' }, 'H1S')).toBeUndefined();
    expect(modelToRemember(undefined, 'H1S')).toBeUndefined();
    expect(modelToRemember({ name: 'Other', protocol: 'zicox' }, 'H1S')).toBeUndefined();
  });
});

describe('edges of a label that do not print', () => {
  const m2 = findModelByName('M2 H')!;

  it('leaves out the clear film at the bottom of the label', () => {
    const a = printArea(25, 34, m2, false, { bottom: 21 });
    expect(a).toMatchObject({ x: 0, y: 0, width: 25, height: 13, clipped: true });
  });

  it('keeps the print head limit and the clear edge together', () => {
    const d110 = findModelByName('D110')!;
    const head = printArea(40, 15, d110);
    const a = printArea(40, 15, d110, false, { right: 10 });
    expect(a.x).toBeCloseTo(head.x);
    expect(a.x + a.width).toBeCloseTo(Math.min(head.x + head.width, 30));
    expect(a.clipped).toBe(true);
  });

  it('keeps the right 13 mm of the 34 × 25 mm wrap label on the M2 H', () => {
    const roll = findNoPrintLabel(34, 25)!;
    const { widthMm, heightMm } = editorSize(roll.widthMm, roll.lengthMm, m2);
    const a = printArea(widthMm, heightMm, m2, false, noPrintEdges(roll, m2));
    expect(a).toMatchObject({ x: 21, y: 0, width: 13, height: 25, clipped: true });
  });

  it('moves the clear film to the other side when the print is turned 180°', () => {
    const a = printArea(34, 25, m2, true, { left: 21 });
    expect(a).toMatchObject({ x: 0, y: 0, width: 13, height: 25 });
    expect(printArea(25, 34, m2, true, { bottom: 21 })).toMatchObject({ y: 21, height: 13 });
  });

  it('match the edges of the printed image for every print direction', () => {
    // A dot on each screen edge that noPrintEdges gives must reach that edge of the image the printer gets.
    const base = findModelByName('D110')!;
    for (const direction of [0, 90, 180, 270]) {
      for (const flip of [false, true]) {
        const model = { ...base, printDirection: direction };
        const cols = 8;
        const rows = 6;
        const at = (edge: string) => (edge === 'left' ? [0, 3] : edge === 'right' ? [cols - 1, 3] : edge === 'top' ? [4, 0] : [4, rows - 1]);
        const rotation = (printRotation(model) + (flip ? 180 : 0)) % 360;
        for (const [physical, edge] of [['headStart', 'left'], ['headEnd', 'right'], ['front', 'top'], ['back', 'bottom']] as const) {
          const shown = shownNoPrintEdges(noPrintEdges({ noPrintMm: { [physical]: 1 } }, model), flip)!;
          const screenEdge = Object.keys(shown)[0];
          const img: MonoImage = { cols, rows, bytesPerRow: 1, data: new Uint8Array(rows) };
          const [x, y] = at(screenEdge!);
          img.data[y] |= 0x80 >> x;
          const out = rotateMono(img, rotation);
          let found: [number, number] | undefined;
          for (let yy = 0; yy < out.rows; yy++) for (let xx = 0; xx < out.cols; xx++) if (getPixel(out, xx, yy)) found = [xx, yy];
          const [px, py] = found!;
          const onEdge = edge === 'left' ? px === 0 : edge === 'right' ? px === out.cols - 1 : edge === 'top' ? py === 0 : py === out.rows - 1;
          expect(onEdge, `${physical} at direction ${direction}${flip ? ' turned 180°' : ''}`).toBe(true);
        }
      }
    }
  });

  it('show mirrored when the print is turned 180°', () => {
    expect(shownNoPrintEdges({ left: 21, top: 2 }, true)).toEqual({ right: 21, bottom: 2 });
    expect(shownNoPrintEdges(shownNoPrintEdges({ left: 21 }, true), true)).toEqual({ left: 21 });
    expect(shownNoPrintEdges({ left: 21 }, false)).toEqual({ left: 21 });
  });

  it('drop edges that do not fit a new label size', () => {
    expect(cleanNoPrintEdges({ left: 21, bottom: 5 }, 34, 25)).toEqual({ left: 21, bottom: 5 });
    expect(cleanNoPrintEdges({ left: 21, bottom: 5 }, 20, 25)).toEqual({ bottom: 5 });
    expect(cleanNoPrintEdges({ left: 0 }, 20, 25)).toBeUndefined();
  });

  it('ignores edges that leave nothing to print', () => {
    expect(printArea(25, 34, m2, false, { bottom: 34 })).toEqual(printArea(25, 34, m2));
    expect(printArea(25, 34, m2, false, { top: 20, bottom: 20 })).toEqual(printArea(25, 34, m2));
  });

  it('finds elements on the clear film', () => {
    const a = printArea(25, 34, m2, false, { bottom: 21 });
    expect(outsideArea({ x: 2, y: 2, width: 20, height: 9 }, a)).toBe(false);
    expect(outsideArea({ x: 2, y: 10, width: 20, height: 9 }, a)).toBe(true);
  });
});

describe('a design turned 90°', () => {
  const m2 = findModelByName('M2 H')!;

  it('turns the print direction by 90° and keeps everything else', () => {
    expect(turnedModel(m2, false)).toBe(m2);
    expect(turnedModel(m2, true)).toMatchObject({ name: 'M2 H', dpi: 300, printDirection: 90 });
    expect(turnedModel(m2, true)).toBe(turnedModel(m2, true));
    expect(printRotation(turnedModel(findModelByName('D110')!, true))).toBe(180);
    expect(printRotation(turnedModel({ ...m2, printDirection: 270 }, true))).toBe(0);
  });

  it('shows the 34 × 25 mm wrap label upright, with the white part at the top', () => {
    const model = turnedModel(m2, true);
    const roll = findNoPrintLabel(34, 25)!;
    const size = editorSize(roll.widthMm, roll.lengthMm, model);
    expect(size).toEqual({ widthMm: 25, heightMm: 34 });
    expect(physicalSize(size.widthMm, size.heightMm, model)).toEqual({ widthMm: 34, lengthMm: 25 });
    const edges = noPrintEdges(roll, model);
    expect(edges).toEqual({ bottom: 21 });
    expect(rollNoPrint(edges, model)).toEqual({ headStart: 21 });
    expect(printArea(25, 34, model, false, edges)).toMatchObject({ x: 0, y: 0, width: 25, height: 13, clipped: true, sideways: true });
    // Turned 180°, the white part is at the bottom of the screen.
    expect(printArea(25, 34, model, true, edges)).toMatchObject({ y: 21, height: 13 });
  });

  it('prints the top of the screen on the white part of the roll', () => {
    // A dot at the top of the upright label must reach the head end of the printed image (its right side), as on the unturned label.
    const model = turnedModel(m2, true);
    const img: MonoImage = { cols: 8, rows: 12, bytesPerRow: 1, data: new Uint8Array(12) };
    img.data[0] |= 0x80 >> 4;
    const out = rotateMono(img, printRotation(model));
    expect(out.cols).toBe(12);
    let found = -1;
    for (let y = 0; y < out.rows; y++) for (let x = 0; x < out.cols; x++) if (getPixel(out, x, y)) found = x;
    expect(found).toBe(out.cols - 1);
  });

  it('matches the real print pipeline when turned, for every direction and alignment', () => {
    for (const base of [findModelByName('H1S')!, findModelByName('B1')!]) {
      for (const align of ['left', 'center', 'right'] as const) {
        for (const printDirection of [0, 90, 270]) {
          const m = turnedModel({ ...base, align, printDirection }, true);
          for (const flip of [false, true]) {
            for (const [w, h] of [[51.1, 15], [15, 51.1], [60, 52]]) {
              expect(printsWholeArea(w, h, m, flip), `${base.name} ${align} ${printDirection} turned flip=${flip} ${w}x${h}`).toBe(true);
            }
          }
        }
      }
    }
  });
});
