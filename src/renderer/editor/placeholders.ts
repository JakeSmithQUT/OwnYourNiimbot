export interface RecordContext {
  /** Zero-based position of the label in the job. */
  index: number;
  /** Data row values keyed by column name. */
  row?: Record<string, string>;
  now?: Date;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAYS_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** The longest date format, in characters. Label files and AI assistants have the same limit. */
export const MAX_DATE_FORMAT = 40;

export const DATE_FORMATS = [
  'DD/MM/YYYY',
  'DD/MM/YY',
  'MM/DD/YYYY',
  'YYYY-MM-DD',
  'DD-MM-YYYY',
  'DD.MM.YYYY',
  'YYYY/MM/DD',
  'D MMM YYYY',
  'D MMMM YYYY',
  'MMMM D, YYYY',
  'ddd, D MMM YYYY',
  'dddd, D MMMM YYYY',
  'ddd D MMM',
  'HH:mm',
  'HH:mm:ss',
  'DD/MM/YYYY HH:mm',
  'YYYY-MM-DD HH:mm:ss',
];

const pad = (n: number, len = 2) => String(n).padStart(len, '0');

/** The parts of a date that the format tokens use. */
export interface DateParts {
  year: number;
  month: number;
  day: number;
  weekday: number;
  hours: number;
  minutes: number;
  seconds: number;
}

/** The date and time of `date` as seen in `timeZone`, or in the local zone when no zone is given. */
export function dateParts(date: Date, timeZone?: string): DateParts {
  if (!timeZone) {
    return {
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      day: date.getDate(),
      weekday: date.getDay(),
      hours: date.getHours(),
      minutes: date.getMinutes(),
      seconds: date.getSeconds(),
    };
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const num = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const year = num('year');
  const month = num('month');
  const day = num('day');
  return {
    year,
    month,
    day,
    weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(),
    hours: num('hour') % 24,
    minutes: num('minute'),
    seconds: num('second'),
  };
}

/**
 * The format tokens. Text in square brackets prints as written, so that words
 * with token letters stay whole: "[Packed] DD/MM" prints "Packed 15/03".
 * The text in brackets cannot hold another "[". The scan stops there, so a
 * long run of "[" takes linear time, not quadratic time.
 */
const TOKENS = /\[([^[\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|dddd|ddd|DD|D|HH|H|hh|h|mm|ss|A/g;
const TIME_TOKENS = new Set(['HH', 'H', 'hh', 'h', 'mm', 'ss', 'A']);

/** Formats date parts with tokens such as DD, MMMM, YYYY, HH, mm, ss, dddd and A. Other letters stay as written. */
export function formatParts(p: DateParts, format: string): string {
  return format.replace(TOKENS, (token, literal: string | undefined) => {
    if (literal !== undefined) return literal;
    switch (token) {
      case 'YYYY': return String(p.year);
      case 'YY': return pad(p.year % 100);
      case 'MMMM': return MONTHS_FULL[p.month - 1];
      case 'MMM': return MONTHS[p.month - 1];
      case 'MM': return pad(p.month);
      case 'M': return String(p.month);
      case 'DD': return pad(p.day);
      case 'D': return String(p.day);
      case 'dddd': return DAYS_FULL[p.weekday];
      case 'ddd': return DAYS[p.weekday];
      case 'HH': return pad(p.hours);
      case 'H': return String(p.hours);
      case 'hh': return pad(p.hours % 12 || 12);
      case 'h': return String(p.hours % 12 || 12);
      case 'mm': return pad(p.minutes);
      case 'ss': return pad(p.seconds);
      case 'A': return p.hours < 12 ? 'AM' : 'PM';
      default: return token;
    }
  });
}

/** The settings of a date element, as a label stores them. */
export interface DateSettings {
  format?: string;
  offsetDays?: number;
  updateOnPrint?: boolean;
  timezone?: string;
}

/**
 * The text of a date element at `now`: the date plus the added days, in its
 * format and time zone. Undefined for an element that does not update on
 * print, which keeps its text.
 */
export function dateElementText(d: DateSettings, now: Date): string | undefined {
  if (d.updateOnPrint === false) return undefined;
  return formatDate(new Date(now.getTime() + (d.offsetDays ?? 0) * 86_400_000), d.format || 'DD/MM/YYYY', d.timezone);
}

/** Formats `date` in `timeZone`, or in the local zone when no zone is given. */
export function formatDate(date: Date, format: string, timeZone?: string): string {
  return formatParts(dateParts(date, timeZone), format);
}

/** True when the format has a time token (hours, minutes, seconds or AM/PM), so a time picker makes sense. */
export function hasTimeTokens(format: string): boolean {
  for (const m of format.matchAll(TOKENS)) if (m[1] === undefined && TIME_TOKENS.has(m[0])) return true;
  return false;
}

/** Date parts as stored in a label for a date that does not update on print: YYYY-MM-DDTHH:mm:ss, wall-clock time. */
export function partsToStamp(p: DateParts): string {
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hours)}:${pad(p.minutes)}:${pad(p.seconds)}`;
}

/** Reads a stored date (see partsToStamp). Undefined when the text is not a real date. */
export function stampToParts(stamp: unknown): DateParts | undefined {
  if (typeof stamp !== 'string') return undefined;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(stamp);
  if (!m) return undefined;
  const [year, month, day, hours, minutes, seconds] = m.slice(1).map(Number);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return undefined;
  if (hours > 23 || minutes > 59 || seconds > 59) return undefined;
  return { year, month, day, weekday: d.getUTCDay(), hours, minutes, seconds };
}

/** The date parts of a day, with the weekday filled in and the day kept inside the month. */
export function withDay(p: DateParts, year: number, month: number, day: number): DateParts {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const d = Math.min(Math.max(1, day), last);
  return { ...p, year, month, day: d, weekday: new Date(Date.UTC(year, month - 1, d)).getUTCDay() };
}

/** Cells of a month grid that starts on Monday: day numbers with null padding to whole weeks. */
export function calendarCells(year: number, month: number): (number | null)[] {
  const first = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: (number | null)[] = Array.from({ length: first }, () => null);
  for (let d = 1; d <= days; d++) cells.push(d);
  while (cells.length % 7) cells.push(null);
  return cells;
}

/** The IANA time zone of this computer, for example Australia/Brisbane. */
export function systemTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

/** True when `zone` is an IANA time zone name that this system knows. */
export function isValidTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export interface TimeZoneOption {
  zone: string;
  /** The current GMT offset of the zone, for example GMT+10:00. */
  offset: string;
}

let zoneCache: { hour: number; options: TimeZoneOption[] } | undefined;

/**
 * Every IANA time zone with its current GMT offset, sorted by offset and name.
 * UTC comes first. The list is kept for an hour, because it takes a moment to make.
 */
export function timeZoneOptions(now: Date = new Date()): TimeZoneOption[] {
  const hour = Math.floor(now.getTime() / 3_600_000);
  if (zoneCache?.hour !== hour) zoneCache = { hour, options: makeTimeZoneOptions(now) };
  return zoneCache.options;
}

function makeTimeZoneOptions(now: Date): TimeZoneOption[] {
  const zones = Intl.supportedValuesOf('timeZone');
  // Some systems do not list UTC itself, only Etc/UTC and friends.
  if (!zones.includes('UTC')) zones.unshift('UTC');
  const options = zones.map((zone) => ({ zone, offset: gmtOffset(zone, now) }));
  const rank = (o: TimeZoneOption) => {
    if (o.zone === 'UTC') return Number.MIN_SAFE_INTEGER;
    const m = /^GMT([+-])(\d{1,2})(?::(\d{2}))?$/.exec(o.offset);
    if (!m) return Number.MAX_SAFE_INTEGER;
    const minutes = Number(m[2]) * 60 + Number(m[3] ?? 0);
    return m[1] === '-' ? -minutes : minutes;
  };
  return options.sort((a, b) => rank(a) - rank(b) || a.zone.localeCompare(b.zone));
}

/** The GMT offset of a zone at `now`, as Intl writes it, for example GMT+05:30. */
function gmtOffset(zone: string, now: Date): string {
  try {
    const name = new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longOffset' }).formatToParts(now).find((p) => p.type === 'timeZoneName')?.value;
    return name && name.startsWith('GMT') ? name : 'GMT';
  } catch {
    return 'GMT';
  }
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
    // The same length limit as the format of a date element.
    if (lower.startsWith('date:')) return formatDate(now, name.slice(5, 5 + MAX_DATE_FORMAT));
    return ctx.row ? '' : whole;
  });
}
