import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appUserModelId, channelOf, mcpDefaultPort, mcpServerName } from '../src/main/channelRules';
import { updateMode } from '../src/main/updateRules';

const read = (file: string) => readFileSync(join(__dirname, '..', file), 'utf8');

describe('dev build next to the release', () => {
  it('reads the channel from the packaged package.json', () => {
    expect(channelOf({ oynChannel: 'dev' })).toBe('dev');
    expect(channelOf({ name: 'ownyourniimbot' })).toBe('release');
    expect(channelOf(null)).toBe('release');
    expect(channelOf({ oynChannel: 'DEV' })).toBe('release');
  });

  it('has its own taskbar identity, AI assistant port and setup name', () => {
    expect(appUserModelId('release')).toBe('io.github.jakesmithqut.ownyourniimbot');
    expect(appUserModelId('dev')).toBe('io.github.jakesmithqut.ownyourniimbot.dev');
    expect(mcpDefaultPort('dev')).not.toBe(mcpDefaultPort('release'));
    // The release tries its port and the next nine, so the dev port is outside that range.
    expect(Math.abs(mcpDefaultPort('dev') - mcpDefaultPort('release'))).toBeGreaterThanOrEqual(10);
    expect(mcpServerName('release')).toBe('ownyourniimbot');
    expect(mcpServerName('dev')).toBe('ownyourniimbot-dev');
  });

  it('never updates itself, so that the GitHub installer cannot replace it with the release', () => {
    expect(updateMode({ packaged: true, platform: 'win32', devChannel: true })).toBe('none');
    expect(updateMode({ packaged: true, platform: 'linux', appImage: '/x.AppImage', devChannel: true })).toBe('none');
    expect(updateMode({ packaged: true, platform: 'win32' })).toBe('install');
  });

  it('matches the electron-builder configs', () => {
    const release = read('electron-builder.yml');
    const dev = read('electron-builder.dev.yml');
    expect(release).toContain(`appId: ${appUserModelId('release')}`);
    expect(dev).toContain(`appId: ${appUserModelId('dev')}`);
    expect(dev).toMatch(/^extends: electron-builder\.yml$/m);
    expect(dev).toMatch(/oynChannel: dev/);
    // The release installer closes every program whose path starts with its install folder
    // (%LOCALAPPDATA%\Programs\ownyourniimbot), so the dev folder name must not start with it.
    const devFolder = /^\s+name: (\S+)$/m.exec(dev)?.[1] ?? '';
    expect(devFolder).toBeTruthy();
    expect(devFolder.toLowerCase().startsWith('ownyourniimbot')).toBe(false);
    expect(dev).toMatch(/productName: OwnYourNiimbot Dev/);
    expect(dev).toMatch(/output: release-dev/);
    // The dev build never goes to the GitHub releases, also without --publish never.
    expect(dev).toMatch(/^publish: null$/m);
  });
});
