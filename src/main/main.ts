import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, session, shell, type MenuItemConstructorOptions } from 'electron';
import { chmod, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { pickListFiles, readLimited, safeFileName, type ListFile } from './files';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { configPath, isValidToken, loadConfig, newToken, saveConfig, type McpConfig } from './mcp/config';
import { BACKUP_COLLECTIONS, BackupError, checkBackup, makeBackup, type Backup, type BackupCollection, type BackupItem } from './backup';
import { mcpStatus, startMcp, stopMcp } from './mcp/server';
import type { ToolBridge, WindowResult } from './mcp/tools';
import { isAllowedExternal } from './links';
import { systemDetails, systemNames } from './support';
import { clearLog, log, logNow, readLog, startLog, writeLog, type LogLine } from './logFile';
import { scrubValue, withoutDetails } from '../common/privacy';
import { releaseUrl } from './updateRules';
import { channel } from './channel';
import { appUserModelId, mcpServerName } from './channelRules';
import { loadMainLanguage, mainLanguage, setMainLanguage, tm } from './i18n';
import { systemLanguage } from '../i18n/languages';
import {
  canInstallAtLaunch,
  checkAtLaunch,
  checkForUpdates,
  checkSoon,
  downloadFinished,
  installUpdate,
  setCheckOnLaunch,
  startUpdates,
  updateAtLaunch,
  updateStatus,
  type UpdateStatus,
} from './updates';

// Development and tests only: keep test data apart from the real app data.
if (!app.isPackaged && process.env.OYN_USER_DATA) app.setPath('userData', process.env.OYN_USER_DATA);

// Windows shows notifications only for an app with this ID. It is the appId in electron-builder.yml.
if (process.platform === 'win32') app.setAppUserModelId(appUserModelId(channel()));

// The dev server URL is used only in development. A packaged app always loads its own files.
const DEV_URL = app.isPackaged ? undefined : process.env.VITE_DEV_SERVER_URL;
const APP_URL = pathToFileURL(join(__dirname, '../renderer/index.html')).href;
/** Largest file that the open dialog reads. */
const MAX_OPEN_BYTES = 50 * 1024 * 1024;
/** Largest value that the store writes. */
const MAX_STORE_BYTES = 25 * 1024 * 1024;
/** Most files that the app reads from one library folder. */
const MAX_STORE_FILES = 5000;
/** Most bytes that the app reads from one library folder together. */
const MAX_LIST_BYTES = 256 * 1024 * 1024;
/** Largest data file of Export data and Import data. */
const MAX_BACKUP_BYTES = MAX_LIST_BYTES;
// "session" has the open tabs for the next start. It is not part of Export data.
const COLLECTIONS = new Set(['templates', 'history', 'settings', 'labels', 'rolls', 'session']);
/** Longest time that the window waits for the page to write its open tabs before it closes. */
const FLUSH_TIMEOUT_MS = 2000;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;
// The page can write to the clipboard. It reads the clipboard only through the clipboard:readText call.
const ALLOWED_PERMISSIONS = new Set(['local-fonts', 'clipboard-sanitized-write', 'fullscreen', 'serial', 'bluetooth']);

// Web Bluetooth is behind this switch in Chromium on Linux.
if (process.platform === 'linux') app.commandLine.appendSwitch('enable-experimental-web-platform-features');

// A second copy of the app gives the start to the first copy and closes. See 'second-instance'.
const isFirstInstance = app.requestSingleInstanceLock();
if (!isFirstInstance) app.quit();

if (isFirstInstance) startTroubleshootingLog();

/**
 * Starts the troubleshooting log (see logFile.ts) and records crashes and
 * errors of every process. Errors that main code writes to the console go to
 * the log too.
 */
function startTroubleshootingLog(): void {
  startLog(join(app.getPath('userData'), 'logs'), systemNames());
  log('info', `Start: version ${app.getVersion()} (${channel()}), ${process.platform} ${process.arch}, Electron ${process.versions.electron}, ${app.isPackaged ? 'installed' : 'development'}`);
  for (const level of ['error', 'warn'] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      original(...args);
      log(level, args.map((a) => (a instanceof Error ? `${a.message} ${a.stack ?? ''}` : String(a))).join(' '));
    };
  }
  // The monitor does not change what Node does with the error. It only sees it first.
  process.on('uncaughtExceptionMonitor', (err, origin) => logNow('error', `Main process crash (${origin}): ${err?.message} ${err?.stack ?? ''}`));
  process.on('unhandledRejection', (reason) => log('error', `Main process promise failed: ${reason instanceof Error ? `${reason.message} ${reason.stack ?? ''}` : String(reason)}`));
  app.on('render-process-gone', (_e, contents, details) => logNow('error', `Window process stopped: ${details.reason}, exit code ${details.exitCode} (${contents.getType()})`));
  app.on('child-process-gone', (_e, details) =>
    log(details.reason === 'clean-exit' ? 'info' : 'error', `${details.type} process stopped: ${details.reason}, exit code ${details.exitCode}${details.name ? ` (${details.name})` : ''}`),
  );
  app.on('before-quit', () => log('info', 'Quit'));
}

/** True until the main window exists, so that closing the update window does not quit the app. */
let startingUp = true;
/** True after app.quit() started, so that the app quits after the page wrote its tabs. */
let quitting = false;
/** True when an update installs. The page wrote its tabs before it asked for the install. */
let installing = false;

