import { describe, expect, it } from 'vitest';
import { calendarCells, DATE_FORMATS, dateElementText, formatDate, hasTimeTokens, isValidTimeZone, MAIN_TIME_ZONES, partsToStamp, stampToParts, substitute, systemTimeZone, timeZoneOptions, withDay } from '../src/renderer/editor/placeholders';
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

  it('prints text in square brackets as written', () => {
    expect(formatDate(d, '[Packed] DD/MM')).toBe('Packed 15/03');
    expect(formatDate(d, '[Made in] MMMM')).toBe('Made in March');
    expect(formatDate(d, '[]DD')).toBe('15');
    // A bracket without its pair is not a literal.
    expect(formatDate(d, '[DD')).toBe('[15');
    expect(formatDate(d, 'DD]')).toBe('15]');
    // Brackets do not nest: the literal starts at the last "[".
    expect(formatDate(d, '[[DD]')).toBe('[DD');
  });

  it('formats a long run of brackets in linear time', () => {
    const start = performance.now();
    for (const s of ['['.repeat(10_000), '[a'.repeat(5_000), `[${'a'.repeat(9_999)}`]) formatDate(d, s);
    expect(performance.now() - start).toBeLessThan(50);
  });

  it('limits the format of a date placeholder to 40 characters', () => {
    expect(substitute(`{{date:${'YYYY'.repeat(1_000)}}}`, { index: 0, now: d })).toBe('2026'.repeat(10));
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
    expect(zones[0]).toMatchObject({ zone: 'UTC', name: 'UTC', offset: 'GMT+00:00' });
    expect(zones.find((z) => z.zone === 'Australia/Sydney')).toMatchObject({ name: 'Sydney', offset: 'GMT+11:00' });
    expect(zones.find((z) => z.zone === 'Asia/Kolkata')).toMatchObject({ name: 'Kolkata', offset: 'GMT+05:30' });
    expect(zones.find((z) => z.zone === 'America/New_York')).toMatchObject({ name: 'New York', offset: 'GMT-04:00' });
    expect(zones.find((z) => z.zone === 'Europe/London')?.offset).toBe('GMT+00:00');
    expect(zones.find((z) => z.zone === 'America/Argentina/Buenos_Aires')?.name).toBe('Buenos Aires');
    // Sorted by offset after UTC.
    const rest = zones.slice(1).map((z) => z.minutes);
    expect(rest).toEqual([...rest].sort((a, b) => a - b));
  });

  it('lists only the main time zones, every one known to the system', () => {
    const zones = timeZoneOptions();
    expect(zones.length).toBe(MAIN_TIME_ZONES.length);
    expect(zones.length).toBeLessThan(70);
    for (const z of MAIN_TIME_ZONES) expect(isValidTimeZone(z), z).toBe(true);
  });

  it('adds the zone of a label that is not in the main list, once', () => {
    expect(timeZoneOptions(new Date(), 'Antarctica/Troll').some((z) => z.zone === 'Antarctica/Troll')).toBe(true);
    expect(timeZoneOptions(new Date(), 'Australia/Adelaide').length).toBe(MAIN_TIME_ZONES.length);
    expect(timeZoneOptions(new Date(), 'Not/AZone').length).toBe(MAIN_TIME_ZONES.length);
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
    // Letters in square brackets are not tokens.
    expect(hasTimeTokens('[Hamburg] DD/MM/YYYY')).toBe(false);
    expect(hasTimeTokens('[At] h A')).toBe(true);
  });

  it('stores a chosen date and reads it back', () => {
    const p = { year: 2031, month: 2, day: 28, weekday: 5, hours: 7, minutes: 4, seconds: 0 };
    expect(partsToStamp(p)).toBe('2031-02-28T07:04:00');
    expect(stampToParts('2031-02-28T07:04:00')).toEqual(p);
  });

  it('refuses stored dates that do not exist', () => {
    for (const bad of ['2031-02-29T00:00:00', '2026-13-01T00:00:00', '2026-01-01T24:00:00', '2026-01-01', 'yesterday', 42, undefined]) expect(stampToParts(bad), String(bad)).toBeUndefined();
    expect(stampToParts('2028-02-29T23:59:59')?.weekday).toBe(2);
  });

  it('keeps a picked day inside the month and sets the weekday', () => {
    const p = { year: 2026, month: 1, day: 31, weekday: 6, hours: 9, minutes: 30, seconds: 0 };
    expect(withDay(p, 2026, 2, 31)).toEqual({ ...p, month: 2, day: 28, weekday: 6 });
    expect(withDay(p, 2031, 12, 25)).toEqual({ ...p, year: 2031, month: 12, day: 25, weekday: 4 });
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

describe('the printed text of a date element', () => {
  const now = new Date(Date.UTC(2026, 2, 15, 23, 30));

  it('stamps the print time plus the added days in the time zone', () => {
    expect(dateElementText({ format: 'DD/MM/YYYY HH:mm', timezone: 'UTC' }, now)).toBe('15/03/2026 23:30');
    expect(dateElementText({ format: 'DD/MM/YYYY HH:mm', timezone: 'Australia/Sydney' }, now)).toBe('16/03/2026 10:30');
    expect(dateElementText({ format: 'DD/MM/YYYY', offsetDays: 7, timezone: 'UTC', updateOnPrint: true }, now)).toBe('22/03/2026');
  });

  it('uses DD/MM/YYYY when the format is missing or empty', () => {
    expect(dateElementText({ timezone: 'UTC' }, now)).toBe('15/03/2026');
    expect(dateElementText({ format: '', timezone: 'UTC' }, now)).toBe('15/03/2026');
  });

  it('keeps the text of an element that does not update on print', () => {
    expect(dateElementText({ format: 'DD/MM/YYYY', updateOnPrint: false }, now)).toBeUndefined();
  });
});

describe('label file checks for date elements', () => {
  it('keeps a valid chosen date and drops one that does not exist', () => {
    const keep = validateTemplate(label([{ type: 'Textbox', text: 'x', oyn: { kind: 'datetime', updateOnPrint: false, fixedDate: '2031-02-28T07:04:00' } }]));
    expect((keep.canvas.objects![0] as { oyn: Record<string, unknown> }).oyn.fixedDate).toBe('2031-02-28T07:04:00');
    for (const fixedDate of ['2031-02-30T00:00:00', 'x'.repeat(5000), 12]) {
      const t = validateTemplate(label([{ type: 'Textbox', text: 'x', oyn: { kind: 'datetime', updateOnPrint: false, fixedDate } }]));
      expect((t.canvas.objects![0] as { oyn: Record<string, unknown> }).oyn.fixedDate).toBeUndefined();
    }
  });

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
