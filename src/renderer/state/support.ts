// The support bundle: a file that a user can add to an issue report. It holds
// the settings, the state of the app and the printer, and the printer log, so
// that the setup can be made again for troubleshooting.
//
// It leaves out what is personal:
// - the content of labels (text, codes, images, PDF files, names, data);
// - the print history;
// - the serial numbers of the printer and the roll, the Bluetooth address and
//   the printer name (see printer/redact.ts);
// - the assistant (MCP) token.
// The main process then takes out the home folder, the user name and the
// computer name from every value (see support:save in main.ts).

import { api } from '../api';
import { appStore, captureTemplate } from './app';
import { activeModel, activeVariant, printer } from './printer';
import { rollStore } from './roll';
import { flushLog } from './diagnostics';
import { redactDeviceName, redactLogText, redactValues } from '../../printer/redact';
import { summarizeLabel } from '../editor/supportSummary';
import { listFonts } from '../editor/fonts';
import { BUNDLED_FONTS } from '../editor/bundledFonts';
import { currentLanguage } from '../i18n';
import type { LabelTemplate } from '../editor/template';

export const SUPPORT_FORMAT = 'ownyourniimbot-support';
export const SUPPORT_VERSION = 1;

/** The printer log as text lines, without personal data. */
export function redactedLog(): string[] {
  return printer.log.map((l) => `${new Date(l.time).toISOString()} ${l.dir.padEnd(5)} ${redactLogText(l.dir, l.text)}`);
}

async function quiet<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch {
    return undefined;
  }
}

function printerState() {
  const info = printer.info;
  const transport = printer.transport;
  const rfid = printer.rfid;
  return {
    connected: printer.connected,
    printing: printer.printing,
    connection: transport ? { kind: transport.kind, name: redactDeviceName(transport.name), packetIntervalMs: transport.packetIntervalMs } : undefined,
    writeTimeoutMs: printer.writeTimeoutMs,
    // The serial number and the Bluetooth address are left out.
    info: {
      modelId: info.modelId,
      model: info.model?.name,
      firmware: info.firmware,
      hardware: info.hardware,
      batteryLevel: info.batteryLevel,
      density: info.density,
      labelType: info.labelType,
      autoShutdown: info.autoShutdown,
    },
    status: printer.status,
    paper: printer.paper,
    paperInfoSupported: printer.paperInfoSupported,
    // The tag ID and the serial number of the roll are left out. The barcode names the product.
    rfid: rfid ? { present: rfid.present, barcode: rfid.barcode, totalLabels: rfid.totalLabels, usedLabels: rfid.usedLabels, type: rfid.type } : undefined,
  };
}

/** Builds the support bundle. The main process adds the system details and saves it. */
export async function buildSupportBundle(): Promise<Record<string, unknown>> {
  const state = appStore.get();
  const model = activeModel();
  const roll = rollStore.get();
  const [appInfo, mcp, updates, saved, remembered, fonts] = await Promise.all([
    quiet(() => api.app.info()),
    quiet(() => api.mcp.getConfig()),
    quiet(() => api.updates.getStatus()),
    quiet(() => api.store.list<LabelTemplate>('templates')),
    quiet(() => api.store.list<Record<string, unknown>>('rolls')),
    quiet(() => listFonts()),
  ]);
  const open = await quiet(async () => captureTemplate());
  // Private values that the app knows. They are blanked anywhere in the bundle, for example in an error message.
  const secrets = [printer.info.serialNumber, printer.info.bluetoothAddress, printer.rfid?.uuid, printer.rfid?.serial, roll.roll?.serial, printer.transport?.kind === 'bluetooth' ? printer.transport.name : undefined];
  const bundle = {
    format: SUPPORT_FORMAT,
    version: SUPPORT_VERSION,
    created: new Date().toISOString(),
    leftOut: 'Label content, label names, file paths, web addresses, the user and computer names, print history, serial numbers, Bluetooth addresses and the assistant token are not in this file.',
    app: {
      ...appInfo,
      language: currentLanguage(),
      userAgent: navigator.userAgent,
      languages: navigator.languages,
      utcOffsetMinutes: -new Date().getTimezoneOffset(),
      screen: { width: screen.width, height: screen.height, pixelRatio: window.devicePixelRatio, window: { width: window.innerWidth, height: window.innerHeight } },
      view: state.view,
    },
    settings: state.settings,
    model: { name: model.name, variant: activeVariant(model), definition: model },
    printer: printerState(),
    roll: roll.roll ? { ...roll.roll, serial: undefined } : undefined,
    rollSuggestion: roll.suggestion ? { widthMm: roll.suggestion.widthMm, lengthMm: roll.suggestion.lengthMm } : undefined,
    rememberedRolls: (remembered ?? []).map((r) => ({ barcode: r.barcode, widthMm: r.widthMm, lengthMm: r.lengthMm, labelType: r.labelType })),
    assistant: mcp
      ? { enabled: mcp.enabled, confirmPrint: mcp.confirmPrint, running: mcp.running, port: mcp.port, serverName: mcp.serverName, packaged: mcp.packaged, bridgeAvailable: mcp.bridgeAvailable, command: mcp.command, bridge: mcp.bridge, configFile: mcp.configFile }
      : undefined,
    updates: updates ? { mode: updates.mode, state: updates.state, checkOnLaunch: updates.checkOnLaunch, current: updates.current, version: updates.version, updatedFrom: updates.updatedFrom } : undefined,
    fonts: { bundled: BUNDLED_FONTS.map((f) => `${f.family} (${f.style})`), system: fonts ?? [] },
    labels: {
      openTabs: state.tabs.length,
      unsavedChanges: state.dirty,
      open: open ? summarizeLabel(open) : undefined,
      saved: (saved ?? []).map((t) => summarizeLabel(t)),
    },
  };
  return redactValues(bundle, secrets);
}

/** Builds the bundle and asks the main process to save it. False when the user cancels. */
export async function saveSupportBundle(): Promise<boolean> {
  return api.support.save(JSON.stringify(await supportBundleForSave()));
}

/** Builds the bundle for the main process to save. */
export async function supportBundleForSave(): Promise<Record<string, unknown>> {
  const bundle = await buildSupportBundle();
  // The main process adds the troubleshooting log, which has the printer log and the errors. Send what waits first.
  flushLog();
  return bundle;
}

/** Deletes the troubleshooting log files. The printer log on the page stays. */
export async function clearSupportLog(): Promise<void> {
  flushLog();
  await api.log.clear();
}