let mainWindow: BrowserWindow | null = null;
let bluetoothCallback: ((deviceId: string) => void) | null = null;
let serialCallback: ((portId: string) => void) | null = null;
let lastSerialPorts: Electron.SerialPort[] = [];

/**
 * Reads a library file. Files that are larger than the store limit are skipped,
 * because the app never writes them. Another program can put them there.
 */
async function readStoreFile(file: string): Promise<unknown> {
  try {
    const buffer = await readLimited(file, MAX_STORE_BYTES);
    return buffer ? JSON.parse(buffer.toString('utf8')) : null;
  } catch {
    return null;
  }
}

function libraryDir(...parts: string[]): string {
  return join(app.getPath('userData'), 'library', ...parts);
}

/**
 * Reads the items of a library folder, with their IDs. Leaves out files with
 * other names, and the oldest or largest files over the folder limits.
 */
async function readCollection(collection: string): Promise<{ id: string; value: unknown }[]> {
  const dir = libraryDir(collection);
  await mkdir(dir, { recursive: true });
  const names = (await readdir(dir)).filter((f) => f.endsWith('.json')).slice(0, MAX_STORE_FILES);
  const found: ListFile[] = [];
  for (const name of names) {
    const info = await stat(join(dir, name)).catch(() => null);
    if (info?.isFile()) found.push({ name, size: info.size, mtimeMs: info.mtimeMs });
  }
  const files = pickListFiles(found, MAX_STORE_FILES, MAX_LIST_BYTES, MAX_STORE_BYTES);
  if (files.length < found.length) console.warn(`The ${collection} list leaves out ${found.length - files.length} older or larger files.`);
  const items: { id: string; value: unknown }[] = [];
  // One file at a time, and at most MAX_LIST_BYTES together.
  for (const f of files) {
    const value = await readStoreFile(join(dir, f));
    if (value !== null) items.push({ id: f.slice(0, -'.json'.length), value });
  }
  return items;
}

function checkCollection(collection: unknown): string {
  if (typeof collection !== 'string' || !COLLECTIONS.has(collection)) throw new Error('Unknown collection');
  return collection;
}

function checkId(id: unknown): string {
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) throw new Error('Invalid ID');
  return id;
}

/** True for the app's own page: the bundled index.html, or the dev server in development. */
function isAppUrl(url: string): boolean {
  if (DEV_URL) return url.startsWith(DEV_URL);
  return url.split(/[?#]/)[0] === APP_URL;
}

function isAppOrigin(origin: string | undefined): boolean {
  if (!origin) return false;
  if (DEV_URL) return origin === new URL(DEV_URL).origin;
  return origin === 'file://' || origin === 'file:///';
}

function isAppContents(wc: Electron.WebContents | null | undefined): boolean {
  return Boolean(wc && mainWindow && wc.id === mainWindow.webContents.id);
}

/** Registers an IPC call that only the app window can make. */
function handle<A extends unknown[]>(channel: string, fn: (event: Electron.IpcMainInvokeEvent, ...args: A) => unknown): void {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!isAppContents(event.sender)) throw new Error('This call is not allowed.');
    try {
      return await fn(event, ...(args as A));
    } catch (err) {
      log('warn', `${channel} failed: ${withoutDetails((err as Error)?.message ?? String(err))}`);
      throw err;
    }
  });
}

/** Registers an IPC message that only the app window can send. */
function on<A extends unknown[]>(channel: string, fn: (event: Electron.IpcMainEvent, ...args: A) => void): void {
  ipcMain.on(channel, (event, ...args) => {
    if (isAppContents(event.sender)) fn(event, ...(args as A));
  });
}

