export interface RecordContext {
  /** Zero-based position of the label in the job. */
  index: number;
  /** Data row values keyed by column name. */
  row?: Record<string, string>;
  now?: Date;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const DATE_FORMATS = [
  'DD/MM/YYYY',
  'D MMM YYYY',
  'YYYY-MM-DD',
  'MM/DD/YYYY',
  'DD.MM.YYYY',
  'ddd D MMM',
  'HH:mm',
  'DD/MM/YYYY HH:mm',
  'YYYY-MM-DD HH:mm:ss',
];

const pad = (n: number, len = 2) => String(n).padStart(len, '0');

export function formatDate(date: Date, format: string): string {
  return format.replace(/YYYY|YY|MMM|MM|M|DD|D|ddd|HH|H|hh|h|mm|ss|A/g, (token) => {
    switch (token) {
      case 'YYYY': return String(date.getFullYear());
      case 'YY': return pad(date.getFullYear() % 100);
      case 'MMM': return MONTHS[date.getMonth()];
      case 'MM': return pad(date.getMonth() + 1);
      case 'M': return String(date.getMonth() + 1);
      case 'DD': return pad(date.getDate());
      case 'D': return String(date.getDate());
      case 'ddd': return DAYS[date.getDay()];
      case 'HH': return pad(date.getHours());
      case 'H': return String(date.getHours());
      case 'hh': return pad(date.getHours() % 12 || 12);
      case 'h': return String(date.getHours() % 12 || 12);
      case 'mm': return pad(date.getMinutes());
      case 'ss': return pad(date.getSeconds());
      case 'A': return date.getHours() < 12 ? 'AM' : 'PM';
      default: return token;
    }
  });
}

export interface SerialSettings {
  start: number;
  step: number;
  digits: number;
  prefix: string;
  suffix: string;
}

export function formatSerial(s: SerialSettings, index: number): string {
  const n = s.start + index * s.step;
  // The label file check limits the digits too. This keeps a bad value from making a huge string.
  const digits = Math.max(1, Math.min(12, Math.floor(Number(s.digits)) || 1));
  const body = n < 0 ? `-${String(-n).padStart(digits, '0')}` : String(n).padStart(digits, '0');
  return `${s.prefix}${body}${s.suffix}`;
}

const PLACEHOLDER = /\{\{\s*([^}]+?)\s*\}\}/g;

export function hasPlaceholders(text: string): boolean {
  PLACEHOLDER.lastIndex = 0;
  return PLACEHOLDER.test(text);
}

/** A style for a range of characters, counted without line breaks, as Fabric saves them. */
export interface StyleRange<S> {
  start: number;
  end: number;
  style: S;
}

/** Splits a text into characters as Fabric does: grapheme clusters where the system can find them. */
function characters(text: string): string[] {
  const Segmenter = (Intl as { Segmenter?: new () => { segment(s: string): Iterable<{ segment: string }> } }).Segmenter;
  return Segmenter ? Array.from(new Segmenter().segment(text), (s) => s.segment) : Array.from(text);
}

/**
 * Replaces placeholders in a text that has styles on some characters, and
 * moves the styles with the text. A value gets the style of the first
 * character of its placeholder.
 */
export function substituteStyled<S>(text: string, ranges: StyleRange<S>[], ctx: RecordContext): { text: string; styles: StyleRange<S>[] } {
  const styleAt: (S | undefined)[] = [];
  for (const r of ranges) for (let i = r.start; i < r.end; i++) styleAt[i] = r.style;
  let out = '';
  const outStyles: (S | undefined)[] = [];
  let index = 0;
  /** Adds text that keeps its own styles. */
  const keep = (part: string) => {
    for (const c of characters(part)) {
      out += c;
      if (c !== '\n') outStyles.push(styleAt[index++]);
    }
  };
  // A regular expression of its own: substitute() resets the shared one.
  const placeholder = new RegExp(PLACEHOLDER.source, 'g');
  let pos = 0;
  for (let m = placeholder.exec(text); m; m = placeholder.exec(text)) {
    keep(text.slice(pos, m.index));
    const style = styleAt[index];
    for (const c of characters(substitute(m[0], ctx))) {
      out += c;
      if (c !== '\n') outStyles.push(style);
    }
    index += characters(m[0]).filter((c) => c !== '\n').length;
    pos = m.index + m[0].length;
  }
  keep(text.slice(pos));
  const styles: StyleRange<S>[] = [];
  outStyles.forEach((style, i) => {
    if (style === undefined) return;
    const last = styles[styles.length - 1];
    if (last && last.end === i && last.style === style) last.end = i + 1;
    else styles.push({ start: i, end: i + 1, style });
  });
  return { text: out, styles };
}

/**
 * Replaces {{name}} placeholders. Names match data columns without regard to
 * case. Built-in names: date, time, datetime, index, and date:FORMAT.
 */
export function substitute(text: string, ctx: RecordContext): string {
  const now = ctx.now ?? new Date();
  const lowerRow = new Map(Object.entries(ctx.row ?? {}).map(([k, v]) => [k.trim().toLowerCase(), v]));
  return text.replace(PLACEHOLDER, (whole, rawName: string) => {
    const name = rawName.trim();
    const lower = name.toLowerCase();
    if (lowerRow.has(lower)) return lowerRow.get(lower) ?? '';
    if (lower === 'date') return formatDate(now, 'DD/MM/YYYY');
    if (lower === 'time') return formatDate(now, 'HH:mm');
    if (lower === 'datetime') return formatDate(now, 'DD/MM/YYYY HH:mm');
    if (lower === 'index') return String(ctx.index + 1);
    // {{index:4}} gives the label number with leading zeros, for example 0007.
    const padded = /^index:(\d{1,2})$/.exec(lower);
    if (padded) return String(ctx.index + 1).padStart(Number(padded[1]), '0');
    if (lower.startsWith('date:')) return formatDate(now, name.slice(5));
    return ctx.row ? '' : whole;
  });
}
