import { describe, expect, it } from 'vitest';
import { calendarCells, DATE_FORMATS, formatDate, hasTimeTokens, isValidTimeZone, substitute, systemTimeZone, timeZoneOptions } from '../src/renderer/editor/placeholders';
import { validateTemplate } from '../src/renderer/editor/validate';

const label = (objects: unknown[]) => ({ name: 'Test', widthMm: 50, heightMm: 30, labelType: 1, canvas: { version: '7', objects } });

describe('date format tokens', () => {
  // 15 March 2026, 09:05:07 local time, a Sunday.
  const d = new Date(2026, 2, 15, 9, 5, 7);

  it('formats the existing tokens', () => {
    expect(formatDate(d, 'DD/MM/YYYY')).toBe('15/03/2026');
    expect(formatDate(d, 'D MMM YYYY')).toBe('15 Mar 2026');
    expect(formatDate(d, 'YYYY-MM-DD HH:mm:ss')).toBe('2026-03-15 09:05:07');
    expect(formatDate(d, 'hh:mm A')).toBe('09:05 AM');
    expect(formatDate(d, 'YY')).toBe('26');
    expect(formatDate(new Date(2026, 2, 15, 15, 5), 'h:mm A')).toBe('3:05 PM');
  });

  it('adds full month and weekday names', () => {
    expect(formatDate(d, 'D MMMM YYYY')).toBe('15 March 2026');
    expect(formatDate(d, 'dddd')).toBe('Sunday');
    expect(formatDate(d, 'ddd D MMMM YYYY')).toBe('Sun 15 March 2026');
    expect(formatDate(new Date(2026, 11, 25, 18, 30), 'dddd, D MMMM YYYY HH:mm')).toBe('Friday, 25 December 2026 18:30');
  });

  it('leaves letters that are not tokens as written', () => {
    expect(formatDate(d, 'YYYY-MM-DDTHH:mm')).toBe('2026-03-15T09:05');
  });

  it('lists internationally recognised formats, DD/MM/YYYY first', () => {
    expect(DATE_FORMATS[0]).toBe('DD/MM/YYYY');
    for (const f of ['MM/DD/YYYY', 'YYYY-MM-DD', 'DD-MM-YYYY', 'DD.MM.YYYY', 'D MMMM YYYY', 'MMMM D, YYYY', 'HH:mm:ss']) expect(DATE_FORMATS).toContain(f);
  });

  it('still substitutes date placeholders in batch data', () => {
    expect(substitute('{{date}} {{time}} {{date:YYYY}}', { index: 0, now: d })).toBe('15/03/2026 09:05 2026');
  });
});

describe('date formats in other time zones', () => {
  // 15 March 2026, 12:00 UTC.
  const utc = new Date(Date.UTC(2026, 2, 15, 12, 0, 0));

  it('formats the same moment in different zones', () => {
    expect(formatDate(utc, 'DD/MM/YYYY HH:mm', 'UTC')).toBe('15/03/2026 12:00');
    // Sydney is GMT+11 in March 2026 (daylight saving until 5 April 2026).
    expect(formatDate(utc, 'DD/MM/YYYY HH:mm', 'Australia/Sydney')).toBe('15/03/2026 23:00');
    // New York is GMT-4 in March 2026 (daylight saving from 8 March 2026).
    expect(formatDate(utc, 'DD/MM/YYYY HH:mm', 'America/New_York')).toBe('15/03/2026 08:00');
  });

  it('can change the date across zones and gets the weekday in that zone', () => {
    const late = new Date(Date.UTC(2026, 2, 15, 23, 30));
    expect(formatDate(late, 'DD/MM/YYYY dddd', 'UTC')).toBe('15/03/2026 Sunday');
    expect(formatDate(late, 'DD/MM/YYYY dddd', 'Australia/Sydney')).toBe('16/03/2026 Monday');
  });

  it('validates zone names and lists zones with GMT offsets, UTC first', () => {
    expect(isValidTimeZone('Australia/Sydney')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('Not/AZone')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
    expect(systemTimeZone()).toBeTruthy();

    const zones = timeZoneOptions(new Date(Date.UTC(2026, 2, 15, 12, 0)));
    expect(zones.length).toBeGreaterThan(100);
    expect(zones[0].zone).toBe('UTC');
    expect(zones.find((z) => z.zone === 'Australia/Sydney')?.offset).toBe('GMT+11:00');
    expect(zones.find((z) => z.zone === 'Asia/Calcutta')?.offset).toBe('GMT+05:30');
    expect(zones.find((z) => z.zone === 'America/New_York')?.offset).toBe('GMT-04:00');
  });
});

describe('calendar helpers', () => {
  it('detects time tokens in a format', () => {
    expect(hasTimeTokens('DD/MM/YYYY')).toBe(false);
    expect(hasTimeTokens('D MMMM YYYY')).toBe(false);
    expect(hasTimeTokens('DD/MM/YYYY HH:mm')).toBe(true);
    expect(hasTimeTokens('YYYY-MM-DD HH:mm:ss')).toBe(true);
    expect(hasTimeTokens('hh:mm A')).toBe(true);
    // The T is literal, the HH:mm are tokens.
    expect(hasTimeTokens('YYYY-MM-DDTHH:mm')).toBe(true);
  });

  it('builds a Monday-first month grid', () => {
    // March 2026 starts on a Sunday and has 31 days: 6 empty cells, then 1..31, padded to 42.
    const mar = calendarCells(2026, 3);
    expect(mar.length).toBe(42);
    expect(mar.slice(0, 6)).toEqual([null, null, null, null, null, null]);
    expect(mar[6]).toBe(1);
    expect(mar[36]).toBe(31);
    // February 2026 starts on a Sunday and has 28 days: padded to 35.
    const feb = calendarCells(2026, 2);
    expect(feb.length).toBe(35);
    expect(feb[6]).toBe(1);
    expect(feb[33]).toBe(28);
  });
});

describe('label file checks for date elements', () => {
  it('keeps updateOnPrint and a valid time zone', () => {
    const t = validateTemplate(
      label([{ type: 'Textbox', text: 'x', oyn: { kind: 'datetime', format: 'DD/MM/YYYY', updateOnPrint: false, timezone: 'Australia/Sydney' } }]),
    );
    expect((t.canvas.objects![0] as { oyn: Record<string, unknown> }).oyn).toEqual({
      kind: 'datetime',
      format: 'DD/MM/YYYY',
      updateOnPrint: false,
      timezone: 'Australia/Sydney',
    });
  });

  it('drops an unknown time zone and a non-boolean updateOnPrint, and limits the format length', () => {
    const t = validateTemplate(
      label([{ type: 'Textbox', text: 'x', oyn: { kind: 'datetime', format: 'D'.repeat(100), updateOnPrint: 'yes', timezone: 'Not/AZone' } }]),
    );
    expect((t.canvas.objects![0] as { oyn: Record<string, unknown> }).oyn).toEqual({ kind: 'datetime', format: 'D'.repeat(40) });
  });
});
