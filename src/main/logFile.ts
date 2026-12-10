// The troubleshooting log: a text file in the logs folder of the app data
// folder. It keeps events of the app, errors, crashes and the printer
// communication over restarts and crashes, for a support bundle.
//
// Every line is scrubbed before it is written (see common/privacy.ts), so the
// file itself holds no names, paths, label content or serial numbers. The file
// rotates at 1 MB and keeps four files: app.log is the newest.

import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { scrubText, type PrivateNames } from '../common/privacy';

export type LogLevel = 'info' | 'warn' | 'error';
export type LogSource = 'main' | 'window' | 'printer';

export interface LogLine {
  time: number;
  source: LogSource;
  level: LogLevel;
  text: string;
}

const MAX_BYTES = 1024 * 1024;
const FILES = 4;

let dir: string | undefined;
let names: PrivateNames = {};
let queue: Promise<void> = Promise.resolve();
let pending: string[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
let written = 0;

const fileName = (i: number) => (i === 0 ? 'app.log' : `app.${i}.log`);
/** Only the user can read the log files on macOS and Linux. */
const FILE_OPTIONS = { encoding: 'utf8', mode: 0o600 } as const;

/** Starts the log in this folder. `privateNames` are taken out of every line. */
export function startLog(folder: string, privateNames: PrivateNames): void {
  dir = folder;
  names = privateNames;
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    // Files from an earlier version can have wider permissions.
    if (process.platform !== 'win32') {
      for (let i = 0; i < FILES; i++) {
        try {
          chmodSync(join(dir, fileName(i)), 0o600);
        } catch {
          // The file does not exist.
        }
      }
    }
    written = existsSync(join(dir, fileName(0))) ? statSync(join(dir, fileName(0))).size : 0;
  } catch {
    dir = undefined;
  }
}

/** One log line as text. The text is scrubbed and kept on one line. */
export function formatLine(line: LogLine, privateNames: PrivateNames = names): string {
  const text = scrubText(String(line.text), privateNames).replace(/\r?\n/g, ' | ');
  return `${new Date(line.time).toISOString()} ${line.source.padEnd(7)} ${line.level.padEnd(5)} ${text}\n`;
}

function rotate(): void {
  if (!dir) return;
  try {
    rmSync(join(dir, fileName(FILES - 1)), { force: true });
    for (let i = FILES - 2; i >= 0; i--) {
      const from = join(dir, fileName(i));
      if (existsSync(from)) renameSync(from, join(dir, fileName(i + 1)));
    }
  } catch {
    // A file that is open elsewhere cannot rotate. The log keeps writing to it.
  }
  written = 0;
}

function flushPending(): Promise<void> {
  timer = undefined;
  if (!dir || !pending.length) return queue;
  const text = pending.join('');
  pending = [];
  const target = dir;
  queue = queue.then(async () => {
    if (written + Buffer.byteLength(text) > MAX_BYTES) rotate();
    await appendFile(join(target, fileName(0)), text, FILE_OPTIONS).catch(() => undefined);
    written += Buffer.byteLength(text);
  });
  return queue;
}

/** Adds lines to the log. They are written within half a second. */
export function writeLog(lines: LogLine[]): void {
  if (!dir) return;
  for (const line of lines) pending.push(formatLine(line));
  if (pending.length > 2000) void flushPending();
  else timer ??= setTimeout(() => void flushPending(), 500);
}

export function log(level: LogLevel, text: string, source: LogSource = 'main'): void {
  writeLog([{ time: Date.now(), source, level, text }]);
}

/**
 * Writes a line and everything that waits at once, for a crash: the process
 * can end before a timer runs.
 */
export function logNow(level: LogLevel, text: string): void {
  if (!dir) return;
  pending.push(formatLine({ time: Date.now(), source: 'main', level, text }));
  try {
    const text = pending.join('');
    appendFileSync(join(dir, fileName(0)), text, FILE_OPTIONS);
    written += Buffer.byteLength(text);
  } catch {
    // Nothing more can be done in a crash.
  }
  pending = [];
}

/** Writes what waits, then gives the newest lines of the log, up to `maxBytes`. */
export async function readLog(maxBytes = 3 * 1024 * 1024): Promise<string[]> {
  if (timer) clearTimeout(timer);
  await flushPending();
  if (!dir) return [];
  const parts: string[] = [];
  let total = 0;
  for (let i = 0; i < FILES && total < maxBytes; i++) {
    const path = join(dir, fileName(i));
    if (!existsSync(path)) continue;
    try {
      const text = readFileSync(path, 'utf8');
      parts.unshift(text);
      total += Buffer.byteLength(text);
    } catch {
      // Skip a file that cannot be read.
    }
  }
  const lines = parts.join('').split('\n').filter(Boolean);
  // Keep the newest lines that fit.
  let bytes = 0;
  let start = lines.length;
  while (start > 0 && bytes + Buffer.byteLength(lines[start - 1]) + 1 <= maxBytes) bytes += Buffer.byteLength(lines[--start]) + 1;
  return lines.slice(start);
}

/** Deletes all log files. */
export async function clearLog(): Promise<void> {
  if (timer) clearTimeout(timer);
  pending = [];
  await queue;
  if (!dir) return;
  for (let i = 0; i < FILES; i++) rmSync(join(dir, fileName(i)), { force: true });
  written = 0;
}
