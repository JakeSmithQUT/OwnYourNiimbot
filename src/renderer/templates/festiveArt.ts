// Vector art for the festive templates: pictures, borders and bands for
// Christmas and Chinese New Year. The rules of ornaments.ts apply: each
// function draws for an exact size in millimetres, in solid black and white,
// with lines of at least 0.25 mm, so that a 1-bit print head keeps the detail.

import { n, svg } from './ornaments';

type P = [number, number];

const TAU = Math.PI * 2;
const rad = (deg: number) => (deg * Math.PI) / 180;
const polar = (r: number, deg: number): P => [r * Math.cos(rad(deg)), r * Math.sin(rad(deg))];
const pt = ([x, y]: P) => `${n(x)} ${n(y)}`;
const line = (list: P[]) => list.map((p, i) => `${i ? 'L' : 'M'}${pt(p)}`).join('');

/** Puts a drawing that is centred on the origin at a place, turned by an angle in degrees. */
const at = (body: string, x: number, y: number, rot = 0, flipX = false) =>
  `<g transform="translate(${n(x)} ${n(y)})${rot ? ` rotate(${n(rot)})` : ''}${flipX ? ' scale(-1 1)' : ''}">${body}</g>`;

/** A drawing in the middle of a w × h image. */
const centred = (w: number, h: number, body: string) => svg(w, h, at(body, w / 2, h / 2));

/** A white edge round a black shape, so that shapes that overlap stay apart. */
const halo = (sw: number) => `stroke="#fff" stroke-width="${n(sw)}" paint-order="stroke" stroke-linejoin="round"`;

let clipCount = 0;
/** A new ID for a clip path. Each image is its own document, so the IDs only need to differ inside one image. */
const clipId = () => `c${clipCount++ % 100000}`;

// ---------- small shapes ----------

function starPath(R: number, inner = 0.45, points = 5, turn = -90): string {
  const list: P[] = [];
  for (let i = 0; i < points * 2; i++) list.push(polar(i % 2 === 0 ? R : R * inner, turn + (i * 180) / points));
  return `${line(list)}Z`;
}

/** Four-point star with curved sides, like a glint of light. */
function sparklePath(R: number, k = 0.16): string {
  const c = R * k;
  return `M0 ${n(-R)}Q${n(c)} ${n(-c)} ${n(R)} 0Q${n(c)} ${n(c)} 0 ${n(R)}Q${n(-c)} ${n(c)} ${n(-R)} 0Q${n(-c)} ${n(-c)} 0 ${n(-R)}Z`;
}

/** Leaf with two pointed ends, from the origin along +x. */
function lensPath(len: number, width: number): string {
  return `M0 0Q${n(len / 2)} ${n(-width)} ${n(len)} 0Q${n(len / 2)} ${n(width)} 0 0Z`;
}

// ---------- holly ----------

/** Holly leaf from its stalk at the origin along +x: three spikes on each side, and a white rib. */
function hollyLeaf(len: number, edge = 0): string {
  const W = len * 0.3;
  const top: P[] = [[0, 0], [len * 0.2, -W * 0.82], [len * 0.47, -W], [len * 0.75, -W * 0.74], [len, 0]];
  // Each edge between two spikes curves in towards the rib.
  const side = (list: P[]) =>
    list
      .slice(1)
      .map((p, i) => {
        const a = list[i];
        return `Q${n((a[0] + p[0]) / 2)} ${n(((a[1] + p[1]) / 2) * 0.42)} ${pt(p)}`;
      })
      .join('');
  const bottom = top.map(([x, y]): P => [x, -y]).reverse();
  const rib = Math.max(0.26, len * 0.035);
  return `<path d="M0 0${side(top)}${side(bottom)}Z" fill="#000"${edge ? ` ${halo(edge)}` : ''}/><path d="M${n(len * 0.12)} 0H${n(len * 0.86)}" stroke="#fff" stroke-width="${n(rib)}" stroke-linecap="round"/>`;
}

function berry(r: number): string {
  const shine = r >= 0.7 ? `<circle cx="${n(-r * 0.32)}" cy="${n(-r * 0.32)}" r="${n(Math.max(0.16, r * 0.24))}" fill="#fff"/>` : '';
  return `<circle r="${n(r)}" fill="#000" ${halo(Math.max(0.3, r * 0.4))}/>${shine}`;
}

/** Leaves that fan out from the origin at these angles, with three berries where they meet. */
function hollySprig(len: number, angles: number[], edge = 0): string {
  const r = len * 0.15;
  const leaves = angles.map((a) => at(hollyLeaf(len, edge), ...polar(r * 0.5, a), a)).join('');
  const mid = angles.reduce((s, a) => s + a, 0) / angles.length;
  // The berry that points away from the leaves is drawn last, so that it is whole.
  const berries = [mid + 60, mid - 60, mid + 180].map((a) => at(berry(r), ...polar(r * 1.12, a))).join('');
  return leaves + berries;
}

/** Holly sprig: two or three leaves and berries, in the middle of the image. */
export function holly(w: number, h: number, leaves = 3): string {
  const s = Math.min(w, h);
  const len = s * 0.5;
  const angles = leaves === 2 ? [-152, -28] : [-158, -90, -22];
  return svg(w, h, at(hollySprig(len, angles), w / 2, h / 2 + s * (leaves === 2 ? 0.16 : 0.24)));
}

// ---------- fir branches ----------

