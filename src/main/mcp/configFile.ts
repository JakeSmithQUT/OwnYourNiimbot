// Reads and writes the AI assistant settings file (mcp.json). No Electron
// import, so that the tests can use it. The MCP bridge reads the same file.
//
// The settings must survive an update and a crash:
// - A write goes to a temporary file first and then replaces mcp.json, so
//   the file is never half written, also when the app is closed or killed
//   during the write (an update closes the app).
// - A file that exists but cannot be read or is not valid JSON is never
//   replaced at start-up. Another program, for example a virus scanner, can
//   hold the file for a moment after an update. Earlier versions then wrote
//   new settings: access off and a new token.

import { randomBytes } from 'node:crypto';
import { chmod, readFile, rename, rm, writeFile } from 'node:fs/promises';

export interface McpConfig {
  /** The server runs only when this is true. Off by default. */
  enabled: boolean;
  /** Bearer token that clients must send. */
  token: string;
  /**
   * The port that the user set, or the default. The server tries the next nine
   * if it is in use, but the app never saves another port here: integrations
   * that have this port written in must keep working after a restart.
   */
  port: number;
  /**
   * The port in use when it is not `port`, so that the stdio bridge finds the
   * server. Not a setting: the app writes it at each start and removes it when
   * the server gets `port`.
   */
  activePort?: number;
  /** Ask the user before an assistant prints. */
  confirmPrint: boolean;
}

export const DEFAULT_PORT = 47821;
/** Shortest token that the app accepts from the file or from imported data. */
export const MIN_TOKEN_LENGTH = 32;
const MAX_TOKEN_LENGTH = 200;
/** Errors that can go away when another program releases the file. */
const RETRY_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'EAGAIN', 'EMFILE']);
const RETRIES = 5;
const RETRY_MS = 100;

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

/** A token in the form that the app makes. Imported data must have this form. */
export function isValidToken(token: unknown): token is string {
  return typeof token === 'string' && token.length >= MIN_TOKEN_LENGTH && token.length <= MAX_TOKEN_LENGTH && /^[A-Za-z0-9_-]+$/.test(token);
}

/** A token that the settings file can keep. A user can write any token of 32 characters or more in the file. */
function isUsableToken(token: unknown): token is string {
  return typeof token === 'string' && token.length >= MIN_TOKEN_LENGTH;
}

function isValidPort(port: unknown): port is number {
  return typeof port === 'number' && Number.isInteger(port) && port >= 1024 && port <= 65525;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function retry<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? '';
      if (attempt >= RETRIES || !RETRY_CODES.has(code)) throw err;
      await sleep(RETRY_MS * attempt);
    }
  }
}

export type ReadResult =
  /** The file was read. `config` keeps every valid value of the file. */
  | { state: 'ok'; config: McpConfig; changed: boolean }
  /** There is no file yet. */
  | { state: 'missing'; config: McpConfig }
  /** The file exists but could not be read or is not valid. It must not be replaced without the user. */
  | { state: 'unreadable'; config: McpConfig; error: string };

/** Settings from the parsed file. Values that are not valid get the default. A token that is not valid gets a new one. */
export function configFrom(raw: Partial<Record<keyof McpConfig, unknown>>, defaultPort = DEFAULT_PORT): { config: McpConfig; changed: boolean } {
  const config: McpConfig = {
    enabled: raw.enabled === true,
    token: isUsableToken(raw.token) ? raw.token : newToken(),
    port: isValidPort(raw.port) ? raw.port : defaultPort,
    confirmPrint: raw.confirmPrint !== false,
  };
  // Kept so that a start that gets the set port removes it again.
  if (isValidPort(raw.activePort)) config.activePort = raw.activePort;
  return { config, changed: config.token !== raw.token };
}

export async function readMcpConfig(
  path: string,
  read: (p: string) => Promise<string> = (p) => readFile(p, 'utf8'),
  defaultPort = DEFAULT_PORT,
): Promise<ReadResult> {
  let text: string;
  try {
    text = await retry(() => read(path));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { state: 'missing', config: configFrom({}, defaultPort).config };
    return { state: 'unreadable', config: configFrom({}, defaultPort).config, error: String((err as Error).message ?? err) };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { state: 'unreadable', config: configFrom({}, defaultPort).config, error: 'The file is not valid JSON.' };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { state: 'unreadable', config: configFrom({}, defaultPort).config, error: 'The file has no settings.' };
  return { state: 'ok', ...configFrom(raw as Partial<Record<keyof McpConfig, unknown>>, defaultPort) };
}

/** Writes the settings to a temporary file, then replaces the file in one step. Only the user can read it on macOS and Linux. */
export async function writeMcpConfig(path: string, config: McpConfig): Promise<void> {
  const tmp = `${path}.${process.pid}.tmp`;
  const json = JSON.stringify(config, null, 2);
  try {
    await writeFile(tmp, json, { encoding: 'utf8', mode: 0o600 });
    // The MCP bridge can have the file open for a moment. Windows then refuses the rename, so try again.
    await retry(() => rename(tmp, path));
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
  if (process.platform !== 'win32') await chmod(path, 0o600).catch(() => undefined);
}

/**
 * Loads the settings at start-up. A missing file gets the defaults. A file
 * that cannot be read stays as it is: the app uses the defaults (access off)
 * until the user changes a setting, and the next start reads the file again.
 */
export async function loadMcpConfig(path: string, read?: (p: string) => Promise<string>, defaultPort = DEFAULT_PORT): Promise<McpConfig> {
  const result = await readMcpConfig(path, read, defaultPort);
  if (result.state === 'unreadable') {
    console.error(`The AI assistant settings in ${path} could not be read, so access is off until the next start: ${result.error}`);
    return result.config;
  }
  if (result.state === 'missing' || result.changed) await writeMcpConfig(path, result.config);
  else if (process.platform !== 'win32') await chmod(path, 0o600).catch(() => undefined);
  return result.config;
}
