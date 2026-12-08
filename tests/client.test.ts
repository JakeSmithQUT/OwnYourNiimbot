import { describe, expect, it } from 'vitest';
import { MAX_LABELS_PER_JOB, NiimbotClient, parsePaperInfo } from '../src/printer/client';
import { rgbaToMono, getPixel, type MonoImage } from '../src/printer/encoder';
import { encodePacket, PacketParser, readU16, Req } from '../src/printer/protocol';
import type { Transport } from '../src/printer/transports';
import { defaultVariant, findModelByName, guessModelFromDeviceName, type PrintVariant } from '../src/printer/models';

/** Simulated printer that answers requests the way the hardware does and rebuilds the printed image. */
class FakePrinter implements Transport {
  kind: 'serial' | 'bluetooth' = 'serial';
  readonly name = 'Fake printer';
  readonly packetIntervalMs = 0;
  onData?: (data: Uint8Array) => void;
  onClose?: () => void;

  commands: number[] = [];
  pages: { rows: number; cols: number; copies: number; pixels: Set<string> }[] = [];
  printed = 0;
  private parser = new PacketParser();
  private current?: { rows: number; cols: number; copies: number; pixels: Set<string> };
  private quantity = 1;

  /** Paper info to return for 0x59, or undefined to answer "not supported". */
  paperInfo?: number[];
  /**
   * Behaves like the H1S with the D110 command set: after Page end it prints
   * one more label at each status poll until Print end, and it always reports
   * a feed progress of 0.
   */
  repeatsUntilEnd = false;
  /** Delay before the Page end answer, like a Bluetooth link that still sends queued rows. */
  pageEndDelayMs = 1;
  /**
   * Answers the first Page end only when another packet arrives after it, like a
   * printer whose answer waits for the next write on the link.
   */
  pageEndNeedsNudge = false;
  private pageEndCount = 0;
  private running = false;

  constructor(private modelId = 4096) {}

  private reply(cmd: number, data: number[], delayMs = 1) {
    setTimeout(() => this.onData?.(encodePacket(cmd, data)), delayMs);
  }

  async write(bytes: Uint8Array): Promise<void> {
    const data = bytes[0] === 0x03 ? bytes.slice(1) : bytes;
    for (const p of this.parser.push(data)) {
      this.commands.push(p.command);
      const d = p.data;
      switch (p.command) {
        case Req.Connect: this.reply(0xc2, [1]); break;
        case Req.PrinterInfo: {
          const key = d[0];
          const values: Record<number, number[]> = { 8: [this.modelId >> 8, this.modelId & 0xff], 9: [0x01, 0x2c], 12: [0x00, 0xc8], 10: [4], 1: [3], 3: [1], 7: [2], 11: [...new TextEncoder().encode('H123')] };
          this.reply(0x40 + key, values[key] ?? [0]);
          break;
        }
        case Req.Heartbeat: this.reply(0xdd, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 0, 1]); break;
        case Req.RfidInfo: this.reply(0x1b, [0]); break;
        case Req.SetDensity: this.reply(0x31, [1]); break;
        case Req.SetLabelType: this.reply(0x33, [1]); break;
        case Req.PrintStart: this.reply(0x02, [1]); break;
        case Req.PrintClear: this.reply(0x30, [1]); break;
        case Req.PageStart: this.reply(0x04, [1]); break;
        case Req.SetPageSize:
          this.current = { rows: readU16(d, 0), cols: readU16(d, 2), copies: d.length >= 6 ? readU16(d, 4) : 1, pixels: new Set() };
          this.reply(0x14, [1]);
          break;
        case Req.PrintQuantity:
          this.quantity = readU16(d, 0);
          if (this.current) this.current.copies = this.quantity;
          this.reply(0x16, [1]);
          break;
        case Req.PrintBitmapRow: {
          const row = readU16(d, 0);
          const repeat = d[5];
          const bits = d.slice(6);
          for (let r = 0; r < repeat; r++) {
            for (let x = 0; x < bits.length * 8; x++) {
              if (bits[x >> 3] & (0x80 >> (x & 7))) this.current?.pixels.add(`${x},${row + r}`);
            }
          }
          break;
        }
        case Req.PrintEmptyRow: break;
        case Req.PageEnd:
          this.pageEndCount++;
          if (this.current) {
            this.pages.push(this.current);
            if (this.repeatsUntilEnd) this.running = true;
            else this.printed += this.current.copies;
          }
          this.current = undefined;
          // With pageEndNeedsNudge the first Page end gets its answer only after the next packet.
          if (this.pageEndNeedsNudge && this.pageEndCount === 1) break;
          // The late answer to the first Page end comes too, before the answer to this one.
          if (this.pageEndNeedsNudge && this.pageEndCount === 2) this.reply(0xe4, [1], this.pageEndDelayMs);
          this.reply(0xe4, [1], this.pageEndDelayMs);
          break;
        case Req.PrintStatus:
          if (this.running) this.printed++;
          this.reply(0xb3, [this.printed >> 8, this.printed & 0xff, 100, this.repeatsUntilEnd ? 0 : 100]);
          break;
        case Req.PrintEnd:
          this.running = false;
          this.reply(0xf4, [1]);
          break;
        case Req.GetPaperInfo:
          if (this.paperInfo) this.reply(0x69, this.paperInfo);
          else this.reply(0x00, [0]);
          break;
        case Req.CancelPrint: this.reply(0xd0, [1]); break;
        default: this.reply(0x00, [0]);
      }
    }
  }

  async close(): Promise<void> {
    this.onClose?.();
  }
}

