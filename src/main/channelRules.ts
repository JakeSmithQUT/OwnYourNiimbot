// The two builds of the app. The release comes from GitHub and updates
// itself. The dev build (electron-builder.dev.yml, `npm run install:dev`)
// installs next to it with its own name, install folder, data folder,
// taskbar identity and AI assistant settings, and it never updates itself.
// No Electron import, so that the tests and the window can use this file.

export type Channel = 'release' | 'dev';

const APP_ID = 'io.github.jakesmithqut.ownyourniimbot';

/** The channel in the packaged package.json. Anything other than "dev" is the release. */
export function channelOf(packageJson: unknown): Channel {
  return packageJson && typeof packageJson === 'object' && (packageJson as { oynChannel?: unknown }).oynChannel === 'dev' ? 'dev' : 'release';
}

/** The Windows taskbar and notification ID. It must be the appId of the electron-builder config of the channel. */
export function appUserModelId(channel: Channel): string {
  return channel === 'dev' ? `${APP_ID}.dev` : APP_ID;
}

/** First port of the local AI assistant server. The dev build starts higher, so that both builds can run at once with fixed ports. */
export function mcpDefaultPort(channel: Channel): number {
  return channel === 'dev' ? 47841 : 47821;
}

/** The server name in the setup commands for AI assistants, so that both builds can be set up side by side. */
export function mcpServerName(channel: Channel): string {
  return channel === 'dev' ? 'ownyourniimbot-dev' : 'ownyourniimbot';
}
