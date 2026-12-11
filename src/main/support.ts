// The main process part of the support bundle: the details of the system, and
// the last check that takes the home folder, the user name and the computer
// name out of every value. The window builds the rest (see
// renderer/state/support.ts).

import { app, screen } from 'electron';
import { arch, cpus, freemem, homedir, hostname, release, totalmem, type, userInfo, version } from 'node:os';
import type { PrivateNames as SystemNames } from '../common/privacy';

/** The names to take out on this computer. */
export function systemNames(): SystemNames {
  let user: string | undefined;
  try {
    user = userInfo().username;
  } catch {
    user = undefined;
  }
  return { home: homedir(), user, host: hostname() };
}

/** Details of the system that can explain a problem. */
export function systemDetails(): Record<string, unknown> {
  const cpu = cpus();
  return {
    os: { type: type(), release: release(), version: version(), arch: arch() },
    memoryMb: { total: Math.round(totalmem() / 1048576), free: Math.round(freemem() / 1048576) },
    cpu: { count: cpu.length, model: cpu[0]?.model },
    locale: { app: app.getLocale(), system: app.getSystemLocale(), preferred: app.getPreferredSystemLanguages() },
    packaged: app.isPackaged,
    versions: { node: process.versions.node, v8: process.versions.v8, electron: process.versions.electron, chrome: process.versions.chrome },
    displays: screen.getAllDisplays().map((d) => ({ size: d.size, scaleFactor: d.scaleFactor, rotation: d.rotation, internal: d.internal })),
    gpu: app.getGPUFeatureStatus(),
  };
}
