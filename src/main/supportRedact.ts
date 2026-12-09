// Takes the home folder, the user name and the computer name out of a support
// bundle. It has no Electron imports, so that the tests can load it.

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface SystemNames {
  home?: string;
  user?: string;
  host?: string;
}

/**
 * Replaces the home folder, the user name and the computer name in all text of
 * a value, keys included. The home folder is matched with either kind of slash.
 * Names shorter than 3 characters are not replaced, so that they cannot blank
 * common words.
 */
export function redactSystemNames<T>(value: T, names: SystemNames): T {
  const trimmed = names.home?.replace(/[\\/]+$/, '');
  const home = trimmed && trimmed.length >= 3 ? trimmed : undefined;
  // Each slash of the home folder matches \, / or \\ (as in JSON text or a file URL).
  const homeRe = home ? new RegExp(home.split(/[\\/]+/).map(escape).join('[\\\\/]+'), 'gi') : undefined;
  const other = [names.user, names.host].filter((n): n is string => Boolean(n) && n!.length >= 3);
  const nameRe = other.length ? new RegExp(`(?<![A-Za-z0-9])(?:${other.map(escape).join('|')})(?![A-Za-z0-9])`, 'gi') : undefined;
  if (!homeRe && !nameRe) return value;
  const replace = (s: string) => {
    let out = homeRe ? s.replace(homeRe, '<home>') : s;
    if (nameRe) out = out.replace(nameRe, '<name>');
    return out;
  };
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return replace(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [replace(k), walk(x)]));
    return v;
  };
  return walk(value) as T;
}
