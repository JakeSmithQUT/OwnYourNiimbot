import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_PORT, isValidToken, loadMcpConfig, readMcpConfig, writeMcpConfig, type McpConfig } from '../src/main/mcp/configFile';

const TOKEN = 'a'.repeat(43);
let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'oyn-mcp-'));
  file = join(dir, 'mcp.json');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const saved: McpConfig = { enabled: true, token: TOKEN, port: 47822, confirmPrint: false };

describe('AI assistant settings file', () => {
  it('keeps access, print approval, token and port from one start to the next', async () => {
    await writeMcpConfig(file, saved);
    expect(await loadMcpConfig(file)).toEqual(saved);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(saved);
  });

  it('keeps the port in use apart from the port setting', async () => {
    const withActive: McpConfig = { ...saved, activePort: 47823 };
    await writeMcpConfig(file, withActive);
    const config = await loadMcpConfig(file);
    expect(config.port).toBe(47822);
    expect(config.activePort).toBe(47823);
  });

  it('starts with access off and a new token when there is no file', async () => {
    const config = await loadMcpConfig(file);
    expect(config.enabled).toBe(false);
    expect(config.confirmPrint).toBe(true);
    expect(config.port).toBe(DEFAULT_PORT);
    expect(isValidToken(config.token)).toBe(true);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(config);
  });

  // An update closes the app, and a virus scanner or the MCP bridge can hold
  // the file. Earlier versions then wrote new settings: access off and a new token.
  it('never replaces a file that it cannot read or parse', async () => {
    for (const content of ['', '{"enabled": true, "tok', 'null', '[1]']) {
      writeFileSync(file, content);
      const config = await loadMcpConfig(file);
      expect(config.enabled).toBe(false);
      expect(readFileSync(file, 'utf8')).toBe(content);
    }
  });

  it('never replaces a file when the read fails, and tries again while the file is busy', async () => {
    await writeMcpConfig(file, saved);
    let calls = 0;
    const busy = async (p: string) => {
      calls++;
      if (calls < 3) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
      return readFileSync(p, 'utf8');
    };
    expect(await loadMcpConfig(file, busy)).toEqual(saved);
    expect(calls).toBe(3);

    const denied = async () => {
      throw Object.assign(new Error('denied'), { code: 'EACCES' });
    };
    const result = await readMcpConfig(file, denied);
    expect(result.state).toBe('unreadable');
    await loadMcpConfig(file, denied);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(saved);
  });

  it('gives a token that is not valid a new one, and keeps the other settings', async () => {
    writeFileSync(file, JSON.stringify({ enabled: true, token: 'short', port: 47830, confirmPrint: false }));
    const config = await loadMcpConfig(file);
    expect(config).toMatchObject({ enabled: true, port: 47830, confirmPrint: false });
    expect(isValidToken(config.token)).toBe(true);
    expect(JSON.parse(readFileSync(file, 'utf8')).token).toBe(config.token);
  });

  it('keeps a token that the user wrote in the file', async () => {
    const own = { enabled: true, token: 'my.own token with 32 characters!!', port: DEFAULT_PORT, confirmPrint: true };
    writeFileSync(file, JSON.stringify(own));
    expect(await loadMcpConfig(file)).toEqual(own);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(own);
  });

  it('writes through a temporary file and leaves only mcp.json', async () => {
    await writeMcpConfig(file, saved);
    await writeMcpConfig(file, { ...saved, enabled: false });
    expect(readdirSync(dir)).toEqual(['mcp.json']);
    expect(JSON.parse(readFileSync(file, 'utf8')).enabled).toBe(false);
  });

  it('accepts only tokens of the app format', () => {
    expect(isValidToken(TOKEN)).toBe(true);
    expect(isValidToken('a'.repeat(31))).toBe(false);
    expect(isValidToken(`${'a'.repeat(40)}"`)).toBe(false);
    expect(isValidToken(`${'a'.repeat(40)}\n`)).toBe(false);
    expect(isValidToken(42)).toBe(false);
  });
});

describe('updates keep the user data', () => {
  it('does not delete the app data folder when the app is uninstalled or updated', () => {
    const builder = readFileSync(join(__dirname, '../electron-builder.yml'), 'utf8');
    expect(builder).not.toMatch(/deleteAppDataOnUninstall:\s*true/);
    const installer = readFileSync(join(__dirname, '../build/installer.nsh'), 'utf8');
    expect(installer).not.toMatch(/\$APPDATA|RMDir|Delete\s/i);
  });
});
