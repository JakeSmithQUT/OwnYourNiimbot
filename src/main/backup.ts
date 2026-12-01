// The data file of Settings > Data > Export data: every saved label, the
// print history, the settings, the saved roll sizes, and the AI assistant and
// update settings, in one JSON file. Import data reads it on another
// computer. No Electron import, so that the tests can use this file.
//
// The file names nothing on disk. Each item has a collection from a fixed
// list and an ID with the same pattern as the store, and the app writes it to
// <library>/<collection>/<id>.json itself. The renderer checks the labels in
// the items with the label file checks before the app writes anything.

import { isValidToken } from './mcp/configFile';

export const BACKUP_FORMAT = 'ownyourniimbot-data';
/** Version of the file format. A file with a higher version comes from a newer app. */
export const BACKUP_VERSION = 1;
/** The library folders in the file. "labels" is a folder that the app allows but does not use now. */
export const BACKUP_COLLECTIONS = ['templates', 'history', 'settings', 'rolls', 'labels'] as const;
export type BackupCollection = (typeof BACKUP_COLLECTIONS)[number];

export interface BackupItem {
  id: string;
  value: Record<string, unknown>;
}

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: number;
  /** The app version that made the file. */
  appVersion: string;
  /** ISO 8601 time when the file was made. */
  createdAt: string;
  collections: Record<BackupCollection, BackupItem[]>;
  /** The AI assistant settings. The token is in the file only when the user asked for it. */
  assistant?: { enabled: boolean; confirmPrint: boolean; token?: string };
  updates?: { checkOnLaunch: boolean };
}

export interface BackupLimits {
  /** Largest item, as JSON text. The store limit. */
  maxItemBytes: number;
  /** Most items in one collection. The store limit for one folder. */
  maxItems: number;
  idPattern: RegExp;
}

export type BackupErrorCode = 'notBackup' | 'newer';

export class BackupError extends Error {
  constructor(readonly code: BackupErrorCode) {
    super(code);
  }
}

export function makeBackup(input: Omit<Backup, 'format' | 'version'>): Backup {
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, ...input };
}

const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/**
 * Checks the structure of a data file and returns a clean copy. Items with an
 * ID that is not valid, a second item with the same ID, values that are not
 * objects and items over the size limit are left out and counted. Raises
 * BackupError when the file is not a data file or comes from a newer version.
 */
export function checkBackup(raw: unknown, limits: BackupLimits): { backup: Backup; skipped: number } {
  if (!isObject(raw) || raw.format !== BACKUP_FORMAT || !isObject(raw.collections)) throw new BackupError('notBackup');
  if (typeof raw.version !== 'number' || !Number.isInteger(raw.version) || raw.version < 1) throw new BackupError('notBackup');
  if (raw.version > BACKUP_VERSION) throw new BackupError('newer');
  let skipped = 0;
  const collections = {} as Record<BackupCollection, BackupItem[]>;
  for (const name of BACKUP_COLLECTIONS) {
    const list = raw.collections[name];
    const items: BackupItem[] = [];
    const seen = new Set<string>();
    if (Array.isArray(list)) {
      for (const [index, item] of list.entries()) {
        if (items.length >= limits.maxItems) {
          // The folder limit: the rest of the list is left out without more work.
          skipped += list.length - index;
          break;
        }
        const id = isObject(item) ? item.id : undefined;
        const value = isObject(item) ? item.value : undefined;
        // The cheap checks come first, so that items with a bad ID are never serialised.
        if (typeof id !== 'string' || !limits.idPattern.test(id) || seen.has(id) || !isObject(value)) {
          skipped++;
          continue;
        }
        const json = JSON.stringify(value);
        if (json.length > limits.maxItemBytes) {
          skipped++;
          continue;
        }
        seen.add(id);
        // A JSON round trip drops prototype tricks and anything that is not data.
        items.push({ id, value: JSON.parse(json) as Record<string, unknown> });
      }
    } else if (list !== undefined) {
      skipped++;
    }
    collections[name] = items;
  }
  const backup: Backup = {
    format: BACKUP_FORMAT,
    version: raw.version,
    appVersion: typeof raw.appVersion === 'string' ? raw.appVersion.slice(0, 40) : '',
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt.slice(0, 40) : '',
    collections,
  };
  const assistant = raw.assistant;
  if (isObject(assistant) && typeof assistant.enabled === 'boolean' && typeof assistant.confirmPrint === 'boolean') {
    backup.assistant = { enabled: assistant.enabled, confirmPrint: assistant.confirmPrint };
    if (isValidToken(assistant.token)) backup.assistant.token = assistant.token;
  }
  if (isObject(raw.updates) && typeof raw.updates.checkOnLaunch === 'boolean') backup.updates = { checkOnLaunch: raw.updates.checkOnLaunch };
  return { backup, skipped };
}