/** Needles on both sides of a stem that follows these points. */
function firNeedles(stem: P[], needle: number, sw: number, step = needle * 0.3): string {
  let d = line(stem);
  let carried = 0;
  let k = 0;
  for (let i = 1; i < stem.length; i++) {
    const [x0, y0] = stem[i - 1];
    const [x1, y1] = stem[i];
    const seg = Math.hypot(x1 - x0, y1 - y0);
    if (!seg) continue;
    const dir = Math.atan2(y1 - y0, x1 - x0);
    for (let s = step - carried; s <= seg; s += step) {
      const x = x0 + ((x1 - x0) * s) / seg;
      const y = y0 + ((y1 - y0) * s) / seg;
      // Needles lean towards the tip of the branch. Every second pair is shorter, as on a real branch.
      const len = needle * (k++ % 2 ? 0.78 : 1);
      for (const side of [1, -1]) {
        const a = dir + side * rad(38);
        d += `M${n(x)} ${n(y)}L${n(x + len * Math.cos(a))} ${n(y + len * Math.sin(a))}`;
      }
    }
    carried = (carried + seg) % step;
  }
  return `<path d="${d}" fill="none" stroke="#000" stroke-width="${n(sw)}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

const curve = (from: P, ctrl: P, to: P, steps = 16): P[] =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const k = 1 - t;
    return [k * k * from[0] + 2 * k * t * ctrl[0] + t * t * to[0], k * k * from[1] + 2 * k * t * ctrl[1] + t * t * to[1]] as P;
  });

/** Fir garland in swags, with a bauble where two swags meet. */
export function firGarland(w: number, h: number): string {
  const swags = Math.max(2, Math.round(w / (h * 2.6)));
  const step = w / swags;
  const needle = Math.min(h * 0.34, 2.4);
  const sw = Math.max(0.28, needle * 0.14);
  const top = needle * 0.8;
  const sag = h - needle * 0.9 - top;
  let body = '';
  for (let i = 0; i < swags; i++) body += firNeedles(curve([i * step, top], [(i + 0.5) * step, top + sag * 2], [(i + 1) * step, top]), needle, sw);
  const r = Math.min(needle * 0.55, h * 0.16);
  for (let i = 1; i < swags; i++) body += at(berry(r), i * step, top + r * 0.4);
  return svg(w, h, body);
}

// ---------- trees ----------

/** Tree in three tiers with drooping boughs, lights and a star, `H` high, with its base at the origin. */
function fancyTree(H: number): string {
  const s = H / 100;
  const tier = (topY: number, topHalf: number, botY: number, botHalf: number, scallops: number): string => {
    let d = `M${n(-topHalf * s)} ${n(topY * s)}`;
    // The right side curves in, then the lower edge droops in scallops, then the left side goes back up.
    d += `H${n(topHalf * s)}Q${n((topHalf + botHalf) * 0.42 * s)} ${n((topY + botY) * 0.52 * s)} ${n(botHalf * s)} ${n(botY * s)}`;
    const wStep = (2 * botHalf) / scallops;
    for (let i = 0; i < scallops; i++) {
      const x0 = botHalf - i * wStep;
      d += `Q${n((x0 - wStep / 2) * s)} ${n((botY + 7) * s)} ${n((x0 - wStep) * s)} ${n(botY * s)}`;
    }
    d += `Q${n(-(topHalf + botHalf) * 0.42 * s)} ${n((topY + botY) * 0.52 * s)} ${n(-topHalf * s)} ${n(topY * s)}Z`;
    return d;
  };
  const edge = Math.max(0.3, 2.2 * s);
  const tiers = [tier(-52, 13, -14, 37, 5), tier(-72, 8, -40, 28, 4), tier(-90, 0, -62, 19, 3)].map((d) => `<path d="${d}" fill="#000" ${halo(edge)}/>`).join('');
  const lights: P[] = [[-4, -72], [7, -52], [-12, -48], [1, -30], [-22, -24], [20, -26], [12, -66]];
  const dots = H >= 9 ? lights.map(([x, y]) => `<circle cx="${n(x * s)}" cy="${n(y * s)}" r="${n(Math.max(0.2, 2.6 * s))}" fill="#fff"/>`).join('') : '';
  const trunk = `<rect x="${n(-5 * s)}" y="${n(-12 * s)}" width="${n(10 * s)}" height="${n(12 * s)}" fill="#000"/>`;
  const star = at(`<path d="${starPath(9.5 * s)}" fill="#000" ${halo(edge)}/>`, 0, -91 * s);
  return trunk + tiers + dots + star;
}

/** Plain tree for a forest: a tall triangle in tiers, with snow lines. */
function plainTree(H: number, style: number): string {
  const s = H / 100;
  const trunk = `<rect x="${n(-3.5 * s)}" y="${n(-12 * s)}" width="${n(7 * s)}" height="${n(12 * s)}" fill="#000"/>`;
  if (style === 0) {
    // Three stacked triangles.
    const tri = (top: number, bot: number, half: number) => `M0 ${n(top * s)}L${n(half * s)} ${n(bot * s)}H${n(-half * s)}Z`;
    return `${trunk}<path d="${tri(-100, -62, 17)}${tri(-80, -36, 24)}${tri(-58, -10, 31)}" fill="#000"/>`;
  }
  if (style === 1) {
    // One slim triangle with white snow lines.
    const snow = H >= 7 ? [-70, -48, -28].map((y, i) => `<path d="M${n(-(8 + i * 6.5) * s)} ${n(y * s)}l${n((8 + i * 6.5) * 0.66 * s)} ${n(6 * s)}l${n((8 + i * 6.5) * 0.66 * s)} ${n(-6 * s)}l${n((8 + i * 6.5) * 0.66 * s)} ${n(6 * s)}" fill="none" stroke="#fff" stroke-width="${n(Math.max(0.26, 3 * s))}" stroke-linejoin="round" stroke-linecap="round"/>`).join('') : '';
    return `${trunk}<path d="M0 ${n(-100 * s)}L${n(26 * s)} ${n(-10 * s)}H${n(-26 * s)}Z" fill="#000" stroke="#000" stroke-width="${n(2 * s)}" stroke-linejoin="round"/>${snow}`;
  }
  // A trunk with branches that point down, like a drawing in ink.
  let d = `M0 ${n(-98 * s)}V0`;
  for (let i = 0; i < 6; i++) {
    const y = -84 + i * 13.5;
    const half = 9 + i * 4.6;
    d += `M${n(-half * s)} ${n((y + half * 0.62) * s)}L0 ${n(y * s)}L${n(half * s)} ${n((y + half * 0.62) * s)}`;
  }
  return `<path d="${d}" fill="none" stroke="#000" stroke-width="${n(Math.max(0.3, 5 * s))}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

/** Christmas tree with boughs, lights and a star. */
export function tree(w: number, h: number): string {
  const H = Math.min(h * 0.98, w / 0.76);
  return svg(w, h, at(fancyTree(H), w / 2, (h + H) / 2));
}

// ---------- snow ----------

/** Snowflake of radius R. Style 0 is plain, 1 has two pairs of branches, 2 has a ring, 3 is the most detailed. */
function flake(R: number, style = 1, colour = '#000'): string {
  const sw = Math.max(0.28, R * (style === 3 ? 0.062 : 0.1));
  let d = '';
  let solid = '';
  for (let i = 0; i < 6; i++) {
    const a = i * 60 - 90;
    const p = (r: number, off = 0) => pt(polar(r, a + off));
    const branch = (atR: number, len: number) => {
      const [bx, by] = polar(atR, a);
      const [l1x, l1y] = polar(len, a - 55);
      const [l2x, l2y] = polar(len, a + 55);
      return `M${n(bx + l1x)} ${n(by + l1y)}L${n(bx)} ${n(by)}L${n(bx + l2x)} ${n(by + l2y)}`;
    };
    if (style === 0) d += `M0 0L${p(R)}${branch(R * 0.58, R * 0.3)}`;
    else if (style === 1) d += `M0 0L${p(R)}${branch(R * 0.42, R * 0.3)}${branch(R * 0.72, R * 0.2)}`;
    else if (style === 2) d += `M${p(R * 0.3)}L${p(R)}M${p(R * 0.3)}L${p(R * 0.3, 60)}${branch(R * 0.66, R * 0.26)}`;
    else {
      d += `M${p(R * 0.2)}L${p(R * 0.93)}M${p(R * 0.2)}L${p(R * 0.2, 60)}${branch(R * 0.42, R * 0.27)}${branch(R * 0.62, R * 0.21)}${branch(R * 0.8, R * 0.13)}`;
      d += `M${p(R * 0.2, 30)}L${p(R * 0.44, 30)}`;
      solid += `<circle cx="${n(polar(R * 0.5, a + 30)[0])}" cy="${n(polar(R * 0.5, a + 30)[1])}" r="${n(sw * 0.75)}"/><circle cx="${n(polar(R * 0.95, a)[0])}" cy="${n(polar(R * 0.95, a)[1])}" r="${n(sw * 0.8)}"/>`;
    }
  }
  return `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${n(sw)}" stroke-linecap="round" stroke-linejoin="round"/>${solid ? `<g fill="${colour}">${solid}</g>` : ''}`;
}

/** Snowflake with six arms. Style 0 to 3, from plain to detailed. */
export function snowflake(w: number, h: number, style = 3): string {
  return centred(w, h, flake(Math.min(w, h) * 0.47, style));
}

/** A number from 0 to 1 that is always the same for the same seed, so a drawing is the same each time. */
function seeded(seed: number): () => number {
  let v = seed >>> 0;
  return () => {
    v = (v * 1664525 + 1013904223) >>> 0;
    return v / 4294967296;
  };
}

/** Snow that falls: flakes and dots across the image, none of them in the `keep` box. */
function snowfall(w: number, h: number, colour: string, o: { keep?: [number, number, number, number][]; density?: number; seed?: number; big?: number } = {}): string {
  const rnd = seeded(o.seed ?? 7);
  const cell = Math.max(3.2, Math.min(w, h) / (o.density ?? 4.5));
  let out = '';
  const placed: [number, number, number][] = [];
  // Two flakes that touch print as one blot, so each one keeps clear of the earlier ones.
  const free = (x: number, y: number, r: number) => placed.every((p) => Math.hypot(p[0] - x, p[1] - y) > p[2] + r + cell * 0.12);
  for (let y = cell / 2; y < h; y += cell) {
    for (let x = cell / 2; x < w; x += cell) {
      const px = x + (rnd() - 0.5) * cell * 0.7;
      const py = y + (rnd() - 0.5) * cell * 0.7;
      const kind = rnd();
      const turn = rnd() * 30;
      const size = rnd();
      if (o.keep?.some((k) => px > k[0] && px < k[0] + k[2] && py > k[1] && py < k[1] + k[3])) continue;
      if (kind >= 0.8) continue;
      const r = kind < 0.3 ? cell * (o.big ?? 0.34) : Math.max(0.22, cell * (0.05 + size * 0.05));
      if (!free(px, py, r)) continue;
      placed.push([px, py, r]);
      if (kind < 0.3) out += at(flake(r, kind < 0.12 ? 1 : 0, colour), px, py, turn);
      else out += `<circle cx="${n(px)}" cy="${n(py)}" r="${n(r)}" fill="${colour}"/>`;
    }
  }
  return out;
}

// ---------- baubles and lights ----------

export type BaublePattern = 'bands' | 'stripes' | 'dots' | 'star' | 'plain' | 'label';

/** Tree ball of radius r, centred on the origin, with its cap and hook above it. */
function baubleShape(r: number, pattern: BaublePattern, outline = false): string {
  const id = clipId();
  const sw = Math.max(0.28, r * 0.11);
  const ink = outline ? '#000' : '#fff';
  let inside = '';
  if (pattern === 'bands') {
    const zig: P[] = [];
    const count = 8;
    for (let i = 0; i <= count; i++) zig.push([-r + (2 * r * i) / count, (i % 2 ? -1 : 1) * r * 0.17]);
    inside = `<path d="M${n(-r)} ${n(-r * 0.44)}H${n(r)}M${n(-r)} ${n(r * 0.44)}H${n(r)}${line(zig)}" fill="none" stroke="${ink}" stroke-width="${n(sw)}" stroke-linejoin="round"/>`;
  } else if (pattern === 'stripes') {
    let d = '';
    for (let x = -2 * r; x < 2 * r; x += r * 0.62) d += `M${n(x)} ${n(r)}L${n(x + r * 1.3)} ${n(-r)}`;
    inside = `<path d="${d}" stroke="${ink}" stroke-width="${n(r * 0.2)}"/>`;
  } else if (pattern === 'dots') {
    const list: P[] = [[0, 0], [-0.5, -0.36], [0.5, -0.36], [-0.5, 0.36], [0.5, 0.36], [0, -0.68], [0, 0.68], [-0.86, 0], [0.86, 0]];
    inside = list.map(([x, y]) => `<circle cx="${n(x * r)}" cy="${n(y * r)}" r="${n(Math.max(0.2, r * 0.1))}" fill="${ink}"/>`).join('');
  } else if (pattern === 'star') {
    inside = `${flake(r * 0.5, 0, ink)}<path d="M${n(-r)} ${n(-r * 0.7)}H${n(r)}M${n(-r)} ${n(r * 0.7)}H${n(r)}" stroke="${ink}" stroke-width="${n(sw)}"/>`;
  } else if (pattern === 'label') {
    // Two lines with dots outside them. A name goes between the lines.
    const dot = (x: number, y: number) => `<circle cx="${n(x * r)}" cy="${n(y * r)}" r="${n(Math.max(0.2, r * 0.065))}" fill="${ink}"/>`;
    inside =
      `<path d="M${n(-r)} ${n(-r * 0.58)}H${n(r)}M${n(-r)} ${n(r * 0.58)}H${n(r)}" stroke="${ink}" stroke-width="${n(sw * 0.8)}"/>` +
      [-0.36, 0, 0.36].map((x) => dot(x, -0.78) + dot(x, 0.78)).join('');
  }
  const body = outline
    ? `<circle r="${n(r - sw / 2)}" fill="#fff" stroke="#000" stroke-width="${n(sw)}"/>`
    : `<circle r="${n(r)}" fill="#000"/>`;
  const cap = `<rect x="${n(-r * 0.24)}" y="${n(-r * 1.24)}" width="${n(r * 0.48)}" height="${n(r * 0.32)}" rx="${n(r * 0.07)}" fill="#000"/>`;
  const hook = `<circle cy="${n(-r * 1.4)}" r="${n(r * 0.15)}" fill="none" stroke="#000" stroke-width="${n(Math.max(0.25, r * 0.07))}"/>`;
  // A solid ball keeps a black edge, so that white stripes do not open its outline.
  const rim = outline ? '' : `<circle r="${n(r - sw * 0.35)}" fill="none" stroke="#000" stroke-width="${n(sw * 0.7)}"/>`;
  return `<clipPath id="${id}"><circle r="${n(outline ? r - sw : r)}"/></clipPath>${hook}${cap}${body}<g clip-path="url(#${id})">${inside}</g>${rim}`;
}

/** Tree ball with a pattern. */
export function bauble(w: number, h: number, pattern: BaublePattern = 'bands', outline = false): string {
  const r = Math.min(w / 2, h / 2.6);
  return svg(w, h, at(baubleShape(r, pattern, outline), w / 2, h / 2 + r * 0.28));
}

/** Tree balls that hang from the top edge on threads of different lengths. */
export function baubleRow(w: number, h: number, count?: number): string {
  const many = count ?? Math.max(3, Math.min(7, Math.round(w / (h * 0.62))));
  const patterns: BaublePattern[] = ['bands', 'dots', 'stripes', 'star', 'bands', 'stripes', 'dots'];
  const drops = [0.5, 0.12, 0.72, 0.3, 0.6, 0.2, 0.46];
  const step = w / many;
  const r = Math.min(step * 0.34, h * 0.26);
  const free = h - r * 2.62 - 0.2;
  let body = '';
  for (let i = 0; i < many; i++) {
    const x = step * (i + 0.5);
    const drop = free * drops[(i + (many % 2 ? 0 : 1)) % drops.length];
    const cy = drop + r * 1.56;
    body += `<path d="M${n(x)} 0V${n(cy - r * 1.5)}" stroke="#000" stroke-width="${n(Math.max(0.25, r * 0.06))}"/>`;
    body += at(baubleShape(r, patterns[i % patterns.length], i % 2 === 1), x, cy);
  }
  return svg(w, h, body);
}

/** Light bulb that hangs from the origin, `len` long. */
function bulb(len: number, solid: boolean): string {
  const l = len;
  const d = `M${n(-0.15 * l)} ${n(0.24 * l)}C${n(-0.46 * l)} ${n(0.42 * l)} ${n(-0.36 * l)} ${n(0.8 * l)} 0 ${n(l)}C${n(0.36 * l)} ${n(0.8 * l)} ${n(0.46 * l)} ${n(0.42 * l)} ${n(0.15 * l)} ${n(0.24 * l)}Z`;
  const sw = Math.max(0.26, l * 0.07);
  const socket = `<rect x="${n(-0.17 * l)}" y="0" width="${n(0.34 * l)}" height="${n(0.27 * l)}" rx="${n(0.05 * l)}" fill="#000"/>`;
  const glass = solid
    ? `<path d="${d}" fill="#000"/><path d="M${n(-0.14 * l)} ${n(0.5 * l)}Q${n(-0.15 * l)} ${n(0.68 * l)} ${n(-0.05 * l)} ${n(0.8 * l)}" fill="none" stroke="#fff" stroke-width="${n(sw * 0.9)}" stroke-linecap="round"/>`
    : `<path d="${d}" fill="#fff" stroke="#000" stroke-width="${n(sw)}" stroke-linejoin="round"/>`;
  return glass + socket;
}

/** String of lights in swags. Solid and clear bulbs alternate. */
export function lights(w: number, h: number): string {
  const len = Math.min(h * 0.56, 4.2);
  const sag = Math.min(h - len - 0.5, len * 0.9);
  const swags = Math.max(1, Math.round(w / (len * 4.2)));
  const step = w / swags;
  const top = 0.35;
  const sw = Math.max(0.28, len * 0.075);
  let wire = '';
  let bulbs = '';
  let k = 0;
  for (let i = 0; i < swags; i++) {
    const a: P = [i * step, top];
    const c: P = [(i + 0.5) * step, top + sag * 2];
    const b: P = [(i + 1) * step, top];
    wire += `M${pt(a)}Q${pt(c)} ${pt(b)}`;
    // Three bulbs on each swag, turned a little to follow the wire.
    for (const t of [0.18, 0.5, 0.82]) {
      const u = 1 - t;
      const x = u * u * a[0] + 2 * u * t * c[0] + t * t * b[0];
      const y = u * u * a[1] + 2 * u * t * c[1] + t * t * b[1];
      const slope = Math.atan2(2 * u * (c[1] - a[1]) + 2 * t * (b[1] - c[1]), 2 * u * (c[0] - a[0]) + 2 * t * (b[0] - c[0]));
      bulbs += at(bulb(len, k++ % 2 === 0), x, y, (slope * 180) / Math.PI * 0.7);
    }
  }
  return svg(w, h, `<path d="${wire}" fill="none" stroke="#000" stroke-width="${n(sw)}"/>${bulbs}`);
}

// ---------- sweets and presents ----------

/** Candy cane `H` high, centred on the origin, with its hook to the right. */
function caneShape(H: number): string {
  const T = H * 0.155;
  const R = H * 0.215;
  const top = -H / 2 + T / 2;
  const stemX = -R;
  const stemLen = H - T - R;
  const hookDrop = R * 0.55;
  const total = stemLen + Math.PI * R + hookDrop;
  // A point on the centre line, and the direction of the line there, at a distance from the foot.
  const on = (s: number): [P, number] => {
    if (s <= stemLen) return [[stemX, H / 2 - T / 2 - s], -Math.PI / 2];
    if (s <= stemLen + Math.PI * R) {
      const a = Math.PI + (s - stemLen) / R;
      return [[stemX + R + R * Math.cos(a), top + R + R * Math.sin(a)], a + Math.PI / 2];
    }
    return [[stemX + 2 * R, top + R + (s - stemLen - Math.PI * R)], Math.PI / 2];
  };
  const edge = Math.max(0.28, T * 0.11);
  const half = T / 2 - edge * 0.6;
  const side = (s: number, k: number): P => {
    const [[x, y], dir] = on(Math.max(0, Math.min(total, s)));
    return [x + Math.cos(dir + Math.PI / 2) * half * k, y + Math.sin(dir + Math.PI / 2) * half * k];
  };
  const centre = `M${n(stemX)} ${n(H / 2 - T / 2)}V${n(top + R)}A${n(R)} ${n(R)} 0 0 1 ${n(stemX + 2 * R)} ${n(top + R)}V${n(top + R + hookDrop)}`;
  let stripes = '';
  const pitch = T * 1.3;
  const band = T * 0.6;
  const slant = T * 0.55;
  for (let s = -slant + pitch * 0.2; s < total; s += pitch) {
    const a: P[] = [];
    const b: P[] = [];
    for (let i = 0; i <= 3; i++) {
      a.push(side(s + slant + (band * i) / 3, -1));
      b.push(side(s + (band * i) / 3, 1));
    }
    stripes += `${line([...a, ...b.reverse()])}Z`;
  }
  return (
    `<path d="${centre}" fill="none" stroke="#000" stroke-width="${n(T)}" stroke-linecap="round"/>` +
    `<path d="${centre}" fill="none" stroke="#fff" stroke-width="${n(T - 2 * edge)}" stroke-linecap="round"/>` +
    `<path d="${stripes}" fill="#000"/>`
  );
}

/** Candy cane with stripes. */
export function candyCane(w: number, h: number): string {
  const H = Math.min(h * 0.98, w / 0.6);
  return svg(w, h, at(caneShape(H), w / 2 - H * 0.03, h / 2));
}

/** Two candy canes that cross. */
export function candyCanes(w: number, h: number): string {
  const H = Math.min(h, w) * 0.92;
  return svg(w, h, at(caneShape(H), w / 2 + H * 0.05, h / 2, 28) + at(caneShape(H), w / 2 - H * 0.05, h / 2, -28, true));
}

/** Bow of radius about s: two loops, a knot and two tails. */
function bowShape(s: number, tails = true): string {
  const loop = (k: number) =>
    `M0 0C${n(k * 0.22 * s)} ${n(-0.4 * s)} ${n(k * 0.66 * s)} ${n(-0.42 * s)} ${n(k * 0.6 * s)} ${n(-0.06 * s)}C${n(k * 0.57 * s)} ${n(0.16 * s)} ${n(k * 0.22 * s)} ${n(0.12 * s)} 0 0Z`;
  const inner = (k: number) =>
    `M${n(k * 0.17 * s)} ${n(-0.05 * s)}C${n(k * 0.28 * s)} ${n(-0.24 * s)} ${n(k * 0.48 * s)} ${n(-0.25 * s)} ${n(k * 0.46 * s)} ${n(-0.07 * s)}C${n(k * 0.44 * s)} ${n(0.05 * s)} ${n(k * 0.28 * s)} ${n(0.04 * s)} ${n(k * 0.17 * s)} ${n(-0.05 * s)}Z`;
  const tail = (k: number) => `M${n(k * 0.02 * s)} ${n(0.04 * s)}L${n(k * 0.36 * s)} ${n(0.5 * s)}L${n(k * 0.25 * s)} ${n(0.43 * s)}L${n(k * 0.17 * s)} ${n(0.54 * s)}L${n(k * -0.06 * s)} ${n(0.1 * s)}Z`;
  const edge = Math.max(0.28, s * 0.045);
  return (
    (tails ? `<path d="${tail(-1)}${tail(1)}" fill="#000" ${halo(edge)}/>` : '') +
    `<path d="${loop(-1)}${loop(1)}" fill="#000" ${halo(edge)}/>` +
    (s >= 5 ? `<path d="${inner(-1)}${inner(1)}" fill="#fff"/>` : '') +
    `<ellipse rx="${n(0.1 * s)}" ry="${n(0.12 * s)}" fill="#000" ${halo(edge)}/>`
  );
}

/** Ribbon bow. */
export function ribbonBow(w: number, h: number): string {
  const s = Math.min(w / 1.3, h / 1.0);
  return svg(w, h, at(bowShape(s), w / 2, h / 2 - s * 0.04));
}

/** Wrapped present with a ribbon and a bow. */
export function gift(w: number, h: number): string {
  const s = Math.min(w, h);
  const rib = s * 0.13;
  const box = `<rect x="${n(-0.36 * s)}" y="${n(-0.02 * s)}" width="${n(0.72 * s)}" height="${n(0.46 * s)}" fill="#000"/><rect x="${n(-0.42 * s)}" y="${n(-0.2 * s)}" width="${n(0.84 * s)}" height="${n(0.15 * s)}" rx="${n(0.02 * s)}" fill="#000"/>`;
  const ribbon = `<rect x="${n(-rib / 2)}" y="${n(-0.2 * s)}" width="${n(rib)}" height="${n(0.64 * s)}" fill="#fff"/>`;
  const dots: P[] = [[-0.24, 0.1], [-0.15, 0.24], [-0.26, 0.35], [0.24, 0.1], [0.15, 0.24], [0.26, 0.35]];
  const wrap = s >= 7 ? dots.map(([x, y]) => `<circle cx="${n(x * s)}" cy="${n(y * s)}" r="${n(Math.max(0.2, s * 0.028))}" fill="#fff"/>`).join('') : '';
  return svg(w, h, at(box + ribbon + wrap + at(bowShape(s * 0.5, false), 0, -0.22 * s), w / 2, h / 2 + s * 0.03));
}

// ---------- characters ----------

/** Reindeer face of size s: antlers, ears, two eyes and a round nose. */
function reindeerShape(s: number): string {
  const u = s / 100;
  const sw = Math.max(0.3, 5.2 * u);
  const antler = (k: number) =>
    `M${n(k * 12 * u)} ${n(-20 * u)}C${n(k * 14 * u)} ${n(-32 * u)} ${n(k * 27 * u)} ${n(-34 * u)} ${n(k * 28 * u)} ${n(-47 * u)}` +
    `M${n(k * 19 * u)} ${n(-31 * u)}Q${n(k * 30 * u)} ${n(-27 * u)} ${n(k * 40 * u)} ${n(-33 * u)}` +
    `M${n(k * 25.5 * u)} ${n(-39 * u)}Q${n(k * 18 * u)} ${n(-42 * u)} ${n(k * 15 * u)} ${n(-49 * u)}`;
  const ear = (k: number) =>
    `<path d="M${n(k * 17 * u)} ${n(-10 * u)}C${n(k * 26 * u)} ${n(-24 * u)} ${n(k * 42 * u)} ${n(-22 * u)} ${n(k * 46 * u)} ${n(-14 * u)}C${n(k * 40 * u)} ${n(-2 * u)} ${n(k * 26 * u)} ${n(0 * u)} ${n(k * 17 * u)} ${n(-4 * u)}Z" fill="#fff" stroke="#000" stroke-width="${n(sw)}" stroke-linejoin="round"/>` +
    `<path d="M${n(k * 26 * u)} ${n(-11 * u)}Q${n(k * 34 * u)} ${n(-16 * u)} ${n(k * 39 * u)} ${n(-13.5 * u)}Q${n(k * 33 * u)} ${n(-8 * u)} ${n(k * 26 * u)} ${n(-11 * u)}Z" fill="#000"/>`;
  const head = `<path d="M${n(-21 * u)} ${n(-8 * u)}C${n(-21 * u)} ${n(-27 * u)} ${n(21 * u)} ${n(-27 * u)} ${n(21 * u)} ${n(-8 * u)}C${n(21 * u)} ${n(10 * u)} ${n(17 * u)} ${n(38 * u)} 0 ${n(38 * u)}C${n(-17 * u)} ${n(38 * u)} ${n(-21 * u)} ${n(10 * u)} ${n(-21 * u)} ${n(-8 * u)}Z" fill="#fff" stroke="#000" stroke-width="${n(sw)}" stroke-linejoin="round"/>`;
  const eyes = `<circle cx="${n(-9.5 * u)}" cy="${n(1 * u)}" r="${n(3.5 * u)}"/><circle cx="${n(9.5 * u)}" cy="${n(1 * u)}" r="${n(3.5 * u)}"/>`;
  const nose = `<ellipse cy="${n(24 * u)}" rx="${n(9.5 * u)}" ry="${n(7.5 * u)}"/>`;
  const shine = s >= 8 ? `<ellipse cx="${n(-3.2 * u)}" cy="${n(21 * u)}" rx="${n(2.6 * u)}" ry="${n(1.8 * u)}" fill="#fff"/>` : '';
  return (
    `<path d="${antler(-1)}${antler(1)}" fill="none" stroke="#000" stroke-width="${n(Math.max(0.34, 6 * u))}" stroke-linecap="round" stroke-linejoin="round"/>` +
    ear(-1) + ear(1) + head + `<g fill="#000">${eyes}${nose}</g>${shine}`
  );
}

/** Reindeer face. */
export function reindeer(w: number, h: number): string {
  const s = Math.min(w / 0.96, h / 0.92);
  return svg(w, h, at(reindeerShape(s), w / 2, h / 2 + s * 0.055));
}

/** Santa hat of size s, with the tip to the right. */
function hatShape(s: number): string {
  const u = s / 100;
  const sw = Math.max(0.3, 4.4 * u);
  const cone = `<path d="M${n(-33 * u)} ${n(20 * u)}C${n(-32 * u)} ${n(-26 * u)} ${n(6 * u)} ${n(-48 * u)} ${n(30 * u)} ${n(-22 * u)}C${n(38 * u)} ${n(-12 * u)} ${n(41 * u)} ${n(2 * u)} ${n(41 * u)} ${n(14 * u)}C${n(36 * u)} ${n(4 * u)} ${n(30 * u)} ${n(-4 * u)} ${n(22 * u)} ${n(-7 * u)}C${n(26 * u)} ${n(4 * u)} ${n(27 * u)} ${n(12 * u)} ${n(27 * u)} ${n(20 * u)}Z" fill="#000"/>`;
  const brim = `<rect x="${n(-42 * u)}" y="${n(15 * u)}" width="${n(78 * u)}" height="${n(21 * u)}" rx="${n(10.5 * u)}" fill="#fff" stroke="#000" stroke-width="${n(sw)}"/>`;
  const pom = `<circle cx="${n(42 * u)}" cy="${n(20 * u)}" r="${n(9.5 * u)}" fill="#fff" stroke="#000" stroke-width="${n(sw)}"/>`;
  return cone + brim + pom;
}

/** Santa hat. */
export function santaHat(w: number, h: number): string {
  const s = Math.min(w / 0.98, h / 0.86);
  return svg(w, h, at(hatShape(s), w / 2 - s * 0.045, h / 2 + s * 0.02));
}

/** Gingerbread figure of size s in one colour, with icing in the other colour. */
function gingerShape(s: number, body: string, icing: string): string {
  const u = s / 100;
  const sw = Math.max(0.26, 2.6 * u);
  const limbs =
    `<path d="M${n(-31 * u)} ${n(-3 * u)}H${n(31 * u)}" stroke-width="${n(15 * u)}"/>` +
    `<path d="M0 ${n(-8 * u)}V${n(12 * u)}" stroke-width="${n(27 * u)}"/>` +
    `<path d="M${n(-7 * u)} ${n(12 * u)}L${n(-17 * u)} ${n(39 * u)}M${n(7 * u)} ${n(12 * u)}L${n(17 * u)} ${n(39 * u)}" stroke-width="${n(16 * u)}"/>`;
  const squiggle = (x: number, y: number, rot: number) => at(`<path d="M${n(-6 * u)} ${n(-1.5 * u)}l${n(3 * u)} ${n(3 * u)}l${n(3 * u)} ${n(-3 * u)}l${n(3 * u)} ${n(3 * u)}l${n(3 * u)} ${n(-3 * u)}" fill="none" stroke="${icing}" stroke-width="${n(sw)}" stroke-linecap="round" stroke-linejoin="round"/>`, x * u, y * u, rot);
  const face =
    `<circle cx="${n(-5.8 * u)}" cy="${n(-31 * u)}" r="${n(2.3 * u)}" fill="${icing}"/><circle cx="${n(5.8 * u)}" cy="${n(-31 * u)}" r="${n(2.3 * u)}" fill="${icing}"/>` +
    `<path d="M${n(-6 * u)} ${n(-24 * u)}Q0 ${n(-17.5 * u)} ${n(6 * u)} ${n(-24 * u)}" fill="none" stroke="${icing}" stroke-width="${n(sw)}" stroke-linecap="round"/>`;
  const buttons = `<circle cy="${n(-3 * u)}" r="${n(2.7 * u)}" fill="${icing}"/><circle cy="${n(7 * u)}" r="${n(2.7 * u)}" fill="${icing}"/>`;
  const trim = s >= 9 ? squiggle(-27, -3, 90) + squiggle(27, -3, 90) + squiggle(-14.5, 32, 20) + squiggle(14.5, 32, -20) : '';
  return `<g stroke="${body}" stroke-linecap="round" fill="none">${limbs}</g><circle cy="${n(-28 * u)}" r="${n(16.5 * u)}" fill="${body}"/>${face}${buttons}${trim}`;
}

/** Gingerbread figure with icing. `light` draws it in white with black icing, for a dark label. */
export function gingerbread(w: number, h: number, light = false): string {
  const s = Math.min(w / 0.8, h / 0.96);
  return svg(w, h, at(gingerShape(s, light ? '#fff' : '#000', light ? '#000' : '#fff'), w / 2, h / 2 - s * 0.01));
}

// ---------- wreath ----------

/** Ring of leaves and berries with a bow at the bottom, for text in the middle. */
export function wreath(w: number, h: number): string {
  const d = Math.min(w, h);
  const R = d * 0.375;
  const leaf = d * 0.15;
  const edge = Math.max(0.26, d * 0.009);
  let leaves = `<circle r="${n(R)}" fill="none" stroke="#000" stroke-width="${n(Math.max(0.3, d * 0.012))}"/>`;
  const count = Math.max(15, Math.min(27, Math.round(d * 0.75)));
  // Each side goes from the bow at the bottom up to the top. Leaves lean out, along the ring and in by turns.
  for (const side of [1, -1]) {
    for (let i = 0; i < count; i++) {
      const deg = 90 - side * (10 + (i * 160) / (count - 1));
      const lean = [34, -34, 0][i % 3];
      const [x, y] = polar(R + [leaf * 0.1, -leaf * 0.1, 0][i % 3], deg);
      const tangent = deg - side * 90;
      leaves += at(`<path d="${lensPath(leaf * (i % 3 === 2 ? 0.9 : 1), leaf * 0.4)}" fill="#000" ${halo(edge)}/>`, x, y, tangent + side * lean);
    }
  }
  let berries = '';
  const br = Math.max(0.5, d * 0.024);
  for (const deg of [-90, -30, -150, 30, 150]) {
    const [x, y] = polar(R, deg);
    berries += at(berry(br), x - br * 0.9, y + br * 0.5) + at(berry(br), x + br * 0.9, y + br * 0.5) + at(berry(br), x, y - br * 1.0);
  }
  return svg(w, h, at(leaves + berries + at(bowShape(d * 0.26), 0, R + d * 0.005), w / 2, h / 2 - d * 0.035));
}

// ---------- Christmas borders and scenes ----------

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * For shapes with straight sides that lie on the dot grid of the printer:
 * the browser then fills whole dots and does not soften the edges, so thin
 * lines and small squares keep one width when the label becomes black and white.
 */
const CRISP = 'shape-rendering="crispEdges"';

/** Path of a rectangle with round corners. */
function roundRect(x: number, y: number, w: number, h: number, r: number): string {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  return `M${n(x + k)} ${n(y)}H${n(x + w - k)}A${n(k)} ${n(k)} 0 0 1 ${n(x + w)} ${n(y + k)}V${n(y + h - k)}A${n(k)} ${n(k)} 0 0 1 ${n(x + w - k)} ${n(y + h)}H${n(x + k)}A${n(k)} ${n(k)} 0 0 1 ${n(x)} ${n(y + h - k)}V${n(y + k)}A${n(k)} ${n(k)} 0 0 1 ${n(x + k)} ${n(y)}Z`;
}

/** How wide the border of candyFrame and airmailFrame is for a label of this size. */
export const stripeBorder = (w: number, h: number) => clamp(Math.min(w, h) * 0.085, 1.5, 3.2);

/** Border of diagonal stripes, like a candy cane. */
export function candyFrame(w: number, h: number): string {
  const T = stripeBorder(w, h);
  const R = Math.min(T * 1.5, Math.min(w, h) * 0.16);
  const id = clipId();
  const outer = roundRect(0.15, 0.15, w - 0.3, h - 0.3, R);
  const inner = roundRect(T, T, w - 2 * T, h - 2 * T, Math.max(0.4, R - T * 0.6));
  const band = T * 0.62;
  let stripes = '';
  for (let x = -h; x < w + h; x += band * 2) stripes += `M${n(x)} ${n(h)}H${n(x + band)}L${n(x + band + h)} 0H${n(x + h)}Z`;
  return svg(
    w,
    h,
    `<clipPath id="${id}"><path d="${outer}${inner}" clip-rule="evenodd"/></clipPath><path d="${stripes}" fill="#000" clip-path="url(#${id})"/>` +
      `<path d="${outer}" fill="none" stroke="#000" stroke-width="0.3"/><path d="${inner}" fill="none" stroke="#000" stroke-width="0.3"/>`,
  );
}

/** Border of slanted bars, solid and open by turns, like an airmail envelope. */
export function airmailFrame(w: number, h: number): string {
  const T = stripeBorder(w, h) * 0.9;
  const id = clipId();
  const outer = `M0 0H${n(w)}V${n(h)}H0Z`;
  const inner = `M${n(T)} ${n(T)}H${n(w - T)}V${n(h - T)}H${n(T)}Z`;
  const band = T * 1.05;
  let solid = '';
  let open = '';
  let k = 0;
  for (let x = -h - band; x < w + h; x += band * 1.5) {
    const bar = `M${n(x)} ${n(h)}H${n(x + band)}L${n(x + band + h)} 0H${n(x + h)}Z`;
    if (k++ % 2 === 0) solid += bar;
    else open += bar;
  }
  return svg(
    w,
    h,
    `<clipPath id="${id}"><path d="${outer}${inner}" clip-rule="evenodd"/></clipPath><g clip-path="url(#${id})"><path d="${solid}" fill="#000"/><path d="${open}" fill="none" stroke="#000" stroke-width="0.3"/></g>` +
      `<path d="${inner}" fill="none" stroke="#000" stroke-width="0.25"/>`,
  );
}

const KNIT: Record<string, string[]> = {
  star: [
    '...X.....X...',
    '...XX...XX...',
    '...XXX.XXX...',
    'XXX.XX.XX.XXX',
    '.XXX.X.X.XXX.',
    '..XXX...XXX..',
    '......X......',
    '..XXX...XXX..',
    '.XXX.X.X.XXX.',
    'XXX.XX.XX.XXX',
    '...XXX.XXX...',
    '...XX...XX...',
    '...X.....X...',
  ],
  tree: [
    '....X....',
    '...X.X...',
    '....X....',
    '...XXX...',
    '..XXXXX..',
    '...XXX...',
    '..XXXXX..',
    '.XXXXXXX.',
    '..XXXXX..',
    '.XXXXXXX.',
    'XXXXXXXXX',
    '....X....',
    '...XXX...',
  ],
  heart: [
    '.........',
    '.........',
    '.........',
    '.XX...XX.',
    'XXXX.XXXX',
    'XXXXXXXXX',
    'XXXXXXXXX',
    '.XXXXXXX.',
    '..XXXXX..',
    '...XXX...',
    '....X....',
    '.........',
    '.........',
  ],
};
export type KnitMotif = 'star' | 'tree' | 'heart' | 'mixed';

/** How many rows of stitches knitBand draws. A band of this many quarter millimetres is sharp at 203 dpi. */
export const KNIT_ROWS = 25;

/**
 * Band of knitted pattern, as on a Nordic jumper: a row of stars, trees or
 * hearts between two zigzag lines. A stitch is a whole number of 203 dpi
 * printer dots, so the stitches print as sharp squares.
 */
export function knitBand(w: number, h: number, motif: KnitMotif = 'star'): string {
  const px = Math.max(0.125, Math.floor((h / KNIT_ROWS) * 8) / 8);
  const cols = Math.floor(w / px);
  const grid: boolean[][] = Array.from({ length: KNIT_ROWS }, () => Array<boolean>(cols).fill(false));
  const centre = Math.floor(cols / 2);
  for (let x = 0; x < cols; x++) {
    const c = x - centre;
    const m4 = ((c % 4) + 4) % 4;
    for (const top of [0, 24]) grid[top][x] = true;
    for (const [row, k] of [[2, 2], [3, 1], [4, 0]] as const) grid[row][x] = k === 1 ? m4 % 2 === 1 : m4 === k;
    for (const [row, k] of [[20, 0], [21, 1], [22, 2]] as const) grid[row][x] = k === 1 ? m4 % 2 === 1 : m4 === k;
  }
  const names = motif === 'mixed' ? ['star', 'tree'] : [motif];
  const widths = names.map((name) => KNIT[name][0].length);
  const gap = 5;
  const tile = Math.max(...widths) + gap;
  const count = Math.max(1, Math.floor((cols + gap - 2) / tile));
  const start = centre - Math.floor((count * tile - gap) / 2);
  for (let i = 0; i < count; i++) {
    // With an even number of motifs, the pattern is the same from both ends.
    const which = motif === 'mixed' ? Math.abs(i - (count - 1) / 2) >= 1 && Math.round(Math.abs(i - (count - 1) / 2)) % 2 === 1 ? 1 : 0 : 0;
    const rowsOf = KNIT[names[which % names.length]];
    const mw = rowsOf[0].length;
    const x0 = start + i * tile + Math.floor((tile - gap - mw) / 2);
    rowsOf.forEach((r, j) => {
      for (let x = 0; x < mw; x++) if (r[x] === 'X' && x0 + x >= 0 && x0 + x < cols) grid[6 + j][x0 + x] = true;
    });
    // A small diamond between two motifs.
    if (i < count - 1) {
      const dx = start + i * tile + tile - gap + 2;
      for (const [ox, oy] of [[0, -1], [-1, 0], [1, 0], [0, 1]]) if (dx + ox >= 0 && dx + ox < cols) grid[12 + oy][dx + ox] = true;
    }
  }
  // The pattern starts on a printer dot, so that no stitch falls across two dots.
  const x0 = Math.round(((w - cols * px) / 2) * 8) / 8;
  const y0 = Math.round(((h - KNIT_ROWS * px) / 2) * 8) / 8;
  let d = '';
  grid.forEach((row, j) => {
    for (let x = 0; x < cols; x++) {
      if (!row[x]) continue;
      let run = 1;
      while (x + run < cols && row[x + run]) run++;
      d += `M${n(x0 + x * px)} ${n(y0 + j * px)}h${n(run * px)}v${n(px)}h${n(-run * px)}Z`;
      x += run - 1;
    }
  });
  return svg(w, h, `<path d="${d}" fill="#000" ${CRISP}/>`);
}

/** How far text stays from the edge of laceFrame, to clear its lines. */
export const laceDepth = (w: number, h: number) => clamp(Math.min(w, h) * 0.075, 1.5, 2.6) * 0.62 + 1.9;

/** Frame of lace: a row of small loops with a dot in each, round a thin line. */
export function laceFrame(w: number, h: number): string {
  const size = clamp(Math.min(w, h) * 0.075, 1.5, 2.6);
  const m = size * 0.62;
  const nx = Math.max(4, Math.round((w - 2 * m) / size));
  const ny = Math.max(3, Math.round((h - 2 * m) / size));
  const sx = (w - 2 * m) / nx;
  const sy = (h - 2 * m) / ny;
  let d = '';
  let dotsOut = '';
  const dot = (x: number, y: number) => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(Math.max(0.2, size * 0.1))}"/>`;
  for (let i = 0; i < nx; i++) {
    const x = m + i * sx;
    d += `M${n(x)} ${n(m)}A${n(sx / 2)} ${n(m * 0.82)} 0 0 1 ${n(x + sx)} ${n(m)}M${n(x)} ${n(h - m)}A${n(sx / 2)} ${n(m * 0.82)} 0 0 0 ${n(x + sx)} ${n(h - m)}`;
    dotsOut += dot(x + sx / 2, m * 0.62) + dot(x + sx / 2, h - m * 0.62);
  }
  for (let j = 0; j < ny; j++) {
    const y = m + j * sy;
    d += `M${n(m)} ${n(y)}A${n(m * 0.82)} ${n(sy / 2)} 0 0 0 ${n(m)} ${n(y + sy)}M${n(w - m)} ${n(y)}A${n(m * 0.82)} ${n(sy / 2)} 0 0 1 ${n(w - m)} ${n(y + sy)}`;
    dotsOut += dot(m * 0.62, y + sy / 2) + dot(w - m * 0.62, y + sy / 2);
  }
  return svg(
    w,
    h,
    `<path d="${d}" fill="none" stroke="#000" stroke-width="0.32"/><g fill="#000">${dotsOut}</g>` +
      `<rect x="${n(m)}" y="${n(m)}" width="${n(w - 2 * m)}" height="${n(h - 2 * m)}" fill="none" stroke="#000" stroke-width="0.4"/>` +
      `<rect x="${n(m + 0.9)}" y="${n(m + 0.9)}" width="${n(w - 2 * m - 1.8)}" height="${n(h - 2 * m - 1.8)}" fill="none" stroke="#000" stroke-width="0.25"/>`,
  );
}

