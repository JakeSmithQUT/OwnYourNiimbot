// The layout of a label for a support bundle, without its content. Only
// listed properties are copied: sizes, positions, fonts and element kinds.
// Text, barcode values, images, PDF files, names and data columns are left out.

import type { LabelTemplate } from './template';

const NUMBERS = [
  'left', 'top', 'width', 'height', 'scaleX', 'scaleY', 'angle', 'skewX', 'skewY', 'fontSize', 'strokeWidth', 'rx', 'ry', 'radius',
  'x1', 'x2', 'y1', 'y2', 'charSpacing', 'lineHeight', 'textSize', 'lineWidth', 'cellPadding', 'opacity', 'cropX', 'cropY', 'rows', 'cols',
];

/** Short words that name a setting, not content. */
const WORDS: Record<string, RegExp> = {
  type: /^[a-z-]{1,20}$/i,
  fontFamily: /^[\w .,'-]{1,80}$/,
  fontWeight: /^[\w]{1,12}$/,
  fontStyle: /^[a-z]{1,12}$/i,
  textAlign: /^[a-z]{1,12}$/i,
  originX: /^[a-z]{1,8}$/i,
  originY: /^[a-z]{1,8}$/i,
  format: /^[a-z0-9_-]{1,20}$/i,
  eclevel: /^[LMQH]$/,
  fill: /^(#[0-9a-f]{3,8}|black|white|transparent)$/i,
  stroke: /^(#[0-9a-f]{3,8}|black|white|transparent)$/i,
};

const BOOLEANS = ['showText', 'flipX', 'flipY', 'visible', 'underline', 'linethrough'];

type Raw = Record<string, unknown>;

const isObject = (v: unknown): v is Raw => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** One element of a label, without its content. */
export function summarizeElement(o: unknown, depth = 0): Raw {
  if (!isObject(o)) return { type: 'unknown' };
  const out: Raw = {};
  for (const [key, re] of Object.entries(WORDS)) {
    const v = o[key];
    // A barcode format is a word; a date format is the user's text, so only barcodes keep it.
    if (key === 'format' && o.type !== 'labelbarcode') continue;
    if (typeof v === 'string' && re.test(v)) out[key] = v;
  }
  for (const key of NUMBERS) if (typeof o[key] === 'number' && Number.isFinite(o[key])) out[key] = o[key];
  for (const key of BOOLEANS) if (typeof o[key] === 'boolean') out[key] = o[key];
  if (typeof o.text === 'string') out.textLength = o.text.length;
  if (typeof o.value === 'string') out.valueLength = o.value.length;
  if (typeof o.src === 'string') out.hasImage = true;
  const data = isObject(o.oyn) ? o.oyn : undefined;
  if (data) {
    const extra: Raw = {};
    if (typeof data.kind === 'string' && /^[a-z]{1,12}$/.test(data.kind)) extra.kind = data.kind;
    if (typeof data.updateOnPrint === 'boolean') extra.updateOnPrint = data.updateOnPrint;
    if (typeof data.offsetDays === 'number') extra.offsetDays = data.offsetDays;
    if (typeof data.locked === 'boolean') extra.locked = data.locked;
    if (typeof data.timezone === 'string') extra.hasTimeZone = true;
    if (isObject(data.settings)) {
      const st = data.settings;
      extra.image = {
        mode: typeof st.mode === 'string' && /^[a-z]{1,12}$/.test(st.mode) ? st.mode : undefined,
        threshold: typeof st.threshold === 'number' ? st.threshold : undefined,
        brightness: typeof st.brightness === 'number' ? st.brightness : undefined,
        contrast: typeof st.contrast === 'number' ? st.contrast : undefined,
        invert: typeof st.invert === 'boolean' ? st.invert : undefined,
      };
    }
    if (data.kind === 'pdf') {
      extra.pdf = {
        page: typeof data.page === 'number' ? data.page : undefined,
        pageCount: typeof data.pageCount === 'number' ? data.pageCount : undefined,
        crop: isObject(data.crop) ? Object.fromEntries(['x', 'y', 'w', 'h'].map((k) => [k, typeof (data.crop as Raw)[k] === 'number' ? (data.crop as Raw)[k] : undefined])) : undefined,
      };
    }
    if (isObject(data.serial)) {
      const se = data.serial;
      // The prefix and suffix are the user's text: only their length is kept.
      extra.serial = {
        start: typeof se.start === 'number' ? se.start : undefined,
        step: typeof se.step === 'number' ? se.step : undefined,
        digits: typeof se.digits === 'number' ? se.digits : undefined,
        prefixLength: typeof se.prefix === 'string' ? se.prefix.length : 0,
        suffixLength: typeof se.suffix === 'string' ? se.suffix.length : 0,
      };
    }
    if (typeof data.format === 'string') extra.formatLength = data.format.length;
    if (Object.keys(extra).length) out.app = extra;
  }
  if (Array.isArray(o.objects) && depth < 3) out.objects = o.objects.slice(0, 200).map((c) => summarizeElement(c, depth + 1));
  return out;
}

/** A label: its size and settings and the layout of its elements. */
export function summarizeLabel(t: Pick<LabelTemplate, 'widthMm' | 'heightMm' | 'labelType' | 'cornerRadiusMm' | 'noPrintMm' | 'turned' | 'modelName' | 'canvas' | 'dataset'>): Raw {
  const objects = Array.isArray(t.canvas?.objects) ? t.canvas.objects : [];
  return {
    widthMm: t.widthMm,
    heightMm: t.heightMm,
    labelType: t.labelType,
    cornerRadiusMm: t.cornerRadiusMm,
    noPrintMm: t.noPrintMm,
    turned: t.turned,
    modelName: t.modelName,
    dataset: t.dataset ? { columns: t.dataset.columns.length, rows: t.dataset.rows.length } : undefined,
    elements: objects.slice(0, 500).map((o) => summarizeElement(o)),
  };
}
