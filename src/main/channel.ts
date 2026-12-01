import { app } from 'electron';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { channelOf, type Channel } from './channelRules';

let cached: Channel | undefined;

/** The build channel, from the package.json that electron-builder packed into the app. */
export function channel(): Channel {
  if (cached) return cached;
  try {
    cached = channelOf(JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8')));
  } catch {
    cached = 'release';
  }
  return cached;
}