/** Points along a rectangle with round corners, `step` apart, each with the direction that points out of the shape. */
function alongRoundRect(x: number, y: number, w: number, h: number, r: number, step: number): { p: P; out: number; s: number }[] {
  const list: { p: P; out: number; s: number }[] = [];
  const sides: [P, number, number][] = [
    [[x + r, y], 0, w - 2 * r],
    [[x + w, y + r], 90, h - 2 * r],
    [[x + w - r, y + h], 180, w - 2 * r],
    [[x, y + h - r], 270, h - 2 * r],
  ];
  const centres: P[] = [[x + w - r, y + r], [x + w - r, y + h - r], [x + r, y + h - r], [x + r, y + r]];
  let s = 0;
  sides.forEach(([from, dir, len], i) => {
    const [dx, dy] = polar(1, dir);
    for (let t = 0; t < len; t += step) list.push({ p: [from[0] + dx * t, from[1] + dy * t], out: dir - 90, s: s + t });
    s += len;
    const arc = (Math.PI / 2) * r;
    for (let t = 0; t < arc; t += step) {
      const a = dir - 90 + (t / arc) * 90;
      const [ox, oy] = polar(r, a);
      list.push({ p: [centres[i][0] + ox, centres[i][1] + oy], out: a, s: s + t });
    }
    s += arc;
  });
  return list;
}