function testImage(): MonoImage {
  const w = 40;
  const h = 12;
  const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if ((x + y) % 7 === 0 || y === 5) {
        const i = (y * w + x) * 4;
        rgba[i] = rgba[i + 1] = rgba[i + 2] = 0;
      }
    }
  }
  return rgbaToMono(rgba, w, h);
}

/** An image whose rows all differ, so that every row is its own packet. */
function busyImage(rows: number): MonoImage {
  const w = 64;
  const rgba = new Uint8ClampedArray(w * rows * 4).fill(255);
  for (let y = 0; y < rows; y++) {
    const i = (y * w + (y % w)) * 4;
    rgba[i] = rgba[i + 1] = rgba[i + 2] = 0;
  }
  return rgbaToMono(rgba, w, rows);
}

async function runJob(variant: PrintVariant, modelId: number) {
  const fake = new FakePrinter(modelId);
  const client = new NiimbotClient();
  await client.connect(fake);
  const image = testImage();
  await client.print({ pages: [{ image, copies: 2 }, { image, copies: 1 }], density: 3, labelType: 1, variant, headDots: 384 });
  await client.disconnect();
  return { fake, client, image };
}

describe('print job against a simulated printer', () => {
  it('reads the printer details on connect', async () => {
    const fake = new FakePrinter(2304);
    const client = new NiimbotClient();
    const info = await client.connect(fake);
    expect(info.model?.name).toBe('D110');
    expect(info.firmware).toBe('3.00');
    expect(info.serialNumber).toBe('H123');
    expect(client.status.batteryLevel).toBe(4);
    await client.disconnect();
  });

  for (const [variant, modelId] of [['modern', 4096], ['d110', 2304], ['legacy', 512]] as const) {
    it(`prints with the ${variant} command set`, async () => {
      const { fake, image } = await runJob(variant, modelId);
      expect(fake.pages).toHaveLength(2);
      expect(fake.printed).toBe(3);
      expect(fake.pages[0].copies).toBe(2);
      expect(fake.pages[0].rows).toBe(image.rows);
      expect(fake.pages[0].cols).toBe(image.cols);
      for (let y = 0; y < image.rows; y++) {
        for (let x = 0; x < image.cols; x++) {
          expect(fake.pages[0].pixels.has(`${x},${y}`)).toBe(getPixel(image, x, y));
        }
      }
      const start = fake.commands.indexOf(Req.PrintStart);
      expect(start).toBeGreaterThan(0);
      expect(fake.commands.includes(Req.PrintClear)).toBe(variant === 'd110');
      expect(fake.commands.includes(Req.PrintQuantity)).toBe(variant !== 'modern');
      expect(fake.commands[fake.commands.length - 1]).toBe(Req.PrintEnd);
    });
  }

  it('uses the modern command set for the H1S', () => {
    expect(defaultVariant(findModelByName('H1S'))).toBe('modern');
    expect(defaultVariant(findModelByName('D110'))).toBe('d110');
  });

  it('guesses the model from Bluetooth device names', () => {
    expect(guessModelFromDeviceName('M2_H-I810050354')?.name).toBe('M2 H');
    expect(guessModelFromDeviceName('EP2M_H-42')?.name).toBe('EP2M H');
    expect(guessModelFromDeviceName('D110-H123456789')?.name).toBe('D110');
    expect(guessModelFromDeviceName('B1-G1234')?.name).toBe('B1');
    expect(guessModelFromDeviceName('B21S-C2B-9')?.name).toBe('B21S');
    expect(guessModelFromDeviceName('M-1234')).toBeUndefined();
    expect(guessModelFromDeviceName('M2-1234')).toBeUndefined();
  });

  it('ends the job at the label count on a printer that repeats the page', async () => {
    const fake = new FakePrinter(4352);
    fake.repeatsUntilEnd = true;
    const client = new NiimbotClient();
    await client.connect(fake);
    const image = testImage();
    await client.print({ pages: [{ image, copies: 2 }, { image, copies: 1 }], density: 2, labelType: 3, variant: 'd110', headDots: 96 });
    expect(fake.printed).toBe(3);
    expect(fake.commands[fake.commands.length - 1]).toBe(Req.PrintEnd);
    await client.disconnect();
  });

  it('waits for a slow Page end answer over Bluetooth', async () => {
    const fake = new FakePrinter(4096);
    fake.pageEndDelayMs = 3900;
    const client = new NiimbotClient();
    await client.connect(fake);
    await client.print({ pages: [{ image: testImage(), copies: 1 }], density: 3, labelType: 1, variant: 'modern', headDots: 384 });
    expect(fake.printed).toBe(1);
    expect(fake.commands.includes(Req.CancelPrint)).toBe(false);
    await client.disconnect();
  }, 10000);

  it('sends Page end again while the link still delivers the queued rows', async () => {
    const fake = new FakePrinter(4096);
    fake.pageEndNeedsNudge = true;
    fake.kind = 'bluetooth';
    const client = new NiimbotClient();
    await client.connect(fake);
    await client.print({ pages: [{ image: testImage(), copies: 1 }], density: 3, labelType: 1, variant: 'modern', headDots: 384 });
    expect(fake.printed).toBe(1);
    expect(fake.commands.filter((c) => c === Req.PageEnd).length).toBeGreaterThan(1);
    expect(fake.commands.includes(Req.CancelPrint)).toBe(false);
    await client.disconnect();
  }, 10000);

  it('prints the next page correctly after a late Page end answer', async () => {
    const fake = new FakePrinter(4096);
    fake.pageEndNeedsNudge = true;
    fake.kind = 'bluetooth';
    const client = new NiimbotClient();
    await client.connect(fake);
    const image = testImage();
    await client.print({ pages: [{ image, copies: 1 }, { image, copies: 2 }], density: 3, labelType: 1, variant: 'modern', headDots: 384 });
    expect(fake.pages).toHaveLength(2);
    expect(fake.pages[1].copies).toBe(2);
    expect(fake.printed).toBe(3);
    expect(fake.commands.includes(Req.CancelPrint)).toBe(false);
    await client.disconnect();
  }, 10000);

  it('waits past the per-row time of a slow Bluetooth link for the Page end answer', async () => {
    // 100 row packets: the old deadline allowed 5000 + 100 * 20 = 7 s, the link needs 8.5 s.
    const fake = new FakePrinter(4096);
    fake.pageEndDelayMs = 8500;
    const client = new NiimbotClient();
    await client.connect(fake);
    await client.print({ pages: [{ image: busyImage(100), copies: 1 }], density: 3, labelType: 1, variant: 'modern', headDots: 384 });
    expect(fake.printed).toBe(1);
    expect(fake.commands.includes(Req.CancelPrint)).toBe(false);
    await client.disconnect();
  }, 20000);

  it('stops waiting for Page end when the job is cancelled', async () => {
    const fake = new FakePrinter(4096);
    fake.pageEndDelayMs = 60000;
    const client = new NiimbotClient();
    await client.connect(fake);
    const controller = new AbortController();
    const started = Date.now();
    const job = client.print({ pages: [{ image: testImage(), copies: 1 }], density: 3, labelType: 1, variant: 'modern', headDots: 384 }, undefined, controller.signal);
    setTimeout(() => controller.abort(), 200);
    await expect(job).rejects.toMatchObject({ name: 'AbortError' });
    expect(Date.now() - started).toBeLessThan(3000);
    expect(fake.commands.slice(-2)).toEqual([Req.CancelPrint, Req.PrintEnd]);
    await client.disconnect();
  }, 10000);

  it('renders pages only when the printer needs them', async () => {
    const fake = new FakePrinter(4096);
    const client = new NiimbotClient();
    await client.connect(fake);
    const order: string[] = [];
    const page = (name: string) => async () => {
      order.push(`render ${name} after ${fake.pages.length} pages`);
      return testImage();
    };
    await client.print({ pages: [{ image: page('a'), copies: 1 }, { image: page('b'), copies: 2 }], density: 3, labelType: 1, variant: 'modern', headDots: 384 });
    expect(order).toEqual(['render a after 0 pages', 'render b after 1 pages']);
    expect(fake.printed).toBe(3);
    await client.disconnect();
  });

  it('refuses a job with more labels than the limit', async () => {
    const fake = new FakePrinter(4096);
    const client = new NiimbotClient();
    await client.connect(fake);
    await expect(
      client.print({ pages: [{ image: testImage(), copies: MAX_LABELS_PER_JOB + 1 }], density: 3, labelType: 1, variant: 'modern', headDots: 384 }),
    ).rejects.toThrow(/up to/);
    expect(client.printing).toBe(false);
    expect(fake.commands.includes(Req.PrintStart)).toBe(false);
    await client.disconnect();
  });

  it('does not wait for ever when the connection stops taking data', async () => {
    const fake = new FakePrinter(4096);
    const client = new NiimbotClient();
    await client.connect(fake);
    client.writeTimeoutMs = 100;
    const original = fake.write.bind(fake);
    fake.write = () => new Promise<void>(() => undefined);
    await expect(client.heartbeat()).rejects.toThrow(/did not accept/);
    // The next request goes out after the stuck one.
    fake.write = original;
    await expect(client.heartbeat()).resolves.toBeTruthy();
    await client.disconnect();
  });

  it('stops when the printer reports an error', async () => {
    const fake = new FakePrinter(4096);
    const client = new NiimbotClient();
    await client.connect(fake);
    const original = fake.write.bind(fake);
    fake.write = async (bytes: Uint8Array) => {
      await original(bytes);
      if (bytes[2] === Req.PageStart) setTimeout(() => fake.onData?.(encodePacket(0xdb, [1])), 2);
    };
    await expect(
      client.print({ pages: [{ image: testImage(), copies: 1 }], density: 3, labelType: 1, variant: 'modern', headDots: 384 }),
    ).rejects.toThrow(/cover is open/i);
    expect(client.printing).toBe(false);
    await client.disconnect();
  });
});

