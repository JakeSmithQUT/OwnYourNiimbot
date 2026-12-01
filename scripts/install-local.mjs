#!/usr/bin/env node
// Builds the Windows installer and installs it for the current user, then
// checks that the installed app starts. Use it to keep a development
// machine on the latest build.
//
// Usage:
//   npm run install:local            the release build, in place of the installed release; stops if it is open
//   npm run install:dev              the dev build (electron-builder.dev.yml), next to the release
//   add -- --force                   to close the app first (unsaved changes are lost)
//
// The dev build has its own name (OwnYourNiimbot Dev), install folder, data
// folder and taskbar icon, and no automatic updates, so the release from
// GitHub keeps running and updating next to it. Its version is the
// package.json version with "-dev.<date and time>".

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

if (process.platform !== 'win32') {
  console.error('This script installs the Windows build only. On macOS or Linux, run "npm run dist" and open the file in release/.');
  process.exit(1);
}

const force = process.argv.includes('--force');
const dev = process.argv.includes('--dev');
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));

function stamp() {
  const d = new Date();
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}${two(d.getHours())}${two(d.getMinutes())}`;
}

// The names follow electron-builder.yml and electron-builder.dev.yml.
const build = dev
  ? {
      productName: 'OwnYourNiimbot Dev',
      folder: 'oyn-dev',
      version: `${pkg.version}-dev.${stamp()}`,
      installer: (version) => join('release-dev', `OwnYourNiimbot-Dev-${version}-windows-x64-setup.exe`),
      builderArgs: (version) => ['--config', 'electron-builder.dev.yml', `-c.extraMetadata.version=${version}`],
    }
  : {
      productName: pkg.productName,
      folder: pkg.name,
      version: pkg.version,
      installer: (version) => join('release', `${pkg.productName}-${version}-windows-x64-setup.exe`),
      builderArgs: () => [],
    };
const { productName, version } = build;
const exeName = `${productName}.exe`;
const installDir = join(process.env.LOCALAPPDATA ?? '', 'Programs', build.folder);
const installer = build.installer(version);

function run(cmd, args) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell: true });
  if (r.status !== 0) {
    console.error(`Failed: ${cmd} ${args.join(' ')}`);
    process.exit(r.status ?? 1);
  }
}

/** True when this build is open. The other build (release or dev) has another exe name and stays open. */
function appIsRunning() {
  const out = execFileSync('tasklist', ['/FI', `IMAGENAME eq ${exeName}`, '/NH'], { encoding: 'utf8' });
  return out.toLowerCase().includes(exeName.toLowerCase());
}

if (appIsRunning()) {
  if (!force) {
    console.error(`${productName} is open. Close it and run the script again, or add --force to close it.`);
    process.exit(1);
  }
  spawnSync('taskkill', ['/IM', exeName, '/F'], { stdio: 'ignore' });
}

console.log(`Building the ${dev ? 'dev ' : ''}installer…`);
run('npm', ['run', 'build']);
rmSync(installer, { force: true });
// Arguments with spaces need quotes, because the command runs through the shell.
run('npx', ['electron-builder', '--win', 'nsis:x64', '--publish', 'never', ...build.builderArgs(version).map((a) => (a.includes(' ') ? `"${a}"` : a))]);
if (!existsSync(installer)) {
  console.error(`The installer was not found at ${installer}`);
  process.exit(1);
}

console.log(`Installing ${productName} ${version}…`);
const install = spawnSync(installer, ['/S', '/currentuser'], { stdio: 'inherit' });
if (install.status !== 0) {
  console.error(`The installer stopped with exit code ${install.status}`);
  process.exit(install.status ?? 1);
}

const installedExe = [join(installDir, exeName), join(process.env.LOCALAPPDATA ?? '', 'Programs', productName, exeName)].find(existsSync);
if (!installedExe) {
  console.error(`The installed app was not found in ${installDir}`);
  process.exit(1);
}

console.log('Checking that the installed app starts…');
const screenshot = join(tmpdir(), `${productName}-install-check.png`);
const check = spawnSync(installedExe, [], {
  env: { ...process.env, OYN_SMOKE_TEST: screenshot },
  encoding: 'utf8',
  timeout: 60000,
});
const result = (check.stdout ?? '').split('\n').find((l) => l.startsWith('{"rendered"'));
if (check.status !== 0) {
  console.error(`The installed app did not start correctly. ${result ?? check.stderr ?? ''}`);
  process.exit(1);
}
console.log(`Installed ${productName} ${version} to ${installedExe}`);