/** How far text stays from the edge of icingFrame, to clear the icing. */
export const icingDepth = (w: number, h: number) => clamp(Math.min(w, h) * 0.075, 1.3, 2.6) * 2.3 + 0.3;

/** White piped icing on a dark biscuit: a wavy line with dots, on a solid shape with round corners. */
export function icingFrame(w: number, h: number): string {
  const r = Math.min(w, h) * 0.16;
  const inset = clamp(Math.min(w, h) * 0.075, 1.3, 2.6);
  const amp = inset * 0.3;
  const ri = Math.max(0.6, r - inset * 0.35);
  const length = 2 * (w - 2 * inset - 2 * ri) + 2 * (h - 2 * inset - 2 * ri) + TAU * ri;
  const waves = Math.max(8, Math.round(length / (inset * 1.9)));
  const list = alongRoundRect(inset, inset, w - 2 * inset, h - 2 * inset, ri, 0.2);
  const wavy = list.map(({ p, out, s }) => {
    const [ox, oy] = polar(amp * Math.sin((s / length) * waves * TAU), out);
    return [p[0] + ox, p[1] + oy] as P;
  });
  let dotsIn = '';
  for (let i = 0; i < waves; i++) {
    const target = ((i + 0.75) / waves) * length;
    const near = list.reduce((best, q) => (Math.abs(q.s - target) < Math.abs(best.s - target) ? q : best), list[0]);
    const [ox, oy] = polar(-(amp + inset * 0.5), near.out);
    dotsIn += `<circle cx="${n(near.p[0] + ox)}" cy="${n(near.p[1] + oy)}" r="${n(Math.max(0.24, inset * 0.13))}"/>`;
  }
  return svg(
    w,
    h,
    `<rect x="0.1" y="0.1" width="${n(w - 0.2)}" height="${n(h - 0.2)}" rx="${n(r)}" fill="#000"/>` +
      `<path d="${line(wavy)}Z" fill="none" stroke="#fff" stroke-width="${n(Math.max(0.36, inset * 0.2))}" stroke-linejoin="round"/><g fill="#fff">${dotsIn}</g>`,
  );
}

