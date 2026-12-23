// Festive templates: designs for holidays. The Templates page shows them under
// the Festive filter, in one group for each holiday. Each design gets its look
// from a border or a scene in festiveArt.ts. The text is plain text that the
// user can edit. The sample names are "Sam" and "Alex", as in the gift designs.

import { Line } from 'fabric';
import { art, box, circleArea, extentX, fitPt, hline, inset, onBaseline, pack, packInCircle, rect, rows, shift, text, type Box, type Circle, type Part } from './layout';
import { MEDIUM, NARROW, pad, ROUND, SMALL, type Size, type TemplateDesign } from './kit';
import { F } from './presets';
import * as orn from './ornaments';
import * as fa from './festiveArt';

const C = 'Celebrations and seasons' as const;

const full = (w: number, h: number) => box(0, 0, w, h);
/** Square labels and tall labels get their picture above the text. */
const stacked = (w: number, h: number) => h >= w;
/** Top and bottom of a row that a picture fills, for pack(). */
const span = (b: Box): [number, number] => [b.y, b.y + b.h];
/** The largest square in the middle of a box. */
const mid = (b: Box, side = Math.min(b.w, b.h)): Box => box(b.x + (b.w - side) / 2, b.y + (b.h - side) / 2, side, side);

/** Makes text and lines white, for a dark label. */
function light(p: Part): Part {
  if (p instanceof Promise) return p;
  p.set(p instanceof Line ? { stroke: '#ffffff' } : { fill: '#ffffff' });
  return p;
}

interface NameStyle {
  /** Font of the captions. Without it, the captions are small spaced capitals, which stay sharp beside a script name. */
  captionFont?: string;
  nameFont?: string;
  /** Height of the captions as a part of the row, for a row that is much higher than a caption needs. */
  share?: number;
}

/**
 * Rows with a caption and a name on a fine line, such as "To" and "From".
 * The rows share their font sizes, and the names start where the longest
 * caption ends.
 */
function nameRows(boxes: Box[], list: [string, string][], o: NameStyle = {}): Part[][] {
  const nameFont = o.nameFont ?? F.script;
  const caps = !o.captionFont;
  // A handwriting font is thin at the size of a caption, so its captions are bold.
  const style = caps ? { font: F.sans, bold: true, spacing: 120 } : { font: o.captionFont, bold: o.captionFont === F.hand };
  const share = o.share ?? (caps ? 0.58 : 0.75);
  const label = (c: string) => (caps ? c.toUpperCase() : c);
  const captionBoxes = boxes.map((b) => box(b.x, b.y + b.h * (1 - share), b.w * 0.42, b.h * share));
  const captionPt = Math.min(...list.map(([c], i) => fitPt(label(c), captionBoxes[i], style)));
  const captions = list.map(([c], i) => text(captionBoxes[i], label(c), { ...style, valign: 'bottom', maxPt: captionPt }));
  const wide = Math.max(...captions.map((c) => {
    const x = extentX(c);
    return x ? x[1] - x[0] : 0;
  }));
  const gap = Math.max(0.9, wide * 0.2);
  const nameBoxes = boxes.map((b) => box(b.x + wide + gap, b.y, b.w - wide - gap, b.h));
  const namePt = Math.min(...list.map(([, v], i) => fitPt(v, nameBoxes[i], { font: nameFont, bold: true })));
  return list.map(([, v], i) => {
    const r = nameBoxes[i];
    return [...onBaseline([captions[i], text(r, v, { font: nameFont, bold: true, valign: 'bottom', maxPt: namePt })]), hline(r.x, r.y + r.h - 0.2, r.w, { width: 0.25 })];
  });
}

const TO_FROM: [string, string][] = [['To', 'Sam'], ['From', 'Alex']];
const TAGS: Size[] = [[40, 60], [50, 70], [50, 80], [40, 70], [40, 80]];

// ---------- Christmas ----------

