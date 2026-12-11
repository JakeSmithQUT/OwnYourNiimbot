import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scrubText, withoutDetails } from '../src/common/privacy';
import { clearLog, formatLine, log, logNow, readLog, startLog, writeLog } from '../src/main/logFile';

const names = { home: 'C:\\Users\\jsmith', user: 'jsmith', host: 'DESKTOP-ABC123', values: ['I810050354'] };

describe('text in the troubleshooting log', () => {
  it('takes out paths outside the app, also with spaces in the names', () => {
    expect(scrubText('Cannot open C:\\Users\\jsmith\\My Documents\\Acme payroll\\stock labels.csv now', names)).toBe('Cannot open [path].csv now');
    expect(scrubText('Failed D:\\Work Files\\secret plan.pdf', names)).toBe('Failed [path].pdf');
    expect(scrubText('Read \\\\fileserver\\Shared Stuff\\names.xlsx', names)).toBe('Read [path].xlsx');
    expect(scrubText('at /Users/jane/Projects/client list.json:4', names)).toBe('at [path].json:4');
    expect(scrubText('at /home/jane/notes', names)).toBe('at [path]');
    expect(scrubText('url file:///C:/Users/jsmith/Desktop/My%20Label.png', names)).toBe('url [path].png');
  });

  it('keeps the part of a path in the app folder', () => {
    expect(scrubText('at C:\\Users\\jsmith\\AppData\\Local\\Programs\\OwnYourNiimbot\\resources\\app.asar\\dist\\main.js:10', names)).toBe(
      'at <…>/OwnYourNiimbot/resources/app.asar/dist/main.js:10',
    );
    expect(scrubText('at C:\\\\Users\\\\jsmith\\\\Secret\\\\app.js', names)).toBe('at [path].js');
  });

  it('takes out text in quotes of every kind, but not a quote mark inside a word', () => {
    for (const q of ['"Acme"', '“Acme”', '„Acme“', '«Acme»', '»Acme«', '「Acme」', '『Acme』', '‘Acme’', '‚Acme‘', '‹Acme›', "'Acme'"]) {
      expect(scrubText(`Label ${q} saved`)).toBe('Label [text] saved');
    }
    expect(scrubText("The printer doesn't answer and can't print")).toBe("The printer doesn't answer and can't print");
  });

  it('takes out e-mail, web, hardware and network addresses', () => {
    expect(scrubText('Sent by jane.doe@example.com')).toBe('Sent by [email]');
    expect(scrubText('Fetch https://example.com/a?b=c failed')).toBe('Fetch [url] failed');
    expect(scrubText('Fetch https://api.github.com/repos/x/y/releases?token=1')).toBe('Fetch https://api.github.com/repos/x/y/releases');
    expect(scrubText('Device 12:34:56:78:9A:BC and 12-34-56-78-9a-bc')).toBe('Device [hidden] and [hidden]');
    expect(scrubText('From 192.168.1.20 to 127.0.0.1')).toBe('From [ip] to 127.0.0.1');
  });

  it('takes out serial numbers, IDs and long numbers', () => {
    expect(scrubText('Connected to M2_H-I810050354', names)).toBe('Connected to M2_H-[hidden]');
    expect(scrubText('Connected to B1-G123456789')).toBe('Connected to B1-[hidden]');
    expect(scrubText('Tag 04a1b2c3d4e5f6 and 123e4567-e89b-12d3-a456-426614174000')).toBe('Tag [id] and [id]');
    expect(scrubText('Phone 0412345678, code 6975746633710')).toBe('Phone [number], code [number]');
    expect(scrubText('Version 1.14.5-dev.202612091054, 300 dpi, 12345')).toBe('Version 1.14.5-dev.202612091054, 300 dpi, 12345');
  });

  it('takes out the user name and the computer name as whole words', () => {
    expect(scrubText('jsmith on DESKTOP-ABC123, jsmithson stays', names)).toBe('<name> on <name>, jsmithson stays');
  });

  it('cuts very long lines', () => {
    expect(scrubText('x'.repeat(5000))).toHaveLength(4000 + ' [cut]'.length);
  });
});

describe('the troubleshooting log file', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'oyn-log-'));
    startLog(dir, names);
  });

  afterEach(async () => {
    await clearLog();
    rmSync(dir, { recursive: true, force: true });
  });

  it('writes scrubbed lines on one line each', async () => {
    log('info', 'Opened C:\\Users\\jsmith\\Desktop\\a.png\nsecond line');
    writeLog([{ time: 0, source: 'printer', level: 'warn', text: 'Serial I810050354' }]);
    const lines = await readLog();
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^\S+Z main {4}info {2}Opened \[path\]\.png \| second line$/);
    expect(lines[1]).toBe('1970-01-01T00:00:00.000Z printer warn  Serial [hidden]');
    expect(readFileSync(join(dir, 'app.log'), 'utf8')).not.toMatch(/jsmith|I810050354/);
  });

  it('writes a crash line at once', () => {
    log('info', 'waits for the timer');
    logNow('error', 'Crash');
    const text = readFileSync(join(dir, 'app.log'), 'utf8');
    expect(text).toContain('waits for the timer');
    expect(text).toContain('Crash');
  });

  it('rotates at 1 MB and gives the newest lines first in time order', async () => {
    writeFileSync(join(dir, 'app.log'), `${formatLine({ time: 0, source: 'main', level: 'info', text: 'old' })}${'x'.repeat(1024 * 1024)}\n`);
    startLog(dir, names);
    log('info', 'new');
    const lines = await readLog();
    expect(readdirSync(dir).sort()).toEqual(['app.1.log', 'app.log']);
    expect(lines[0]).toContain('old');
    expect(lines.at(-1)).toContain('new');
    expect((await readLog(100)).join('\n')).toContain('new');
    expect(await readLog(100)).toHaveLength(1);
  });

  it('clears every file', async () => {
    log('info', 'a');
    await readLog();
    await clearLog();
    expect(readdirSync(dir)).toEqual([]);
    expect(await readLog()).toEqual([]);
  });
});

describe('error messages in the troubleshooting log', () => {
  it('takes out data addresses, such as a label image', () => {
    expect(scrubText('Bad image data:image/png;base64,iVBORw0KGgoAAAANSUhEUg== here')).toBe('Bad image [data] here');
  });

  it('keeps only the start of a message with details', () => {
    expect(withoutDetails('The label needs values for: Home address, Bank account')).toBe('The label needs values for: [details]');
    expect(withoutDetails('ENOENT: no such file or directory')).toBe('ENOENT: [details]');
    expect(withoutDetails('Short message')).toBe('Short message');
    expect(withoutDetails('x'.repeat(300))).toBe(`${'x'.repeat(200)} [details]`);
  });

  it('names a message of the app by its key, and nothing else', async () => {
    const { messageKey, t } = await import('../src/renderer/i18n');
    expect(messageKey(t('tabs.saveFailed', { error: 'Acme payroll' }))).toBe('tabs.saveFailed');
    expect(messageKey('The label needs values for: Home address, Bank account')).toBeUndefined();
  });
});