/** Row of trees on a snowy rise, with snow in the air. */
export function forest(w: number, h: number): string {
  const rnd = seeded(Math.round(w * 7 + h * 13));
  const ground = h * 0.9;
  const count = Math.max(5, Math.round(w / (h * 0.42)));
  const step = w / count;
  let trees = '';
  // Trees at the back are drawn first. The tallest trees stand at the two ends.
  const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => ((a * 7) % 5) - ((b * 7) % 5));
  for (const i of order) {
    const edge = Math.abs(i - (count - 1) / 2) / ((count - 1) / 2);
    const H = h * (0.42 + 0.38 * edge + 0.16 * rnd());
    const x = step * (i + 0.5) + (rnd() - 0.5) * step * 0.4;
    const y = ground + Math.sin((x / w) * Math.PI) * -h * 0.05;
    trees += at(`<g ${halo(Math.max(0.25, h * 0.018))}>${plainTree(H, i % 3)}</g>`, x, y);
  }
  const hill = `<path d="M0 ${n(ground)}Q${n(w / 2)} ${n(ground - h * 0.1)} ${n(w)} ${n(ground)}V${n(h)}H0Z" fill="#fff"/><path d="M0 ${n(ground)}Q${n(w / 2)} ${n(ground - h * 0.1)} ${n(w)} ${n(ground)}" fill="none" stroke="#000" stroke-width="0.35"/>`;
  return svg(w, h, trees + hill);
}

/** Night sky with snow: a dark shape with round corners, two large snowflakes and small ones, and room for text in the middle. */
export function midnightSnow(w: number, h: number): string {
  const s = Math.min(w, h);
  const id = clipId();
  const ra = s * 0.4;
  const rb = s * 0.34;
  const big = at(flake(ra, 3, '#fff'), w * 0.05, h * 0.1, 12) + at(flake(rb, 3, '#fff'), w * 0.96, h * 0.92, -8);
  // No small flakes on the text in the middle or on the two large flakes.
  const keep: [number, number, number, number][] = [
    [w * 0.16, h * 0.2, w * 0.68, h * 0.6],
    [w * 0.05 - ra * 1.15, h * 0.1 - ra * 1.15, ra * 2.3, ra * 2.3],
    [w * 0.96 - rb * 1.15, h * 0.92 - rb * 1.15, rb * 2.3, rb * 2.3],
  ];
  return svg(
    w,
    h,
    `<clipPath id="${id}"><rect x="0.1" y="0.1" width="${n(w - 0.2)}" height="${n(h - 0.2)}" rx="1.6"/></clipPath>` +
      `<g clip-path="url(#${id})"><rect width="${n(w)}" height="${n(h)}" fill="#000"/>${snowfall(w, h, '#fff', { keep, density: 5, seed: 11 })}${big}</g>`,
  );
}

/** Postmark: a double ring, with wavy lines that cancel the stamp to its right. */
export function postmark(w: number, h: number): string {
  const d = Math.min(h, w * 0.6);
  const r = d / 2 - 0.25;
  const ring = `<circle cx="${n(d / 2)}" cy="${n(h / 2)}" r="${n(r)}" fill="#fff" stroke="#000" stroke-width="0.4"/><circle cx="${n(d / 2)}" cy="${n(h / 2)}" r="${n(r - 0.85)}" fill="none" stroke="#000" stroke-width="0.25"/>`;
  let waves = '';
  const lines = 5;
  const span = d * 0.56;
  const from = d * 0.62;
  for (let i = 0; i < lines; i++) {
    const y = h / 2 - span / 2 + (span * i) / (lines - 1);
    const count = Math.max(2, Math.round((w - from) / 5));
    const step = (w - from) / count;
    let path = `M${n(from)} ${n(y)}`;
    for (let k = 0; k < count; k++) path += `Q${n(from + (k + 0.25) * step)} ${n(y - span * 0.08)} ${n(from + (k + 0.5) * step)} ${n(y)}T${n(from + (k + 1) * step)} ${n(y)}`;
    waves += path;
  }
  // A postmark has the name of a place round its ring. Text cannot follow a ring here, so a star stands in the middle.
  const star = `<path d="${starPath(r * 0.42)}" transform="translate(${n(d / 2)} ${n(h / 2)})" fill="#000"/>`;
  return svg(w, h, `<path d="${waves}" fill="none" stroke="#000" stroke-width="0.32" stroke-linecap="round"/>${ring}${star}`);
}

export type StampPicture = 'tree' | 'reindeer' | 'snowflake' | 'holly';

/** Postage stamp with a perforated edge and a picture. */
export function stamp(w: number, h: number, picture: StampPicture = 'tree'): string {
  const hole = clamp(Math.min(w, h) * 0.07, 0.42, 0.7);
  const nx = Math.max(4, Math.round(w / (hole * 3.2)));
  const ny = Math.max(4, Math.round(h / (hole * 3.2)));
  let holes = '';
  for (let i = 0; i < nx; i++) {
    const x = ((i + 0.5) * w) / nx;
    holes += `<circle cx="${n(x)}" cy="0" r="${n(hole)}"/><circle cx="${n(x)}" cy="${n(h)}" r="${n(hole)}"/>`;
  }
  for (let j = 0; j < ny; j++) {
    const y = ((j + 0.5) * h) / ny;
    holes += `<circle cx="0" cy="${n(y)}" r="${n(hole)}"/><circle cx="${n(w)}" cy="${n(y)}" r="${n(hole)}"/>`;
  }
  const edge = hole * 1.75;
  const iw = w - 2 * edge;
  const ih = h - 2 * edge;
  const s = Math.min(iw, ih) * 0.8;
  const art =
    picture === 'tree'
      ? at(fancyTree(Math.min(ih * 0.86, iw / 0.8)), w / 2, h / 2 + Math.min(ih * 0.86, iw / 0.8) / 2)
      : picture === 'reindeer'
        ? at(reindeerShape(s * 1.05), w / 2, h / 2 + s * 0.06)
        : picture === 'holly'
          ? at(hollySprig(s * 0.5, [-158, -90, -22]), w / 2, h / 2 + s * 0.26)
          : at(flake(s * 0.48, 1), w / 2, h / 2);
  return svg(
    w,
    h,
    `<rect width="${n(w)}" height="${n(h)}" fill="#000"/><g fill="#fff">${holes}</g><rect x="${n(edge)}" y="${n(edge)}" width="${n(iw)}" height="${n(ih)}" fill="#fff"/>${art}`,
  );
}

