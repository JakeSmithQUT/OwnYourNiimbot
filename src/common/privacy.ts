// Takes private data out of text for the troubleshooting log and the support
// bundle. People post these in public issue reports, so the rules remove more
// than they need to: a log line that loses a detail is better than a log line
// that shows a name, an address or the content of a label.
//
// No imports: the main process and the window both use this file.

export interface PrivateNames {
  /** The home folder, for example C:\Users\jane. */
  home?: string;
  /** The user name and the computer name. */
  user?: string;
  host?: string;
  /** Other values to blank, such as printer serial numbers. */
  values?: (string | undefined)[];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Hosts that are part of the app and not private. */
const KNOWN_HOSTS = new Set(['localhost', '127.0.0.1', 'github.com', 'api.github.com', 'objects.githubusercontent.com', 'ownyourniimbot.com', 'www.ownyourniimbot.com']);

/** Folder names of the app. A path keeps the part from one of these on. */
const APP_FOLDER = /(?:^|[\\/])((?:app\.asar(?:\.unpacked)?|OwnYourNiimbot[^\\/]*|oyn-dev|ownyourniimbot[^\\/]*)(?:[\\/].*)?)$/i;

/** Characters that end a path in a message. */
const PATH_END = `\\s'"<>|*?,;)\\]}`;
/** One word of a folder or file name. */
const WORD = `[^${PATH_END}\\\\/]+`;
/**
 * The rest of a path after its start. A folder name can have spaces in it
 * (My Documents). The last name can have spaces only if it ends with a file
 * type (my labels.csv), so the words after a path in a message stay.
 */
const PATH_REST = `(?:${WORD}(?: ${WORD})*[\\\\/]+)*(?:${WORD}(?: ${WORD})*\\.[A-Za-z0-9]{1,5}(?![A-Za-z0-9_])|${WORD})?`;

/** Paths: Windows drives, network shares, Unix home and media folders and the home folder. */
const PATHS = [
  new RegExp(`<home>[\\\\/]+${PATH_REST}`, 'g'),
  new RegExp(`(?<![\\w])[A-Za-z]:[\\\\/]+${PATH_REST}`, 'g'),
  new RegExp(`(?<![\\w>\\]])\\\\\\\\${WORD}(?: ${WORD})*[\\\\/]+${PATH_REST}`, 'g'),
  new RegExp(`(?<![\\w.])\\/(?:Users|home|Volumes|mnt|media|tmp|var|private|run|opt|root|srv|data)\\/${PATH_REST}`, 'g'),
];
const FILE_URL = new RegExp(`file:\\/\\/\\/?(?:<home>[\\\\/]+)?${PATH_REST}`, 'gi');

function decodePath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

function scrubPaths(text: string): string {
  let out = text.replace(FILE_URL, (m) => shortPath(decodePath(m.replace(/^file:\/\/\/?/i, ''))));
  for (const re of PATHS) out = out.replace(re, shortPath);
  return out;
}

function shortPath(path: string): string {
  const app = APP_FOLDER.exec(path);
  if (app) return `<…>/${app[1].replace(/\\/g, '/')}`;
  const ext = /\.([A-Za-z0-9]{1,5})$/.exec(path);
  return ext ? `[path].${ext[1]}` : '[path]';
}

/**
 * Removes the personal names of this computer (home folder, user name,
 * computer name) and other known private values from text.
 */
export function scrubNames(text: string, names: PrivateNames = {}): string {
  let out = text;
  const home = names.home?.replace(/[\\/]+$/, '');
  if (home && home.length >= 3) out = out.replace(new RegExp(home.split(/[\\/]+/).map(escape).join('[\\\\/]+'), 'gi'), '<home>');
  const values = [...new Set((names.values ?? []).filter((v): v is string => typeof v === 'string' && v.trim().length >= 4).map((v) => v.trim()))].sort((a, b) => b.length - a.length);
  if (values.length) out = out.replace(new RegExp(values.map(escape).join('|'), 'gi'), '[hidden]');
  const words = [names.user, names.host].filter((n): n is string => typeof n === 'string' && n.length >= 3);
  if (words.length) out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.map(escape).join('|')})(?![\\p{L}\\p{N}])`, 'giu'), '<name>');
  return out;
}

/**
 * Removes the parts of a text that can be private but are not needed to find a
 * problem: file paths outside the app, web addresses, e-mail addresses,
 * hardware addresses, printer serial numbers, long numbers and IDs, and text in
 * quotes (label names, file names, label text). Use it on free text such as log
 * lines and error messages, not on settings.
 */
export function scrubText(text: string, names: PrivateNames = {}): string {
  let out = scrubNames(text, names);
  // Data addresses hold file content, such as a label image.
  out = out.replace(/\bdata:[^\s'"<>]*/gi, '[data]');
  // Web addresses: only the address of a known host stays.
  out = out.replace(/\b(?:https?|wss?|ftp):\/\/([^\s/'"<>]+)[^\s'"<>]*/gi, (m, host: string) => {
    const h = host.replace(/^[^@]*@/, '').replace(/:\d+$/, '').toLowerCase();
    return KNOWN_HOSTS.has(h) ? m.replace(/[?#].*$/, '') : '[url]';
  });
  // File addresses and paths: Windows drives, network shares and Unix home and media folders.
  out = scrubPaths(out);
  out = out.replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu, '[email]');
  // Hardware addresses such as 12:34:56:78:9A:BC.
  out = out.replace(/\b[0-9A-Fa-f]{2}(?:[:-][0-9A-Fa-f]{2}){5}\b/g, '[hidden]');
  // UUIDs first: the next rule would take only their last part.
  out = out.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[id]');
  // Printer names with a serial number, such as M2_H-I810050354 or B1-G123456789.
  out = out.replace(/\b([A-Za-z][A-Za-z0-9_]{0,10})-[A-Za-z]{0,3}\d[A-Za-z0-9]{5,}\b/g, '$1-[hidden]');
  // Text in quotes. A quote mark inside a word (don't) does not start a quote.
  out = out.replace(/"[^"\n]{0,400}"|“[^”\n]{0,400}”|„[^“”\n]{0,400}[“”]|«[^»\n]{0,400}»|»[^«\n]{0,400}«|「[^」\n]{0,400}」|『[^』\n]{0,400}』|‘[^’\n]{0,400}’|‚[^‘’\n]{0,400}[‘’]|‹[^›\n]{0,400}›/g, '[text]');
  out = out.replace(/(?<![\p{L}\p{N}])'[^'\n]{1,400}'(?![\p{L}\p{N}])/gu, '[text]');
  // IP addresses other than this computer.
  out = out.replace(/\b(?!127\.0\.0\.1\b)(?:\d{1,3}\.){3}\d{1,3}\b/g, '[ip]');
  // Long IDs and numbers: tag IDs, barcodes, phone numbers, account numbers.
  out = out.replace(/\b(?=[0-9A-Fa-f]*\d)(?=[0-9A-Fa-f]*[A-Fa-f])[0-9A-Fa-f]{12,}\b/g, '[id]');
  // A dev build number (1.14.5-dev.202612091054) stays.
  out = out.replace(/(?<!\d|dev\.)\d{6,}/g, '[number]');
  return out.length > 4000 ? `${out.slice(0, 4000)} [cut]` : out;
}

/**
 * Applies scrubNames to every text of a value, keys included, and scrubs file
 * paths and web addresses. For structured data such as settings, where long
 * numbers (a roll barcode) are not private.
 */
export function scrubValue<T>(value: T, names: PrivateNames = {}): T {
  const clean = (s: string) => {
    let out = scrubNames(s, names).replace(/\bdata:[^\s'"<>]*/gi, '[data]');
    out = out.replace(/\b(?:https?|wss?):\/\/([^\s/'"<>]+)[^\s'"<>]*/gi, (m, host: string) => (KNOWN_HOSTS.has(host.replace(/:\d+$/, '').toLowerCase()) ? m : '[url]'));
    out = scrubPaths(out);
    return out;
  };
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return clean(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [clean(k), walk(x)]));
    return v;
  };
  return walk(value) as T;
}

/**
 * Keeps the start of an error message, up to the first ": ", and drops the
 * rest. Messages such as "The label did not load: <reason>" put names, values
 * and file content after the colon. Text without a colon is cut at 200
 * characters.
 */
export function withoutDetails(text: string): string {
  const i = text.indexOf(': ');
  if (i >= 0 && i <= 200) return `${text.slice(0, i)}: [details]`;
  return text.length > 200 ? `${text.slice(0, 200)} [details]` : text;
}
