// Events of the window for the troubleshooting log (see main/logFile.ts):
// errors that the user saw as a message, errors that no code caught, the
// printer communication and what the app did (views, connections, settings,
// assistant calls). Lines go to the main process in batches. The main process
// scrubs each line before it writes it (see common/privacy.ts), and the lines
// that this file makes hold no label content.

import { api } from '../api';
import { messageKey } from '../i18n';
import { redactLogText } from '../../printer/redact';
import type { LogEntry } from '../../printer/client';

export interface AppEvent {
  time: number;
  kind: 'message' | 'error' | 'rejection';
  text: string;
}

type Level = 'info' | 'warn' | 'error';

interface Line {
  time: number;
  source: 'window' | 'printer';
  level: Level;
  text: string;
}

const events: AppEvent[] = [];
let queue: Line[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;

/** Sends the waiting lines to the main process. */
export function flushLog(): void {
  if (timer) clearTimeout(timer);
  timer = undefined;
  if (!queue.length) return;
  const lines = queue;
  queue = [];
  try {
    api.log.write(lines);
  } catch {
    // The log must never stop the app.
  }
}

/** Adds a line to the troubleshooting log. Do not put label content, names or file names in it. */
export function logEvent(level: Level, text: string, source: Line['source'] = 'window'): void {
  queue.push({ time: Date.now(), source, level, text: text.slice(0, 4000) });
  if (queue.length >= 200) flushLog();
  else timer ??= setTimeout(flushLog, 1000);
}

export function recordEvent(kind: AppEvent['kind'], text: string): void {
  events.push({ time: Date.now(), kind, text: text.slice(0, 2000) });
  if (events.length > 200) events.splice(0, events.length - 200);
  // A message to the user can hold names and file content: only its key goes in the log.
  logEvent('error', kind === 'message' ? `Message: ${messageKey(text) ?? `text that is not from the app (${text.length} characters)`}` : text);
}

export function recentEvents(): AppEvent[] {
  return [...events];
}

// Heartbeats repeat every few seconds. Only a change is logged, with the count of the same answers before it.
const HEARTBEAT = new Set(['dc', 'dd', 'de', 'df', 'd9']);
const lastHeartbeat = new Map<string, { text: string; same: number }>();

/** A printer log line for the troubleshooting log, without serial numbers or addresses. */
export function logPrinterEntry(entry: LogEntry): void {
  const text = redactLogText(entry.dir, entry.text);
  const command = /^([0-9a-f]{2}) /.exec(entry.text)?.[1];
  if (command && HEARTBEAT.has(command)) {
    const key = `${entry.dir} ${command}`;
    const last = lastHeartbeat.get(key);
    if (last && last.text === text) {
      last.same++;
      return;
    }
    const before = last?.same ? ` (the same ${last.same} more times before this)` : '';
    lastHeartbeat.set(key, { text, same: 0 });
    logEvent('info', `${entry.dir} ${text}${before}`, 'printer');
    return;
  }
  logEvent(entry.dir === 'error' ? 'error' : 'info', `${entry.dir} ${text}`, 'printer');
}

let started = false;

/** Records errors that no code caught, and sends the log before the window closes. Call once at start-up. */
export function startDiagnostics(): void {
  if (started) return;
  started = true;
  window.addEventListener('error', (e) => recordEvent('error', `${e.message}${e.error instanceof Error && e.error.stack ? `\n${e.error.stack}` : ''}`));
  window.addEventListener('unhandledrejection', (e) => {
    const r: unknown = e.reason;
    recordEvent('rejection', r instanceof Error ? `${r.message}\n${r.stack ?? ''}` : String(r));
  });
  window.addEventListener('pagehide', flushLog);
  window.addEventListener('beforeunload', flushLog);
  logEvent('info', `Window start: ${navigator.language}, screen ${screen.width} x ${screen.height} at ${window.devicePixelRatio}x, window ${window.innerWidth} x ${window.innerHeight}`);
}