const CHRISTMAS: TemplateDesign[] = [
  {
    id: 'xmas-holly-corners',
    name: 'Holly corners',
    category: C,
    holiday: 'Christmas',
    description: 'Double frame with a sprig of holly on two corners, a script greeting and lines for "to" and "from".',
    fonts: [F.formal, F.sans, F.script],
    sizes: [[50, 30], [40, 30], [60, 40], [70, 40], [50, 50], [40, 60], [50, 70], [50, 80]],
    build: (w, h) => {
      const reach = fa.hollyReach(w, h);
      const a = inset(full(w, h), reach, reach * 0.94);
      const two = stacked(w, h);
      const [title, rule, to, from] = rows(a, [two ? 3 : 1.7, 0.45, 1, 1], 0.4);
      return [
        ...art(full(w, h), fa.hollyFrame(w, h)),
        ...pack(
          [
            text(title, two ? 'Merry\nChristmas' : 'Merry Christmas', { font: F.formal, bold: true, align: 'center' }),
            art(inset(rule, rule.w * 0.22, 0), fa.sparkles(rule.w * 0.56, rule.h)),
            ...nameRows([to, from].map((b) => inset(b, a.w * 0.07, 0)), TO_FROM),
          ],
          a,
          0.4,
          [undefined, span(rule)],
        ),
      ];
    },
  },
  {
    id: 'xmas-fairy-lights',
    name: 'Fairy lights',
    category: C,
    holiday: 'Christmas',
    description: 'A string of lights across the top and a script greeting. The larger labels have lines for "to" and "from".',
    fonts: [F.retro, F.hand],
    sizes: [...MEDIUM, ...SMALL, [40, 12], [75, 12], [40, 14], [50, 15], [30, 15]],
    build: (w, h) => {
      const strip = h <= 16;
      const bh = strip ? h * 0.44 : Math.max(6, Math.min(9, h * 0.3));
      const p = strip ? 0.8 : pad(w, h);
      const a = box(p, bh + 0.3, w - 2 * p, h - bh - 0.3 - p);
      const string = art(box(0, 0, w, bh), fa.lights(w, bh));
      const title = (b: Box) => text(b, 'Merry & Bright', { font: F.retro, align: 'center' });
      if (strip) return [...string, ...title(a)];
      if (h <= 20) {
        const [t, s] = rows(a, [1.5, 0.9], 0.3);
        return [...string, ...pack([title(t), text(s, 'with love from Alex', { font: F.hand, bold: true, align: 'center' })], a, 0.3)];
      }
      const [t, to, from] = rows(a, [1.5, 1, 1], 0.4);
      const names = inset(box(a.x, to.y, a.w, from.y + from.h - to.y), a.w * 0.08, 0);
      return [...string, ...pack([title(t), ...nameRows(rows(names, [1, 1], 0.4), TO_FROM, { captionFont: F.hand, nameFont: F.hand })], a, 0.4)];
    },
  },
  {
    id: 'xmas-candy-stripes',
    name: 'Candy cane stripes',
    category: C,
    holiday: 'Christmas',
    description: 'A border of candy cane stripes, two crossed candy canes and lines for "to" and "from".',
    fonts: [F.round, F.hand],
    sizes: [...MEDIUM, ...SMALL, [50, 50], [40, 60]],
    build: (w, h) => {
      const a = inset(full(w, h), fa.stripeBorder(w, h) + 1.3);
      const frame = art(full(w, h), fa.candyFrame(w, h));
      const head = (b: Box) => text(b, 'MERRY CHRISTMAS', { font: F.round, bold: true, align: 'center', spacing: 60 });
      const names = (b: Box[]) => nameRows(b, TO_FROM, { captionFont: F.round, nameFont: F.hand });
      if (stacked(w, h)) {
        const [pic, top, to, from] = rows(a, [2.4, 0.8, 1, 1], 0.5);
        const sq = mid(pic);
        return [...frame, ...pack([art(sq, fa.candyCanes(sq.w, sq.h)), head(top), ...names([to, from])], a, 0.5, [span(pic)])];
      }
      const [top, lower] = rows(a, [0.8, 2.2], 0.5);
      const side = Math.min(lower.h, a.w * 0.3);
      const sq = box(a.x + 0.4, lower.y + (lower.h - side) / 2, side, side);
      const body = box(sq.x + side + 1.4, lower.y, a.x + a.w - sq.x - side - 2.2, lower.h);
      return [...frame, ...head(top), ...art(sq, fa.candyCanes(side, side)), ...pack(names(rows(body, [1, 1], 0.4)), body, 0.4)];
    },
  },
  {
    id: 'xmas-nordic-knit',
    name: 'Nordic knit',
    category: C,
    holiday: 'Christmas',
    description: 'Two bands of knitted stars and trees, as on a winter jumper, with a heading between them.',
    fonts: [F.bebas, F.hand],
    sizes: [...MEDIUM, ...SMALL, [80, 50]],
    build: (w, h) => {
      // A stitch is 2 or 3 printer dots, and the bands start on a dot, so the stitches print as sharp squares.
      const stitch = h >= 38 ? 0.375 : 0.25;
      const bh = fa.KNIT_ROWS * stitch;
      const edge = h <= 20 ? 0.5 : 0.75;
      const a = box(2, edge + bh + 0.6, w - 4, h - 2 * (edge + bh + 0.6));
      const bands = [...art(box(0, edge, w, bh), fa.knitBand(w, bh, 'mixed')), ...art(box(0, h - edge - bh, w, bh), fa.knitBand(w, bh, 'mixed'))];
      const title = (b: Box) => text(b, 'WARM WISHES', { font: F.bebas, align: 'center', spacing: 140 });
      if (a.h < 9) return [...bands, ...title(a)];
      const [t, s] = rows(a, [1.5, 1], 0.3);
      return [...bands, ...pack([title(t), text(s, 'made with love by Sam', { font: F.hand, bold: true, align: 'center' })], a, 0.3)];
    },
  },
  {
    id: 'xmas-santa-mail',
    name: 'Santa mail',
    category: C,
    holiday: 'Christmas',
    description: 'An airmail border, a stamp with a postmark, and a line for the name of the child.',
    fonts: [F.bebas, F.sans, F.script, F.mono],
    sizes: [...MEDIUM, [80, 50]],
    build: (w, h) => {
      const a = inset(full(w, h), fa.stripeBorder(w, h) * 0.9 + 1.2);
      const sh = a.h * 0.58;
      const sw = sh * 0.8;
      const stamp = box(a.x + a.w - sw, a.y, sw, sh);
      const ring = sh * 0.62;
      const mark = box(stamp.x - ring * 0.62, a.y + sh * 0.2, ring * 0.62 + sw * 0.7, ring);
      const left = box(a.x, a.y, mark.x - a.x - 0.8, a.h * 0.64);
      const [head, name] = rows(left, [0.8, 1.5], 0.5);
      const foot = box(a.x, a.y + a.h * 0.7, a.w, a.h * 0.3);
      return [
        ...art(full(w, h), fa.airmailFrame(w, h)),
        ...art(stamp, fa.stamp(sw, sh, 'tree')),
        ...art(mark, fa.postmark(mark.w, mark.h)),
        ...text(head, 'SPECIAL DELIVERY', { font: F.bebas, spacing: 80 }),
        ...nameRows([name], [['To', 'Sam']], { share: 0.4 }).flat(),
        ...text(foot, 'FROM SANTA · NORTH POLE', { font: F.mono, bold: true, align: 'center' }),
      ];
    },
  },
  {
    id: 'xmas-wreath-seal',
    name: 'Wreath seal',
    category: C,
    holiday: 'Christmas',
    description: 'Round wreath of leaves and berries with a bow, and a script greeting in the middle.',
    fonts: [F.formal],
    sizes: ROUND,
    round: true,
    build: (w, h) => {
      const d = Math.min(w, h);
      const ring: Circle = { cx: w / 2, cy: h / 2 - d * 0.035, r: d * 0.275 };
      const wreath = art(full(w, h), fa.wreath(w, h));
      if (d < 30) return [...wreath, ...text(inset(circleArea(ring), 0, ring.r * 0.2), 'Joy', { font: F.formal, bold: true, align: 'center' })];
      return [
        ...wreath,
        ...packInCircle(ring, [1, 1], 0.1, ([a, b]) => {
          const pt = Math.min(fitPt('Merry', a, { font: F.formal, bold: true }), fitPt('Christmas', b, { font: F.formal, bold: true }));
          return [text(a, 'Merry', { font: F.formal, bold: true, align: 'center', maxPt: pt }), text(b, 'Christmas', { font: F.formal, bold: true, align: 'center', maxPt: pt })];
        }),
      ];
    },
  },
  {
    id: 'xmas-baubles',
    name: 'Hanging baubles',
    category: C,
    holiday: 'Christmas',
    description: 'A row of tree balls on threads of different lengths. Tall labels have lines for "to" and "from".',
    fonts: [F.classic, F.script],
    sizes: [[50, 30], [40, 30], [60, 40], [70, 40], ...TAGS],
    build: (w, h) => {
      const two = stacked(w, h);
      const bh = h * (two ? 0.42 : 0.5);
      const p = pad(w, h);
      const a = box(p, bh + 0.6, w - 2 * p, h - bh - 0.6 - p);
      const top = art(box(0, 0, w, bh), fa.baubleRow(w, bh));
      if (two) {
        const [title, to, from] = rows(a, [2.4, 1, 1], 0.5);
        return [...top, ...pack([text(title, 'MERRY\nCHRISTMAS', { font: F.classic, bold: true, align: 'center', spacing: 60, lineHeight: 1.05 }), ...nameRows([to, from], TO_FROM)], a, 0.5)];
      }
      const [title, sub] = rows(a, [1.4, 1], 0.3);
      return [...top, ...pack([text(title, 'MERRY CHRISTMAS', { font: F.classic, bold: true, align: 'center', spacing: 60 }), text(sub, 'with love from Alex', { font: F.script, bold: true, align: 'center' })], a, 0.3)];
    },
  },
  {
    id: 'xmas-bauble-name',
    name: 'Name bauble',
    category: C,
    holiday: 'Christmas',
    description: 'Round tree ball with a name in white script between two lines.',
    fonts: [F.retro],
    sizes: ROUND,
    round: true,
    build: (w, h) => {
      // A margin, because the edge of a round label does not always print.
      const m = Math.max(0.6, h * 0.03);
      const a = box(m, m, w - 2 * m, h - 2 * m);
      const r = Math.min(a.w / 2, a.h / 2.6);
      const cy = h / 2 + r * 0.28;
      const band = box(w / 2 - r * 0.8, cy - r * 0.46, r * 1.6, r * 0.92);
      return [...art(a, fa.bauble(a.w, a.h, 'label')), ...text(band, 'Sam', { font: F.retro, align: 'center' }).map(light)];
    },
  },
  {
    id: 'xmas-winter-forest',
    name: 'Winter forest',
    category: C,
    holiday: 'Christmas',
    description: 'A row of pine trees on a snowy rise, under a tall hand-lettered heading.',
    fonts: [F.amatic, F.sans],
    sizes: [...MEDIUM, ...SMALL, [80, 50]],
    build: (w, h) => {
      const fh = h * 0.5;
      const p = pad(w, h);
      // The trees in the middle are low, so the text can go down a little past the top of the scene.
      const a = box(w * 0.1, p * 0.7, w * 0.8, h - fh - p * 0.7 + fh * 0.16);
      const scene = art(box(0, h - fh, w, fh), fa.forest(w, fh));
      const title = (b: Box) => text(b, 'LET IT SNOW', { font: F.amatic, bold: true, align: 'center', spacing: 60 });
      if (h <= 20) return [...scene, ...title(a)];
      const [t, s] = rows(a, [1.7, 0.6], 0.3);
      return [...scene, ...pack([title(t), text(s, 'WINTER WISHES FROM SAM', { font: F.sans, bold: true, align: 'center', spacing: 100 })], a, 0.3)];
    },
  },
  {
    id: 'xmas-gingerbread',
    name: 'Gingerbread icing',
    category: C,
    holiday: 'Christmas',
    description: 'Dark biscuit with a border of white piped icing, a gingerbread figure and white script.',
    fonts: [F.retro, F.sans],
    sizes: [...MEDIUM, ...SMALL, [50, 50]],
    build: (w, h) => {
      const a = inset(full(w, h), fa.icingDepth(w, h));
      const frame = art(full(w, h), fa.icingFrame(w, h));
      const title = (b: Box, split = false) => text(b, split ? 'Freshly\nbaked' : 'Freshly baked', { font: F.retro, align: 'center', lineHeight: 0.95 }).map(light);
      const sub = (b: Box) => text(b, 'MADE FOR SAM', { font: F.sans, bold: true, align: 'center', spacing: b.w < 20 ? 0 : 80 }).map(light);
      if (stacked(w, h)) {
        const [pic, t, s] = rows(a, [2.2, 1.1, 0.5], 0.5);
        const fig = box(pic.x + (pic.w - pic.h * 0.84) / 2, pic.y, pic.h * 0.84, pic.h);
        return [...frame, ...pack([art(fig, fa.gingerbread(fig.w, fig.h, true)), title(t), sub(s)], a, 0.5, [span(pic)])];
      }
      // The figure takes at most two fifths of the width, so that the text keeps its room on a short label.
      const fh = Math.min(a.h, (a.w * 0.4) / 0.84);
      const fig = box(a.x, a.y + (a.h - fh) / 2, fh * 0.84, fh);
      const body = box(fig.x + fig.w + 1, a.y, a.w - fig.w - 1, a.h);
      // White script on black fills in when it is small, so a body that is not wide has the heading on two lines.
      const split = body.h >= body.w * 0.8;
      const [t, s] = rows(body, split ? [2.6, 0.6] : [1.5, 0.7], 0.5);
      return [...frame, ...art(fig, fa.gingerbread(fig.w, fig.h, true)), ...pack([title(t, split), sub(s)], body, 0.5)];
    },
  },
  {
    id: 'xmas-nice-list',
    name: 'Nice list certificate',
    category: C,
    holiday: 'Christmas',
    description: 'A small certificate in a lace frame for a child on the nice list, signed by Santa.',
    fonts: [F.formal, F.sans, F.script],
    sizes: [[50, 30], [60, 40], [70, 40], [80, 50]],
    build: (w, h) => {
      const a = inset(full(w, h), fa.laceDepth(w, h) + 0.4, fa.laceDepth(w, h));
      const [head, title, rule, name, foot] = rows(a, [0.55, 1.9, 0.4, 1.15, 0.55], 0.35);
      const small = { font: F.sans, bold: true, align: 'center' as const, spacing: 120 };
      const pt = Math.min(fitPt('NORTH POLE RECORDS', head, small), fitPt('SIGNED: SANTA CLAUS', foot, small));
      const on = inset(name, name.w * 0.22, 0);
      return [
        ...art(full(w, h), fa.laceFrame(w, h)),
        ...pack(
          [
            text(head, 'NORTH POLE RECORDS', { ...small, maxPt: pt }),
            text(title, 'Nice List', { font: F.formal, bold: true, align: 'center' }),
            art(inset(rule, rule.w * 0.25, 0), fa.sparkles(rule.w * 0.5, rule.h)),
            [...text(name, 'Sam', { font: F.script, bold: true, align: 'center', valign: 'bottom' }), hline(on.x, on.y + on.h - 0.2, on.w, { width: 0.25 })],
            text(foot, 'SIGNED: SANTA CLAUS', { ...small, maxPt: pt }),
          ],
          a,
          0.35,
          [undefined, undefined, span(rule)],
        ),
      ];
    },
  },
  {
    id: 'xmas-reindeer-tag',
    name: 'Reindeer tag',
    category: C,
    holiday: 'Christmas',
    description: 'A reindeer face beside handwritten lines for "to" and "from", in a stitched frame. The narrow labels have the reindeer and one name.',
    fonts: [F.hand],
    sizes: [...MEDIUM, ...SMALL, ...NARROW],
    build: (w, h) => {
      const strip = h <= 16;
      const a = inset(full(w, h), strip ? 0.8 : 2.4);
      const side = Math.min(a.h, a.w * 0.42);
      const sq = box(a.x, a.y + (a.h - side) / 2, side, side);
      const body = box(a.x + side + 1.2, a.y, a.w - side - 1.2, a.h);
      const deer = art(sq, fa.reindeer(side, side));
      if (strip) {
        // The reindeer and the name are centred on the label as a group.
        const name = text(body, 'For Sam', { font: F.hand, bold: true });
        const x = extentX(name);
        return shift([...deer, ...name], x ? Math.max(0, (a.x + a.w - x[1]) / 2) : 0, 0);
      }
      const lines = inset(body, 0, body.h * 0.1);
      return [
        rect(inset(full(w, h), 0.9), { stroke: 0.35, radius: 2, dash: true }),
        ...deer,
        ...pack(nameRows(rows(lines, [1, 1], 0.6), TO_FROM, { captionFont: F.hand, nameFont: F.hand }), body, 0.6),
      ];
    },
  },
  {
    id: 'xmas-midnight-snow',
    name: 'Midnight snow',
    category: C,
    holiday: 'Christmas',
    description: 'A dark sky with large and small snowflakes, and a greeting in white script.',
    fonts: [F.formal, F.script],
    sizes: [...MEDIUM, ...SMALL],
    build: (w, h) => {
      const a = box(w * 0.17, h * 0.22, w * 0.66, h * 0.56);
      const [t, s] = rows(a, [1.7, 0.75], 0.3);
      return [
        ...art(full(w, h), fa.midnightSnow(w, h)),
        ...pack(
          [text(t, 'Silent Night', { font: F.formal, bold: true, align: 'center' }).map(light), text(s, 'to Sam, with love', { font: F.script, bold: true, align: 'center' }).map(light)],
          a,
          0.3,
        ),
      ];
    },
  },
  {
    id: 'xmas-santa-hat',
    name: 'Santa hat frame',
    category: C,
    holiday: 'Christmas',
    description: 'A heavy frame with a Santa hat on its corner, a script heading and a handwritten line.',
    fonts: [F.retro, F.hand],
    sizes: [...MEDIUM, ...SMALL],
    build: (w, h) => {
      const [x0, y0] = fa.hatInset(w, h);
      const hat = Math.min(w, h) * 0.42;
      const a = box(x0 + 1.8, y0 + 1.5, w - 2 * x0 - 3.6, h - y0 - x0 - 3);
      const [top, sub] = rows(a, [1.5, 1], 0.4);
      // The heading starts to the right of the hat.
      const from = Math.max(a.x, x0 + hat * 0.88);
      const t = box(from, top.y, a.x + a.w - from, top.h);
      return [
        ...art(full(w, h), fa.hatFrame(w, h)),
        ...pack([text(t, 'Ho ho ho!', { font: F.retro, align: 'center' }), text(sub, 'To Sam, love Santa', { font: F.hand, bold: true, align: 'center' })], a, 0.4),
      ];
    },
  },
  {
    id: 'xmas-gift-wrap',
    name: 'Wrapped parcel',
    category: C,
    holiday: 'Christmas',
    description: 'Spotted wrapping paper with a ribbon and a bow, and a paper tag with lines for "to" and "from".',
    fonts: [F.hand],
    sizes: [...MEDIUM, ...SMALL, [80, 50]],
    build: (w, h) => {
      const [x, y, tw, th] = fa.giftWrapTag(w, h);
      const cut = fa.tagCut(tw, th);
      const a = box(x + cut + 1.6, y + th * 0.1, tw - cut - 3, th * 0.8);
      return [
        ...art(full(w, h), fa.giftWrap(w, h)),
        ...art(box(x, y, tw, th), fa.tagPanel(tw, th)),
        ...pack(nameRows(rows(a, [1, 1], 0.5), TO_FROM, { captionFont: F.hand, nameFont: F.hand }), a, 0.5),
      ];
    },
  },
  {
    id: 'xmas-holly-strip',
    name: 'Holly strip',
    category: C,
    holiday: 'Christmas',
    description: 'A sprig of holly and a script greeting, for narrow labels. The longest label has a sprig at each end.',
    fonts: [F.formal],
    sizes: NARROW,
    build: (w, h) => {
      const a = inset(full(w, h), 0.8);
      const side = a.h;
      // Only a long label has room for a sprig at each end. The shortest labels have the greeting on two lines.
      const pair = w >= 60;
      const split = w < 36;
      const body = box(a.x + side + 0.6, a.y, a.w - (pair ? 2 : 1) * (side + 0.6), a.h);
      return [
        ...art(box(a.x, a.y, side, side), fa.holly(side, side)),
        ...(pair ? art(box(a.x + a.w - side, a.y, side, side), fa.holly(side, side)) : []),
        ...text(body, split ? 'Merry\nChristmas' : 'Merry Christmas', { font: F.formal, bold: true, align: 'center', lineHeight: 0.95 }),
      ];
    },
  },
];

