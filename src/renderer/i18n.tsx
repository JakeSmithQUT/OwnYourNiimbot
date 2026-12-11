// The language of the windows. Components call t() and tn() while they
// render. The App remounts its content when the language changes, so every
// text changes at the same time.

import { Fragment, useSyncExternalStore, type ReactNode } from 'react';
import { createTranslator, type Catalog, type MessageKey, type PluralKey, type Translator, type Vars } from '../i18n/translate';
import { checkLanguage, DEFAULT_LANGUAGE, type LanguageCode } from '../i18n/languages';
import { en } from '../i18n/en';

const loaders = import.meta.glob<Catalog>('../i18n/locales/*.json', { import: 'default' });

let current: Translator = createTranslator(DEFAULT_LANGUAGE, {});
let currentCatalog: Catalog = {};
let patterns: [string, RegExp][] | undefined;
const listeners = new Set<() => void>();

/** The text for a key in the current language. */
export function t(key: MessageKey, vars?: Vars): string {
  return current.t(key, vars);
}

/** The text with the plural form for `count`, for example tn('history.labels', 3). */
export function tn(key: PluralKey, count: number, vars?: Vars): string {
  return current.tn(key, count, vars);
}

/**
 * The key of a text that the app showed, in the current language or in
 * English, or undefined for a text that is not from the catalogue (such as an
 * error message from a file). The troubleshooting log keeps the key and not
 * the text, so that values such as names and file content stay out of it.
 */
export function messageKey(text: string): string | undefined {
  const literal = (part: string) => part.replace(/[.*+?^$|()[\]{}\\]/g, '\\$&');
  // Each {value} matches any text, the rest must be the same.
  patterns ??= [...Object.entries(currentCatalog), ...Object.entries(en as Record<string, string>)].map(([key, value]) => [
    key.replace(/_(zero|one|two|few|many|other)$/, ''),
    new RegExp('^' + (value ?? '').split(/\{\w+\}/).map(literal).join('[\\s\\S]*?') + '$'),
  ]);
  return patterns.find(([, re]) => re.test(text))?.[0];
}

/** The current language code. */
export function currentLanguage(): LanguageCode {
  return current.language;
}

/** Loads a language. An unknown code loads English. */
export async function setLanguage(code: unknown): Promise<void> {
  const language = checkLanguage(code);
  let catalog: Catalog = {};
  if (language !== DEFAULT_LANGUAGE) {
    const load = loaders[`../i18n/locales/${language}.json`];
    if (load) catalog = await load().catch(() => ({}));
  }
  current = createTranslator(language, catalog);
  currentCatalog = catalog;
  patterns = undefined;
  document.documentElement.lang = language;
  for (const fn of listeners) fn();
}

/** The current language. A component that calls this renders again when the language changes. */
export function useLanguage(): LanguageCode {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => current.language,
  );
}

/**
 * A text with marked parts as React nodes. `parts` gives the look of each
 * tag, for example tr('print.summary', { b: (s) => <strong>{s}</strong> }).
 */
export function tr(key: MessageKey, parts: Record<string, (chunk: string) => ReactNode>, vars?: Vars): ReactNode {
  const text = t(key, vars);
  const out: ReactNode[] = [];
  const re = /<(\w+)>([\s\S]*?)<\/\1>/g;
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push(text.slice(last, m.index));
    // Own properties only, so that a tag such as <constructor> never finds a function on the prototype.
    const render = Object.hasOwn(parts, m[1]) ? parts[m[1]] : undefined;
    out.push(<Fragment key={i++}>{render ? render(m[2]) : m[2]}</Fragment>);
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
