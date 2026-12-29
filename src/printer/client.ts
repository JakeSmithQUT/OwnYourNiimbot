import { imageToRowPackets, type MonoImage } from './encoder';
import { findModelById, type PrinterModel, type PrintVariant } from './models';
import {
  encodePacket,
  HEARTBEAT_RESPONSES,
  InfoKey,
  PacketParser,
  PRINT_ERRORS,
  readU16,
  Req,
  Res,
  toHex,
  u16,
  type Packet,
} from './protocol';
import type { Transport } from './transports';
import { t } from '../renderer/i18n';

export interface PrinterInfo {
  modelId?: number;
  model?: PrinterModel;
  firmware?: string;
  hardware?: string;
  serialNumber?: string;
  bluetoothAddress?: string;
  batteryLevel?: number;
  density?: number;
  labelType?: number;
  autoShutdown?: number;
}

export interface PrinterStatus {
  lidClosed?: boolean;
  paperLoaded?: boolean;
  rfidRead?: boolean;
  batteryLevel?: number;
  updatedAt: number;
}

export interface RfidInfo {
  present: boolean;
  uuid?: string;
  barcode?: string;
  serial?: string;
  totalLabels?: number;
  usedLabels?: number;
  type?: number;
}

/** Label size that the printer reads from the roll. Only newer firmware reports it. */
export interface PaperInfo {
  /** Label width across the print head. */
  widthMm: number;
  /** Label length along the feed, without the gap. */
  lengthMm: number;
  gapMm: number;
  /** Tail length of cable labels. */
  tailMm: number;
  labelType: number;
  widthDots: number;
  lengthDots: number;
}

export interface PrintPage {
  /** The page image, or a function that renders it just before the page is sent. */
  image: MonoImage | (() => Promise<MonoImage>);
  copies: number;
}

/** Most labels in one print job. The modern command set sends the total as a 16-bit value. */
export const MAX_LABELS_PER_JOB = 10000;

/** Longest wait for Page end. On the M3 every row is its own packet, so a 500 mm label at 300 dpi can take minutes over Bluetooth. */
const MAX_PAGE_END_MS = 300000;

/** Models that ignore the first packet after Print start and Print end over Bluetooth. See sendDroppedPacket. */
const DROPS_PACKET_AFTER_PRINT = new Set(['B21 Pro']);

/** Model IDs that print the row before a merged row packet instead of the row in it. See imageToRowPackets. */
// The EP3M (6402) shares the M3 series but is not confirmed, so it keeps merged rows.
const REPEATS_WRONG_ROW = new Set([6400]);

/** Longest wait for the print status to stop changing after the last page. Measured: about 2.4 s. */
const MAX_SETTLE_MS = 20000;

/** Largest roll size that the app accepts from the printer. The same limits apply to label files. */
const MAX_ROLL_MM = { width: 300, length: 500 };

export interface PrintJob {
  pages: PrintPage[];
  density: number;
  labelType: number;
  variant: PrintVariant;
  headDots: number;
}

export interface PrintProgress {
  page: number;
  pageCount: number;
  printed: number;
  total: number;
  message: string;
}

export interface LogEntry {
  time: number;
  dir: 'tx' | 'rx' | 'info' | 'error';
  text: string;
}

export class PrintError extends Error {
  constructor(readonly code: number) {
    super(code in PRINT_ERRORS ? t(PRINT_ERRORS[code]) : t('errors.printer.code', { code }));
    this.name = 'PrintError';
  }
}

