// Removes personal data from the printer log for a support bundle. The log
// keeps the commands and their timing, so that a problem can be followed, but
// not the serial numbers of the printer and the roll, the Bluetooth address or
// the name of the printer, which holds its serial number.
//
// The image rows of a label are not in the log: the client writes a summary of
// each block of rows (see sendRaw in client.ts).

import { InfoKey, Res } from './protocol';

export const HIDDEN = 'hidden';

const SERIAL_RESPONSE = (0x40 + InfoKey.SerialNumber).toString(16);
const ADDRESS_RESPONSE = (0x40 + InfoKey.BluetoothAddress).toString(16);
const RFID_RESPONSE = Res.RfidInfo.toString(16);

/** A Bluetooth or other hardware address such as 12:34:56:78:9A:BC or 12-34-56-78-9A-BC. */
const ADDRESS = /\b[0-9A-Fa-f]{2}(?:[:-][0-9A-Fa-f]{2}){5}\b/g;

/**
 * The name of a printer without its serial number. Bluetooth names are the
 * model and the serial number, such as "M2_H-I810050354" or "B1-G123456789".
 * Other names, such as a serial port, stay as they are.
 */
export function redactDeviceName(name: string): string {
  return name.replace(ADDRESS, `[${HIDDEN}]`).replace(/([-_ ])[A-Za-z]{0,3}\d[A-Za-z0-9]{3,}$/, `$1[${HIDDEN}]`);
}

/** One log line (the text after the direction) without personal data. */
export function redactLogText(dir: string, text: string): string {
  const packet = /^([0-9a-f]{2}) \[([0-9a-f ]*)\]$/.exec(text);
  if (dir === 'rx' && packet) {
    const [, cmd, hex] = packet;
    if (cmd === SERIAL_RESPONSE) return `${cmd} [serial number ${HIDDEN}]`;
    if (cmd === ADDRESS_RESPONSE) return `${cmd} [Bluetooth address ${HIDDEN}]`;
    if (cmd === RFID_RESPONSE) return `${cmd} [${redactRfid(hex)}]`;
  }
  const connected = /^Connected to (.*) over (\w+)$/.exec(text);
  if (connected) return `Connected to ${redactDeviceName(connected[1])} over ${connected[2]}`;
  return text.replace(ADDRESS, `[${HIDDEN}]`);
}

/**
 * The RFID answer keeps the roll barcode (the product), the label count and
 * the type. The tag ID and the serial number of the roll are hidden. The
 * layout is the same as in parseRfid. Bytes after the known fields are hidden
 * too: on the B21 Pro they repeat the tag ID.
 */
function redactRfid(hex: string): string {
  const b = hex.split(' ').filter(Boolean);
  if (b.length < 10 || b[0] === '00') return hex;
  const barcodeLen = parseInt(b[8], 16);
  const serialAt = 9 + barcodeLen;
  if (serialAt >= b.length) return `tag ID ${HIDDEN} ...`;
  const serialLen = parseInt(b[serialAt], 16);
  const restAt = serialAt + 1 + serialLen;
  if (restAt > b.length) return `tag ID ${HIDDEN}, ${b.slice(8, serialAt).join(' ')} ...`;
  // Total labels (u16), used labels (u16) and the type: 5 bytes.
  const known = b.slice(restAt, restAt + 5).join(' ');
  const extra = b.length - restAt - 5;
  const more = extra > 0 ? `${extra} more bytes ${HIDDEN}` : '';
  return [`tag ID ${HIDDEN}`, b.slice(8, serialAt).join(' '), `serial number ${HIDDEN}`, known, more].filter(Boolean).join(', ');
}

/**
 * Replaces every known private value (such as a serial number) in all text of
 * a value, keys included. Values shorter than 4 characters are not replaced,
 * so that they cannot blank common words.
 */
export function redactValues<T>(value: T, secrets: (string | undefined)[]): T {
  const list = [...new Set(secrets.filter((s): s is string => typeof s === 'string' && s.trim().length >= 4).map((s) => s.trim()))].sort((a, b) => b.length - a.length);
  if (!list.length) return value;
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(list.map(escape).join('|'), 'gi');
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return v.replace(re, `[${HIDDEN}]`);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [walk(k) as string, walk(x)]));
    return v;
  };
  return walk(value) as T;
}