// ---------- Chinese New Year ----------

const N = 'Chinese New Year' as const;

const CHINESE_NEW_YEAR: TemplateDesign[] = [
  {
    id: 'cny-fu-diamond',
    name: 'Good fortune diamond',
    category: C,
    holiday: N,
    description: 'The word for good fortune on a diamond, as it hangs on doors at New Year, in a frame with stepped corners.',
    fonts: [F.classic, F.script],
    sizes: [...MEDIUM, ...SMALL, [50, 50], [40, 60]],
    build: (w, h) => {
      const [d, s] = fa.notchSize(w, h);
      const a = inset(full(w, h), d + Math.max(1.3, s * 0.55));
      const frame = art(full(w, h), fa.notchFrame(w, h));
      const lines = (b: Box) => {
        const split = b.w < 38;
        const [t, r, u] = rows(b, [split ? 2.2 : 1.2, 0.35, 0.8], 0.4);
        return pack(
          [
            text(t, split ? 'GOOD\nFORTUNE' : 'GOOD FORTUNE', { font: F.classic, bold: true, align: 'center', spacing: 60, lineHeight: 1 }),
            art(inset(r, r.w * 0.1, 0), orn.diamondRule(r.w * 0.8, r.h)),
            text(u, 'in the New Year', { font: F.script, bold: true, align: 'center' }),
          ],
          b,
          0.4,
          [undefined, span(r)],
        );
      };
      if (stacked(w, h)) {
        const [pic, body] = rows(a, [1.4, 1], 1);
        const sq = mid(pic);
        return [...frame, ...art(sq, fa.luckyDiamond(sq.w, sq.h, 'fu')), ...lines(body)];
      }
      const side = Math.min(a.h, a.w * 0.42);
      const sq = box(a.x, a.y + (a.h - side) / 2, side, side);
      return [...frame, ...art(sq, fa.luckyDiamond(side, side, 'fu')), ...lines(box(a.x + side + 1.4, a.y, a.w - side - 1.4, a.h))];
    },
  },
  {
    id: 'cny-lanterns',
    name: 'Lantern pair',
    category: C,
    holiday: N,
    description: 'Two lanterns with tassels that hang from the top edge, a New Year greeting, and a band of square hooks along the bottom.',
    fonts: [F.classic, F.sans],
    sizes: [...MEDIUM, ...SMALL, [80, 50], [40, 60], [50, 70], [50, 80]],
    build: (w, h) => {
      const p = pad(w, h);
      const greeting = (b: Box, twoLines: boolean) => {
        const [t, r, s] = rows(b, [twoLines ? 2.3 : 1.3, 0.3, 0.7], 0.4);
        return pack(
          [
            text(t, twoLines ? 'HAPPY\nNEW YEAR' : 'HAPPY NEW YEAR', { font: F.classic, bold: true, align: 'center', spacing: 40, lineHeight: 1.05 }),
            art(inset(r, r.w * 0.12, 0), orn.diamondRule(r.w * 0.76, r.h)),
            text(s, 'GONG XI FA CAI', { font: F.sans, bold: true, align: 'center', spacing: b.w < 24 ? 20 : 160 }),
          ],
          b,
          0.4,
          [undefined, span(r)],
        );
      };
      // A band of square hooks along the bottom. Its lines are 2 or 3 printer dots wide.
      const fb = h >= 30 ? 3.375 : 2.25;
      const band = art(box(0, h - 0.5 - fb, w, fb), fa.fretBand(w, fb, true));
      const floor = h - 0.5 - fb - 1;
      if (stacked(w, h)) {
        const lw = w * 0.27;
        const lh = (lw * 1.7) / 1.04;
        const a = box(p + 1, lh + 1, w - 2 * p - 2, floor - lh - 1);
        return [...band, ...art(box(p, 0, lw, lh), fa.lantern(lw, lh)), ...art(box(w - p - lw, 0, lw, lh), fa.lantern(lw, lh)), ...greeting(a, true)];
      }
      const lw = Math.min(w * (h <= 20 ? 0.16 : 0.2), h * 0.5);
      const lh = (lw * 1.7) / 1.04;
      const a = box(p + lw + 1.2, p, w - 2 * (p + lw + 1.2), floor - p);
      return [...band, ...art(box(p, 0, lw, lh), fa.lantern(lw, lh)), ...art(box(w - p - lw, 0, lw, lh), fa.lantern(lw, lh)), ...greeting(a, a.w < 60)];
    },
  },
  {
    id: 'cny-fret-border',
    name: 'Fret border',
    category: C,
    holiday: N,
    description: 'A border of square hooks with a square in each corner, round a wish for prosperity.',
    fonts: [F.formal, F.classic, F.script],
    sizes: [...MEDIUM, ...SMALL, [80, 50], [50, 50]],
    build: (w, h) => {
      const a = inset(full(w, h), fa.fretDepth(w, h) + 1.3);
      const frame = art(full(w, h), fa.fretFrame(w, h));
      const lead = (b: Box) => text(b, 'Wishing you', { font: F.formal, bold: true, align: 'center' });
      const word = (b: Box) => text(b, 'PROSPERITY', { font: F.classic, bold: true, align: 'center', spacing: 80 });
      if (a.h < 14) {
        const [t, m] = rows(a, [1, 1.2], 0.3);
        return [...frame, ...pack([lead(t), word(m)], a, 0.3)];
      }
      const [t, m, s] = rows(a, [1.1, 1.3, 0.7], 0.4);
      return [...frame, ...pack([lead(t), word(m), text(s, 'in the Year of the Goat', { font: F.script, bold: true, align: 'center' })], a, 0.4)];
    },
  },
  {
    id: 'cny-year-of-goat',
    name: 'Year of the Goat',
    category: C,
    holiday: N,
    description: 'A goat with curled horns in a ring cut like paper, for the year that starts in February 2027.',
    fonts: [F.classic, F.sans],
    sizes: [...MEDIUM, ...SMALL, ...ROUND],
    roundSizes: ROUND,
    build: (w, h) => {
      const year = (b: Box) => text(b, '2027', { font: F.sans, bold: true, align: 'center', spacing: 200 });
      if (Math.abs(w - h) < 0.5) {
        const ring: Circle = { cx: w / 2, cy: h / 2, r: w * 0.355 };
        return [
          ...art(full(w, h), fa.papercutRing(w, h)),
          ...packInCircle(
            ring,
            [2.7, 0.8],
            0.3,
            ([g, t]) => {
              const sq = box(g.x + (g.w - g.h) / 2, g.y, g.h, g.h);
              return [art(sq, fa.goat(sq.w, sq.h)), year(t)];
            },
            ([g]) => [span(g)],
          ),
        ];
      }
      const a = inset(full(w, h), Math.max(1.2, pad(w, h) * 0.7));
      const side = Math.min(a.h, a.w * 0.44);
      const sq = box(a.x, a.y + (a.h - side) / 2, side, side);
      const face = mid(sq, side * 0.56);
      const body = box(a.x + side + 1.6, a.y, a.w - side - 1.6, a.h);
      const [top, name, bottom] = rows(inset(body, 0, body.h * 0.06), [0.6, 1.7, 0.65], 0.4);
      return [
        ...art(sq, fa.papercutRing(side, side)),
        ...art(face, fa.goat(face.w, face.h)),
        ...pack(
          [text(top, 'YEAR OF THE', { font: F.sans, bold: true, align: 'center', spacing: 160 }), text(name, 'GOAT', { font: F.classic, bold: true, align: 'center', spacing: 60 }), year(bottom)],
          body,
          0.4,
        ),
      ];
    },
  },
  {
    id: 'cny-red-envelope',
    name: 'Red envelope',
    category: C,
    holiday: N,
    description: 'A lucky envelope with a curved flap and a round clasp, with the greeting and the names in white.',
    fonts: [F.serif, F.script],
    sizes: [...TAGS, [50, 30], [60, 40], [70, 40]],
    build: (w, h) => {
      const s = Math.min(w, h);
      const seal = s * 0.15;
      const envelope = art(full(w, h), fa.redEnvelope(w, h));
      const greeting = (b: Box) => text(b, 'Gong Xi\nFa Cai', { font: F.serif, bold: true, align: 'center', lineHeight: 1 }).map(light);
      if (h >= w) {
        const top = h * 0.2 + Math.min(h * 0.16, w * 0.3) + seal + 2;
        const a = box(w * 0.1, top, w * 0.8, h - top - Math.max(2.5, h * 0.05));
        const [t, to, from] = rows(a, [2.5, 1, 1], 0.6);
        return [...envelope, ...pack([greeting(t), ...nameRows([to, from], TO_FROM).map((g) => g.map(light))], a, 0.6)];
      }
      const left = w * 0.2 + Math.min(w * 0.16, h * 0.3) + seal + 1.6;
      const a = box(left, h * 0.1, w - left - Math.max(2.4, w * 0.05), h * 0.8);
      const [t, name] = rows(a, [2.3, 0.9], 0.5);
      return [...envelope, ...pack([greeting(t), text(name, 'for Sam', { font: F.script, bold: true, align: 'center' }).map(light)], a, 0.5)];
    },
  },
  {
    id: 'cny-plum-blossom',
    name: 'Plum blossom',
    category: C,
    holiday: N,
    description: 'A branch of plum blossom that grows across a double frame from the corner, with a script wish for the New Year.',
    fonts: [F.formal, F.sans, F.script],
    sizes: [...MEDIUM, [50, 50], [40, 60], [50, 70], [50, 80]],
    build: (w, h) => {
      const frame = art(full(w, h), orn.frame(w, h, { stroke: 0.5, radius: 1.6, inner: 1.3, innerStroke: 0.25 }));
      const words = (b: Box) => {
        const title = (t: Box) => text(t, 'Blessings', { font: F.formal, bold: true, align: 'center' });
        const name = (t: Box) => text(t, 'to Sam', { font: F.script, bold: true, align: 'center' });
        // A narrow column has no room for the line of capitals.
        if (b.w < 19) {
          const [t, s] = rows(b, [1.5, 1], 0.4);
          return pack([title(t), name(s)], b, 0.4);
        }
        const [t, m, s] = rows(b, [1.5, 0.6, 0.9], 0.4);
        return pack([title(t), text(m, 'FOR THE NEW YEAR', { font: F.sans, bold: true, align: 'center', spacing: b.w < 26 ? 20 : 120 }), name(s)], b, 0.4);
      };
      if (stacked(w, h)) {
        const side = Math.min(w * 0.94, h * 0.56);
        return [...frame, ...art(box(0.6, h - side - 0.6, side, side), fa.plumBranch(side, side)), ...words(box(3.6, 3.6, w - 7.2, h - side - 3.2))];
      }
      const side = Math.min(h * 0.94, w * 0.47);
      return [...frame, ...art(box(0.6, h - side - 0.6, side, side), fa.plumBranch(side, side)), ...words(box(side + 0.6, 3.4, w - side - 4, h - 6.8))];
    },
  },
  {
    id: 'cny-great-luck',
    name: 'Great luck mandarins',
    category: C,
    holiday: N,
    description: 'Two mandarins with leaves beside two seals that read "great luck", in a frame with stepped corners.',
    fonts: [F.sans, F.script],
    sizes: [...MEDIUM, ...SMALL],
    build: (w, h) => {
      const [d, s] = fa.notchSize(w, h);
      const a = inset(full(w, h), d + Math.max(1.3, s * 0.55));
      const pic = box(a.x, a.y, a.w * 0.44, a.h);
      const body = box(pic.x + pic.w + 1.2, a.y, a.w - pic.w - 1.2, a.h);
      // The smallest labels have no room for the last line.
      const short = a.h < 15;
      const [seals, t, u] = rows(body, short ? [1.6, 0.8] : [1.5, 0.75, 0.65], 0.4);
      const sd = Math.min(seals.h, (seals.w - 1) / 2);
      const x = seals.x + (seals.w - 2 * sd - 1) / 2;
      return [
        ...art(full(w, h), fa.notchFrame(w, h)),
        ...art(pic, fa.mandarins(pic.w, pic.h)),
        ...pack(
          [
            [...art(box(x, seals.y, sd, sd), fa.luckySeal(sd, sd, 'da')), ...art(box(x + sd + 1, seals.y, sd, sd), fa.luckySeal(sd, sd, 'ji'))],
            text(t, 'GREAT LUCK', { font: F.sans, bold: true, align: 'center', spacing: 140 }),
            ...(short ? [] : [text(u, 'and good fortune', { font: F.script, bold: true, align: 'center' })]),
          ],
          body,
          0.4,
          [[seals.y, seals.y + sd]],
        ),
      ];
    },
  },
  {
    id: 'cny-fortune-seal',
    name: 'Good fortune seal',
    category: C,
    holiday: N,
    description: 'Round black seal with the word for good fortune and a ring of dots, to close an envelope or a parcel.',
    fonts: [],
    sizes: ROUND,
    round: true,
    build: (w, h) => art(full(w, h), fa.luckySeal(w, h, 'fu')),
  },
  {
    id: 'cny-spring-seal',
    name: 'Spring seal',
    category: C,
    holiday: N,
    description: 'The word for spring in a ring cut like paper, for the Spring Festival.',
    fonts: [],
    sizes: ROUND,
    round: true,
    build: (w, h) => {
      const sq = mid(full(w, h), w * 0.5);
      return [...art(full(w, h), fa.papercutRing(w, h)), ...art(sq, fa.luckyWord(sq.w, sq.h, 'chun'))];
    },
  },
  {
    id: 'cny-firecrackers',
    name: 'Firecracker banner',
    category: C,
    holiday: N,
    description: 'A string of firecrackers down each side, with the greeting between them like a door banner.',
    fonts: [F.classic, F.sans],
    sizes: [...MEDIUM, ...TAGS],
    build: (w, h) => {
      const two = stacked(w, h);
      const fw = two ? w * 0.2 : Math.min(w * 0.13, h * 0.3);
      const fh = h - 1;
      const a = box(fw + 3, two ? h * 0.08 : 2.4, w - 2 * fw - 6, two ? h * 0.84 : h - 4.8);
      const [t, r, s] = rows(a, two ? [3.3, 0.25, 1.3] : [2.3, 0.3, 0.6], 0.5);
      return [
        ...art(box(1.2, 0, fw, fh), fa.firecrackers(fw, fh)),
        ...art(box(w - 1.2 - fw, 0, fw, fh), fa.firecrackers(fw, fh)),
        ...pack(
          [
            text(t, two ? 'HAPPY\nNEW\nYEAR' : 'HAPPY\nNEW YEAR', { font: F.classic, bold: true, align: 'center', spacing: 40, lineHeight: 1.05 }),
            art(inset(r, r.w * 0.1, 0), orn.diamondRule(r.w * 0.8, r.h)),
            text(s, two ? 'GONG XI\nFA CAI' : 'GONG XI FA CAI', { font: F.sans, bold: true, align: 'center', spacing: 160, lineHeight: 1.1 }),
          ],
          a,
          0.5,
          [undefined, span(r)],
        ),
      ];
    },
  },
  {
    id: 'cny-clouds-waves',
    name: 'Clouds and waves',
    category: C,
    holiday: N,
    description: 'Lucky clouds beside a small diamond at the top, a band of waves along the bottom, and a script wish.',
    fonts: [F.formal, F.sans],
    sizes: [...MEDIUM, ...SMALL, [80, 50]],
    build: (w, h) => {
      const wh = Math.round(Math.max(3, Math.min(8, h * 0.2)) * 8) / 8;
      const cw = w * 0.27;
      const ch = cw * 0.58;
      const top = Math.max(1, h * 0.04);
      const a = box(w * 0.08, top + ch + 0.4, w * 0.84, h - wh - top - ch - 1.2);
      const scene = [
        ...art(box(0, h - wh, w, wh), fa.waves(w, wh)),
        hline(0, h - wh - 0.15, w, { width: 0.3 }),
        ...art(box(w * 0.07, top, cw, ch), fa.luckyCloud(cw, ch)),
        ...art(box(w * 0.93 - cw, top, cw, ch), fa.luckyCloud(cw, ch, true)),
        ...art(box(w / 2 - ch / 2, top, ch, ch), fa.luckyDiamond(ch, ch, 'fu')),
      ];
      const title = (b: Box) => text(b, 'Peace & Prosperity', { font: F.formal, bold: true, align: 'center' });
      if (h <= 20) return [...scene, ...title(a)];
      const [t, s] = rows(a, [1.6, 0.6], 0.3);
      return [...scene, ...pack([title(t), text(s, 'HAPPY CHINESE NEW YEAR', { font: F.sans, bold: true, align: 'center', spacing: 120 })], a, 0.3)];
    },
  },
  {
    id: 'cny-prosperity-coins',
    name: 'Prosperity coins',
    category: C,
    holiday: N,
    description: 'Old coins on a cord along the top and the bottom, with a gold ingot beside the greeting.',
    fonts: [F.slab, F.script],
    sizes: [...MEDIUM, ...SMALL],
    build: (w, h) => {
      const bh = Math.max(3.4, Math.min(6, h * 0.15));
      const edge = 0.8;
      const a = box(2.4, edge + bh + 1, w - 4.8, h - 2 * (edge + bh + 1));
      const iw = Math.min(a.w * 0.34, a.h / 0.6);
      const pic = box(a.x, a.y + (a.h - iw * 0.6) / 2, iw, iw * 0.6);
      const body = box(a.x + iw + 1.4, a.y, a.w - iw - 1.4, a.h);
      const bands = [...art(box(0, edge, w, bh), fa.coinBand(w, bh)), ...art(box(0, h - edge - bh, w, bh), fa.coinBand(w, bh)), ...art(pic, fa.ingot(pic.w, pic.h))];
      const head = (b: Box, value: string) => text(b, value, { font: F.slab, bold: true, align: 'center', spacing: 40, lineHeight: 1.05 });
      // The smallest labels have the greeting on two lines and no second line.
      if (h <= 20) return [...bands, ...head(body, 'GONG XI\nFA CAI')];
      const [t, s] = rows(body, [1.3, 0.8], 0.4);
      return [...bands, ...pack([head(t, 'GONG XI FA CAI'), text(s, 'wealth and good fortune', { font: F.script, bold: true, align: 'center' })], body, 0.4)];
    },
  },
  {
    id: 'cny-lucky-strip',
    name: 'Lucky strip',
    category: C,
    holiday: N,
    description: 'The greeting between two bands of square hooks, with a large good fortune diamond across the bands, for narrow labels.',
    fonts: [F.slab],
    sizes: [[30, 12], [40, 12], [75, 12], [30, 14], [40, 14], [30, 15], [50, 15]],
    build: (w, h) => {
      // The band is 4.5 times as high as the space between its lines: 2.25 mm gives lines of 2 printer dots.
      const fb = 2.25;
      // The diamond is as high as the label, so that the character in it is large enough to read. It lies on the bands.
      const side = h;
      const pair = w >= 50;
      const left = side + 0.4;
      const body = box(left, fb + 0.9, w - left - (pair ? left : 1), h - 2 * (fb + 0.9));
      const split = body.w < 20;
      return [
        ...art(box(0, 0.25, w, fb), fa.fretBand(w, fb)),
        ...art(box(0, h - 0.25 - fb, w, fb), fa.fretBand(w, fb, true)),
        ...art(box(0, 0, side, side), fa.luckyDiamond(side, side, 'fu', 0.5)),
        ...(pair ? art(box(w - side, 0, side, side), fa.luckyDiamond(side, side, 'fu', 0.5)) : []),
        ...text(body, split ? 'GONG XI\nFA CAI' : 'GONG XI FA CAI', { font: F.slab, bold: true, align: 'center', spacing: 40, lineHeight: 1 }),
      ];
    },
  },
];

export const FESTIVE: TemplateDesign[] = [...CHRISTMAS, ...CHINESE_NEW_YEAR];
