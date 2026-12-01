import { describe, expect, it } from 'vitest';
import { cleanTextStyles, validateTemplate } from '../src/renderer/editor/validate';
import { substituteStyled } from '../src/renderer/editor/placeholders';

const label = (objects: unknown[]) => ({ name: 'Test', widthMm: 50, heightMm: 30, labelType: 1, canvas: { version: '7', objects } });
const BOLD = { fontWeight: 'bold' };

describe('character styles in label files', () => {
  it('keeps bold, italic, underline and strikethrough of single characters', () => {
    const text = { type: 'Textbox', text: 'Hello world', styles: [{ start: 0, end: 5, style: { fontWeight: 'bold', fontStyle: 'italic', underline: true, linethrough: false } }] };
    const t = validateTemplate(label([text]));
    expect((t.canvas.objects?.[0] as { styles: unknown }).styles).toEqual(text.styles);
  });

  it('drops colours, fonts, patterns and other style values', () => {
    const styles = cleanTextStyles(
      [
        { start: 0, end: 2, style: { fill: { type: 'pattern', source: 'file:///etc/passwd' }, fontFamily: 'X', fontSize: 400, fontWeight: 'bold' } },
        { start: 2, end: 3, style: { textBackgroundColor: 'red', deltaY: 5 } },
        { start: 3, end: 4, style: { fontWeight: 950, fontStyle: 'oblique', underline: 'yes' } },
      ],
      10,
    );
    expect(styles).toEqual([{ start: 0, end: 2, style: { fontWeight: 'bold' } }]);
  });

  it('drops ranges outside the text, out of order or overlapping, and the old object form', () => {
    expect(
      cleanTextStyles(
        [
          { start: 4, end: 6, style: BOLD },
          { start: 2, end: 3, style: BOLD },
          { start: 5, end: 8, style: BOLD },
          { start: 8, end: 50, style: BOLD },
          { start: 7, end: 7, style: BOLD },
          { start: 1.5, end: 9, style: BOLD },
          { start: 9, end: 10, style: BOLD },
        ],
        10,
      ),
    ).toEqual([
      { start: 4, end: 6, style: BOLD },
      { start: 9, end: 10, style: BOLD },
    ]);
    expect(cleanTextStyles({ 0: { 0: BOLD } }, 10)).toBeUndefined();
    const t = validateTemplate(label([{ type: 'Rect', width: 10, height: 10, styles: [{ start: 0, end: 1, style: BOLD }] }]));
    expect(t.canvas.objects?.[0]).not.toHaveProperty('styles');
  });
});

describe('placeholders in styled text', () => {
  it('moves the styles with the text and gives a value the style of its placeholder', () => {
    // "Name: {{name}}!" with "Name:" bold and the placeholder underlined.
    const U = { underline: true };
    const r = substituteStyled<Record<string, unknown>>(
      'Name: {{name}}!',
      [
        { start: 0, end: 5, style: BOLD },
        { start: 6, end: 14, style: U },
      ],
      { index: 0, row: { name: 'Jo Bloggs' } },
    );
    expect(r.text).toBe('Name: Jo Bloggs!');
    expect(r.styles).toEqual([
      { start: 0, end: 5, style: BOLD },
      { start: 6, end: 15, style: U },
    ]);
  });

  it('counts characters without line breaks, as Fabric does', () => {
    const r = substituteStyled('{{a}}\nB', [{ start: 5, end: 6, style: BOLD }], { index: 0, row: { a: 'xy' } });
    expect(r.text).toBe('xy\nB');
    expect(r.styles).toEqual([{ start: 2, end: 3, style: BOLD }]);
  });

  it('works with several placeholders and a value with a line break', () => {
    const r = substituteStyled('{{a}} {{b}}', [{ start: 6, end: 11, style: BOLD }], { index: 0, row: { a: 'one', b: 'two\nlines' } });
    expect(r.text).toBe('one two\nlines');
    expect(r.styles).toEqual([{ start: 4, end: 12, style: BOLD }]);
  });
});