interface Waiter {
  expect: number[];
  resolve: (p: Packet) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

type Listener = () => void;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class NiimbotClient {
  transport?: Transport;
  info: PrinterInfo = {};
  status: PrinterStatus = { updatedAt: 0 };
  rfid?: RfidInfo;
  paper?: PaperInfo;
  /** False when the printer answered that it does not support the paper info command. */
  paperInfoSupported?: boolean;
  printing = false;
  log: LogEntry[] = [];
  /** Called for each new log line, for the troubleshooting log. */
  onLog?: (entry: LogEntry) => void;
  /** Time for the connection to accept one packet. A printer that stops reading data must not block the app. */
  writeTimeoutMs = 10000;

  private parser = new PacketParser();
  private waiters: Waiter[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  private heartbeatTimer?: ReturnType<typeof setInterval>;
  private listeners = new Set<Listener>();
  private lastPrintError?: PrintError;
  private rollTimer?: ReturnType<typeof setTimeout>;

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  private addLog(dir: LogEntry['dir'], text: string): void {
    const entry = { time: Date.now(), dir, text };
    this.log.push(entry);
    try {
      this.onLog?.(entry);
    } catch {
      // The troubleshooting log must not stop the printer.
    }
    // Long enough for a support bundle to hold a whole print with its connection.
    if (this.log.length > 3000) this.log.splice(0, this.log.length - 3000);
  }

  get connected(): boolean {
    return Boolean(this.transport);
  }

  async connect(transport: Transport): Promise<PrinterInfo> {
    await this.disconnect();
    this.transport = transport;
    this.parser.reset();
    transport.onData = (data) => this.handleData(data);
    transport.onClose = () => this.handleClose();
    this.addLog('info', `Connected to ${transport.name} over ${transport.kind}`);

    try {
      await this.request(Req.Connect, [1], [Res.Connect], 1000, true);
    } catch {
      // Some models do not answer the connect request. They still accept commands.
    }
    await this.refreshInfo();
    if (this.info.model?.rfid !== false) await this.readRfid().catch(() => undefined);
    await this.readPaperInfo().catch(() => undefined);
    await this.heartbeat().catch(() => undefined);
    this.heartbeatTimer = setInterval(() => {
      if (!this.printing) void this.heartbeat().catch(() => undefined);
    }, 3000);
    this.emit();
    return this.info;
  }

  async disconnect(): Promise<void> {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = undefined;
    const transport = this.transport;
    this.transport = undefined;
    if (transport) {
      transport.onClose = undefined;
      transport.onData = undefined;
      await transport.close().catch(() => undefined);
      this.addLog('info', 'Disconnected');
    }
    this.rejectAll(new Error(t('errors.printer.disconnected')));
    this.resetState();
    this.emit();
  }

  private handleClose(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = undefined;
    this.transport = undefined;
    this.addLog('error', 'The printer connection closed');
    this.rejectAll(new Error(t('errors.printer.connectionClosed')));
    this.resetState();
    this.emit();
  }

  private resetState(): void {
    if (this.rollTimer) clearTimeout(this.rollTimer);
    this.rollTimer = undefined;
    this.info = {};
    this.status = { updatedAt: 0 };
    this.rfid = undefined;
    this.paper = undefined;
    this.paperInfoSupported = undefined;
  }

  private rejectAll(err: Error): void {
    for (const w of this.waiters.splice(0)) {
      clearTimeout(w.timer);
      w.reject(err);
    }
  }

  private handleData(data: Uint8Array): void {
    for (const packet of this.parser.push(data)) {
      this.addLog('rx', `${packet.command.toString(16).padStart(2, '0')} [${toHex(packet.data)}]`);
      if (packet.command === Res.PrintError) {
        const err = new PrintError(packet.data[0] ?? 0);
        this.lastPrintError = err;
        this.addLog('error', err.message);
        this.rejectAll(err);
        continue;
      }
      if (packet.command === Res.NotSupported) {
        const w = this.waiters.shift();
        if (w) {
          clearTimeout(w.timer);
          w.reject(new Error(t('errors.printer.notSupported')));
        }
        continue;
      }
      const idx = this.waiters.findIndex((w) => w.expect.includes(packet.command));
      if (idx >= 0) {
        const [w] = this.waiters.splice(idx, 1);
        clearTimeout(w.timer);
        w.resolve(packet);
      }
    }
  }

  private async write(bytes: Uint8Array): Promise<void> {
    if (!this.transport) throw new Error(t('errors.printer.notConnected'));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(t('errors.printer.writeTimeout'))), this.writeTimeoutMs);
    });
    try {
      await Promise.race([this.transport.write(bytes), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Sends one packet and waits for one of the expected response commands.
   * The signal stops the wait, so that the next request in the queue can go.
   */
  request(command: number, data: number[], expect: number[], timeoutMs = 2000, prefix = false, signal?: AbortSignal): Promise<Packet> {
    const run = async () => {
      if (!this.transport) throw new Error(t('errors.printer.notConnected'));
      if (signal?.aborted) throw new DOMException('Print cancelled', 'AbortError');
      const bytes = encodePacket(command, data, prefix);
      let waiter: Waiter | undefined;
      const response = new Promise<Packet>((resolve, reject) => {
        const remove = () => {
          signal?.removeEventListener('abort', onAbort);
          const i = waiter ? this.waiters.indexOf(waiter) : -1;
          if (i >= 0) this.waiters.splice(i, 1);
        };
        const onAbort = () => {
          clearTimeout(timer);
          remove();
          reject(new DOMException('Print cancelled', 'AbortError'));
        };
        const timer = setTimeout(() => {
          remove();
          reject(new Error(t('errors.printer.noResponse', { command: `0x${command.toString(16)}` })));
        }, timeoutMs);
        waiter = {
          expect,
          resolve: (p) => {
            signal?.removeEventListener('abort', onAbort);
            resolve(p);
          },
          reject: (e) => {
            signal?.removeEventListener('abort', onAbort);
            reject(e);
          },
          timer,
        };
        this.waiters.push(waiter);
        signal?.addEventListener('abort', onAbort, { once: true });
      });
      this.addLog('tx', `${command.toString(16).padStart(2, '0')} [${toHex(data)}]`);
      try {
        await this.write(bytes);
      } catch (err) {
        if (waiter) {
          clearTimeout(waiter.timer);
          const i = this.waiters.indexOf(waiter);
          if (i >= 0) this.waiters.splice(i, 1);
        }
        response.catch(() => undefined);
        throw err;
      }
      return response;
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }

  async getInfo(key: number): Promise<Uint8Array> {
    const p = await this.request(Req.PrinterInfo, [key], [Req.PrinterInfo + key], 1500);
    return p.data;
  }

  async refreshInfo(): Promise<PrinterInfo> {
    const info: PrinterInfo = {};
    const tryGet = async (key: number) => this.getInfo(key).catch(() => undefined);

    const model = await tryGet(InfoKey.ModelId);
    if (model && model.length >= 2) {
      info.modelId = readU16(model);
      info.model = findModelById(info.modelId);
    }
    const sw = await tryGet(InfoKey.SoftwareVersion);
    if (sw) info.firmware = formatVersion(sw);
    const hw = await tryGet(InfoKey.HardwareVersion);
    if (hw) info.hardware = formatVersion(hw);
    const sn = await tryGet(InfoKey.SerialNumber);
    if (sn) info.serialNumber = formatSerial(sn);
    const battery = await tryGet(InfoKey.BatteryLevel);
    if (battery && battery.length) info.batteryLevel = battery[0];
    const density = await tryGet(InfoKey.Density);
    if (density && density.length) info.density = density[0];
    const labelType = await tryGet(InfoKey.LabelType);
    if (labelType && labelType.length) info.labelType = labelType[0];
    const shutdown = await tryGet(InfoKey.AutoShutdownTime);
    if (shutdown && shutdown.length) info.autoShutdown = shutdown[0];
    const mac = await tryGet(InfoKey.BluetoothAddress);
    if (mac && mac.length >= 6) {
      info.bluetoothAddress = Array.from(mac.slice(0, 6)).reverse().map((b) => b.toString(16).padStart(2, '0')).join(':').toUpperCase();
    }
    this.info = info;
    this.emit();
    return info;
  }

  async heartbeat(): Promise<PrinterStatus> {
    const p = await this.request(Req.Heartbeat, [1], HEARTBEAT_RESPONSES, 1500);
    const prev = this.status;
    this.status = parseHeartbeat(p.data, this.info.modelId);
    if (this.status.batteryLevel !== undefined) this.info.batteryLevel = this.status.batteryLevel;
    // A closed cover, newly loaded labels or a new tag read can mean a different roll.
    const became = (a: boolean | undefined, b: boolean | undefined) => a === false && b === true;
    if (
      prev.updatedAt &&
      (became(prev.lidClosed, this.status.lidClosed) || became(prev.paperLoaded, this.status.paperLoaded) || became(prev.rfidRead, this.status.rfidRead))
    ) {
      this.scheduleRollRefresh();
    }
    this.emit();
    return this.status;
  }

  /** Reads the roll again after the printer has finished its own label calibration. */
  private scheduleRollRefresh(delayMs = 2500): void {
    if (this.rollTimer) clearTimeout(this.rollTimer);
    this.rollTimer = setTimeout(() => {
      this.rollTimer = undefined;
      if (!this.printing) void this.refreshRoll();
    }, delayMs);
  }

  /** Reads the RFID tag and the paper size of the loaded roll. */
  async refreshRoll(): Promise<void> {
    if (!this.transport) return;
    if (this.info.model?.rfid !== false) await this.readRfid().catch(() => undefined);
    await this.readPaperInfo().catch(() => undefined);
    this.emit();
  }

  /** Asks the printer for the size of the loaded labels (command 0x59, newer firmware only). */
  async readPaperInfo(): Promise<PaperInfo | undefined> {
    if (this.paperInfoSupported === false) return undefined;
    try {
      const p = await this.request(Req.GetPaperInfo, [1], [Res.GetPaperInfo], 1200);
      this.paperInfoSupported = true;
      this.paper = parsePaperInfo(p.data, this.info.modelId);
    } catch (err) {
      // Older firmware rejects the command or does not answer. Do not ask again on this connection.
      if (!(err instanceof PrintError)) this.paperInfoSupported = false;
      this.paper = undefined;
    }
    this.emit();
    return this.paper;
  }

  async readRfid(): Promise<RfidInfo> {
    const p = await this.request(Req.RfidInfo, [1], [Res.RfidInfo], 1500);
    this.rfid = parseRfid(p.data);
    this.emit();
    return this.rfid;
  }

  async setAutoShutdown(value: number): Promise<boolean> {
    const p = await this.request(Req.SetAutoShutdownTime, [value], [Res.SetAutoShutdownTime]);
    const ok = p.data[0] === 1;
    if (ok) this.info.autoShutdown = value;
    this.emit();
    return ok;
  }

  /** Sound types: 1 = Bluetooth connection sound, 2 = power sound. */
  async setSound(soundType: 1 | 2, enabled: boolean): Promise<boolean> {
    const p = await this.request(Req.SoundSettings, [1, soundType, enabled ? 1 : 0], [Res.SoundSettings]);
    return p.data[0] === 1 || p.data.length > 0;
  }

  /** Feeds labels until the printer finds the label gap or mark. */
  async calibrate(labelType: number): Promise<boolean> {
    const p = await this.request(Req.LabelPositioningCalibration, [labelType], [Res.LabelPositioningCalibration], 15000);
    return p.data[0] === 1;
  }

  async print(job: PrintJob, onProgress?: (p: PrintProgress) => void, signal?: AbortSignal): Promise<void> {
    if (!this.transport) throw new Error(t('errors.printer.notConnected'));
    if (this.printing) throw new Error(t('errors.printer.jobInProgress'));
    this.printing = true;
    this.lastPrintError = undefined;
    this.emit();

    const total = job.pages.reduce((n, p) => n + p.copies, 0);
    if (total > MAX_LABELS_PER_JOB) {
      this.printing = false;
      this.emit();
      throw new Error(t('errors.printer.tooManyLabels', { max: MAX_LABELS_PER_JOB.toLocaleString('en-AU') }));
    }
    const report = (page: number, printed: number, message: string) =>
      onProgress?.({ page, pageCount: job.pages.length, printed, total, message });
    const started = Date.now();
    // The job settings only. The image is the content of the label.
    this.addLog('info', `Print job: ${job.pages.length} pages, ${total} labels, density ${job.density}, label type ${job.labelType}, variant ${job.variant}, head ${job.headDots} dots`);
    // Once per job, not per page: without a known model the rows stay merged.
    if (!this.info.model) this.addLog('info', 'The printer model is unknown, so rows are merged.');
    const checkAbort = () => {
      if (this.lastPrintError) throw this.lastPrintError;
      if (signal?.aborted) throw new DOMException('Print cancelled', 'AbortError');
    };

    const oneLabelPerPage = job.variant === 'b21s';

    try {
      report(0, 0, t('device.progress.preparing'));
      // The B21S keeps the error state of a job that failed and then rejects every command with 06.
      if (oneLabelPerPage) await this.request(Req.CancelPrint, [1], [Res.CancelPrint], 1000).catch(() => undefined);
      await this.request(Req.SetDensity, [job.density], [Res.SetDensity]);
      await this.request(Req.SetLabelType, [job.labelType], [Res.SetLabelType]);
      // Two bytes for the B21S hold the number of pages. With the one-byte form the printer does not
      // know how many pages the job has and feeds the next label after the last page.
      const startData = job.variant === 'modern' ? [...u16(total), 0, 0, 0, 0, 0] : oneLabelPerPage ? u16(total) : [1];
      // 00 means that the printer did not start the job. Earlier versions went on and reported a job
      // that printed nothing as finished. Cancel print clears the state of an earlier job, then try once more.
      if ((await this.request(Req.PrintStart, startData, [Res.PrintStart])).data[0] === 0) {
        this.addLog('info', 'The printer did not start the job. Cancelling and trying again.');
        await this.request(Req.CancelPrint, [1], [Res.CancelPrint], 1000).catch(() => undefined);
        if ((await this.request(Req.PrintStart, startData, [Res.PrintStart])).data[0] === 0) throw new Error(t('errors.printer.jobRefused'));
      }
      await this.sendDroppedPacket();

      let done = 0;
      for (let i = 0; i < job.pages.length; i++) {
        checkAbort();
        const page = job.pages[i];
        const copies = page.copies;
        // Render each page only when it is needed, so that a large job does not keep every image in memory.
        const image = typeof page.image === 'function' ? await page.image() : page.image;
        this.addLog('info', `Page ${i + 1}: image ${image.cols} x ${image.rows} dots, ${page.copies} copies`);
        checkAbort();
        report(i + 1, done, t('device.progress.sending', { page: i + 1, total: job.pages.length }));

        if (oneLabelPerPage) {
          // This firmware ignores the copy field of the page size, so every copy is a page of its own.
          for (let copy = 0; copy < copies; copy++) {
            checkAbort();
            await this.sendPage(image, job, 1, checkAbort, signal);
            done++;
          }
          report(i + 1, done, t('device.progress.printing', { page: i + 1, total: job.pages.length }));
          continue;
        }
        await this.sendPage(image, job, copies, checkAbort, signal);

        done += copies;
        await this.waitForPrinted(done, copies, (printed) => report(i + 1, printed, t('device.progress.printing', { page: i + 1, total: job.pages.length })), signal);
      }

      if (oneLabelPerPage) {
        // The head keeps feeding for about two seconds after the last page and the page counter
        // reaches its value before the feed ends. Print end sent in that time stops the feed in the
        // middle of the label, so wait until the status stops changing.
        await this.waitForSettled(signal);
      }
      report(job.pages.length, total, t('device.progress.finishing'));
      for (let attempt = 0; attempt < 30; attempt++) {
        const r = await this.request(Req.PrintEnd, [1], [Res.PrintEnd]);
        if (r.data[0] === 1) break;
        await sleep(100);
      }
      await this.sendDroppedPacket();
      report(job.pages.length, total, t('device.progress.done'));
      this.addLog('info', `Print job finished in ${Date.now() - started} ms`);
    } catch (err) {
      this.addLog('error', (err as Error).message);
      if (this.transport) {
        await this.request(Req.CancelPrint, [1], [Res.CancelPrint], 1000).catch(() => undefined);
        await this.request(Req.PrintEnd, [1], [Res.PrintEnd], 1000).catch(() => undefined);
      }
      throw err;
    } finally {
      this.printing = false;
      this.emit();
    }
  }

  /**
   * Sends one page: Page start, the page size, the image rows and Page end.
   * `copies` is the number of labels of this page. The B21S prints one page for
   * each copy, so it is called with 1 for every copy and the copy count stays out
   * of the page size.
   */
  private async sendPage(
    image: MonoImage,
    job: PrintJob,
    copies: number,
    checkAbort: () => void,
    signal?: AbortSignal,
  ): Promise<void> {
    if (job.variant === 'd110') {
      await this.request(Req.PrintClear, [1], [Res.PrintClear]).catch(() => undefined);
    }
    await this.request(Req.PageStart, [1], [Res.PageStart]);
    if (job.variant === 'modern') {
      await this.request(Req.SetPageSize, [...u16(image.rows), ...u16(image.cols), ...u16(copies)], [Res.SetPageSize]);
    } else if (job.variant === 'b21s') {
      // Six bytes, with the label count of this page, which is always 1.
      await this.request(Req.SetPageSize, [...u16(image.rows), ...u16(image.cols), 0, 1], [Res.SetPageSize]);
    } else {
      await this.request(Req.SetPageSize, [...u16(image.rows), ...u16(image.cols)], [Res.SetPageSize]);
      await this.request(Req.PrintQuantity, u16(copies), [Res.PrintQuantity]);
    }

    // A model found from the Bluetooth name has no model ID, so its IDs count too. An unknown model keeps merged rows; print() logs that once per job.
    const ids = this.info.modelId !== undefined ? [this.info.modelId] : (this.info.model?.ids ?? []);
    const mergeRows = !ids.some((id) => REPEATS_WRONG_ROW.has(id));
    const rows = imageToRowPackets(image, job.headDots, mergeRows);
    await this.sendRaw(rows, signal, job.variant === 'b21s');

    // Over Bluetooth the system queues the rows and sends them after write() returns, so the printer
    // answers Page end only when it has all the rows. A link sends about one packet per connection
    // event, which can be 30 ms or more, so allow time for each row. The deadline is for all the
    // attempts together, and Cancel stops the wait.
    const pageEndDeadline = Date.now() + Math.min(5000 + rows.length * 50, MAX_PAGE_END_MS);
    // One wait covers the whole deadline, so that a late answer always finds it. Page end is also
    // sent again every second over Bluetooth: the printer can answer only after a further packet.
    // The queue is held by the wait, so these packets go straight to the link, one at a time, and the
    // last one finishes before the next request writes.
    let nudging: Promise<void> = Promise.resolve();
    const nudge = this.transport?.kind === 'bluetooth'
      ? setInterval(() => {
        if (!this.transport) return;
        nudging = nudging.then(() => {
          this.addLog('tx', `${Req.PageEnd.toString(16)} [01]`);
          return this.write(encodePacket(Req.PageEnd, [1]));
        }).catch(() => undefined);
      }, 1000)
      : undefined;
    let pageEnded = false;
    try {
      while (!pageEnded) {
        checkAbort();
        const remaining = pageEndDeadline - Date.now();
        if (remaining <= 0) break;
        const r = await this.request(Req.PageEnd, [1], [Res.PageEnd], remaining, false, signal);
        pageEnded = r.data[0] === 1;
        if (!pageEnded) await sleep(50);
      }
    } finally {
      clearInterval(nudge);
      await nudging;
    }
    if (!pageEnded) throw new Error(t('errors.printer.pageNotAccepted'));
  }

  /**
   * The B21 Pro over Bluetooth ignores the first packet after Print start and
   * after Print end (found by niimbluelib, issue #9). A Print status request
   * that needs no answer takes that place, so that Page start, or the next
   * request after a print, is not lost. Other printers and USB are not changed.
   */
  private async sendDroppedPacket(): Promise<void> {
    if (this.transport?.kind !== 'bluetooth' || !DROPS_PACKET_AFTER_PRINT.has(this.info.model?.name ?? '')) return;
    const run = async () => {
      this.addLog('tx', `${Req.PrintStatus.toString(16)} [01], no answer expected`);
      await this.write(encodePacket(Req.PrintStatus, [1]));
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }

  /**
   * Sends packets that have no response, such as image rows. The log gets one
   * line for the block with its timing, not the rows: they hold the content of
   * the label. `paced` uses the speed that the B21S reports in its status data
   * itself: 20 ms between packets and a 15 ms pause after every 40 packets.
   */
  private async sendRaw(packets: Uint8Array[], signal?: AbortSignal, paced = false): Promise<void> {
    const base = this.transport?.packetIntervalMs ?? 0;
    const interval = paced ? Math.max(20, base) : base;
    const run = async () => {
      const start = Date.now();
      let sent = 0;
      let slowest = 0;
      try {
        for (const p of packets) {
          if (signal?.aborted) throw new DOMException('Print cancelled', 'AbortError');
          if (this.lastPrintError) throw this.lastPrintError;
          const before = Date.now();
          await this.write(p);
          slowest = Math.max(slowest, Date.now() - before);
          sent++;
          if (interval) await sleep(interval);
          if (paced && sent % 40 === 0) await sleep(15);
        }
      } finally {
        this.addLog('tx', rowSummary(packets, sent, Date.now() - start, slowest, interval));
      }
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }

  /**
   * Polls the print status until the printer reports the expected label count.
   * Some firmware counts labels for the whole job, other firmware counts them
   * for the current page only, so both are accepted.
   */
  private async waitForPrinted(target: number, pageCopies: number, onCount: (n: number) => void, signal?: AbortSignal): Promise<void> {
    const deadline = Date.now() + 20000 + pageCopies * 8000;
    let sawWork = false;
    while (Date.now() < deadline) {
      if (signal?.aborted) throw new DOMException('Print cancelled', 'AbortError');
      if (this.lastPrintError) throw this.lastPrintError;
      const p = await this.request(Req.PrintStatus, [1], [Res.PrintStatus], 1500).catch((e) => {
        if (e instanceof PrintError) throw e;
        return undefined;
      });
      if (p && p.data.length >= 2) {
        const page = readU16(p.data);
        const progress1 = p.data[2] ?? 100;
        const progress2 = p.data[3] ?? 100;
        if (progress1 < 100 || progress2 < 100) sawWork = true;
        onCount(Math.min(page, target));
        if (page >= target) return;
        if (sawWork && page >= pageCopies && progress1 >= 100 && progress2 >= 100) return;
      }
      await sleep(300);
    }
    this.addLog('info', 'The printer did not report the label count in time. Continuing.');
  }

  /**
   * Polls the print status until three answers in a row are the same, which is when the printer has
   * finished feeding the labels of the job.
   * The page count reaches the number of pages about 300 ms before the feed ends, so Print end sent
   * at that moment leaves a label half fed. The B21S needs this rule; see docs/protocol.md.
   */
  private async waitForSettled(signal?: AbortSignal): Promise<void> {
    const deadline = Date.now() + MAX_SETTLE_MS;
    let last: string | undefined;
    let same = 0;
    let pages = 0;
    const started = Date.now();
    while (Date.now() < deadline) {
      if (signal?.aborted) throw new DOMException('Print cancelled', 'AbortError');
      if (this.lastPrintError) throw this.lastPrintError;
      const p = await this.request(Req.PrintStatus, [1], [Res.PrintStatus], 1500).catch((e) => {
        // A lost connection ends the wait now, not at the deadline.
        if (e instanceof PrintError || !this.transport) throw e;
        return undefined;
      });
      if (p && p.data.length > 0) {
        pages = p.data.length >= 2 ? readU16(p.data) : pages;
        const answer = toHex(p.data);
        if (answer === last) {
          same++;
          if (same >= 2) {
            this.addLog('info', `Print status settled after ${Date.now() - started} ms, ${pages} page(s) counted by the printer`);
            return;
          }
        } else {
          last = answer;
          same = 0;
        }
      }
      await sleep(150);
    }
    this.addLog('info', 'The print status did not settle in time. Continuing.');
  }
}

/**
 * A log line for a block of image rows: the row range and the packet counts by
 * command, without the image data.
 */
export function rowSummary(packets: Uint8Array[], sent: number, ms: number, slowestMs: number, intervalMs: number): string {
  const counts = new Map<number, number>();
  let first: number | undefined;
  let last: number | undefined;
  let bytes = 0;
  for (const p of packets) {
    // Some connections put 0x03 before the 55 55 header.
    const o = p[0] === 0x03 ? 1 : 0;
    const command = p[o + 2];
    counts.set(command, (counts.get(command) ?? 0) + 1);
    bytes += p.length;
    // Row packets start with the row number (u16) after the command and the length.
    if (p.length >= o + 6) {
      const row = (p[o + 4] << 8) | p[o + 5];
      first = first === undefined ? row : Math.min(first, row);
      last = last === undefined ? row : Math.max(last, row);
    }
  }
  const kinds = [...counts].map(([c, n]) => `${c.toString(16).padStart(2, '0')} x${n}`).join(', ');
  const rows = first !== undefined ? `rows ${first}-${last}, ` : '';
  return `image ${rows}${sent}/${packets.length} packets (${kinds}), ${bytes} bytes, ${ms} ms, slowest write ${slowestMs} ms, interval ${intervalMs} ms, image data not logged`;
}

function formatVersion(data: Uint8Array): string {
  if (data.length >= 2) return (readU16(data) / 100).toFixed(2);
  return String(data[0] ?? '');
}

function formatSerial(data: Uint8Array): string {
  const printable = Array.from(data).every((b) => b >= 0x20 && b < 0x7f);
  if (printable && data.length > 0) return new TextDecoder().decode(data);
  return toHex(data).replace(/ /g, '').toUpperCase();
}

/**
 * Models whose heartbeat cover byte is the other way round: 1 means closed.
 * They are the D11, Fust, D11S, B3S P, A8 P, S6 P, B16, D110, D101, B18, H1,
 * H1S and C1. The list comes from the heartbeat notes at printers.niim.blue.
 */
const COVER_BYTE_INVERTED = new Set([512, 513, 514, 272, 273, 274, 1792, 2304, 2560, 3584, 3840, 4352, 5120]);

export function parseHeartbeat(d: Uint8Array, modelId?: number): PrinterStatus {
  let closing: number | undefined;
  let power: number | undefined;
  let paper: number | undefined;
  let rfid: number | undefined;
  switch (d.length) {
    case 20:
      paper = d[18];
      rfid = d[19];
      break;
    case 19:
      closing = d[15];
      power = d[16];
      paper = d[17];
      rfid = d[18];
      break;
    case 13:
      closing = d[9];
      power = d[10];
      paper = d[11];
      rfid = d[12];
      break;
    case 10:
      closing = d[8];
      power = d[9];
      rfid = d[8];
      break;
    case 9:
      closing = d[8];
      break;
  }
  const inverted = modelId !== undefined && COVER_BYTE_INVERTED.has(modelId);
  return {
    lidClosed: closing === undefined ? undefined : (closing === 0) !== inverted,
    paperLoaded: paper === undefined ? undefined : paper === 0,
    rfidRead: rfid === undefined ? undefined : rfid !== 0,
    batteryLevel: power,
    updatedAt: Date.now(),
  };
}

/** Printable ASCII only, at most 64 characters. Tag data comes from the label roll. */
function tagText(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '')).join('').slice(0, 64);
}

export function parseRfid(d: Uint8Array): RfidInfo {
  if (d.length === 0 || d[0] === 0) return { present: false };
  try {
    const uuid = toHex(d.slice(0, 8)).replace(/ /g, '');
    let i = 8;
    const barcodeLen = d[i++];
    const barcode = tagText(d.slice(i, i + barcodeLen));
    i += barcodeLen;
    const serialLen = d[i++];
    const serial = tagText(d.slice(i, i + serialLen));
    i += serialLen;
    const totalLabels = readU16(d, i);
    const usedLabels = readU16(d, i + 2);
    const type = d[i + 4];
    return { present: true, uuid, barcode, serial, totalLabels, usedLabels, type };
  } catch {
    return { present: true };
  }
}

/** Model IDs whose paper info includes the gap in the total height. */
// 785 is the B21 Pro. 4608 is the M2 H: it reports a 50 × 30 mm roll with a
// 3 mm gap as 50 × 33 mm and a 34 × 25 mm roll as 34 × 28 mm.
const HEIGHT_INCLUDES_GAP = new Set([785, 4608]);

/**
 * Parses the 0x69 paper info response. The 18-byte layout is: gap (dots),
 * total height (dots), paper type, gap (0.1 mm), total height (0.1 mm),
 * width (dots), width (0.1 mm), direction, tail (dots), tail (0.1 mm).
 * Shorter responses do not hold a usable size.
 */
export function parsePaperInfo(d: Uint8Array, modelId?: number): PaperInfo | undefined {
  if (d.length !== 18) return undefined;
  const gapDots = readU16(d, 0);
  let lengthDots = readU16(d, 2);
  const labelType = d[4];
  const gapMm = readU16(d, 5) / 10;
  let lengthMm = readU16(d, 7) / 10;
  const widthDots = readU16(d, 9);
  const widthMm = readU16(d, 11) / 10;
  const tailMm = readU16(d, 16) / 10;
  if (modelId !== undefined && HEIGHT_INCLUDES_GAP.has(modelId)) {
    lengthMm -= gapMm;
    lengthDots -= gapDots;
  }
  // A size outside the label limits is not a real roll. Do not use it.
  if (widthMm <= 0 || lengthMm <= 0 || widthMm > MAX_ROLL_MM.width || lengthMm > MAX_ROLL_MM.length) return undefined;
  return { widthMm, lengthMm, gapMm, tailMm, labelType, widthDots, lengthDots };
}

/** Battery value to a percentage. Older models report a level from 1 to 4. */
export function batteryPercent(level: number | undefined): number | undefined {
  if (level === undefined) return undefined;
  if (level <= 4) return Math.round((level / 4) * 100);
  return Math.min(100, level);
}
