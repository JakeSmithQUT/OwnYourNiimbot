// The versions of the app and their release notes, newest first. Each note is
// a text in src/i18n/en/changelog.ts. Add the version and its notes before a
// release: a test checks that the version in package.json has notes.

import type { MessageKey } from './en';

export interface Release {
  version: string;
  /** Date of the release, YYYY-MM-DD. */
  date: string;
  notes: MessageKey[];
}

export const RELEASES: Release[] = [
  { version: '1.15.7', date: '2026-12-30', notes: ['changelog.1.15.7.m3Rows'] },
  { version: '1.15.6', date: '2026-12-29', notes: ['changelog.1.15.6.hono'] },
  { version: '1.15.5', date: '2026-12-23', notes: ['changelog.1.15.5.festive', 'changelog.1.15.5.christmas', 'changelog.1.15.5.chineseNewYear', 'changelog.1.15.5.assistant'] },
  { version: '1.15.4', date: '2026-12-22', notes: ['changelog.1.15.4.b21Pro', 'changelog.1.15.4.printStart', 'changelog.1.15.4.rfidLog', 'changelog.1.15.4.assistantBundle'] },
  { version: '1.15.3', date: '2026-12-21', notes: ['changelog.1.15.3.assistantPort', 'changelog.1.15.3.settings', 'changelog.1.15.3.rollSize', 'changelog.1.15.3.electron'] },
  { version: '1.15.2', date: '2026-12-14', notes: ['changelog.1.15.2.templates', 'changelog.1.15.2.electron'] },
  { version: '1.15.1', date: '2026-12-11', notes: ['changelog.1.15.1.b21s'] },
  { version: '1.15.0', date: '2026-12-11', notes: ['changelog.1.15.0.noPrint', 'changelog.1.15.0.turned', 'changelog.1.15.0.rolls', 'changelog.1.15.0.support', 'changelog.1.15.0.log'] },
  { version: '1.14.5', date: '2026-12-07', notes: ['changelog.1.14.5.templates', 'changelog.1.14.5.electron'] },
  { version: '1.14.4', date: '2026-12-06', notes: ['changelog.1.14.4.bluetoothRetry'] },
  { version: '1.14.3', date: '2026-12-05', notes: ['changelog.1.14.3.bluetoothPageEnd'] },
  { version: '1.14.2', date: '2026-12-04', notes: ['changelog.1.14.2.timeZones'] },
  { version: '1.14.1', date: '2026-12-03', notes: ['changelog.1.14.1.dateFormats', 'changelog.1.14.1.updateOnPrint', 'changelog.1.14.1.fitLarge'] },
  { version: '1.14.0', date: '2026-12-03', notes: ['changelog.1.14.0.pdf', 'changelog.1.14.0.pdfQuality', 'changelog.1.14.0.crop', 'changelog.1.14.0.replacePdf', 'changelog.1.14.0.assistant', 'changelog.1.14.0.handles', 'changelog.1.14.0.zoom'] },
  { version: '1.13.1', date: '2026-12-03', notes: ['changelog.1.13.1.assistantElements', 'changelog.1.13.1.assistantText'] },
  {
    version: '1.13.0',
    date: '2026-12-01',
    notes: [
      'changelog.1.13.0.tabs',
      'changelog.1.13.0.tabMenu',
      'changelog.1.13.0.saveAll',
      'changelog.1.13.0.print',
      'changelog.1.13.0.restore',
      'changelog.1.13.0.copyName',
      'changelog.1.13.0.newName',
      'changelog.1.13.0.rename',
      'changelog.1.13.0.fitStart',
      'changelog.1.13.0.previews',
    ],
  },
  { version: '1.12.0', date: '2026-12-01', notes: ['changelog.1.12.0.transfer', 'changelog.1.12.0.fit', 'changelog.1.12.0.textKeys', 'changelog.1.12.0.assistant', 'changelog.1.12.0.logo'] },
  { version: '1.11.1', date: '2026-11-30', notes: ['changelog.1.11.1.templates'] },
  { version: '1.11.0', date: '2026-11-28', notes: ['changelog.1.11.0.replaceImage', 'changelog.1.11.0.newLabel', 'changelog.1.11.0.sideBar', 'changelog.1.11.0.cover'] },
  { version: '1.10.1', date: '2026-11-23', notes: ['changelog.1.10.1.templates'] },
  { version: '1.10.0', date: '2026-11-22', notes: ['changelog.1.10.0.whatsnew', 'changelog.1.10.0.settings', 'changelog.1.10.0.round'] },
  { version: '1.9.2', date: '2026-11-22', notes: ['changelog.1.9.2.round', 'changelog.1.9.2.sizes'] },
  { version: '1.9.1', date: '2026-11-22', notes: ['changelog.1.9.1.layout', 'changelog.1.9.1.codes', 'changelog.1.9.1.codabar'] },
  { version: '1.9.0', date: '2026-11-21', notes: ['changelog.1.9.0.animals', 'changelog.1.9.0.japanese'] },
  { version: '1.8.1', date: '2026-11-21', notes: ['changelog.1.8.1.language'] },
  { version: '1.8.0', date: '2026-11-21', notes: ['changelog.1.8.0.vietnamese', 'changelog.1.8.0.name'] },
  { version: '1.7.0', date: '2026-11-21', notes: ['changelog.1.7.0.languages'] },
  { version: '1.6.1', date: '2026-11-20', notes: ['changelog.1.6.1.printer'] },
  { version: '1.6.0', date: '2026-11-20', notes: ['changelog.1.6.0.progress'] },
  { version: '1.5.3', date: '2026-11-20', notes: ['changelog.1.5.3.rename'] },
  { version: '1.5.2', date: '2026-11-20', notes: ['changelog.1.5.2.windows'] },
  { version: '1.5.0', date: '2026-11-20', notes: ['changelog.1.5.0.update'] },
  { version: '1.4.0', date: '2026-11-20', notes: ['changelog.1.4.0.area', 'changelog.1.4.0.assistants'] },
  { version: '1.3.1', date: '2026-11-20', notes: ['changelog.1.3.1.files'] },
  { version: '1.3.0', date: '2026-11-20', notes: ['changelog.1.3.0.templates', 'changelog.1.3.0.symbols', 'changelog.1.3.0.updates'] },
  { version: '1.2.0', date: '2026-11-20', notes: ['changelog.1.2.0.decorative', 'changelog.1.2.0.fonts', 'changelog.1.2.0.assistants', 'changelog.1.2.0.replace'] },
  { version: '1.1.0', date: '2026-11-20', notes: ['changelog.1.1.0.templates', 'changelog.1.1.0.rolls'] },
  { version: '1.0.0', date: '2026-11-20', notes: ['changelog.1.0.0.first'] },
];

/** Compares two versions such as 1.9.2 and 1.10.0, part by part. Negative when a is older. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/**
 * The releases to show for the version that is running: the ones that are new
 * since `from` (the version before an update), or else the running version,
 * and the earlier ones.
 */
export function releasesFor(current: string, from?: string): { recent: Release[]; earlier: Release[] } {
  // A development build has no version number, so it shows every release.
  const known = /^\d+(\.\d+)*$/.test(current) ? RELEASES.filter((r) => compareVersions(r.version, current) <= 0) : RELEASES;
  const recent = from ? known.filter((r) => compareVersions(r.version, from) > 0) : known.slice(0, 1);
  const shown = recent.length ? recent : known.slice(0, 1);
  return { recent: shown, earlier: known.filter((r) => !shown.includes(r)) };
}
