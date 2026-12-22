import { describe, expect, it } from 'vitest';
import { redactDeviceName, redactLogText, redactValues } from '../src/printer/redact';
import { rowSummary } from '../src/printer/client';
import { imageToRowPackets } from '../src/printer/encoder';
import { summarizeLabel } from '../src/renderer/editor/supportSummary';
import { scrubValue } from '../src/common/privacy';

// Lines from a real M2 H log in an issue report. The serial number of this
// printer is I810050354.
const SERIAL_HEX = '49 38 31 30 30 35 30 33 35 34';
const RFID_HEX = '88 1d b8 6e 2b 20 10 80 09 30 34 32 32 32 35 30 30 35 10 50 5a 31 49 37 32 32 35 38 34 30 30 31 30 36 30 01 0e 00 07 01';

describe('printer log for a support bundle', () => {
  it('hides the serial number and the Bluetooth address of the printer', () => {
    expect(redactLogText('rx', `4b [${SERIAL_HEX}]`)).toBe('4b [serial number hidden]');
    expect(redactLogText('rx', '4d [02 28 10 05 03 54]')).toBe('4d [Bluetooth address hidden]');
  });

  it('hides the tag ID and the serial number of the roll but keeps the barcode and the counts', () => {
    const out = redactLogText('rx', `1b [${RFID_HEX}]`);
    expect(out).toBe('1b [tag ID hidden, 09 30 34 32 32 32 35 30 30 35, serial number hidden, 01 0e 00 07 01]');
    expect(out).not.toContain('88 1d b8');
    expect(out).not.toContain('50 5a 31 49');
    // A short or empty answer stays readable.
    expect(redactLogText('rx', '1b [00]')).toBe('1b [00]');
    // The B21 Pro repeats the tag ID after the type.
    const tagId = RFID_HEX.split(' ').slice(0, 8).join(' ');
    const b21pro = redactLogText('rx', `1b [${RFID_HEX} ${tagId}]`);
    expect(b21pro).toBe('1b [tag ID hidden, 09 30 34 32 32 32 35 30 30 35, serial number hidden, 01 0e 00 07 01, 8 more bytes hidden]');
    expect(b21pro).not.toContain(tagId);
    expect(redactLogText('rx', '1b [88 1d b8 6e 2b 20 10 80 09 30]')).not.toContain('88 1d');
  });

  it('hides the serial number in the printer name', () => {
    expect(redactLogText('info', 'Connected to M2_H-I810050354 over bluetooth')).toBe('Connected to M2_H-[hidden] over bluetooth');
    expect(redactDeviceName('B1-G123456789')).toBe('B1-[hidden]');
    expect(redactDeviceName('D110-H124031540')).toBe('D110-[hidden]');
    // Names without a serial number stay as they are.
    expect(redactDeviceName('USB 3513:0002')).toBe('USB 3513:0002');
    expect(redactDeviceName('Serial port')).toBe('Serial port');
    expect(redactDeviceName('M2_H')).toBe('M2_H');
  });

  it('hides hardware addresses in any line and keeps other lines as they are', () => {
    expect(redactLogText('error', 'Device 12:34:56:78:9A:BC did not answer')).toBe('Device [hidden] did not answer');
    expect(redactLogText('tx', '40 [0b]')).toBe('40 [0b]');
    expect(redactLogText('rx', 'dd [20 c3 00 9c 00 9c 00 00 47 00 04 00 01]')).toBe('dd [20 c3 00 9c 00 9c 00 00 47 00 04 00 01]');
    expect(redactLogText('rx', '69 [00 24 01 8c 01 00 1e 01 4a 02 58 01 f4 00 00 00 00 00]')).toContain('01 4a');
  });

  it('logs image rows as a summary without the image data', () => {
    const cols = 384;
    const rows = 8;
    const bytesPerRow = cols / 8;
    const data = new Uint8Array(bytesPerRow * rows);
    // A pattern that would show in the log if the bytes were written: a0 a0 a0 ...
    data.fill(0xa0, 0, bytesPerRow * 4);
    const packets = imageToRowPackets({ cols, rows, bytesPerRow, data }, cols);
    const line = rowSummary(packets, packets.length, 120, 15, 10);
    expect(line).toMatch(/^image rows 0-\d+, \d+\/\d+ packets \(/);
    expect(line).toContain('image data not logged');
    expect(line).not.toMatch(/a0 a0/);
    expect(line).toContain('slowest write 15 ms');
  });
});

describe('labels in a support bundle', () => {
  const template = {
    widthMm: 50,
    heightMm: 30,
    labelType: 1,
    cornerRadiusMm: 1,
    noPrintMm: { left: 21 },
    canvas: {
      objects: [
        { type: 'textbox', text: 'Jane Citizen, 12 Secret St', fontFamily: 'Inter', fontSize: 30, left: 10, top: 20, width: 200, fill: '#000000', oyn: { kind: 'text', name: 'Address line' } },
        { type: 'textbox', text: '09/12/2026 Packed', oyn: { kind: 'datetime', format: '[Packed by Jane] DD/MM/YYYY', timezone: 'Australia/Brisbane', fixedDate: '2026-12-09T10:00:00' } },
        { type: 'textbox', text: 'INV-0001', oyn: { kind: 'serial', serial: { start: 1, step: 1, digits: 4, prefix: 'INV-', suffix: '' } } },
        { type: 'labelbarcode', format: 'code128', value: 'SECRET-ASSET-77', showText: true, left: 5 },
        { type: 'image', src: 'data:image/png;base64,iVBORw0KGgoSECRETIMAGE', oyn: { kind: 'image', original: 'data:image/png;base64,ORIGINALSECRET', settings: { mode: 'floyd', threshold: 128, brightness: 0, contrast: 0, invert: false } } },
        { type: 'image', src: 'data:image/png;base64,PDFPREVIEW', oyn: { kind: 'pdf', pdf: 'data:application/pdf;base64,JVBERiSECRETPDF', page: 2, pageCount: 3, crop: { x: 1, y: 2, w: 3, h: 4 } } },
        { type: 'group', objects: [{ type: 'textbox', text: 'nested secret' }] },
      ],
    },
    dataset: { name: 'Customers', columns: ['Name', 'Email'], rows: [['Jane', 'jane@example.com']] },
  };

  it('keeps the layout and leaves out the content', () => {
    const summary = summarizeLabel(template as never);
    const text = JSON.stringify(summary);
    for (const secret of ['Jane', 'Secret St', 'Packed', 'INV-', 'SECRET-ASSET', 'SECRETIMAGE', 'ORIGINALSECRET', 'SECRETPDF', 'PDFPREVIEW', 'nested secret', 'Customers', 'Email', 'Address line', 'Brisbane', '2026-12-09']) {
      expect(text, secret).not.toContain(secret);
    }
    expect(summary).toMatchObject({ widthMm: 50, heightMm: 30, noPrintMm: { left: 21 }, dataset: { columns: 2, rows: 1 } });
    const [address, date, serial, barcode, image, pdf, group] = summary.elements as Record<string, unknown>[];
    expect(address).toMatchObject({ type: 'textbox', fontFamily: 'Inter', fontSize: 30, left: 10, textLength: 26, fill: '#000000', app: { kind: 'text' } });
    expect(date).toMatchObject({ app: { kind: 'datetime', hasTimeZone: true, formatLength: 27 } });
    expect(serial).toMatchObject({ app: { serial: { start: 1, digits: 4, prefixLength: 4 } } });
    expect(barcode).toMatchObject({ type: 'labelbarcode', format: 'code128', valueLength: 15, showText: true });
    expect(image).toMatchObject({ hasImage: true, app: { image: { mode: 'floyd', threshold: 128 } } });
    expect(pdf).toMatchObject({ app: { kind: 'pdf', pdf: { page: 2, pageCount: 3, crop: { x: 1, y: 2, w: 3, h: 4 } } } });
    expect(group).toMatchObject({ type: 'group', objects: [{ type: 'textbox', textLength: 13 }] });
  });
});

describe('private values in a support bundle', () => {
  it('blanks known values anywhere, keys included', () => {
    const out = redactValues({ a: 'Error from M2_H-I810050354', b: ['I810050354'], I810050354: 1, c: 5 }, ['I810050354', 'M2_H-I810050354', 'ab', undefined]);
    expect(out).toEqual({ a: 'Error from [hidden]', b: ['[hidden]'], '[hidden]': 1, c: 5 });
  });

  it('takes out the home folder, the user name, the computer name and paths outside the app', () => {
    const names = { home: 'C:\\Users\\jsmith', user: 'jsmith', host: 'DESKTOP-ABC123' };
    const out = scrubValue(
      {
        bridge: 'C:\\Users\\jsmith\\AppData\\Local\\Programs\\OwnYourNiimbot Dev\\resources\\mcp-bridge.js',
        other: 'C:\\Users\\jsmith\\Documents\\Clients\\Acme payroll\\labels.csv',
        stack: 'at C:\\\\Users\\\\JSMITH\\\\Secret\\\\app.js',
        host: 'Running on DESKTOP-ABC123',
        word: 'jsmithson stays, jsmith goes',
        barcode: '6975746633710',
      },
      names,
    );
    expect(out).toEqual({
      bridge: '<…>/OwnYourNiimbot Dev/resources/mcp-bridge.js',
      other: '[path].csv',
      stack: 'at [path].js',
      host: 'Running on <name>',
      word: 'jsmithson stays, <name> goes',
      // A roll barcode in structured data is a product number, not private.
      barcode: '6975746633710',
    });
    expect(scrubValue({ a: 'x' }, { user: 'jo' })).toEqual({ a: 'x' });
  });
});
