// Recent errors of the app for a support bundle: errors that the user saw as a
// message, and errors that no code caught. It keeps the newest 200.

export interface AppEvent {
  time: number;
  kind: 'message' | 'error' | 'rejection';
  text: string;
}

const events: AppEvent[] = [];

export function recordEvent(kind: AppEvent['kind'], text: string): void {
  events.push({ time: Date.now(), kind, text: text.slice(0, 2000) });
  if (events.length > 200) events.splice(0, events.length - 200);
}

export function recentEvents(): AppEvent[] {
  return [...events];
}

let started = false;

/** Records errors that no code caught. Call once at start-up. */
export function startDiagnostics(): void {
  if (started) return;
  started = true;
  window.addEventListener('error', (e) => recordEvent('error', `${e.message}${e.error instanceof Error && e.error.stack ? `\n${e.error.stack}` : ''}`));
  window.addEventListener('unhandledrejection', (e) => {
    const r: unknown = e.reason;
    recordEvent('rejection', r instanceof Error ? `${r.message}\n${r.stack ?? ''}` : String(r));
  });
}