/** How far the frame of hatFrame is from the sides and the bottom of the label, and how far from the top. */
export const hatInset = (w: number, h: number): [number, number] => [Math.min(w, h) * 0.06 + 0.3, Math.min(w, h) * 0.15 + 0.3];

/** Heavy frame with a Santa hat that hangs on its top left corner. */
export function hatFrame(w: number, h: number): string {
  const s = Math.min(w, h) * 0.42;
  const [x0, y0] = hatInset(w, h);
  const sw = clamp(Math.min(w, h) * 0.03, 0.6, 1);
  const frame = `<rect x="${n(x0)}" y="${n(y0)}" width="${n(w - 2 * x0)}" height="${n(h - y0 - x0)}" rx="${n(Math.min(w, h) * 0.07)}" fill="none" stroke="#000" stroke-width="${n(sw)}"/>`;
  const hat = `<g ${halo(Math.max(0.6, s * 0.09))}>${hatShape(s)}</g>${hatShape(s)}`;
  return svg(w, h, frame + at(hat, x0 + s * 0.34, y0 + s * 0.13, -17));
}

/** How far text stays from the edge of hollyFrame, to clear the holly. */
export const hollyReach = (w: number, h: number) => clamp(Math.min(w, h) * 0.3, 4.2, 11) * 0.66;

/** Double frame with a sprig of holly on the top left corner and on the bottom right corner. */
export function hollyFrame(w: number, h: number): string {
  const s = Math.min(w, h);
  const len = clamp(s * 0.3, 4.2, 11);
  const m = 0.55;
  const frame =
    `<rect x="${m}" y="${m}" width="${n(w - 2 * m)}" height="${n(h - 2 * m)}" rx="1.5" fill="none" stroke="#000" stroke-width="0.5"/>` +
    `<rect x="${n(m + 1.1)}" y="${n(m + 1.1)}" width="${n(w - 2 * m - 2.2)}" height="${n(h - 2 * m - 2.2)}" rx="0.9" fill="none" stroke="#000" stroke-width="0.25"/>`;
  const c = len * 0.4;
  const edge = Math.max(0.5, len * 0.07);
  // A white patch behind the berries, so that the frame stops short of them.
  const patch = (x: number, y: number) => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(len * 0.36)}" fill="#fff"/>`;
  const sprigA = at(hollySprig(len, [6, 84], edge), c, c);
  const sprigB = at(hollySprig(len, [186, 264], edge), w - c, h - c);
  return svg(w, h, frame + patch(c * 0.8, c * 0.8) + patch(w - c * 0.8, h - c * 0.8) + sprigA + sprigB);
}

/** A large glint between two small ones, with dots: a divider for the middle of a label. */
export function sparkles(w: number, h: number): string {
  const R = h / 2;
  const gap = Math.min(w / 4.4, R * 2.4);
  const cx = w / 2;
  const small = (x: number) => `<path d="${sparklePath(R * 0.55)}" transform="translate(${n(x)} ${n(h / 2)})"/>`;
  const dot = (x: number) => `<circle cx="${n(x)}" cy="${n(h / 2)}" r="${n(Math.max(0.2, R * 0.13))}"/>`;
  return svg(w, h, `<g fill="#000"><path d="${sparklePath(R)}" transform="translate(${n(cx)} ${n(h / 2)})"/>${small(cx - gap)}${small(cx + gap)}${dot(cx - gap / 2)}${dot(cx + gap / 2)}${dot(cx - gap * 1.5)}${dot(cx + gap * 1.5)}</g>`);
}

/** Where the tag lies on giftWrap: x, y, width and height. */
export function giftWrapTag(w: number, h: number): [number, number, number, number] {
  const rib = clamp(Math.min(w, h) * 0.14, 2.2, 5);
  const x = Math.max(rib * 1.6, w * 0.2) + rib * 2.45;
  return [x, h * 0.18, w - x - Math.max(1.6, w * 0.045), h * 0.64];
}

/** How wide the slanted end of tagPanel is. Text starts to the right of it. */
export const tagCut = (w: number, h: number) => Math.min(h * 0.3, w * 0.16);

/** Paper tag with a slanted end and a hole at the left: white, with a line round it, to lie on a pattern. */
export function tagPanel(w: number, h: number): string {
  const cut = tagCut(w, h);
  const m = 0.6;
  const r = Math.min(1.2, h * 0.1);
  const d =
    `M${n(cut + m)} ${n(m)}H${n(w - m - r)}Q${n(w - m)} ${n(m)} ${n(w - m)} ${n(m + r)}V${n(h - m - r)}Q${n(w - m)} ${n(h - m)} ${n(w - m - r)} ${n(h - m)}H${n(cut + m)}L${n(m)} ${n(h - m - cut)}V${n(m + cut)}Z`;
  const hole = Math.max(0.45, Math.min(h * 0.055, 1));
  return svg(
    w,
    h,
    `<path d="${d}" fill="#fff" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/><path d="${d}" fill="#fff" stroke="#000" stroke-width="0.45" stroke-linejoin="round"/>` +
      `<circle cx="${n(m + cut * 0.62)}" cy="${n(h / 2)}" r="${n(hole)}" fill="#000"/>`,
  );
}

/** Wrapped parcel: a ribbon across the label and one down it, with a bow where they cross, on paper with dots. */
export function giftWrap(w: number, h: number): string {
  const s = Math.min(w, h);
  const rib = clamp(s * 0.14, 2.2, 5);
  const cx = Math.max(rib * 1.6, w * 0.2);
  const cy = h / 2;
  const id = clipId();
  let paper = '';
  const pitch = clamp(s * 0.13, 2.6, 4.4);
  let row = 0;
  for (let y = pitch / 2; y < h; y += pitch * 0.86, row++) {
    for (let x = (row % 2 ? pitch : pitch / 2); x < w; x += pitch) paper += `<circle cx="${n(x)}" cy="${n(y)}" r="${n(Math.max(0.3, pitch * 0.09))}"/>`;
  }
  const band = (d: string) => `<path d="${d}" fill="#000"/>`;
  const seam = Math.max(0.26, rib * 0.07);
  const stitch = `stroke="#fff" stroke-width="${n(seam)}" stroke-dasharray="${n(seam * 3)} ${n(seam * 2.4)}" fill="none"`;
  const ribbons =
    band(`M${n(cx - rib / 2)} 0H${n(cx + rib / 2)}V${n(h)}H${n(cx - rib / 2)}Z`) +
    band(`M0 ${n(cy - rib / 2)}H${n(w)}V${n(cy + rib / 2)}H0Z`) +
    `<path d="M${n(cx - rib * 0.3)} 0V${n(h)}M${n(cx + rib * 0.3)} 0V${n(h)}M0 ${n(cy - rib * 0.3)}H${n(w)}M0 ${n(cy + rib * 0.3)}H${n(w)}" ${stitch}/>`;
  return svg(
    w,
    h,
    `<clipPath id="${id}"><rect width="${n(w)}" height="${n(h)}" rx="1.5"/></clipPath><g clip-path="url(#${id})"><g fill="#000">${paper}</g>${ribbons}</g>` +
      at(`<g ${halo(Math.max(0.5, rib * 0.14))}>${bowShape(rib * 3.4)}</g>${bowShape(rib * 3.4)}`, cx, cy),
  );
}

// ---------- Chinese New Year: characters ----------

export type LuckyWord = 'fu' | 'chun' | 'ji' | 'da';

/**
 * Chinese characters drawn as lines of one width, in a square of 100 units:
 * fu (good fortune), chun (spring), ji (luck) and da (great). They are
 * drawings, so they look the same on a computer that has no Chinese font.
 */
const WORDS: Record<LuckyWord, string> = {
  fu:
    'M19 6L26 14M6 27H36L11 55M23.5 43V95M31 51L40 61' +
    'M49 10H95M55.5 23H88V42H55.5ZM49 55H95V94H49ZM72 55V94M49 74.5H95',
  chun: 'M28 15H72M20 29H80M8 44H92M50 4C50 30 40 52 8 68M55 38C62 50 76 61 93 67M34 62H66V95H34ZM34 78.5H66',
  ji: 'M12 23H88M50 5V45M25 45H75M23 61H77V94H23Z',
  da: 'M8 37H92M50 6C50 46 40 74 8 94M50 39C56 64 72 84 93 94',
};

