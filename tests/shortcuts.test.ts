import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isFitLabelKey, isMacPlatform, isTextEntry, shortcutKey, textEditAction } from '../src/renderer/editor/shortcuts';
// The shapes of the app icon. scripts/make-icon.mjs draws build/icon.png from them.
import { iconSvg } from '../scripts/icon-art.mjs';

const key = (k: string, mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>> = {}, code?: string) => ({
  key: k,
  code: code ?? (/^[a-z]$/i.test(k) ? `Key${k.toUpperCase()}` : /^[0-9]$/.test(k) ? `Digit${k}` : k),
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe('shortcut keys', () => {
  it('finds the letter on keyboards with other layouts', () => {
    expect(shortcutKey(key('b'))).toBe('b');
    expect(shortcutKey(key('B'))).toBe('b');
    // Russian layout: the B key types и, the Z key types я.
    expect(shortcutKey({ key: 'и', code: 'KeyB' })).toBe('b');
    expect(shortcutKey({ key: 'я', code: 'KeyZ' })).toBe('z');
    // French layout: the 0 key types à without Shift.
    expect(shortcutKey({ key: 'à', code: 'Digit0' })).toBe('0');
    expect(shortcutKey({ key: '0', code: 'Numpad0' })).toBe('0');
    // AZERTY: the key with the letter Z is where QWERTY has W. The letter counts, not the place.
    expect(shortcutKey({ key: 'z', code: 'KeyW' })).toBe('z');
    expect(shortcutKey({ key: 'ArrowLeft', code: 'ArrowLeft' })).toBe('arrowleft');
  });

  it('fits the label with Ctrl+0 or Cmd+0 only', () => {
    expect(isFitLabelKey(key('0', { ctrlKey: true }))).toBe(true);
    expect(isFitLabelKey(key('0', { metaKey: true }))).toBe(true);
    expect(isFitLabelKey({ ...key('à', { ctrlKey: true }), code: 'Digit0' })).toBe(true);
    expect(isFitLabelKey(key('0'))).toBe(false);
    expect(isFitLabelKey(key('0', { ctrlKey: true, shiftKey: true }))).toBe(false);
    // Ctrl+Alt is AltGr on Windows, which types a character.
    expect(isFitLabelKey(key('0', { ctrlKey: true, altKey: true }))).toBe(false);
    expect(isFitLabelKey(key('9', { ctrlKey: true }))).toBe(false);
  });

  it('gives the text box every key except bold, italic, underline, undo and redo', () => {
    expect(textEditAction(key('b', { ctrlKey: true }))).toBe('bold');
    expect(textEditAction(key('i', { metaKey: true }))).toBe('italic');
    expect(textEditAction(key('u', { ctrlKey: true }))).toBe('underline');
    expect(textEditAction(key('z', { ctrlKey: true }))).toBe('undo');
    expect(textEditAction(key('z', { metaKey: true, shiftKey: true }))).toBe('redo');
    expect(textEditAction(key('y', { ctrlKey: true }))).toBe('redo');
    expect(textEditAction({ key: 'и', code: 'KeyB', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false })).toBe('bold');
    for (const k of ['a', 'c', 'x', 'v', '0', 'd', 's']) expect(textEditAction(key(k, { ctrlKey: true }))).toBeUndefined();
    for (const k of ['ArrowLeft', 'Home', 'End', 'Backspace', 'Delete']) expect(textEditAction(key(k, { ctrlKey: true }))).toBeUndefined();
    expect(textEditAction(key('b'))).toBeUndefined();
    expect(textEditAction(key('b', { ctrlKey: true, shiftKey: true }))).toBeUndefined();
    expect(textEditAction(key('b', { ctrlKey: true, altKey: true }))).toBeUndefined();
  });

  it('knows the text fields', () => {
    const el = (tagName: string, isContentEditable = false) => ({ tagName, isContentEditable }) as unknown as Element;
    expect(isTextEntry(el('INPUT'))).toBe(true);
    expect(isTextEntry(el('TEXTAREA'))).toBe(true);
    expect(isTextEntry(el('SELECT'))).toBe(true);
    expect(isTextEntry(el('DIV', true))).toBe(true);
    expect(isTextEntry(el('BUTTON'))).toBe(false);
    expect(isTextEntry(null)).toBe(false);
  });

  it('knows macOS', () => {
    expect(isMacPlatform('MacIntel')).toBe(true);
    expect(isMacPlatform('Win32')).toBe(false);
    expect(isMacPlatform('Linux x86_64')).toBe(false);
  });
});

describe('side bar logo', () => {
  it('is the artwork of the app icon', () => {
    // Run "npm run icon" after a change to scripts/icon-art.mjs. It writes both files.
    const svg = readFileSync(join(__dirname, '../src/renderer/logo.svg'), 'utf8');
    expect(svg).toBe(iconSvg());
    expect(svg).toContain('#2563eb');
    expect(svg).not.toMatch(/<script|href=|on\w+=/i);
  });

  it('has a warm-coloured copy for the dev build', () => {
    const svg = readFileSync(join(__dirname, '../src/renderer/logo-dev.svg'), 'utf8');
    expect(svg).toBe(iconSvg('oyn-logo', 'dev'));
    expect(svg).not.toBe(iconSvg());
  });
});
