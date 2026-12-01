// Keyboard shortcut rules of the design view. No editor or Fabric import, so
// that the tests can use this file.

type KeyInfo = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

/** True on macOS, where Cmd is the shortcut key and Option moves by word. */
export function isMacPlatform(platform = typeof navigator === 'undefined' ? '' : navigator.platform): boolean {
  return /Mac|iPhone|iPad/i.test(platform);
}

/**
 * The letter or digit of a shortcut, in lower case. Keyboards with other
 * layouts (Cyrillic, or the 0 key of a French keyboard) give another
 * character in `key`, so the physical key in `code` is used for them.
 */
export function shortcutKey(e: Pick<KeyboardEvent, 'key' | 'code'>): string {
  if (/^[a-z0-9]$/i.test(e.key)) return e.key.toLowerCase();
  const letter = /^Key([A-Z])$/.exec(e.code);
  if (letter) return letter[1].toLowerCase();
  const digit = /^(?:Digit|Numpad)([0-9])$/.exec(e.code);
  if (digit) return digit[1];
  return e.key.toLowerCase();
}

/** Ctrl or Cmd, without Alt. Ctrl+Alt is AltGr on Windows, which types characters. */
function withShortcutKey(e: KeyInfo): boolean {
  return (e.ctrlKey || e.metaKey) && !e.altKey;
}

/** Ctrl+0 or Cmd+0: fit the label to the visible part of the design view. */
export function isFitLabelKey(e: KeyInfo): boolean {
  return withShortcutKey(e) && !e.shiftKey && shortcutKey(e) === '0';
}

export type TextEditAction = 'bold' | 'italic' | 'underline' | 'undo' | 'redo';

/**
 * The app's shortcuts while a text element is being edited. Every other key
 * goes to the text box: arrows, Home and End, Ctrl+A, copy, cut, paste and
 * the delete keys.
 */
export function textEditAction(e: KeyInfo): TextEditAction | undefined {
  if (!withShortcutKey(e)) return undefined;
  const key = shortcutKey(e);
  if (key === 'z') return e.shiftKey ? 'redo' : 'undo';
  if (e.shiftKey) return undefined;
  if (key === 'y') return 'redo';
  if (key === 'b') return 'bold';
  if (key === 'i') return 'italic';
  if (key === 'u') return 'underline';
  return undefined;
}

/** True for a field that takes typed text: an input, a text area, a list or editable content. */
export function isTextEntry(el: Element | null | undefined): boolean {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el as HTMLElement).isContentEditable === true;
}