/** A lucky word of this size, centred on the origin. */
function wordShape(word: LuckyWord, size: number, colour: string, weight = 8.6): string {
  const k = size / 100;
  return `<path transform="translate(${n(-size / 2)} ${n(-size / 2)}) scale(${n(k)})" d="${WORDS[word]}" fill="none" stroke="${colour}" stroke-width="${n(Math.max(weight, 0.3 / k))}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

/** A lucky word on a solid diamond, the way it hangs on a door at New Year. */
export function luckyDiamond(w: number, h: number, word: LuckyWord = 'fu', halo = 0): string {
  const R = Math.min(w, h) / 2 - 0.15 - halo;
  const diamond = (r: number) => `M0 ${n(-r)}L${n(r)} 0L0 ${n(r)}L${n(-r)} 0Z`;
  const rule = Math.max(0.26, R * 0.035);
  // The white edge of width `halo` keeps the diamond clear of a border that it lies on.
  const edge = halo > 0 ? `<path d="${diamond(R + halo * 1.4)}" fill="#fff"/>` : '';
  return centred(
    w,
    h,
    `${edge}<path d="${diamond(R)}" fill="#000"/><path d="${diamond(R * 0.86)}" fill="none" stroke="#fff" stroke-width="${n(rule)}" stroke-linejoin="round"/>${wordShape(word, R * 0.86, '#fff', 9.2)}`,
  );
}

/** A lucky word on a round seal with a ring of dots. */
export function luckySeal(w: number, h: number, word: LuckyWord = 'fu'): string {
  const d = Math.min(w, h);
  const R = d * 0.485;
  const count = Math.max(16, Math.round(d * 1.1));
  let ring = '';
  for (let i = 0; i < count; i++) {
    const [x, y] = polar(R * 0.875, (i * 360) / count);
    ring += `<circle cx="${n(x)}" cy="${n(y)}" r="${n(Math.max(0.2, R * 0.035))}"/>`;
  }
  return centred(
    w,
    h,
    `<circle r="${n(R)}" fill="#000"/><circle r="${n(R * 0.77)}" fill="none" stroke="#fff" stroke-width="${n(Math.max(0.28, R * 0.03))}"/><g fill="#fff">${ring}</g>${wordShape(word, R * 0.98, '#fff', 9.4)}`,
  );
}

/** A lucky word on its own, in black. */
export function luckyWord(w: number, h: number, word: LuckyWord = 'fu'): string {
  return centred(w, h, wordShape(word, Math.min(w, h) * 0.96, '#000', 9.4));
}

// ---------- Chinese New Year: borders ----------

/** Row of square hooks along +x from the origin, `len` long. The line that joins them is at y = 0 and the hooks go to y = 3g. */
function fretRow(len: number, g: number): string {
  const count = Math.max(1, Math.round((len + g) / (4 * g)));
  const pitch = len / count;
  let d = `M0 0H${n(len)}`;
  for (let i = 0; i < count; i++) {
    // On the dot grid of the printer, so that each line of a hook prints with the same width.
    const x = Math.round((i * pitch + (pitch - 3 * g) / 2) * 8) / 8;
    d += `M${n(x + 3 * g)} 0V${n(3 * g)}H${n(x)}V${n(g)}H${n(x + 2 * g)}V${n(2 * g)}H${n(x + g)}`;
  }
  return d;
}

/** The width of one line of the fret border for a label of this size. Space between lines is the same. */
export const fretLine = (w: number, h: number) => (Math.min(w, h) >= 36 ? 0.5 : 0.375);
/** How deep the fret border of fretFrame is, from the edge of the label. */
export const fretDepth = (w: number, h: number) => fretLine(w, h) * 7.5 + 0.25;

/** Border of square hooks (a Chinese fret), with a square in each corner. */
export function fretFrame(w: number, h: number): string {
  const sw = fretLine(w, h);
  const g = sw * 2;
  const m = sw / 2 + 0.25;
  const c = 3 * g;
  const row = (len: number, x: number, y: number, rot: number) => `<path transform="translate(${n(x)} ${n(y)}) rotate(${rot})" d="${fretRow(len, g)}"/>`;
  const from = m + c + g;
  const lx = w - 2 * from;
  const ly = h - 2 * from;
  const corner = (x: number, y: number) =>
    `<rect x="${n(x)}" y="${n(y)}" width="${n(c)}" height="${n(c)}"/><rect x="${n(x + g)}" y="${n(y + g)}" width="${n(g)}" height="${n(g)}" fill="#000" stroke="none"/>`;
  return svg(
    w,
    h,
    `<g fill="none" stroke="#000" stroke-width="${n(sw)}" stroke-linecap="square" stroke-linejoin="miter" ${CRISP}>` +
      row(lx, from, m, 0) + row(ly, w - m, from, 90) + row(lx, w - from, h - m, 180) + row(ly, m, h - from, 270) +
      corner(m, m) + corner(w - m - c, m) + corner(m, h - m - c) + corner(w - m - c, h - m - c) +
      `</g>`,
  );
}

/** Band of square hooks between two lines. `down` turns it over, for the bottom of a label. */
export function fretBand(w: number, h: number, down = false): string {
  const g = h / 4.5;
  const sw = g / 2;
  return svg(
    w,
    h,
    `<g${down ? ` transform="translate(0 ${n(h)}) scale(1 -1)"` : ''} fill="none" stroke="#000" stroke-width="${n(sw)}" stroke-linecap="square" ${CRISP}><path transform="translate(0 ${n(sw / 2)})" d="${fretRow(w, g)}"/><path d="M0 ${n(h - sw / 2)}H${n(w)}"/></g>`,
  );
}

/** How far the inner line of notchFrame is from the edge, and how large its corner notches are. */
export const notchSize = (w: number, h: number): [number, number] => [1.8125, Math.round(clamp(Math.min(w, h) * 0.09, 2, 3.8) * 8) / 8];

/** Double frame. The inner line steps in at each corner, round a small diamond. */
export function notchFrame(w: number, h: number): string {
  const [d, s] = notchSize(w, h);
  const o = 0.5;
  const inner =
    `M${n(d + s)} ${n(d)}H${n(w - d - s)}V${n(d + s)}H${n(w - d)}V${n(h - d - s)}H${n(w - d - s)}V${n(h - d)}H${n(d + s)}V${n(h - d - s)}H${n(d)}V${n(d + s)}H${n(d + s)}Z`;
  const gem = (x: number, y: number) => `<path d="M${n(x)} ${n(y - s * 0.3)}L${n(x + s * 0.3)} ${n(y)}L${n(x)} ${n(y + s * 0.3)}L${n(x - s * 0.3)} ${n(y)}Z" fill="#000"/>`;
  const at2 = d + s * 0.42;
  return svg(
    w,
    h,
    `<rect x="${o}" y="${o}" width="${n(w - 2 * o)}" height="${n(h - 2 * o)}" fill="none" stroke="#000" stroke-width="0.5" ${CRISP}/>` +
      `<path d="${inner}" fill="none" stroke="#000" stroke-width="0.375" stroke-linejoin="miter" ${CRISP}/>` +
      gem(at2, at2) + gem(w - at2, at2) + gem(at2, h - at2) + gem(w - at2, h - at2),
  );
}

/** Band of waves: rows of round scales, each with rings inside. */
export function waves(w: number, h: number): string {
  const R = clamp(h * 0.46, 1.5, 4.5);
  const step = R * 0.5;
  const rowsN = Math.ceil(h / step) + 2;
  const sw = Math.max(0.26, R * 0.09);
  const id = clipId();
  let body = '';
  for (let j = 0; j < rowsN; j++) {
    const y = R + sw / 2 + j * step;
    for (let x = (j % 2 ? 0 : -R); x < w + R; x += 2 * R) {
      body += `<circle cx="${n(x)}" cy="${n(y)}" r="${n(R)}" fill="#fff"/><circle cx="${n(x)}" cy="${n(y)}" r="${n(R * 0.66)}"/><circle cx="${n(x)}" cy="${n(y)}" r="${n(R * 0.33)}"/>`;
    }
  }
  return svg(w, h, `<clipPath id="${id}"><rect width="${n(w)}" height="${n(h)}"/></clipPath><g clip-path="url(#${id})" fill="none" stroke="#000" stroke-width="${n(sw)}">${body}</g>`);
}

// ---------- Chinese New Year: pictures ----------

/** Round lantern of width s, centred on the origin, with a cord above it and a tassel below it. */
function lanternShape(s: number): string {
  const rx = s * 0.5;
  const ry = s * 0.41;
  const rib = Math.max(0.26, s * 0.035);
  const thin = Math.max(0.26, s * 0.03);
  const ribs = [0.72, 0.4].map((k) => `<ellipse rx="${n(rx * k)}" ry="${n(ry)}"/>`).join('') + `<path d="M0 ${n(-ry)}V${n(ry)}"/>`;
  const cap = (y: number) => `<rect x="${n(-s * 0.23)}" y="${n(y)}" width="${n(s * 0.46)}" height="${n(s * 0.1)}" rx="${n(s * 0.025)}" fill="#000" ${halo(rib)}/>`;
  let fringe = '';
  for (let i = -2; i <= 2; i++) fringe += `M${n(i * s * 0.045)} ${n(ry + s * 0.3)}V${n(ry + s * 0.56)}`;
  return (
    `<path d="M0 ${n(-ry - s * 0.3)}V${n(-ry)}M0 ${n(ry)}V${n(ry + s * 0.2)}${fringe}" fill="none" stroke="#000" stroke-width="${n(thin)}" stroke-linecap="round"/>` +
    `<ellipse rx="${n(rx)}" ry="${n(ry)}" fill="#000"/><g fill="none" stroke="#fff" stroke-width="${n(rib)}">${ribs}</g>` +
    cap(-ry - s * 0.06) + cap(ry - s * 0.04) +
    `<rect x="${n(-s * 0.115)}" y="${n(ry + s * 0.2)}" width="${n(s * 0.23)}" height="${n(s * 0.1)}" rx="${n(s * 0.03)}" fill="#000"/>`
  );
}

/** Round lantern with a tassel, on a cord. */
export function lantern(w: number, h: number): string {
  const s = Math.min(w / 1.04, h / 1.7);
  return svg(w, h, at(lanternShape(s), w / 2, h / 2 - s * 0.13));
}

/** Plum blossom of radius r: five round petals with stamens. */
function blossomShape(r: number): string {
  const edge = Math.max(0.26, r * 0.1);
  let petals = '';
  let stamens = '';
  for (let i = 0; i < 5; i++) {
    const a = -90 + i * 72;
    const [x, y] = polar(r * 0.56, a);
    petals += `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r * 0.43)}" fill="#000" ${halo(edge)}/>`;
    if (r >= 1.6) {
      const [x0, y0] = polar(r * 0.2, a);
      const [x1, y1] = polar(r * 0.52, a);
      stamens += `<path d="M${n(x0)} ${n(y0)}L${n(x1)} ${n(y1)}" stroke="#fff" stroke-width="${n(Math.max(0.24, r * 0.07))}" stroke-linecap="round"/><circle cx="${n(polar(r * 0.62, a)[0])}" cy="${n(polar(r * 0.62, a)[1])}" r="${n(Math.max(0.2, r * 0.08))}" fill="#fff"/>`;
    }
  }
  return `${petals}<circle r="${n(r * 0.27)}" fill="#000"/>${stamens}<circle r="${n(Math.max(0.24, r * 0.12))}" fill="#fff"/>`;
}

/** Plum blossom. */
export function blossom(w: number, h: number): string {
  return centred(w, h, blossomShape(Math.min(w, h) * 0.49));
}

/** Branch of plum blossom that grows from the bottom left corner. `mirror` grows it from the bottom right corner. */
export function plumBranch(w: number, h: number, mirror = false): string {
  const s = Math.min(w, h);
  const p = (x: number, y: number): P => [((mirror ? 100 - x : x) / 100) * w, (y / 100) * h];
  const base = clamp(s * 0.06, 0.6, 1.6);
  const main: P[] = [p(0, 96), p(13, 80), p(29, 73), p(44, 53), p(61, 47), p(76, 27), p(97, 21)];
  const twigs: P[][] = [
    [p(29, 73), p(39, 88), p(54, 91)],
    [p(44, 53), p(38, 35), p(47, 19)],
    [p(61, 47), p(74, 60), p(90, 58)],
    [p(76, 27), p(70, 9)],
    [p(13, 80), p(9, 62)],
  ];
  let wood = '';
  // The branch gets thinner towards its tip.
  for (let i = 1; i < main.length; i++) wood += `<path d="${line([main[i - 1], main[i]])}" stroke-width="${n(Math.max(0.34, base * (1.15 - i * 0.13)))}"/>`;
  for (const t of twigs) wood += `<path d="${line(t)}" stroke-width="${n(Math.max(0.3, base * 0.5))}"/>`;
  const R = clamp(s * 0.115, 1.5, 5);
  const flowers: [number, number, number][] = [[47, 19, 1], [76, 27, 0.92], [39, 88, 0.8], [90, 58, 0.86], [29, 73, 0.7], [61, 47, 0.74]];
  const buds: [number, number][] = [[97, 21], [70, 9], [54, 91], [9, 62], [38, 35]];
  const flowersOut = flowers.map(([x, y, k], i) => at(blossomShape(R * k), ...p(x, y), i * 31)).join('');
  const budsOut = buds.map(([x, y]) => `<circle cx="${n(p(x, y)[0])}" cy="${n(p(x, y)[1])}" r="${n(Math.max(0.4, R * 0.26))}" fill="#000" ${halo(Math.max(0.26, R * 0.08))}/>`).join('');
  return svg(w, h, `<g fill="none" stroke="#000" stroke-linecap="round" stroke-linejoin="round">${wood}</g>${budsOut}${flowersOut}`);
}

/** Lucky cloud of width s, centred on the origin: a solid cloud with a curl in each lobe and a tail to the right. */
function cloudShape(s: number, colour = '#000', cut = '#fff'): string {
  const k = s / 100;
  const body = 'M12 23C-2 23 -3 5 11 4C12 -9 30 -12 36 -2C41 -22 71 -21 71 0C82 -5 92 4 87 14C93 15 98 19 100 24C92 21 84 21 76 23Z';
  const curls = 'M20 16C12 15 13 5 21 6C27 7 26 15 21 14M55 9C43 9 43 -10 55 -9C64 -8 64 4 56 3C51 2 51 -3 55 -3M76 14C70 13 71 5 77 6C82 7 81 12 77 11';
  return (
    `<g transform="translate(${n(-50 * k)} ${n(-5 * k)}) scale(${n(k)})"><path d="${body}" fill="${colour}"/>` +
    `<path d="${curls}" fill="none" stroke="${cut}" stroke-width="${n(Math.max(2.6, 0.26 / k))}" stroke-linecap="round" stroke-linejoin="round"/></g>`
  );
}

/** Lucky cloud with curls. */
export function luckyCloud(w: number, h: number, mirror = false): string {
  const s = Math.min(w, h / 0.58);
  return svg(w, h, at(cloudShape(s), w / 2, h / 2, 0, mirror));
}