/** 18-byte paper info: gap, total height, type, gap/10, height/10, width, width/10, direction, tail, tail/10. */
function paperBytes(widthMm: number, heightMm: number, gapMm: number, dotsPerMm = 8, type = 1): number[] {
  const u = (v: number) => [(v >> 8) & 0xff, v & 0xff];
  return [
    ...u(Math.round(gapMm * dotsPerMm)), ...u(Math.round(heightMm * dotsPerMm)), type,
    ...u(Math.round(gapMm * 10)), ...u(Math.round(heightMm * 10)),
    ...u(Math.round(widthMm * dotsPerMm)), ...u(Math.round(widthMm * 10)),
    0, ...u(0), ...u(0),
  ];
}

describe('label size from the printer', () => {
  it('parses the 18-byte paper info response', () => {
    const info = parsePaperInfo(new Uint8Array(paperBytes(50, 30, 2)), 4096);
    expect(info).toMatchObject({ widthMm: 50, lengthMm: 30, gapMm: 2, labelType: 1, widthDots: 400, lengthDots: 240 });
  });

  it('takes the gap off the height for the B21 Pro', () => {
    const info = parsePaperInfo(new Uint8Array(paperBytes(50, 33, 3)), 785);
    expect(info?.lengthMm).toBe(30);
  });

  it('takes the gap off the height for the M2 H', () => {
    // Olli's M2 H reported its 50 × 30 mm roll as 50 × 33 mm with a 3 mm gap (issue 3).
    expect(parsePaperInfo(new Uint8Array([0x00, 0x24, 0x01, 0x8c, 0x01, 0x00, 0x1e, 0x01, 0x4a, 0x02, 0x58, 0x01, 0xf4, 0x00, 0x00, 0x00, 0x00, 0x00]), 4608))
      .toMatchObject({ widthMm: 50, lengthMm: 30, gapMm: 3 });
    expect(parsePaperInfo(new Uint8Array(paperBytes(34, 28, 3)), 4608)?.lengthMm).toBe(25);
  });

  it('ignores sizes that are larger than a label can be', () => {
    expect(parsePaperInfo(new Uint8Array(paperBytes(6000, 30, 2)), 4096)).toBeUndefined();
    expect(parsePaperInfo(new Uint8Array(paperBytes(50, 6000, 2)), 4096)).toBeUndefined();
    expect(parsePaperInfo(new Uint8Array(paperBytes(300, 500, 2)), 4096)).toMatchObject({ widthMm: 300, lengthMm: 500 });
  });

  it('ignores short or empty responses', () => {
    expect(parsePaperInfo(new Uint8Array([0, 0, 0, 0]))).toBeUndefined();
    expect(parsePaperInfo(new Uint8Array(18))).toBeUndefined();
  });

  it('reads the label size on connect', async () => {
    const fake = new FakePrinter(2304);
    fake.paperInfo = paperBytes(12, 40, 3);
    const client = new NiimbotClient();
    await client.connect(fake);
    expect(client.paperInfoSupported).toBe(true);
    expect(client.paper).toMatchObject({ widthMm: 12, lengthMm: 40, gapMm: 3 });
    await client.disconnect();
  });

  it('stops asking when the firmware does not support the command', async () => {
    const fake = new FakePrinter(512);
    const client = new NiimbotClient();
    await client.connect(fake);
    expect(client.paperInfoSupported).toBe(false);
    expect(client.paper).toBeUndefined();
    const before = fake.commands.filter((c) => c === Req.GetPaperInfo).length;
    await client.readPaperInfo();
    expect(fake.commands.filter((c) => c === Req.GetPaperInfo).length).toBe(before);
    await client.disconnect();
  });
});
