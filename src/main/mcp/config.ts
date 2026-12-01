import { app } from 'electron';
import { join } from 'node:path';
import { loadMcpConfig, writeMcpConfig, type McpConfig } from './configFile';
import { channel } from '../channel';
import { mcpDefaultPort } from '../channelRules';

export { DEFAULT_PORT, isValidToken, newToken, type McpConfig } from './configFile';

/** The settings file in the user data folder. The bridge setup in AI assistants points at this path. */
export function configPath(): string {
  return join(app.getPath('userData'), 'mcp.json');
}

export function loadConfig(): Promise<McpConfig> {
  return loadMcpConfig(configPath(), undefined, mcpDefaultPort(channel()));
}

export function saveConfig(config: McpConfig): Promise<void> {
  return writeMcpConfig(configPath(), config);
}
