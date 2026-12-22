import { describe, expect, it } from 'vitest';
import { registerTools, type ToolBridge } from '../src/main/mcp/tools';

type Handler = (args: unknown) => Promise<{ isError?: boolean; content: { type: string; text?: string }[] }>;

function toolsWith(bridge: Partial<ToolBridge>) {
  const handlers = new Map<string, Handler>();
  const server = { registerTool: (name: string, _info: unknown, fn: Handler) => handlers.set(name, fn) };
  registerTools(server as never, bridge as ToolBridge);
  return handlers;
}

describe('save_support_bundle tool', () => {
  it('builds the bundle in the window, saves it and returns only the path', async () => {
    const calls: string[] = [];
    let saved: unknown;
    const tools = toolsWith({
      call: async (tool) => {
        calls.push(tool);
        return { data: { format: 'ownyourniimbot-support', settings: { secret: 'not returned' } } };
      },
      saveSupportBundle: async (bundle) => {
        saved = bundle;
        return { path: 'C:\\Users\\someone\\Downloads\\OwnYourNiimbot support.json', bytes: 5000 };
      },
    });
    const result = await tools.get('save_support_bundle')!({});
    expect(calls).toEqual(['support_bundle']);
    expect(saved).toEqual({ format: 'ownyourniimbot-support', settings: { secret: 'not returned' } });
    expect(result.isError).toBeFalsy();
    const text = result.content.map((c) => c.text ?? '').join('\n');
    expect(text).toContain('Downloads');
    expect(text).toContain('"size_kb": 5');
    expect(text).not.toContain('not returned');
  });

  it('reports an error when the file cannot be saved', async () => {
    const tools = toolsWith({
      call: async () => ({ data: {} }),
      saveSupportBundle: async () => {
        throw new Error('Disk full');
      },
    });
    const result = await tools.get('save_support_bundle')!({});
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe('Disk full');
  });
});
