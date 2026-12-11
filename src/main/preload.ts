import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { Backup, BackupCollection } from './backup';

export interface DeviceEntry {
  id: string;
  name: string;
}

export interface SerialEntry {
  id: string;
  name: string;
  portName: string;
  vendorId?: string;
  productId?: string;
}

export interface UpdateStatus {
  state: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error';
  /** install: the app downloads and installs updates. notify: it shows a link to the release. none: development build. */
  mode: 'install' | 'notify' | 'none';
  checkOnLaunch: boolean;
  current: string;
  version?: string;
  percent?: number;
  transferred?: number;
  total?: number;
  bytesPerSecond?: number;
  /** The version before the update that was installed when the app started. */
  updatedFrom?: string;
  url?: string;
  message?: string;
  checkedAt?: number;
}

export interface McpPublicConfig {
  enabled: boolean;
  confirmPrint: boolean;
  port?: number;
  running: boolean;
  url: string;
  command: string;
  bridge: string;
  configFile: string;
  /** The MCP server name in the setup commands: "ownyourniimbot", or "ownyourniimbot-dev" for the dev build. */
  serverName: string;
  packaged: boolean;
  /** False for the portable Windows app and the AppImage, which run from a temporary folder. */
  bridgeAvailable: boolean;
}

/** A checked data file from Import data. */
export interface BackupFile {
  name: string;
  backup: Backup;
  /** Items left out because their ID, size or form is not valid. */
  skipped: number;
  /** IDs in each collection that are also on this computer. */
  existing: Record<BackupCollection, string[]>;
}

function listen<T>(channel: string, cb: (value: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, value: T) => cb(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const api = {
  bluetooth: {
    onDevices: (cb: (devices: DeviceEntry[]) => void) => listen('bluetooth:devices', cb),
    select: (deviceId: string) => ipcRenderer.send('bluetooth:select', deviceId),
  },
  serial: {
    onPorts: (cb: (ports: SerialEntry[]) => void) => listen('serial:ports', cb),
    select: (portId: string) => ipcRenderer.send('serial:select', portId),
  },
  store: {
    list: <T>(collection: string): Promise<T[]> => ipcRenderer.invoke('store:list', collection),
    get: <T>(collection: string, id: string): Promise<T | null> => ipcRenderer.invoke('store:get', collection, id),
    put: (collection: string, id: string, value: unknown): Promise<boolean> => ipcRenderer.invoke('store:put', collection, id, value),
    delete: (collection: string, id: string): Promise<boolean> => ipcRenderer.invoke('store:delete', collection, id),
  },
  files: {
    open: (opts: { filters?: { name: string; extensions: string[] }[]; binary?: boolean }): Promise<{ name: string; data: string } | null> =>
      ipcRenderer.invoke('file:open', opts),
    save: (opts: { defaultName: string; filters?: { name: string; extensions: string[] }[]; data: string; encoding?: 'utf8' | 'base64' }): Promise<boolean> =>
      ipcRenderer.invoke('file:save', opts),
  },
  mcp: {
    /** Tool calls from AI assistants, run by the app window. */
    onCall: (cb: (call: { id: string; tool: string; args: unknown }) => void) => listen('mcp:call', cb),
    reply: (id: string, payload: { ok: boolean; result?: unknown; error?: string }) => ipcRenderer.send('mcp:reply', { id, ...payload }),
    ready: () => ipcRenderer.send('mcp:ready'),
    getConfig: (): Promise<McpPublicConfig> => ipcRenderer.invoke('mcp:getConfig'),
    getToken: (): Promise<string> => ipcRenderer.invoke('mcp:getToken'),
    /** The token only from Import data. */
    setConfig: (patch: { enabled?: boolean; confirmPrint?: boolean; token?: string }): Promise<McpPublicConfig> => ipcRenderer.invoke('mcp:setConfig', patch),
    newToken: (): Promise<McpPublicConfig> => ipcRenderer.invoke('mcp:newToken'),
  },
  clipboard: {
    readText: (): Promise<string> => ipcRenderer.invoke('clipboard:readText'),
  },
  log: {
    /** Lines for the troubleshooting log. The main process scrubs them before it writes them. */
    write: (lines: { time: number; source: 'window' | 'printer'; level: 'info' | 'warn' | 'error'; text: string }[]) => ipcRenderer.send('log:write', lines),
    clear: (): Promise<void> => ipcRenderer.invoke('log:clear'),
  },
  support: {
    /** Saves a support bundle (JSON text) after the main process adds the system details and takes out personal names. */
    save: (json: string): Promise<boolean> => ipcRenderer.invoke('support:save', json),
  },
  data: {
    /** Saves all user data in one file. The AI assistant token only when `includeToken` is true. */
    export: (opts: { includeToken: boolean }): Promise<boolean> => ipcRenderer.invoke('data:export', opts),
    /** Asks for a data file and checks it. Writes nothing. Null when the user cancels. */
    open: (): Promise<BackupFile | null> => ipcRenderer.invoke('data:open'),
  },
  updates: {
    getStatus: (): Promise<UpdateStatus> => ipcRenderer.invoke('updates:getStatus'),
    check: (): Promise<UpdateStatus> => ipcRenderer.invoke('updates:check'),
    setCheckOnLaunch: (value: boolean): Promise<UpdateStatus> => ipcRenderer.invoke('updates:setCheckOnLaunch', value),
    install: (): Promise<boolean> => ipcRenderer.invoke('updates:install'),
    /** Opens the release page of the new version, or of the version that is running. */
    openRelease: (which: 'new' | 'current'): Promise<void> => ipcRenderer.invoke('updates:openRelease', which),
    onStatus: (cb: (status: UpdateStatus) => void) => listen('updates:status', cb),
  },
  app: {
    info: (): Promise<{ version: string; channel: 'release' | 'dev'; platform: string; arch: string; electron: string; chrome: string }> => ipcRenderer.invoke('app:info'),
    openDataFolder: (): Promise<void> => ipcRenderer.invoke('app:openDataFolder'),
    /** The language that the user chose, else the language of the system if the app has it, else English. */
    getLanguage: (): Promise<string> => ipcRenderer.invoke('app:getLanguage'),
    /** Tells the main process the language for menus and system dialogs. */
    setLanguage: (code: string): Promise<void> => ipcRenderer.invoke('app:setLanguage', code),
    openExternal: (url: string): Promise<void> => ipcRenderer.invoke('app:openExternal', url),
    /** New label in the File menu. */
    onNewLabel: (cb: () => void) => listen('menu:newLabel', cb),
    /** Fit label to window in the View menu. */
    onFitLabel: (cb: () => void) => listen('menu:fitLabel', cb),
    /** Save all in the File menu. */
    onSaveAll: (cb: () => void) => listen('menu:saveAll', cb),
    /** Tab items of the File and Window menus: next, previous, close, reopen. */
    onTabCommand: (cb: (command: 'next' | 'previous' | 'close' | 'reopen') => void) => listen('menu:tab', cb),
    /**
     * The window is about to close. The page writes the open tabs (with changes
     * that are not saved) to the data folder, then the window closes.
     */
    onFlush: (cb: () => Promise<void>) =>
      listen<number>('app:flush', (id) => {
        void cb()
          .catch(() => undefined)
          .finally(() => ipcRenderer.send('app:flushed', id));
      }),
  },
};

export type DesktopApi = typeof api;

contextBridge.exposeInMainWorld('oyn', api);