function sendSerialPorts(): void {
  mainWindow?.webContents.send(
    'serial:ports',
    lastSerialPorts.map((p) => ({
      id: p.portId,
      name: p.displayName || p.portName,
      portName: p.portName,
      vendorId: p.vendorId,
      productId: p.productId,
    })),
  );
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    // The product name: "OwnYourNiimbot Dev" for the dev build. The installer waits for a window with this title.
    title: app.getName(),
    backgroundColor: '#f4f5f7',
    show: false,
    autoHideMenuBar: process.platform !== 'darwin',
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });

  const win = mainWindow;
  win.once('ready-to-show', () => win.show());
  // Show the window even if ready-to-show does not come, so that the app never runs without a window.
  setTimeout(() => {
    if (!win.isDestroyed() && !win.isVisible()) win.show();
  }, 8000).unref();
  resetWindowReady();
  win.webContents.on('did-start-navigation', (_e, _url, _inPlace, isMainFrame) => {
    if (isMainFrame) resetWindowReady();
  });
  win.on('closed', () => {
    mainWindow = null;
  });
  // Problems of the window for the troubleshooting log. The window logs its own events over log:write.
  win.webContents.on('unresponsive', () => log('warn', 'The window stopped responding'));
  win.webContents.on('responsive', () => log('info', 'The window responds again'));
  win.webContents.on('did-fail-load', (_e, code, description, _url, isMainFrame) => {
    if (isMainFrame) log('error', `The window did not load: ${description} (${code})`);
  });
  win.webContents.on('preload-error', (_e, _path, err) => log('error', `The preload script failed: ${err.message}`));
  win.webContents.on('console-message', (event) => {
    const e = event as unknown as { level?: string | number; message?: string };
    if (e.level === 'error' || e.level === 3) log('error', `Window console: ${withoutDetails(String(e.message))}`, 'window');
  });
  // Before the window closes, the page writes the open tabs, so that they come back at the next start.
  let flushed = false;
  let flushing = false;
  win.on('close', (event) => {
    if (flushed || installing || win.webContents.isDestroyed() || win.webContents.isCrashed()) return;
    event.preventDefault();
    if (flushing) return;
    flushing = true;
    const id = Date.now();
    const done = () => {
      ipcMain.removeListener('app:flushed', onFlushed);
      clearTimeout(timer);
      flushed = true;
      if (quitting) app.quit();
      else if (!win.isDestroyed()) win.close();
    };
    const onFlushed = (e: Electron.IpcMainEvent, value: unknown) => {
      if (e.sender.id === win.webContents.id && value === id) done();
    };
    const timer = setTimeout(done, FLUSH_TIMEOUT_MS);
    ipcMain.on('app:flushed', onFlushed);
    win.webContents.send('app:flush', id);
  });
  // Keep the product name as the window title. The page has its own title.
  win.on('page-title-updated', (event) => event.preventDefault());

  // Bluetooth device picker. Chromium calls this again each time it finds a
  // device, so the renderer gets the full list every time.
  win.webContents.on('select-bluetooth-device', (event, devices, callback) => {
    event.preventDefault();
    bluetoothCallback = callback;
    win.webContents.send(
      'bluetooth:devices',
      devices.map((d) => ({ id: d.deviceId, name: d.deviceName })),
    );
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternal(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  // The window shows only the app page. Links to the project website open in the browser.
  const guardNavigation = (event: Electron.Event, url: string) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    if (isAllowedExternal(url)) void shell.openExternal(url);
  };
  win.webContents.on('will-navigate', guardNavigation);
  win.webContents.on('will-redirect', guardNavigation);

  if (process.env.OYN_SMOKE_TEST) runSmokeTest(win, process.env.OYN_SMOKE_TEST);

  if (DEV_URL) {
    void win.loadURL(DEV_URL);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

/**
 * Start-up check for CI and for scripts/install-local.mjs. Loads the app,
 * saves a screenshot and exits with code 1 if the page logs an error or does
 * not render. A packaged app writes the screenshot only to the temp folder.
 */
function runSmokeTest(win: BrowserWindow, screenshotPath: string): void {
  const errors: string[] = [];
  win.webContents.on('console-message', (event) => {
    const e = event as unknown as { level?: string | number; message?: string };
    if (e.level === 'error' || e.level === 3) errors.push(String(e.message));
  });
  win.webContents.on('render-process-gone', (_e, details) => {
    errors.push(`Renderer stopped: ${details.reason}`);
  });
  win.webContents.once('did-finish-load', () => {
    win.show();
    setTimeout(async () => {
      let rendered = false;
      try {
        rendered = await win.webContents.executeJavaScript(
          "Boolean(document.querySelector('.rail') && document.querySelector('.label-frame canvas'))",
        );
      } catch (err) {
        errors.push(String(err));
      }
      // A screenshot is not possible on a display without a GPU. That is not an app fault.
      try {
        const target = resolve(screenshotPath);
        const inTemp = target.startsWith(resolve(tmpdir()) + sep) && target.toLowerCase().endsWith('.png');
        if (app.isPackaged && !inTemp) throw new Error('the screenshot path is not a PNG file in the temp folder');
        const image = await win.webContents.capturePage();
        await writeFile(target, image.toPNG());
      } catch (err) {
        console.warn(`Screenshot not saved: ${String(err)}`);
      }
      console.log(JSON.stringify({ rendered, errors }));
      app.exit(rendered && errors.length === 0 ? 0 : 1);
    }, 3000);
  });
}

function configureSession(): void {
  const ses = session.defaultSession;

  // Permissions go only to the app page in the main window.
  ses.setPermissionCheckHandler((wc, permission, requestingOrigin) =>
    ALLOWED_PERMISSIONS.has(permission) && (wc ? isAppContents(wc) : isAppOrigin(requestingOrigin)),
  );
  ses.setPermissionRequestHandler((wc, permission, callback) => callback(ALLOWED_PERMISSIONS.has(permission) && isAppContents(wc)));
  ses.setDevicePermissionHandler(
    (details) => (details.deviceType === 'serial' || (details.deviceType as string) === 'bluetooth') && isAppOrigin(details.origin),
  );

  ses.on('select-serial-port', (event, portList, _wc, callback) => {
    event.preventDefault();
    serialCallback = callback;
    lastSerialPorts = portList;
    sendSerialPorts();
  });
  ses.on('serial-port-added', (_event, port) => {
    lastSerialPorts = [...lastSerialPorts.filter((p) => p.portId !== port.portId), port];
    sendSerialPorts();
  });
  ses.on('serial-port-removed', (_event, port) => {
    lastSerialPorts = lastSerialPorts.filter((p) => p.portId !== port.portId);
    sendSerialPorts();
  });

  // NIIMBOT printers do not pair. If a device asks to pair, the user decides.
  ses.setBluetoothPairingHandler((details, callback) => {
    if (!mainWindow || (details.pairingKind !== 'confirm' && details.pairingKind !== 'confirmPin')) {
      callback({ confirmed: false });
      return;
    }
    const pin = details.pairingKind === 'confirmPin' ? `\n\n${tm('main.pairing.pin', { pin: details.pin ?? '' })}` : '';
    void dialog
      .showMessageBox(mainWindow, {
        type: 'question',
        buttons: [tm('main.pairing.pair'), tm('common.cancel')],
        defaultId: 1,
        cancelId: 1,
        message: tm('main.pairing.message'),
        detail: `${tm('main.pairing.detail')}${pin}`,
      })
      .then((r) => callback({ confirmed: r.response === 0 }));
  });
}

function registerIpc(): void {
  // Lines from the window for the troubleshooting log. They are scrubbed in writeLog.
  on('log:write', (_event, lines: unknown) => {
    if (!Array.isArray(lines)) return;
    const clean: LogLine[] = [];
    for (const l of lines.slice(0, 500)) {
      if (!l || typeof l !== 'object') continue;
      const { time, source, level, text } = l as Record<string, unknown>;
      if (typeof text !== 'string') continue;
      clean.push({
        time: typeof time === 'number' && Number.isFinite(time) ? time : Date.now(),
        source: source === 'printer' ? 'printer' : 'window',
        level: level === 'error' || level === 'warn' ? level : 'info',
        text: text.slice(0, 4000),
      });
    }
    writeLog(clean);
  });

  handle('log:clear', async () => {
    await clearLog();
    log('info', 'The log was cleared');
  });

  on('bluetooth:select', (_event, deviceId: unknown) => {
    const cb = bluetoothCallback;
    bluetoothCallback = null;
    cb?.(typeof deviceId === 'string' ? deviceId : '');
  });

  on('serial:select', (_event, portId: unknown) => {
    const cb = serialCallback;
    serialCallback = null;
    cb?.(typeof portId === 'string' ? portId : '');
  });

  handle('store:list', async (_event, collection: unknown) => {
    return (await readCollection(checkCollection(collection))).map((item) => item.value);
  });

  handle('store:get', async (_event, collection: unknown, id: unknown) => {
    return readStoreFile(libraryDir(checkCollection(collection), `${checkId(id)}.json`));
  });

  handle('store:put', async (_event, collection: unknown, id: unknown, value: unknown) => {
    const name = checkCollection(collection);
    const dir = libraryDir(name);
    await mkdir(dir, { recursive: true });
    const file = join(dir, `${checkId(id)}.json`);
    const json = JSON.stringify(value);
    if (json === undefined || json.length > MAX_STORE_BYTES) throw new Error(tm('main.file.dataTooLarge'));
    const tmp = `${file}.tmp`;
    // The open tabs can hold changes that the user did not save, so only the user can read their files.
    const privateFile = name === 'session';
    await writeFile(tmp, json, privateFile ? { encoding: 'utf8', mode: 0o600 } : 'utf8');
    await rename(tmp, file);
    if (privateFile && process.platform !== 'win32') await chmod(file, 0o600).catch(() => undefined);
    return true;
  });

  handle('store:delete', async (_event, collection: unknown, id: unknown) => {
    await rm(libraryDir(checkCollection(collection), `${checkId(id)}.json`), { force: true });
    return true;
  });

  handle('file:open', async (_event, opts: { filters?: Electron.FileFilter[]; binary?: boolean }) => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: Array.isArray(opts?.filters) ? opts.filters : undefined,
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const path = result.filePaths[0];
    const buffer = await readLimited(path, MAX_OPEN_BYTES);
    if (!buffer) throw new Error(tm('main.file.tooLarge', { size: MAX_OPEN_BYTES / 1024 / 1024 }));
    return {
      name: basename(path),
      data: opts?.binary ? buffer.toString('base64') : buffer.toString('utf8'),
    };
  });

  handle(
    'file:save',
    async (_event, opts: { defaultName: string; filters?: Electron.FileFilter[]; data: string; encoding?: 'utf8' | 'base64' }) => {
      if (!mainWindow) return false;
      const data = String(opts?.data ?? '');
      const encoding = opts?.encoding === 'base64' ? 'base64' : 'utf8';
      // Check the size of the file, not of the encoded text.
      const bytes = encoding === 'base64' ? Math.floor((data.length * 3) / 4) : Buffer.byteLength(data, 'utf8');
      if (bytes > MAX_OPEN_BYTES) throw new Error(tm('main.file.dataTooLarge'));
      const result = await dialog.showSaveDialog(mainWindow, {
        defaultPath: safeFileName(opts?.defaultName, 'label.json'),
        filters: Array.isArray(opts?.filters) ? opts.filters : undefined,
      });
      if (result.canceled || !result.filePath) return false;
      await writeFile(result.filePath, Buffer.from(data, encoding));
      return true;
    },
  );

  handle('app:info', () => ({
    version: app.getVersion(),
    channel: channel(),
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
  }));

  handle('app:getLanguage', () => mainLanguage());

  handle('app:setLanguage', (_event, code: unknown) => {
    setMainLanguage(code);
    buildMenu();
  });

  handle('data:export', async (_event, opts: { includeToken?: unknown }) => {
    if (!mainWindow) return false;
    const collections = {} as Record<BackupCollection, BackupItem[]>;
    let bytes = 0;
    for (const name of BACKUP_COLLECTIONS) {
      collections[name] = (await readCollection(name)).filter((item): item is BackupItem => Boolean(item.value) && typeof item.value === 'object');
      // Stop before the next folder when the data is already too large for one file.
      bytes += collections[name].reduce((sum, item) => sum + JSON.stringify(item.value).length, 0);
      if (bytes > MAX_BACKUP_BYTES) throw new Error(tm('main.backup.tooLarge', { size: MAX_BACKUP_BYTES / 1024 / 1024 }));
    }
    const mcp = await mcpSettings();
    const backup = makeBackup({
      appVersion: app.getVersion(),
      createdAt: new Date().toISOString(),
      collections,
      // The token only when the user ticked the box in the dialog.
      assistant: { enabled: mcp.enabled, confirmPrint: mcp.confirmPrint, ...(opts?.includeToken === true ? { token: mcp.token } : {}) },
      updates: { checkOnLaunch: updateStatus().checkOnLaunch },
    });
    const json = JSON.stringify(backup);
    if (Buffer.byteLength(json, 'utf8') > MAX_BACKUP_BYTES) throw new Error(tm('main.backup.tooLarge', { size: MAX_BACKUP_BYTES / 1024 / 1024 }));
    const day = new Date();
    const date = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
    const result = await dialog.showSaveDialog(mainWindow, {
      defaultPath: safeFileName(`OwnYourNiimbot data ${date}.json`, 'OwnYourNiimbot data.json'),
      filters: [{ name: tm('main.backup.fileType'), extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) return false;
    // The file can hold the AI assistant token and personal data, so only the user can read it on macOS and Linux.
    await writeFile(result.filePath, json, { encoding: 'utf8', mode: 0o600 });
    if (process.platform !== 'win32') await chmod(result.filePath, 0o600).catch(() => undefined);
    return true;
  });

  // Saves a support bundle that the window built. The system details are added
  // here, and the home folder, the user name and the computer name are taken out
  // of every value before the file is written.
  handle('support:save', async (_event, json: unknown) => {
    if (!mainWindow) return false;
    if (typeof json !== 'string' || Buffer.byteLength(json, 'utf8') > MAX_OPEN_BYTES) throw new Error(tm('main.support.tooLarge'));
    const text = await supportText(JSON.parse(json) as unknown);
    const result = await dialog.showSaveDialog(mainWindow, {
      defaultPath: supportFileName(),
      filters: [{ name: tm('main.support.fileType'), extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) return false;
    // Only the user can read the file on macOS and Linux, as with an export.
    await writeFile(result.filePath, text, { encoding: 'utf8', mode: 0o600 });
    if (process.platform !== 'win32') await chmod(result.filePath, 0o600).catch(() => undefined);
    return true;
  });

  // Reads and checks a data file. Nothing is written here: the window checks the labels, asks the user, then saves the items with store:put.
  handle('data:open', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: [{ name: tm('main.backup.fileType'), extensions: ['json'] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const path = result.filePaths[0];
    const buffer = await readLimited(path, MAX_BACKUP_BYTES);
    if (!buffer) throw new Error(tm('main.file.tooLarge', { size: MAX_BACKUP_BYTES / 1024 / 1024 }));
    let checked: { backup: Backup; skipped: number };
    try {
      checked = checkBackup(JSON.parse(buffer.toString('utf8')), { maxItemBytes: MAX_STORE_BYTES, maxItems: MAX_STORE_FILES, idPattern: ID_PATTERN });
    } catch (err) {
      throw new Error(err instanceof BackupError && err.code === 'newer' ? tm('main.backup.newer') : tm('main.backup.notBackup'));
    }
    // Items that have the same ID as an item on this computer. The window asks before it replaces them.
    const existing = {} as Record<BackupCollection, string[]>;
    for (const name of BACKUP_COLLECTIONS) {
      existing[name] = [];
      for (const item of checked.backup.collections[name]) {
        if (await stat(libraryDir(name, `${item.id}.json`)).then((s) => s.isFile(), () => false)) existing[name].push(item.id);
      }
    }
    return { name: basename(path), ...checked, existing };
  });

  handle('app:openDataFolder', async () => {
    const dir = libraryDir();
    await mkdir(dir, { recursive: true });
    await shell.openPath(dir);
  });

  handle('app:openExternal', async (_event, url: unknown) => {
    if (typeof url === 'string' && isAllowedExternal(url)) await shell.openExternal(url);
  });

  // The Paste table button reads the clipboard here, when the user clicks it.
  handle('clipboard:readText', async () => String(await clipboard.readText()).slice(0, 10 * 1024 * 1024));
}

// ---------- MCP (AI assistants) ----------

let mcpConfig: McpConfig | undefined;
let mcpConfigLoading: Promise<McpConfig> | undefined;

/**
 * The AI assistant settings. They load one time, and every caller gets the
 * same object, so that a change from the window during start-up is not lost.
 */
function mcpSettings(): Promise<McpConfig> {
  mcpConfigLoading ??= loadConfig().then(
    (config) => (mcpConfig = config),
    (err: unknown) => {
      mcpConfigLoading = undefined;
      throw err;
    },
  );
  return mcpConfigLoading;
}
const pending = new Map<string, { resolve: (r: WindowResult) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
let windowReady: Promise<void> = Promise.resolve();
let markWindowReady: () => void = () => undefined;

function resetWindowReady(): void {
  windowReady = new Promise((resolve) => (markWindowReady = resolve));
}
resetWindowReady();

/** The support bundle file as text: the window's part, the system details and the log, with personal details removed. */
async function supportText(bundle: unknown): Promise<string> {
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) throw new Error(tm('main.support.tooLarge'));
  let system: Record<string, unknown>;
  try {
    system = systemDetails();
  } catch (err) {
    system = { error: (err as Error).message };
  }
  // The log lines are scrubbed when they are written. The rest is scrubbed here.
  const logLines = await readLog();
  const text = JSON.stringify({ ...scrubValue({ ...(bundle as Record<string, unknown>), system }, systemNames()), log: logLines }, null, 2);
  if (Buffer.byteLength(text, 'utf8') > MAX_OPEN_BYTES) throw new Error(tm('main.support.tooLarge'));
  return text;
}

function supportFileName(seconds = false): string {
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}${two(now.getMinutes())}${seconds ? two(now.getSeconds()) : ''}`;
  return safeFileName(`OwnYourNiimbot support ${stamp}.json`, 'OwnYourNiimbot support.json');
}

// An assistant can save a few bundles, not fill the Downloads folder.
const ASSISTANT_BUNDLE_GAP_MS = 30_000;
const ASSISTANT_BUNDLE_LIMIT = 10;
let assistantBundles = 0;
let lastAssistantBundle = 0;

/** Saves a support bundle for an assistant in the Downloads folder. A file that is there already is never replaced. */
async function saveSupportForAssistant(bundle: unknown): Promise<{ path: string; bytes: number }> {
  const now = Date.now();
  if (assistantBundles >= ASSISTANT_BUNDLE_LIMIT) throw new Error(`An assistant can save up to ${ASSISTANT_BUNDLE_LIMIT} support bundles each time the app runs. Use the Save support bundle button on the Printer page.`);
  if (now - lastAssistantBundle < ASSISTANT_BUNDLE_GAP_MS) throw new Error('A support bundle was saved a moment ago. Use that file, or wait 30 seconds.');
  lastAssistantBundle = now;
  assistantBundles++;
  const text = await supportText(bundle);
  const folder = app.getPath('downloads');
  await mkdir(folder, { recursive: true });
  const name = supportFileName(true).replace(/\.json$/, '');
  for (let n = 1; n <= 20; n++) {
    const path = join(folder, n === 1 ? `${name}.json` : `${name} (${n}).json`);
    try {
      await writeFile(path, text, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw err;
    }
    if (process.platform !== 'win32') await chmod(path, 0o600).catch(() => undefined);
    log('info', 'Support bundle saved for an assistant');
    return { path, bytes: Buffer.byteLength(text, 'utf8') };
  }
  throw new Error('Could not find a free file name in the Downloads folder.');
}

const toolBridge: ToolBridge = {
  async call(tool, args, timeoutMs = 60_000) {
    if (!mainWindow) throw new Error('The OwnYourNiimbot window is closed. Open the app and try again.');
    await Promise.race([windowReady, new Promise((_, reject) => setTimeout(() => reject(new Error('The app window is not ready.')), 20_000))]);
    const id = randomUUID();
    return new Promise<WindowResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('The app did not answer in time.'));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      mainWindow?.webContents.send('mcp:call', { id, tool, args });
    });
  },
  async confirm(message, detail) {
    if (!mainWindow) return false;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    const r = await dialog.showMessageBox(mainWindow, {
      type: 'question',
      buttons: [tm('main.printApproval.print'), tm('common.cancel')],
      defaultId: 1,
      cancelId: 1,
      message,
      detail,
    });
    return r.response === 0;
  },
  confirmPrint: () => mcpConfig?.confirmPrint !== false,
  saveSupportBundle: saveSupportForAssistant,
};

async function applyMcpConfig(): Promise<void> {
  const config = mcpConfig;
  if (!config?.enabled) {
    await stopMcp();
    log('info', 'Assistant access is off');
    return;
  }
  const port = await startMcp(config, toolBridge, app.getVersion());
  log('info', `Assistant access is on, port ${port}, ask before print ${config.confirmPrint ? 'on' : 'off'}`);
  // The port setting never changes here. A port that is busy for a moment, for
  // example while an update closes the old version, must not move the server
  // for good: integrations have the port written in.
  const activePort = port !== config.port ? port : undefined;
  if (config.activePort !== activePort) {
    if (activePort === undefined) delete config.activePort;
    else config.activePort = activePort;
    await saveConfig(config);
  }
}

/**
 * The settings that the window shows. The token is not included. The window
 * asks for it with mcp:getToken only when the user shows or copies it.
 */
function mcpPublicConfig() {
  const status = mcpStatus();
  return {
    enabled: mcpConfig?.enabled ?? false,
    confirmPrint: mcpConfig?.confirmPrint ?? true,
    port: status.port ?? mcpConfig?.port,
    running: status.running,
    url: `http://127.0.0.1:${status.port ?? mcpConfig?.port}/mcp`,
    command: process.execPath,
    // The bridge runs outside the asar archive, so that Node mode can load it.
    bridge: join(__dirname, 'mcp-bridge.js').replace(`app.asar${sep}`, `app.asar.unpacked${sep}`),
    configFile: configPath(),
    // The name in the setup commands: the dev build has its own, so that both builds can be set up.
    serverName: mcpServerName(channel()),
    packaged: app.isPackaged,
    // The portable Windows app and the AppImage run from a temporary folder, so a saved bridge path stops working.
    bridgeAvailable: !(process.env.PORTABLE_EXECUTABLE_FILE || process.env.APPIMAGE),
  };
}

function registerMcpIpc(): void {
  on('mcp:ready', () => markWindowReady());
  on('mcp:reply', (_event, reply: { id?: unknown; ok?: unknown; result?: WindowResult; error?: unknown }) => {
    if (typeof reply?.id !== 'string') return;
    const p = pending.get(reply.id);
    if (!p) return;
    pending.delete(reply.id);
    clearTimeout(p.timer);
    if (reply.ok === true) p.resolve(reply.result ?? {});
    else p.reject(new Error(typeof reply.error === 'string' ? reply.error : 'The app could not do this.'));
  });
  handle('mcp:getConfig', async () => {
    await mcpSettings().catch(() => undefined);
    return mcpPublicConfig();
  });
  handle('mcp:getToken', async () => (await mcpSettings()).token);
  // The token comes only from Import data, from a file that the user chose.
  handle('mcp:setConfig', async (_event, patch: { enabled?: unknown; confirmPrint?: unknown; token?: unknown }) => {
    const config = await mcpSettings();
    if (patch?.token !== undefined && !isValidToken(patch.token)) throw new Error('The token is not valid.');
    if (typeof patch?.enabled === 'boolean') config.enabled = patch.enabled;
    if (typeof patch?.confirmPrint === 'boolean') config.confirmPrint = patch.confirmPrint;
    if (isValidToken(patch?.token)) config.token = patch.token;
    await saveConfig(config);
    await applyMcpConfig();
    return mcpPublicConfig();
  });
  handle('mcp:newToken', async () => {
    const config = await mcpSettings();
    config.token = newToken();
    await saveConfig(config);
    await applyMcpConfig();
    return mcpPublicConfig();
  });
}

// ---------- updates ----------

let updaterWindow: BrowserWindow | null = null;
let skipUpdate: (() => void) | null = null;

let lastLoggedUpdate = '';

function sendUpdateStatus(status: UpdateStatus): void {
  // Each state once, without the download progress.
  const summary = `Update: ${status.state}${status.version ? ` ${status.version}` : ''} (${status.mode})`;
  if (summary !== lastLoggedUpdate) {
    lastLoggedUpdate = summary;
    log(status.state === 'error' ? 'warn' : 'info', summary);
  }
  mainWindow?.webContents.send('updates:status', status);
  updaterWindow?.webContents.send('updater:status', status);
}

/** The small update window, like the ones that Discord and Steam show at start-up. */
function createUpdaterWindow(): BrowserWindow {
  if (updaterWindow && !updaterWindow.isDestroyed()) return updaterWindow;
  const win = new BrowserWindow({
    width: 380,
    height: 260,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    center: true,
    show: false,
    title: app.getName(),
    backgroundColor: '#1a1d23',
    webPreferences: {
      preload: join(__dirname, 'updaterPreload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  updaterWindow = win;
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => {
    updaterWindow = null;
    // Closing the window starts the app without the update.
    skipUpdate?.();
  });
  // The window shows only its own page.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('will-redirect', (e) => e.preventDefault());
  // The page shows its texts in the language of the app. It checks the code itself.
  if (DEV_URL) void win.loadURL(`${new URL('updater.html', DEV_URL).href}?lang=${encodeURIComponent(mainLanguage())}`);
  else void win.loadFile(join(__dirname, '../renderer/updater.html'), { query: { lang: mainLanguage() } });
  return win;
}

/**
 * Checks for an update before the main window opens. Shows the check and the
 * download in the update window, then closes the app to install the update.
 * Resolves true when the app closes to install. Otherwise the app opens: no
 * update, no connection, no answer in 6 seconds, or the user starts without
 * the update. A download that the user skips goes on in the background.
 */
async function updateBeforeStart(): Promise<boolean> {
  if (!updateAtLaunch() || process.env.OYN_SMOKE_TEST) {
    checkSoon();
    return false;
  }
  createUpdaterWindow();
  const skipped = new Promise<'skip'>((resolve) => {
    skipUpdate = () => resolve('skip');
  });
  if ((await Promise.race([checkAtLaunch(), skipped])) === 'download') {
    const ready = await Promise.race([downloadFinished(), skipped]);
    if (ready === true && canInstallAtLaunch() && installUpdate()) return true;
  }
  skipUpdate = null;
  return false;
}

function registerUpdateIpc(): void {
  // Messages from the update window. It can only ask for the status and start the app without the update.
  ipcMain.on('updater:ready', (event) => {
    if (updaterWindow && event.sender.id === updaterWindow.webContents.id) event.sender.send('updater:status', updateStatus());
  });
  ipcMain.on('updater:skip', (event) => {
    if (updaterWindow && event.sender.id === updaterWindow.webContents.id) skipUpdate?.();
  });

  handle('updates:getStatus', () => updateStatus());
  handle('updates:check', async () => {
    await checkForUpdates();
    return updateStatus();
  });
  handle('updates:setCheckOnLaunch', (_event, value: unknown) => setCheckOnLaunch(value === true));
  handle('updates:install', () => {
    // Show the update window with "Installing" while the app closes, so that the user sees what happens.
    if (updateStatus().state === 'ready' && updateStatus().mode === 'install') createUpdaterWindow();
    installing = installUpdate();
    if (!installing && updaterWindow && !updaterWindow.isDestroyed()) updaterWindow.close();
    return installing;
  });
  handle('updates:openRelease', async (_event, which: unknown) => {
    const url = which === 'current' ? releaseUrl(updateStatus().current) : updateStatus().url;
    if (url && isAllowedExternal(url)) await shell.openExternal(url);
  });
}

/** The application menu in the language of the app. Called again when the language changes. */
function buildMenu(): void {
  const isMac = process.platform === 'darwin';
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    {
      label: tm('menu.file'),
      submenu: [
        // The window opens the New label dialog. It also handles the shortcut itself, so a second request does nothing.
        { label: tm('menu.newLabel'), accelerator: 'CmdOrCtrl+N', click: () => mainWindow?.webContents.send('menu:newLabel') },
        { label: tm('menu.saveAll'), click: () => mainWindow?.webContents.send('menu:saveAll') },
        { type: 'separator' },
        // The window handles the tab shortcuts itself and ignores a menu command that the same key press already ran.
        { label: tm('menu.closeTab'), accelerator: 'CmdOrCtrl+W', click: () => mainWindow?.webContents.send('menu:tab', 'close') },
        { label: tm('menu.reopenTab'), accelerator: 'CmdOrCtrl+Shift+T', click: () => mainWindow?.webContents.send('menu:tab', 'reopen') },
        { type: 'separator' },
        isMac ? { role: 'close', label: tm('menu.closeWindow'), accelerator: 'CmdOrCtrl+Shift+W' } : { role: 'quit', label: tm('menu.exit') },
      ],
    },
    {
      label: tm('menu.edit'),
      submenu: [
        { role: 'undo', label: tm('menu.undo') },
        { role: 'redo', label: tm('menu.redo') },
        { type: 'separator' },
        { role: 'cut', label: tm('menu.cut') },
        { role: 'copy', label: tm('menu.copy') },
        { role: 'paste', label: tm('menu.paste') },
        { role: 'delete', label: tm('menu.delete') },
        { type: 'separator' },
        { role: 'selectAll', label: tm('menu.selectAll') },
      ],
    },
    {
      label: tm('menu.view'),
      submenu: [
        // Reload and developer tools are for development only.
        ...(app.isPackaged ? [] : [{ role: 'reload' as const }, { role: 'toggleDevTools' as const }, { type: 'separator' as const }]),
        // Ctrl+0 or Cmd+0 fits the label to the design view, as in image editors. The window ignores it while the user types.
        { label: tm('menu.fitLabel'), accelerator: 'CmdOrCtrl+0', click: () => mainWindow?.webContents.send('menu:fitLabel') },
        { type: 'separator' },
        // The size of the whole window content. Ctrl+0 is for the label, so this item has no shortcut.
        { label: tm('menu.actualSize'), click: () => mainWindow?.webContents.setZoomLevel(0) },
        { role: 'zoomIn', label: tm('menu.zoomIn') },
        { role: 'zoomOut', label: tm('menu.zoomOut') },
        // The zoom in shortcut is Ctrl+Plus, which needs Shift on most keyboards. Ctrl+= (the same key
        // without Shift) and the number pad keys also work, as in browsers.
        { role: 'zoomIn', accelerator: 'CmdOrCtrl+=', visible: false },
        { role: 'zoomIn', accelerator: 'CmdOrCtrl+numadd', visible: false },
        { role: 'zoomOut', accelerator: 'CmdOrCtrl+numsub', visible: false },
        { type: 'separator' },
        { role: 'togglefullscreen', label: tm('menu.fullScreen') },
      ],
    },
    {
      label: tm('menu.window'),
      submenu: [
        { label: tm('menu.nextTab'), accelerator: 'Ctrl+Tab', click: () => mainWindow?.webContents.send('menu:tab', 'next') },
        { label: tm('menu.previousTab'), accelerator: 'Ctrl+Shift+Tab', click: () => mainWindow?.webContents.send('menu:tab', 'previous') },
        { type: 'separator' },
        { role: 'minimize', label: tm('menu.minimize') },
        // Ctrl+W closes the tab, as in browsers and design apps.
        { role: 'close', label: tm('menu.closeWindow'), accelerator: 'CmdOrCtrl+Shift+W' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

if (isFirstInstance) {
  // A second start of the app brings this copy forward. It also shows a hidden window or makes a new one.
  app.on('second-instance', () => {
    const win = mainWindow ?? updaterWindow;
    if (!win) {
      if (app.isReady() && !startingUp) createWindow();
      return;
    }
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) win.show();
    win.focus();
  });

  app.whenReady().then(async () => {
    configureSession();
    registerIpc();
    registerMcpIpc();
    registerUpdateIpc();
    await loadMainLanguage(libraryDir('settings', 'app.json'), systemLanguage(app.getPreferredSystemLanguages()));
    buildMenu();
    await startUpdates(sendUpdateStatus).catch((err) => console.error(`The update check did not start: ${String(err)}`));
    if (await updateBeforeStart().catch(() => false)) return; // The app closes to install the update.
    createWindow();
    startingUp = false;
    if (updaterWindow && !updaterWindow.isDestroyed()) updaterWindow.close();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
    await mcpSettings()
      .then(applyMcpConfig)
      .catch((err) => console.error(`MCP server did not start: ${String(err)}`));
  });

  app.on('before-quit', () => {
    quitting = true;
  });

  app.on('window-all-closed', () => {
    // The update window can close before the main window opens.
    if (startingUp) return;
    if (process.platform !== 'darwin') app.quit();
  });
}
