import { afterEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:net';
import { startMcp, stopMcp } from '../src/main/mcp/server';
import type { ToolBridge } from '../src/main/mcp/tools';
import type { McpConfig } from '../src/main/mcp/configFile';

const bridge = {} as ToolBridge;
const blockers: Server[] = [];

/** A port that is free now, with the next one free too. */
async function freePort(): Promise<number> {
  for (;;) {
    const port = await new Promise<number>((resolve) => {
      const s = createServer().listen(0, '127.0.0.1', () => {
        const { port } = s.address() as { port: number };
        s.close(() => resolve(port));
      });
    });
    if (port < 65000) return port;
  }
}

function block(port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(port, '127.0.0.1', () => {
      blockers.push(s);
      resolve(s);
    });
  });
}

afterEach(async () => {
  await stopMcp();
  await Promise.all(blockers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

describe('MCP server port', () => {
  it('waits for the set port when it is busy for a moment, as during an update', async () => {
    const port = await freePort();
    const config: McpConfig = { enabled: true, token: 'a'.repeat(43), port, confirmPrint: true };
    const blocker = await block(port);
    setTimeout(() => blocker.close(), 1200);
    expect(await startMcp(config, bridge, 'test')).toBe(port);
    expect(config.port).toBe(port);
  });

  it('uses the next port when the set port stays busy, and does not change the setting', async () => {
    const port = await freePort();
    const config: McpConfig = { enabled: true, token: 'a'.repeat(43), port, confirmPrint: true };
    await block(port);
    expect(await startMcp(config, bridge, 'test')).toBe(port + 1);
    expect(config.port).toBe(port);
  }, 15000);
});