/** String of firecrackers that hangs from the top, with a spark at the bottom. */
export function firecrackers(w: number, h: number): string {
  const L = w * 0.5;
  const T = L * 0.36;
  const step = T * 1.02;
  const top = h * 0.06;
  const count = Math.max(2, Math.floor((h * 0.8 - top - L * 0.5) / step));
  const cx = w / 2;
  const line0 = Math.max(0.26, T * 0.1);
  const one = () =>
    `<rect x="${n(L * 0.06)}" y="${n(-T / 2)}" width="${n(L * 0.94)}" height="${n(T)}" rx="${n(T * 0.2)}" fill="#000" ${halo(Math.max(0.26, T * 0.1))}/>` +
    `<path d="M${n(L * 0.24)} ${n(-T / 2)}V${n(T / 2)}M${n(L * 0.82)} ${n(-T / 2)}V${n(T / 2)}" stroke="#fff" stroke-width="${n(Math.max(0.26, T * 0.12))}"/>`;
  let body = `<path d="M${n(cx)} 0V${n(top + count * step + L * 0.2)}" stroke="#000" stroke-width="${n(line0)}"/><circle cx="${n(cx)}" cy="${n(top * 0.6)}" r="${n(T * 0.24)}" fill="#fff" stroke="#000" stroke-width="${n(line0)}"/>`;
  for (let i = 0; i < count; i++) {
    const y = top + T * 0.6 + i * step;
    body += at(one(), cx, y, i % 2 ? 180 - 38 : 38);
  }
  const endY = top + T * 0.6 + count * step;
  body += at(one(), cx, endY - T * 0.2, 90);
  const sparkY = Math.min(h - T * 0.9, endY + L + T * 0.5);
  body += `<path d="${starPath(T * 0.85, 0.42, 8)}" transform="translate(${n(cx)} ${n(sparkY)})" fill="#000"/>`;
  return svg(w, h, body);
}

/** Old coin of radius r with a square hole. */
function coinShape(r: number): string {
  const sw = Math.max(0.26, r * 0.09);
  const q = r * 0.3;
  let marks = '';
  for (let i = 0; i < 4; i++) {
    const [x, y] = polar(r * 0.62, i * 90);
    marks += `<circle cx="${n(x)}" cy="${n(y)}" r="${n(Math.max(0.2, r * 0.085))}"/>`;
  }
  return `<circle r="${n(r)}" fill="#000"/><circle r="${n(r * 0.84)}" fill="none" stroke="#fff" stroke-width="${n(sw)}"/><rect x="${n(-q)}" y="${n(-q)}" width="${n(2 * q)}" height="${n(2 * q)}" fill="#fff"/><g fill="#fff">${marks}</g>`;
}

/** Old coin with a square hole. */
export function coin(w: number, h: number): string {
  return centred(w, h, coinShape(Math.min(w, h) * 0.49));
}

/** Coins on a cord. */
export function coinBand(w: number, h: number): string {
  const r = h * 0.48;
  const pitch = r * 2.6;
  const count = Math.max(1, Math.floor((w + pitch - 2 * r) / pitch));
  const start = w / 2 - ((count - 1) * pitch) / 2;
  let body = `<path d="M0 ${n(h / 2)}H${n(w)}" stroke="#000" stroke-width="${n(Math.max(0.3, r * 0.14))}"/>`;
  for (let i = 0; i < count; i++) body += at(coinShape(r), start + i * pitch, h / 2);
  return svg(w, h, body);
}

/** Gold ingot in the shape of a boat. */
export function ingot(w: number, h: number): string {
  const s = Math.min(w, h / 0.6);
  const k = s / 100;
  const body = 'M3 14C13 18 21 28 31 28C33 10 67 10 69 28C79 28 87 18 97 14C99 38 82 55 50 55C18 55 1 38 3 14Z';
  return svg(
    w,
    h,
    `<g transform="translate(${n(w / 2 - 50 * k)} ${n(h / 2 - 32 * k)}) scale(${n(k)})"><path d="${body}" fill="#000"/>` +
      `<path d="M16 31C30 41 70 41 84 31" fill="none" stroke="#fff" stroke-width="${n(Math.max(3, 0.28 / k))}" stroke-linecap="round"/></g>`,
  );
}

/** Two mandarins with leaves: one solid and one in outline. */
export function mandarins(w: number, h: number): string {
  const s = Math.min(w / 1.72, h / 1.22);
  const r = s * 0.5;
  const sw = Math.max(0.3, r * 0.1);
  const pores = (colour: string) =>
    ([[-0.3, 0.2], [0.1, 0.42], [0.36, 0.1], [-0.05, -0.05], [-0.45, -0.2], [0.3, -0.32]] as P[])
      .map(([x, y]) => `<circle cx="${n(x * r)}" cy="${n(y * r)}" r="${n(Math.max(0.2, r * 0.05))}" fill="${colour}"/>`)
      .join('');
  const leaf = (rot: number, len: number) =>
    at(`<path d="${lensPath(len, len * 0.3)}" fill="#000" ${halo(Math.max(0.26, r * 0.07))}/><path d="M${n(len * 0.15)} 0H${n(len * 0.8)}" stroke="#fff" stroke-width="${n(Math.max(0.24, len * 0.05))}" stroke-linecap="round"/>`, 0, -r * 0.92, rot);
  const stalk = `<path d="M0 ${n(-r * 0.86)}V${n(-r * 1.12)}" stroke="#000" stroke-width="${n(sw * 1.1)}" stroke-linecap="round"/>`;
  const back = `<circle r="${n(r)}" fill="#000"/>${pores('#fff')}<path d="M${n(-r * 0.62)} ${n(-r * 0.36)}A${n(r * 0.72)} ${n(r * 0.72)} 0 0 1 ${n(-r * 0.2)} ${n(-r * 0.68)}" fill="none" stroke="#fff" stroke-width="${n(sw * 0.8)}" stroke-linecap="round"/>${stalk}${leaf(-150, r * 0.9)}`;
  const front = `<circle r="${n(r - sw / 2)}" fill="#fff" stroke="#000" stroke-width="${n(sw)}" /><circle r="${n(r + sw * 0.6)}" fill="none" stroke="#fff" stroke-width="${n(sw * 1.2)}"/><circle r="${n(r - sw / 2)}" fill="#fff" stroke="#000" stroke-width="${n(sw)}"/>${pores('#000')}${stalk}${leaf(-28, r * 0.95)}${leaf(-158, r * 0.62)}`;
  return svg(w, h, at(back, w / 2 - s * 0.34, h / 2 + s * 0.02) + at(front, w / 2 + s * 0.34, h / 2 + s * 0.1));
}

/** Goat face of size s, for the Year of the Goat: curled horns, ears and a beard. */
function goatShape(s: number): string {
  const u = s / 100;
  const horn = (k: number) => `M${n(k * 9 * u)} ${n(-22 * u)}C${n(k * 14 * u)} ${n(-42 * u)} ${n(k * 40 * u)} ${n(-46 * u)} ${n(k * 45 * u)} ${n(-25 * u)}C${n(k * 49 * u)} ${n(-8 * u)} ${n(k * 32 * u)} ${n(1 * u)} ${n(k * 26 * u)} ${n(-10 * u)}C${n(k * 22 * u)} ${n(-18 * u)} ${n(k * 31 * u)} ${n(-25 * u)} ${n(k * 35 * u)} ${n(-18 * u)}`;
  const ear = (k: number) => `M${n(k * 17 * u)} ${n(-4 * u)}C${n(k * 27 * u)} ${n(-2 * u)} ${n(k * 38 * u)} ${n(8 * u)} ${n(k * 41 * u)} ${n(17 * u)}C${n(k * 30 * u)} ${n(17 * u)} ${n(k * 20 * u)} ${n(10 * u)} ${n(k * 17 * u)} ${n(-4 * u)}Z`;
  const head = `M${n(-19 * u)} ${n(-17 * u)}C${n(-19 * u)} ${n(-31 * u)} ${n(19 * u)} ${n(-31 * u)} ${n(19 * u)} ${n(-17 * u)}C${n(19 * u)} ${n(2 * u)} ${n(14 * u)} ${n(31 * u)} 0 ${n(33 * u)}C${n(-14 * u)} ${n(31 * u)} ${n(-19 * u)} ${n(2 * u)} ${n(-19 * u)} ${n(-17 * u)}Z`;
  const beard = `M${n(-6 * u)} ${n(30 * u)}C${n(-4 * u)} ${n(40 * u)} ${n(-1 * u)} ${n(46 * u)} ${n(1 * u)} ${n(50 * u)}C${n(3 * u)} ${n(44 * u)} ${n(5 * u)} ${n(38 * u)} ${n(6 * u)} ${n(30 * u)}Z`;
  const sw = Math.max(0.3, 7.4 * u);
  const edge = Math.max(0.28, 2.4 * u);
  const face = Math.max(0.26, 2.6 * u);
  return (
    `<path d="${horn(-1)}${horn(1)}" fill="none" stroke="#000" stroke-width="${n(sw)}" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<path d="${ear(-1)}${ear(1)}" fill="#000" ${halo(edge)}/><path d="${beard}" fill="#000"/><path d="${head}" fill="#000" ${halo(edge)}/>` +
    `<g fill="#fff"><ellipse cx="${n(-8.6 * u)}" cy="${n(-5 * u)}" rx="${n(3.4 * u)}" ry="${n(2.6 * u)}"/><ellipse cx="${n(8.6 * u)}" cy="${n(-5 * u)}" rx="${n(3.4 * u)}" ry="${n(2.6 * u)}"/></g>` +
    `<path d="M${n(-4.5 * u)} ${n(17 * u)}L0 ${n(21.5 * u)}L${n(4.5 * u)} ${n(17 * u)}M0 ${n(21.5 * u)}V${n(27 * u)}" fill="none" stroke="#fff" stroke-width="${n(face)}" stroke-linecap="round" stroke-linejoin="round"/>`
  );
}

/** Goat face with curled horns. */
export function goat(w: number, h: number): string {
  const s = Math.min(w / 0.98, h / 1.0);
  return svg(w, h, at(goatShape(s), w / 2, h / 2 - s * 0.02));
}

/** Round frame cut like paper: a ring of petals between two lines, for a picture or text in the middle. */
export function papercutRing(w: number, h: number): string {
  const d = Math.min(w, h);
  const R = d * 0.49;
  const count = Math.max(18, Math.round(d * 0.9));
  let petals = '';
  for (let i = 0; i < count; i++) {
    const a = (i * 360) / count;
    const [x, y] = polar(R * 0.815, a);
    petals += at(`<path d="${lensPath(R * 0.15, R * 0.075)}"/>`, x, y, a);
  }
  return centred(
    w,
    h,
    `<circle r="${n(R - 0.2)}" fill="none" stroke="#000" stroke-width="${n(Math.max(0.36, R * 0.03))}"/><g fill="#000">${petals}</g><circle r="${n(R * 0.78)}" fill="none" stroke="#000" stroke-width="${n(Math.max(0.28, R * 0.02))}"/>`,
  );
}

/**
 * Red envelope: a solid shape with a curved flap and a round clasp with the
 * word for good fortune. The flap is at the top of a tall label and at the
 * left of a wide label.
 */
export function redEnvelope(w: number, h: number): string {
  const tall = h >= w;
  const s = Math.min(w, h);
  const id = clipId();
  const rule = Math.max(0.3, s * 0.012);
  const seal = s * 0.15;
  const fold = tall ? h * 0.2 : w * 0.2;
  const dip = tall ? Math.min(h * 0.16, w * 0.3) : Math.min(w * 0.16, h * 0.3);
  const flap = tall
    ? `M0 ${n(fold)}Q${n(w / 2)} ${n(fold + dip * 2)} ${n(w)} ${n(fold)}`
    : `M${n(fold)} 0Q${n(fold + dip * 2)} ${n(h / 2)} ${n(fold)} ${n(h)}`;
  const [sx, sy] = tall ? [w / 2, fold + dip] : [fold + dip, h / 2];
  return svg(
    w,
    h,
    `<clipPath id="${id}"><rect x="0.1" y="0.1" width="${n(w - 0.2)}" height="${n(h - 0.2)}" rx="${n(s * 0.06)}"/></clipPath>` +
      `<g clip-path="url(#${id})"><rect width="${n(w)}" height="${n(h)}" fill="#000"/><path d="${flap}" fill="none" stroke="#fff" stroke-width="${n(rule * 1.4)}"/></g>` +
      at(`<circle r="${n(seal)}" fill="#fff"/><circle r="${n(seal * 0.84)}" fill="none" stroke="#000" stroke-width="${n(Math.max(0.26, seal * 0.06))}"/>${wordShape('fu', seal * 1.12, '#000', 10)}`, sx, sy),
  );
}

/** Makes a black drawing white, for a dark label. */
export function whiteCloud(w: number, h: number, mirror = false): string {
  const s = Math.min(w, h / 0.58);
  return svg(w, h, at(cloudShape(s, '#fff', '#000'), w / 2, h / 2, 0, mirror));
}
