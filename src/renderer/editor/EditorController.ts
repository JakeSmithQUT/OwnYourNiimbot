import {
  ActiveSelection,
  Canvas,
  Ellipse,
  FabricImage,
  FabricObject,
  Group,
  IText,
  Line,
  loadSVGFromString,
  Point,
  Rect,
  Textbox,
  util,
  type TPointerEventInfo,
} from 'fabric';
import { LabelBarcode, LabelTable, barcodeFormat, renderBars } from './objects';
import { oyn, type OynData } from './render';
import { DEFAULT_IMAGE_SETTINGS, loadImage, processImage, type ImageSettings } from './imageProcessing';
import { fitInside } from './imageFit';
import { dateElementText, formatDate, formatSerial, type SerialSettings } from './placeholders';
import { mmToUnits, ptToUnits, UNITS_PER_MM } from './units';
import { outsideArea, type PrintArea } from '../../printer/printArea';
import { clampRect, DEFAULT_PDF_SETTINGS, type PdfData, type PdfRect } from './pdfData';
import { openPdf, pdfBitmap } from './pdf';
import { t } from '../i18n';
import { isMacPlatform, type TextEditAction } from './shortcuts';

export const SERIAL_PROPS = ['oyn'];
FabricObject.customProperties = ['oyn'];

const ACCENT = '#2563eb';
FabricObject.ownDefaults.transparentCorners = false;
FabricObject.ownDefaults.cornerColor = '#ffffff';
FabricObject.ownDefaults.cornerStrokeColor = ACCENT;
FabricObject.ownDefaults.borderColor = ACCENT;
FabricObject.ownDefaults.cornerStyle = 'circle';
FabricObject.ownDefaults.cornerSize = 10;
FabricObject.ownDefaults.padding = 2;
FabricObject.ownDefaults.borderScaleFactor = 1.5;

// Cursor moves in a text that is being edited. Fabric moves by word with Alt
// and to the line start or end with Cmd, as on macOS. On Windows and Linux,
// Ctrl+Left and Ctrl+Right move by word, and Ctrl+Home and Ctrl+End go to the
// start and end of the text, as in other programs.
const MAC = isMacPlatform();
interface TextCursorMoves {
  _move(e: KeyboardEvent, prop: 'selectionStart' | 'selectionEnd', direction: 'Left' | 'Right'): boolean;
  moveCursorLeftWithoutShift(e: KeyboardEvent): boolean;
  moveCursorRightWithoutShift(e: KeyboardEvent): boolean;
  findWordBoundaryLeft(index: number): number;
  findWordBoundaryRight(index: number): number;
  _text: string[];
  selectionStart: number;
  selectionEnd: number;
}
const textCursor = IText.prototype as unknown as TextCursorMoves;
const fabricMove = textCursor._move;
const fabricLeft = textCursor.moveCursorLeftWithoutShift;
const fabricRight = textCursor.moveCursorRightWithoutShift;
// Fabric only ends a selection on Home or End. Then go on to the line or text start or end, as other programs do.
textCursor.moveCursorLeftWithoutShift = function (this: TextCursorMoves, e) {
  if (e.keyCode === 36) this.selectionEnd = this.selectionStart;
  return fabricLeft.call(this, e);
};
textCursor.moveCursorRightWithoutShift = function (this: TextCursorMoves, e) {
  if (e.keyCode === 35) this.selectionStart = this.selectionEnd;
  return fabricRight.call(this, e);
};
textCursor._move = function (this: TextCursorMoves, e, prop, direction) {
  if (!MAC && e.ctrlKey && !e.altKey && !e.metaKey) {
    let next: number | undefined;
    if (e.keyCode === 35 || e.keyCode === 36) next = direction === 'Left' ? 0 : this._text.length;
    else if (e.keyCode === 37 || e.keyCode === 39) next = direction === 'Left' ? this.findWordBoundaryLeft(this[prop]) : this.findWordBoundaryRight(this[prop]);
    if (next !== undefined) {
      if (this[prop] === next) return false;
      this[prop] = next;
      return true;
    }
  }
  return fabricMove.call(this, e, prop, direction);
};

/** Text styles that the properties panel buttons and Ctrl+B, Ctrl+I and Ctrl+U turn on and off. */
export type TextStyleName = 'bold' | 'italic' | 'underline' | 'linethrough';

type TextStyleProp = 'fontWeight' | 'fontStyle' | 'underline' | 'linethrough';

const TEXT_STYLES: Record<TextStyleName, { prop: TextStyleProp; on: string | boolean; off: string | boolean; isOn: (v: unknown) => boolean }> = {
  bold: { prop: 'fontWeight', on: 'bold', off: 'normal', isOn: (v) => v === 'bold' || Number(v) >= 600 },
  italic: { prop: 'fontStyle', on: 'italic', off: 'normal', isOn: (v) => v === 'italic' || v === 'oblique' },
  underline: { prop: 'underline', on: true, off: false, isOn: (v) => v === true },
  linethrough: { prop: 'linethrough', on: true, off: false, isOn: (v) => v === true },
};

/** Text, character styles and selection of a text element, for undo while it is edited. */
interface TextSnap {
  text: string;
  styles: string;
  start: number;
  end: number;
}

interface TextUndo {
  target: IText;
  stack: TextSnap[];
  index: number;
  /** Time of the last step, so that fast typing becomes one step. */
  at: number;
  typing: boolean;
}

/** Typing with pauses shorter than this is one undo step. */
const TYPING_STEP_MS = 800;

type Listener = () => void;

/** Element types that can replace another element. */
export type ElementKind =
  | 'text'
  | 'barcode'
  | 'qrcode'
  | 'image'
  | 'date'
  | 'serial'
  | 'table'
  | 'rect'
  | 'rounded'
  | 'circle'
  | 'line'
  | 'vline'
  | 'symbol'
  | 'pdf';

/** A right-click on an element of the label. The position is in window coordinates. */
export interface ContextMenuRequest {
  x: number;
  y: number;
  target: FabricObject;
}

/** Image or symbol for a replacement. Other element types need no source. */
export interface ReplaceSource {
  dataUrl?: string;
  svg?: string;
  name?: string;
  /** A PDF data URL for a PDF element, and its page number. */
  pdf?: string;
  page?: number;
}

/** A new crop for a PDF element from crop mode: the crop, the width of the element in units and its new centre. */
export interface PdfCropResult {
  crop: PdfRect;
  width: number;
  center: Point;
}

/** The data of a PDF element. */
export function pdfOf(obj: FabricObject): PdfData {
  return oyn(obj) as unknown as PdfData;
}

/** PDF elements keep their aspect ratio, so they have only the corner handles. */
function setupPdfControls(obj: FabricObject): void {
  obj.setControlsVisibility({ ml: false, mr: false, mt: false, mb: false });
}

/** Changes of a PDF element that need the page drawn again. */
interface PdfChange {
  pdf?: string;
  name?: string;
  page?: number;
  pageCount?: number;
  crop?: PdfRect;
  settings?: ImageSettings;
  /** New width of the element in units. The height follows from the crop. Without it, the scale stays. */
  width?: number;
  center?: Point;
}

/** Centre, size and rotation of an element in label units. */
interface Box {
  center: Point;
  w: number;
  h: number;
  angle: number;
}

const TEXT_STYLE = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'underline', 'linethrough', 'textAlign', 'fill', 'lineHeight', 'charSpacing'] as const;

const DEFAULT_SERIAL: SerialSettings = { start: 1, step: 1, digits: 4, prefix: 'SN-', suffix: '' };

export type AlignOp = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';

const HISTORY_LIMIT = 100;
/** Largest picture of one PDF element on screen, in pixels. Prints are drawn apart from it. */
const PDF_SCREEN_PIXELS = 8_000_000;
/** The smallest zoom. A 500 mm long label still fits a small window. */
const MIN_ZOOM = 0.1;
/**
 * Room around the label on the canvas, in screen pixels, so that the handles
 * of an element at the edge (the rotate handle is 40 px out) stay visible and
 * usable. The label itself is clipped to its shape. On a side where elements
 * go past the label, the room grows to take them in, up to MAX_CANVAS_MARGIN.
 */
export const CANVAS_MARGIN = 56;
const MAX_CANVAS_MARGIN = 3000;

export class EditorController {
  canvas?: Canvas;
  widthMm = 50;
  heightMm = 30;
  zoom = 4;
  /** Rounded corners of the label on screen. */
  cornerRadiusMm = 0;
  snapToGrid = true;
  gridMm = 0.5;
  /** Dots per mm of the selected printer. Used to process images at print resolution. */
  dotsPerMm = 8;
  version = 0;
  /** The PDF element in crop mode, if any. It is hidden on the canvas while the crop overlay shows. */
  cropping?: FabricImage;
  private pdfJobs = new WeakMap<FabricObject, number>();
  private pdfViewTimer?: ReturnType<typeof setTimeout>;
  /** Room on each side of the label on the canvas, in screen pixels. */
  private margins = { l: CANVAS_MARGIN, t: CANVAS_MARGIN, r: CANVAS_MARGIN, b: CANVAS_MARGIN };

  private listeners = new Set<Listener>();
  private contentListeners = new Set<Listener>();
  private menuListeners = new Set<(req: ContextMenuRequest) => void>();
  private imageListeners = new Set<(target: FabricImage) => void>();
  private history: string[] = [];
  private historyIndex = -1;
  private suspendHistory = false;
  private historyTimer?: ReturnType<typeof setTimeout>;
  /** The history step that waits for historyTimer. */
  private pendingCommit?: () => void;
  private clipboard?: FabricObject;
  private guides: { x?: number; y?: number } = {};
  /** Undo steps inside the text that is being edited. */
  private textUndo?: TextUndo;
  private restoringText = false;

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Called when the label content changes. Selection changes do not count. */
  onContentChange(fn: Listener): () => void {
    this.contentListeners.add(fn);
    return () => this.contentListeners.delete(fn);
  }

  /** Called when the user right-clicks an element. */
  onContextMenu(fn: (req: ContextMenuRequest) => void): () => void {
    this.menuListeners.add(fn);
    return () => this.menuListeners.delete(fn);
  }

  /** Called when the user double-clicks an image element. */
  onImageDoubleClick(fn: (target: FabricImage) => void): () => void {
    this.imageListeners.add(fn);
    return () => this.imageListeners.delete(fn);
  }

  /** Notifies React that something changed. */
  emit(): void {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  attach(el: HTMLCanvasElement): void {
    this.detach();
    const canvas = new Canvas(el, {
      preserveObjectStacking: true,
      backgroundColor: '#ffffff',
      selectionColor: 'rgba(37, 99, 235, 0.08)',
      selectionBorderColor: ACCENT,
      selectionLineWidth: 1,
      stopContextMenu: true,
      fireRightClick: true,
      uniformScaling: false,
      // Handles are drawn after the label clip, so that they show outside the label.
      controlsAboveOverlay: true,
    });
    this.canvas = canvas;
    canvas.on('selection:created', () => this.emit());
    canvas.on('selection:updated', () => this.emit());
    canvas.on('selection:cleared', () => this.emit());
    canvas.on('object:added', (e) => {
      if (e.target && oyn(e.target).kind === 'pdf') setupPdfControls(e.target);
      this.recordHistory();
      this.updateMargins();
    });
    // PDF elements always scale with the same factor on both sides, also with Shift.
    canvas.on('before:transform', ({ transform }) => {
      const pdf = oyn(transform.target).kind === 'pdf';
      canvas.uniformScaling = pdf;
      canvas.uniScaleKey = pdf ? null : 'shiftKey';
    });
    canvas.on('object:removed', () => {
      this.recordHistory();
      this.updateMargins();
    });
    canvas.on('object:modified', (e) => {
      if (e.target) this.normaliseScale(e.target);
      this.recordHistory();
      this.updateMargins();
      this.emit();
    });
    canvas.on('text:changed', (e) => {
      if (!this.restoringText) this.pushTextUndo(e.target, true);
      this.recordHistory(true);
      this.emit();
    });
    canvas.on('text:editing:entered', (e) => this.startTextUndo(e.target));
    canvas.on('text:editing:exited', () => {
      this.textUndo = undefined;
      this.emit();
    });
    canvas.on('text:selection:changed', (e) => {
      this.keepTextUndoSelection(e.target);
      // The properties panel shows the style of the selected characters.
      this.emit();
    });
    canvas.on('object:moving', (e) => this.handleMoving(e.target));
    canvas.on('mouse:up', () => {
      if (this.guides.x !== undefined || this.guides.y !== undefined) {
        this.guides = {};
        canvas.requestRenderAll();
      }
    });
    canvas.on('after:render', () => this.drawGuides());
    canvas.on('mouse:dblclick', (e: TPointerEventInfo) => {
      if (e.target instanceof LabelTable || e.target instanceof LabelBarcode) this.emit();
      const target = e.target;
      if (target instanceof FabricImage && this.kindOf(target) === 'image') for (const fn of this.imageListeners) fn(target);
      if (target instanceof FabricImage && this.kindOf(target) === 'pdf') this.startCrop(target);
    });
    canvas.on('contextmenu', ({ e, target }) => {
      if (!target || (target as { isEditing?: boolean }).isEditing) return;
      // Select the element under the pointer, unless it is part of the current selection.
      if (canvas.getActiveObject() !== target) {
        canvas.setActiveObject(target);
        canvas.requestRenderAll();
        this.emit();
      }
      const { clientX, clientY } = e as MouseEvent;
      for (const fn of this.menuListeners) fn({ x: clientX, y: clientY, target });
    });
    this.applySize();
  }

  detach(): void {
    // The content is gone with the canvas, so a waiting history step would save an empty label.
    this.cancelPendingHistory();
    if (this.canvas) {
      void this.canvas.dispose();
      this.canvas = undefined;
    }
  }

  // ---------- size and zoom ----------

  setLabelSize(widthMm: number, heightMm: number): void {
    this.widthMm = widthMm;
    this.heightMm = heightMm;
    this.applySize();
    this.emit();
  }

  /** Rounds the corners of the label on screen, like the label roll. */
  setCornerRadius(mm: number): void {
    if (mm === this.cornerRadiusMm) return;
    this.cornerRadiusMm = mm;
    this.applySize();
  }

  setZoom(zoom: number): void {
    this.zoom = Math.max(MIN_ZOOM, Math.min(40, zoom));
    this.applySize();
    this.emit();
    if (this.pdfViewTimer) clearTimeout(this.pdfViewTimer);
    this.pdfViewTimer = setTimeout(() => void this.refreshPdfViews(), 250);
  }

  fitZoom(viewWidth: number, viewHeight: number): void {
    const room = 2 * CANVAS_MARGIN;
    const z = Math.min((viewWidth - room) / mmToUnits(this.widthMm), (viewHeight - room) / mmToUnits(this.heightMm));
    this.setZoom(Math.max(MIN_ZOOM, Math.min(20, z)));
  }

  private applySize(): void {
    if (!this.canvas) return;
    const w = mmToUnits(this.widthMm);
    const h = mmToUnits(this.heightMm);
    const m = (this.margins = this.neededMargins());
    this.canvas.setDimensions({ width: Math.round(w * this.zoom) + m.l + m.r, height: Math.round(h * this.zoom) + m.t + m.b });
    this.canvas.setViewportTransform([this.zoom, 0, 0, this.zoom, m.l, m.t]);
    // The canvas sticks out of the label frame by the margin on each side.
    const wrapper = this.canvas.wrapperEl;
    wrapper.style.position = 'absolute';
    wrapper.style.left = `${-m.l}px`;
    wrapper.style.top = `${-m.t}px`;
    this.applyClip();
    this.canvas.requestRenderAll();
  }

  /** Clips the elements and the white of the label to the label shape. Handles are drawn above it. */
  private applyClip(): void {
    if (!this.canvas) return;
    const { w, h } = this.labelUnits;
    const r = Math.min(mmToUnits(this.cornerRadiusMm), w / 2, h / 2);
    this.canvas.clipPath = new Rect({ left: 0, top: 0, width: w, height: h, rx: r, ry: r, originX: 'left', originY: 'top', strokeWidth: 0 });
  }

  /** Room on each side of the label for the elements that go past it, and their handles. */
  private neededMargins(): { l: number; t: number; r: number; b: number } {
    const { w, h } = this.labelUnits;
    const z = this.zoom;
    let l = 0;
    let t = 0;
    let r = 0;
    let b = 0;
    for (const obj of this.canvas?.getObjects() ?? []) {
      const box = obj.getBoundingRect();
      l = Math.max(l, -box.left * z);
      t = Math.max(t, -box.top * z);
      r = Math.max(r, (box.left + box.width - w) * z);
      b = Math.max(b, (box.top + box.height - h) * z);
    }
    const side = (v: number) => Math.min(MAX_CANVAS_MARGIN, CANVAS_MARGIN + Math.ceil(v));
    return { l: side(l), t: side(t), r: side(r), b: side(b) };
  }

  /** Makes the canvas larger or smaller when elements go further past the label, or come back. */
  private updateMargins(): void {
    if (!this.canvas || this.suspendHistory) return;
    const next = this.neededMargins();
    const m = this.margins;
    if (next.l !== m.l || next.t !== m.t || next.r !== m.r || next.b !== m.b) this.applySize();
  }

  /** Screen position of the top-left corner of the label. */
  labelOrigin(): { x: number; y: number } {
    const r = this.canvas?.getElement().getBoundingClientRect();
    return { x: (r?.left ?? 0) + this.margins.l, y: (r?.top ?? 0) + this.margins.t };
  }

  get labelUnits(): { w: number; h: number } {
    return { w: mmToUnits(this.widthMm), h: mmToUnits(this.heightMm) };
  }

  // ---------- serialise ----------

  toJSON(): { objects?: unknown[]; [key: string]: unknown } {
    if (!this.canvas) return { objects: [] };
    const json = this.canvas.toObject(SERIAL_PROPS) as { objects?: unknown[]; clipPath?: unknown };
    // The clip is the label shape on screen, not part of the label.
    delete json.clipPath;
    return json;
  }

  /**
   * Shows a label. With `state` (a tab that was open before), its undo
   * history and zoom come back; without it, the history starts again.
   */
  async load(json: object | undefined, widthMm: number, heightMm: number, state?: { history: string[]; index: number; zoom: number }): Promise<void> {
    if (!this.canvas) return;
    // A change of the label before must not be saved in the history of this one.
    this.cancelPendingHistory();
    this.cropping = undefined;
    this.suspendHistory = true;
    this.widthMm = widthMm;
    this.heightMm = heightMm;
    this.canvas.discardActiveObject();
    await this.canvas.loadFromJSON(json ?? { objects: [] });
    this.canvas.backgroundColor = '#ffffff';
    for (const obj of this.canvas.getObjects()) {
      this.applyLock(obj, Boolean(oyn(obj).locked));
      this.applyEditable(obj);
      const data = oyn(obj);
      // Show today's date in date fields that update on print when a saved label opens.
      const stamped = obj instanceof Textbox && data.kind === 'datetime' ? dateElementText(data, new Date()) : undefined;
      if (stamped !== undefined) obj.set('text', stamped);
    }
    this.suspendHistory = false;
    if (state && state.history.length && state.index >= 0 && state.index < state.history.length) {
      this.history = [...state.history];
      this.historyIndex = state.index;
      this.zoom = Math.max(MIN_ZOOM, Math.min(40, state.zoom));
    } else {
      this.history = [JSON.stringify(this.toJSON())];
      this.historyIndex = 0;
    }
    this.applySize();
    this.emit();
    void this.refreshPdfViews();
  }

  /**
   * The undo history and zoom of the label, for its tab while another tab is
   * open. Ends text editing and saves a change that waits for the history
   * first, so that nothing is lost.
   */
  exportTabState(): { history: string[]; index: number; zoom: number } {
    this.editingText?.exitEditing();
    this.flushPendingHistory();
    return { history: [...this.history], index: this.historyIndex, zoom: this.zoom };
  }

  /** Runs a history step that waits for its timer now. */
  flushPendingHistory(): void {
    if (!this.historyTimer || !this.pendingCommit) return;
    clearTimeout(this.historyTimer);
    this.historyTimer = undefined;
    const commit = this.pendingCommit;
    this.pendingCommit = undefined;
    commit();
  }

  private cancelPendingHistory(): void {
    if (this.historyTimer) clearTimeout(this.historyTimer);
    this.historyTimer = undefined;
    this.pendingCommit = undefined;
  }

  thumbnail(maxPx = 320): string {
    if (!this.canvas) return '';
    const { w, h } = this.labelUnits;
    const multiplier = maxPx / Math.max(w, h);
    const active = this.canvas.getActiveObject();
    this.canvas.discardActiveObject();
    const vt = this.canvas.viewportTransform.slice() as typeof this.canvas.viewportTransform;
    this.canvas.setViewportTransform([1, 0, 0, 1, 0, 0]);
    const url = this.canvas.toDataURL({ format: 'png', multiplier, left: 0, top: 0, width: w, height: h });
    this.canvas.setViewportTransform(vt);
    if (active) this.canvas.setActiveObject(active);
    this.canvas.requestRenderAll();
    return url;
  }

  // ---------- history ----------

  private recordHistory(debounce = false): void {
    if (this.suspendHistory || !this.canvas) return;
    const commit = () => {
      this.historyTimer = undefined;
      this.pendingCommit = undefined;
      // Any change can move an element further past the label, or back.
      this.updateMargins();
      const snap = JSON.stringify(this.toJSON());
      if (this.history[this.historyIndex] === snap) return;
      this.history = this.history.slice(0, this.historyIndex + 1);
      this.history.push(snap);
      if (this.history.length > HISTORY_LIMIT) this.history.shift();
      this.historyIndex = this.history.length - 1;
      for (const fn of this.contentListeners) fn();
      this.emit();
    };
    if (this.historyTimer) clearTimeout(this.historyTimer);
    this.pendingCommit = commit;
    if (debounce) this.historyTimer = setTimeout(commit, 400);
    else this.historyTimer = setTimeout(commit, 0);
  }

  get canUndo(): boolean {
    return this.historyIndex > 0;
  }

  get canRedo(): boolean {
    return this.historyIndex < this.history.length - 1;
  }

  async undo(): Promise<void> {
    if (!this.canUndo) return;
    this.historyIndex--;
    await this.restore(this.history[this.historyIndex]);
    for (const fn of this.contentListeners) fn();
  }

  async redo(): Promise<void> {
    if (!this.canRedo) return;
    this.historyIndex++;
    await this.restore(this.history[this.historyIndex]);
    for (const fn of this.contentListeners) fn();
  }

  private async restore(snap: string): Promise<void> {
    if (!this.canvas) return;
    this.cropping = undefined;
    this.suspendHistory = true;
    this.canvas.discardActiveObject();
    await this.canvas.loadFromJSON(JSON.parse(snap));
    this.canvas.backgroundColor = '#ffffff';
    for (const obj of this.canvas.getObjects()) {
      this.applyLock(obj, Boolean(oyn(obj).locked));
      this.applyEditable(obj);
    }
    this.suspendHistory = false;
    this.applySize();
    this.emit();
    void this.refreshPdfViews();
  }

  // ---------- selection ----------

  get selection(): FabricObject[] {
    return this.canvas?.getActiveObjects() ?? [];
  }

  get active(): FabricObject | undefined {
    return this.canvas?.getActiveObject() ?? undefined;
  }

  select(obj: FabricObject): void {
    this.canvas?.setActiveObject(obj);
    this.canvas?.requestRenderAll();
    this.emit();
  }

  selectAll(): void {
    if (!this.canvas) return;
    const objs = this.canvas.getObjects().filter((o) => o.selectable);
    if (!objs.length) return;
    this.canvas.discardActiveObject();
    this.canvas.setActiveObject(new ActiveSelection(objs, { canvas: this.canvas }));
    this.canvas.requestRenderAll();
    this.emit();
  }

  // ---------- text editing ----------

  /** The text element that is being edited, if any. */
  get editingText(): IText | undefined {
    const active = this.canvas?.getActiveObject();
    return active instanceof IText && active.isEditing ? active : undefined;
  }

  /** Runs an app shortcut in the text that is being edited. Returns false when it changes nothing. */
  textEditShortcut(action: TextEditAction): boolean {
    const obj = this.editingText;
    if (!obj) return false;
    if (action === 'undo') return this.textUndoStep(-1);
    if (action === 'redo') return this.textUndoStep(1);
    return this.toggleTextStyle(action, obj);
  }

  private snapText(obj: IText): TextSnap {
    return { text: obj.text, styles: JSON.stringify(obj.styles ?? {}), start: obj.selectionStart, end: obj.selectionEnd };
  }

  private startTextUndo(target: IText | undefined): void {
    this.textUndo = target ? { target, stack: [this.snapText(target)], index: 0, at: 0, typing: false } : undefined;
    this.emit();
  }

  private pushTextUndo(target: unknown, typing: boolean): void {
    const u = this.textUndo;
    if (!u || target !== u.target) return;
    const snap = this.snapText(u.target);
    u.stack.length = u.index + 1;
    const now = Date.now();
    if (typing && u.typing && u.index > 0 && now - u.at < TYPING_STEP_MS) {
      u.stack[u.index] = snap;
    } else {
      u.stack.push(snap);
      if (u.stack.length > HISTORY_LIMIT) u.stack.shift();
      u.index = u.stack.length - 1;
    }
    u.at = now;
    u.typing = typing;
  }

  /** A cursor move without a change: an undo to this step puts the cursor here, where the next change starts. */
  private keepTextUndoSelection(target: unknown): void {
    const u = this.textUndo;
    if (!u || target !== u.target || this.restoringText) return;
    const top = u.stack[u.index];
    if (top.text !== u.target.text || top.styles !== JSON.stringify(u.target.styles ?? {})) return;
    if (top.start === u.target.selectionStart && top.end === u.target.selectionEnd) return;
    top.start = u.target.selectionStart;
    top.end = u.target.selectionEnd;
    // Typing at another place is a new undo step.
    u.typing = false;
  }

  /** Undo (-1) or redo (1) in the text that is being edited. Returns false when there is no step. */
  textUndoStep(direction: -1 | 1): boolean {
    const u = this.textUndo;
    const obj = this.editingText;
    if (!u || !obj || obj !== u.target) return false;
    const next = u.index + direction;
    if (next < 0 || next >= u.stack.length) return false;
    u.index = next;
    u.typing = false;
    const snap = u.stack[next];
    this.restoringText = true;
    try {
      obj.set('text', snap.text);
      obj.styles = JSON.parse(snap.styles) as IText['styles'];
      obj.initDimensions();
      obj.setCoords();
      obj.selectionStart = snap.start;
      obj.selectionEnd = snap.end;
      if (obj.hiddenTextarea) obj.hiddenTextarea.value = obj.text;
      (obj as unknown as { _updateTextarea?: () => void })._updateTextarea?.();
      obj.dirty = true;
      this.canvas?.requestRenderAll();
    } finally {
      this.restoringText = false;
    }
    this.recordHistory(true);
    this.emit();
    return true;
  }

  /** Dates and serial numbers get new text for each label, so a style always applies to all of it. */
  private styleRange(obj: IText): [number, number] {
    const length = (obj as unknown as { _text: string[] })._text.length;
    const kind = oyn(obj).kind;
    if (obj.isEditing && obj.selectionStart !== obj.selectionEnd && kind !== 'datetime' && kind !== 'serial') {
      return [Math.max(0, Math.min(obj.selectionStart, obj.selectionEnd)), Math.min(length, Math.max(obj.selectionStart, obj.selectionEnd))];
    }
    return [0, length];
  }

  /** The value of a style for each character in a range, without line breaks. */
  private charValues(obj: IText, prop: TextStyleProp, [start, end]: [number, number]): unknown[] {
    const chars = (obj as unknown as { _text: string[] })._text;
    const values: unknown[] = [];
    for (let i = start; i < end; i++) {
      if (chars[i] === '\n') continue;
      values.push((obj.getStyleAtPosition(i, true) as Record<string, unknown>)[prop]);
    }
    return values;
  }

  /**
   * True when a style is on for the selected characters of a text that is
   * edited, else for all of the text. Tables have bold only.
   */
  isTextStyleOn(obj: FabricObject, name: TextStyleName): boolean {
    const style = TEXT_STYLES[name];
    if (obj instanceof LabelTable) return name === 'bold' && style.isOn(obj.fontWeight);
    if (!(obj instanceof IText)) return false;
    const values = this.charValues(obj, style.prop, this.styleRange(obj));
    return values.length ? values.every(style.isOn) : style.isOn(obj[style.prop]);
  }

  /**
   * Turns a text style on or off, like the buttons in the properties panel:
   * for the selected characters of a text that is edited, else for all of it.
   * Returns false when nothing changed.
   */
  toggleTextStyle(name: TextStyleName, obj = this.active): boolean {
    // A lock keeps the position and size only, as in the properties panel.
    if (!obj) return false;
    const style = TEXT_STYLES[name];
    const value = this.isTextStyleOn(obj, name) ? style.off : style.on;
    if (obj instanceof LabelTable) {
      if (name !== 'bold') return false;
      this.update(obj, { fontWeight: value });
      return true;
    }
    if (!(obj instanceof IText)) return false;
    const range = this.styleRange(obj);
    const all = (obj as unknown as { _text: string[] })._text.length;
    const part = range[0] > 0 || range[1] < all;
    if (part) obj.setSelectionStyles({ [style.prop]: value }, range[0], range[1]);
    // When every character has the same value, keep it on the element, where the properties panel and older versions read it.
    if (!part || this.charValues(obj, style.prop, [0, all]).every((v) => style.isOn(v) === style.isOn(value))) {
      obj.removeStyle(style.prop);
      obj.set(style.prop, value);
    }
    obj.initDimensions();
    obj.setCoords();
    obj.dirty = true;
    this.canvas?.requestRenderAll();
    this.pushTextUndo(obj, false);
    this.recordHistory(true);
    this.emit();
    return true;
  }

  /** Applies property changes to the active object and records one history step. */
  update(obj: FabricObject, props: Record<string, unknown>): void {
    obj.set(props);
    this.applyEditable(obj);
    obj.setCoords();
    obj.dirty = true;
    this.canvas?.requestRenderAll();
    this.recordHistory(true);
    this.emit();
  }

  // ---------- add elements ----------

  private place(obj: FabricObject, select = true): void {
    if (!this.canvas) return;
    const { w, h } = this.labelUnits;
    const ow = obj.getScaledWidth();
    const oh = obj.getScaledHeight();
    obj.set({ left: Math.max(0, (w - ow) / 2), top: Math.max(0, (h - oh) / 2) });
    obj.setCoords();
    this.canvas.add(obj);
    if (select) this.canvas.setActiveObject(obj);
    this.canvas.requestRenderAll();
    this.emit();
  }

  private defaultFontSize(): number {
    return Math.max(ptToUnits(6), Math.min(ptToUnits(14), mmToUnits(this.heightMm) * 0.22));
  }

  addText(text = t('editor.defaultText'), data: OynData = { kind: 'text' }): Textbox {
    const box = this.newText(text, data);
    this.place(box);
    return box;
  }

  private newText(text: string, data: OynData): Textbox {
    const { w } = this.labelUnits;
    const box = new Textbox(text, {
      width: Math.min(w * 0.8, Math.max(80, text.length * this.defaultFontSize() * 0.6)),
      fontSize: this.defaultFontSize(),
      fontFamily: 'Arial',
      fill: '#000000',
      textAlign: 'center',
      splitByGrapheme: false,
      lineHeight: 1.1,
    });
    (box as unknown as { oyn: OynData }).oyn = data;
    this.applyEditable(box);
    return box;
  }

  addDateTime(format = 'DD/MM/YYYY'): Textbox {
    return this.addText(formatDate(new Date(), format), { kind: 'datetime', format, offsetDays: 0 });
  }

  addSerial(serial: SerialSettings = { ...DEFAULT_SERIAL }): Textbox {
    return this.addText(formatSerial(serial, 0), { kind: 'serial', serial });
  }

  addBarcode(format = 'code128', value?: string): LabelBarcode {
    const barcode = this.newBarcode(format, value);
    this.place(barcode);
    return barcode;
  }

  private newBarcode(format: string, value?: string): LabelBarcode {
    const f = barcodeFormat(format);
    const { w, h } = this.labelUnits;
    const size = Math.min(w, h) * 0.7;
    const barcode = new LabelBarcode({
      format,
      value: value ?? f.sample,
      width: f.twoD ? size : Math.min(w * 0.85, Math.max(250, w * 0.6)),
      height: f.twoD ? size : Math.min(h * 0.5, 120),
      textSize: Math.max(ptToUnits(5), Math.min(ptToUnits(9), h * 0.12)),
      showText: !f.twoD,
    });
    return barcode;
  }

  addRect(rounded = false): Rect {
    const rect = this.newRect(rounded);
    this.place(rect);
    return rect;
  }

  private newRect(rounded: boolean): Rect {
    const { w, h } = this.labelUnits;
    const rect = new Rect({
      width: w * 0.5,
      height: h * 0.4,
      fill: 'transparent',
      stroke: '#000000',
      strokeWidth: 4,
      strokeUniform: true,
      rx: rounded ? 20 : 0,
      ry: rounded ? 20 : 0,
    });
    (rect as unknown as { oyn: OynData }).oyn = { kind: 'shape' };
    return rect;
  }

  addEllipse(): Ellipse {
    const el = this.newEllipse();
    this.place(el);
    return el;
  }

  private newEllipse(): Ellipse {
    const { w, h } = this.labelUnits;
    const r = Math.min(w, h) * 0.25;
    const el = new Ellipse({ rx: r, ry: r, fill: 'transparent', stroke: '#000000', strokeWidth: 4, strokeUniform: true });
    (el as unknown as { oyn: OynData }).oyn = { kind: 'shape' };
    return el;
  }

  addLine(vertical = false): Line {
    const { w, h } = this.labelUnits;
    const line = this.newLine(vertical, vertical ? h * 0.7 : w * 0.7);
    this.place(line);
    return line;
  }

  private newLine(vertical: boolean, len: number): Line {
    const line = new Line(vertical ? [0, 0, 0, len] : [0, 0, len, 0], {
      stroke: '#000000',
      strokeWidth: 4,
      strokeUniform: true,
    });
    (line as unknown as { oyn: OynData }).oyn = { kind: 'shape' };
    return line;
  }

  addTable(rows = 3, cols = 2): LabelTable {
    const table = this.newTable(rows, cols);
    this.place(table);
    return table;
  }

  private newTable(rows: number, cols: number): LabelTable {
    const { w, h } = this.labelUnits;
    const table = new LabelTable({
      rows,
      cols,
      width: w * 0.85,
      height: h * 0.7,
      fontSize: this.defaultFontSize() * 0.8,
    });
    table.cells = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => (c === 0 ? t('editor.tableItem', { number: r + 1 }) : '')));
    return table;
  }

  async addImageFromDataUrl(dataUrl: string, settings: ImageSettings = DEFAULT_IMAGE_SETTINGS): Promise<FabricImage> {
    const { w, h } = this.labelUnits;
    const img = await this.newImage(dataUrl, settings, w * 0.8, h * 0.8);
    this.place(img);
    return img;
  }

  /** Loads an image, scaled to fit in maxW × maxH, and converts it at print resolution. */
  private async newImage(dataUrl: string, settings: ImageSettings, maxW: number, maxH: number): Promise<FabricImage> {
    // The app's own loader, so that a file that is not an image gives a short message without the file data.
    const probe = await loadImage(dataUrl);
    const { width: targetW, height: targetH } = fitInside(maxW, maxH, probe.naturalWidth, probe.naturalHeight);
    const processed = await processImage(dataUrl, (targetW / UNITS_PER_MM) * this.dotsPerMm, (targetH / UNITS_PER_MM) * this.dotsPerMm, settings);
    const img = await FabricImage.fromURL(processed);
    img.set({ imageSmoothing: false });
    img.scaleToWidth(targetW);
    (img as unknown as { oyn: OynData }).oyn = { kind: 'image', original: dataUrl, settings: { ...settings } };
    return img;
  }

  /** Processes the original image again with new settings at the current size. */
  async reprocessImage(img: FabricImage, settings: ImageSettings): Promise<void> {
    const data = oyn(img);
    const original = data.original as string | undefined;
    if (!original) return;
    const wUnits = img.getScaledWidth();
    const hUnits = img.getScaledHeight();
    const processed = await processImage(original, (wUnits / UNITS_PER_MM) * this.dotsPerMm, (hUnits / UNITS_PER_MM) * this.dotsPerMm, settings);
    await img.setSrc(processed);
    img.set({ scaleX: wUnits / img.width, scaleY: hUnits / img.height, imageSmoothing: false });
    data.settings = { ...settings };
    img.setCoords();
    this.canvas?.requestRenderAll();
    this.recordHistory();
    this.emit();
  }

  /**
   * Puts a new picture in an image element. The picture fits inside the box of
   * the element and keeps its aspect ratio. It gets the centre, rotation, layer
   * and black and white settings of the element, and is converted at the
   * resolution of the selected printer. The change is one undo step.
   */
  async replaceImage(old: FabricObject, dataUrl: string): Promise<FabricImage | undefined> {
    const canvas = this.canvas;
    if (!canvas || this.kindOf(old) !== 'image' || oyn(old).locked) return undefined;
    const settings: ImageSettings = { ...DEFAULT_IMAGE_SETTINGS, ...(oyn(old).settings as Partial<ImageSettings> | undefined) };
    const img = await this.newImage(dataUrl, settings, old.getScaledWidth(), old.getScaledHeight());
    // The label can change, or the element can go, while the image loads.
    if (this.canvas !== canvas) return undefined;
    const index = canvas.getObjects().indexOf(old);
    if (index < 0) return undefined;
    img.set({ angle: old.angle ?? 0, flipX: old.flipX, flipY: old.flipY, opacity: old.opacity });
    img.setPositionByOrigin(old.getCenterPoint(), 'center', 'center');
    img.setCoords();
    this.swap(old, img, index);
    return img;
  }

  // ---------- PDF ----------

  /**
   * Adds the page of a PDF. A page that fits on the label shows at its true
   * size, so that barcodes keep their size; a larger page fits the label.
   */
  async addPdf(dataUrl: string, name?: string, page = 1): Promise<FabricImage> {
    const { w, h } = this.labelUnits;
    const img = await this.newPdfFromFile(dataUrl, name, w, h, true, page);
    this.place(img);
    return img;
  }

  /** A PDF element with the whole page, fitted inside maxW × maxH. With `trueSize`, a page that fits keeps its size. */
  private async newPdfFromFile(dataUrl: string, name: string | undefined, maxW: number, maxH: number, trueSize: boolean, page = 1): Promise<FabricImage> {
    const doc = await openPdf(dataUrl);
    const p = Math.min(Math.max(1, Math.round(page)), doc.pageCount);
    const size = await doc.pageSize(p);
    const realW = ptToUnits(size.w);
    const realH = ptToUnits(size.h);
    const fit = trueSize && realW <= maxW && realH <= maxH ? { width: realW, height: realH } : fitInside(maxW, maxH, size.w, size.h);
    const data: PdfData = {
      kind: 'pdf',
      pdf: dataUrl,
      name: name?.slice(0, 60),
      page: p,
      pageCount: doc.pageCount,
      crop: { x: 0, y: 0, w: size.w, h: size.h },
      settings: { ...DEFAULT_PDF_SETTINGS },
    };
    return this.newPdf(data, fit.width);
  }

  /**
   * Pixels per unit for the picture of a PDF element on screen: at least the
   * printer's dots, more when the zoom shows more, in steps of 2 so that a
   * small zoom change draws nothing again. `dotScale` is pixels per dot.
   */
  private pdfView(width: number, height: number, group?: Group): { perUnit: number; dotScale: number } {
    const dot = this.dotsPerMm / UNITS_PER_MM;
    const groupScale = group ? Math.max(Math.abs(group.scaleX ?? 1), Math.abs(group.scaleY ?? 1)) : 1;
    const screen = this.zoom * (window.devicePixelRatio || 1) * groupScale;
    let dotScale = screen > dot ? 2 ** Math.ceil(Math.log2(screen / dot)) : 1;
    while (dotScale > 1 && width * height * (dot * dotScale) ** 2 > PDF_SCREEN_PIXELS) dotScale /= 2;
    return { perUnit: dot * dotScale, dotScale };
  }

  /**
   * Draws the pictures of PDF elements again for the zoom on screen. It
   * changes no element and makes no undo step. An element that changes
   * meanwhile keeps the picture of its change.
   */
  private async refreshPdfViews(): Promise<void> {
    const canvas = this.canvas;
    if (!canvas) return;
    const images: FabricImage[] = [];
    const walk = (objs: FabricObject[]) => {
      for (const obj of objs) {
        if (obj instanceof Group) walk(obj.getObjects());
        else if (obj instanceof FabricImage && oyn(obj).kind === 'pdf') images.push(obj);
      }
    };
    walk(canvas.getObjects());
    for (const img of images) {
      if (img === this.cropping || (!img.canvas && !img.group)) continue;
      const width = img.width * img.scaleX;
      const height = img.height * img.scaleY;
      const view = this.pdfView(width, height, img.group);
      if (Math.abs(img.width - width * view.perUnit) <= 1) continue;
      const job = this.pdfJobs.get(img);
      const data = pdfOf(img);
      try {
        const src = await pdfBitmap(data, width * view.perUnit, height * view.perUnit, view.dotScale);
        if (this.pdfJobs.get(img) !== job || this.canvas !== canvas || img === this.cropping) continue;
        await img.setSrc(src);
        if (this.pdfJobs.get(img) !== job) continue;
        img.set({ scaleX: width / img.width, scaleY: height / img.height, imageSmoothing: view.dotScale > 1 });
        img.setCoords();
        canvas.requestRenderAll();
      } catch {
        // The element keeps its picture.
      }
    }
  }

  /** Draws the crop of a PDF at `width` units wide, at the resolution for the zoom on screen. */
  private async newPdf(data: PdfData, width: number): Promise<FabricImage> {
    const height = (width * data.crop.h) / data.crop.w;
    const view = this.pdfView(width, height);
    const src = await pdfBitmap(data, width * view.perUnit, height * view.perUnit, view.dotScale);
    const img = await FabricImage.fromURL(src);
    img.set({ imageSmoothing: view.dotScale > 1, scaleX: width / img.width, scaleY: height / img.height });
    (img as unknown as { oyn: PdfData }).oyn = { ...data, crop: { ...data.crop }, settings: { ...data.settings } };
    setupPdfControls(img);
    return img;
  }

  /**
   * Draws a PDF element again after a change: a new size, crop, page, file or
   * black and white settings. The element keeps its centre and rotation, and
   * one point of the page keeps its size unless `width` changes it. The
   * change is one undo step. When several changes overlap, the last one wins.
   */
  async updatePdf(img: FabricImage, change: PdfChange): Promise<void> {
    if (oyn(img).kind !== 'pdf') return;
    const job = (this.pdfJobs.get(img) ?? 0) + 1;
    this.pdfJobs.set(img, job);
    const old = pdfOf(img);
    const scale = img.getScaledWidth() / old.crop.w;
    const next: PdfData = {
      ...old,
      ...(change.pdf !== undefined && { pdf: change.pdf }),
      ...(change.name !== undefined && { name: change.name.slice(0, 60) }),
      ...(change.page !== undefined && { page: change.page }),
      ...(change.pageCount !== undefined && { pageCount: change.pageCount }),
      crop: { ...(change.crop ?? old.crop) },
      settings: { ...(change.settings ?? old.settings) },
    };
    const width = change.width ?? scale * next.crop.w;
    const height = (width * next.crop.h) / next.crop.w;
    const center = change.center ?? img.getCenterPoint();
    const view = this.pdfView(width, height, img.group);
    const src = await pdfBitmap(next, width * view.perUnit, height * view.perUnit, view.dotScale);
    if (this.pdfJobs.get(img) !== job || !img.canvas) return;
    await img.setSrc(src);
    if (this.pdfJobs.get(img) !== job) return;
    img.set({ scaleX: width / img.width, scaleY: height / img.height, imageSmoothing: view.dotScale > 1 });
    (img as unknown as { oyn: PdfData }).oyn = { ...next, locked: old.locked };
    img.setPositionByOrigin(center, 'center', 'center');
    img.setCoords();
    this.canvas?.requestRenderAll();
    this.recordHistory();
    this.emit();
  }

  /** Shows another page of the PDF with the same crop and scale. The crop stays inside the new page. */
  async setPdfPage(img: FabricImage, page: number): Promise<void> {
    const data = pdfOf(img);
    const doc = await openPdf(data.pdf);
    const p = Math.min(Math.max(1, Math.round(page)), doc.pageCount);
    const size = await doc.pageSize(p);
    await this.updatePdf(img, { page: p, pageCount: doc.pageCount, crop: clampRect(data.crop, size) });
  }

  /**
   * Puts a new PDF file in a PDF element. The new file gets the same page
   * number (or its last page), crop, scale, centre, rotation, layer and
   * settings. The change is one undo step.
   */
  async replacePdf(old: FabricObject, dataUrl: string, name?: string, page?: number): Promise<FabricImage | undefined> {
    const canvas = this.canvas;
    if (!canvas || this.kindOf(old) !== 'pdf' || oyn(old).locked) return undefined;
    const data = pdfOf(old);
    const scale = old.getScaledWidth() / data.crop.w;
    const doc = await openPdf(dataUrl);
    const p = Math.min(Math.max(1, Math.round(page ?? data.page)), doc.pageCount);
    const crop = clampRect(data.crop, await doc.pageSize(p));
    const img = await this.newPdf({ ...data, pdf: dataUrl, name: name?.slice(0, 60), page: p, pageCount: doc.pageCount, crop, locked: undefined }, scale * crop.w);
    if (this.canvas !== canvas) return undefined;
    const index = canvas.getObjects().indexOf(old);
    if (index < 0) return undefined;
    img.set({ angle: old.angle ?? 0, flipX: old.flipX, flipY: old.flipY, opacity: old.opacity });
    img.setPositionByOrigin(old.getCenterPoint(), 'center', 'center');
    img.setCoords();
    this.swap(old, img, index);
    return img;
  }

  /** Starts crop mode for a PDF element. Returns false for other elements and locked ones. */
  startCrop(img: FabricObject): boolean {
    if (!this.canvas || !(img instanceof FabricImage) || this.kindOf(img) !== 'pdf' || oyn(img).locked) return false;
    if (this.cropping) return this.cropping === img;
    this.editingText?.exitEditing();
    this.flushPendingHistory();
    this.cropping = img;
    // Hidden only on screen. No history step saves it, because nothing fires an event for it.
    img.visible = false;
    this.canvas.discardActiveObject();
    this.canvas.requestRenderAll();
    this.emit();
    return true;
  }

  /** Ends crop mode. With a result, the element gets the new crop; without one, nothing changes. */
  async endCrop(result?: PdfCropResult): Promise<void> {
    const img = this.cropping;
    if (!img) return;
    this.cropping = undefined;
    img.visible = true;
    if (this.canvas && img.canvas === this.canvas) {
      this.canvas.setActiveObject(img);
      this.canvas.requestRenderAll();
    }
    this.emit();
    if (!result || !img.canvas) return;
    const old = pdfOf(img).crop;
    const keys = ['x', 'y', 'w', 'h'] as const;
    const center = img.getCenterPoint();
    const same =
      keys.every((k) => Math.abs(old[k] - result.crop[k]) < 1e-6) &&
      Math.abs(img.getScaledWidth() - result.width) < 1e-6 &&
      Math.abs(center.x - result.center.x) < 1e-6 &&
      Math.abs(center.y - result.center.y) < 1e-6;
    if (!same) await this.updatePdf(img, { crop: result.crop, width: result.width, center: result.center });
  }

  async addSvg(svg: string, name: string): Promise<FabricObject | undefined> {
    const group = await this.newSvg(svg, name);
    if (!group) return undefined;
    const { w, h } = this.labelUnits;
    const size = Math.min(w, h) * 0.5;
    group.scaleToWidth(size);
    if (group.getScaledHeight() > size) group.scaleToHeight(size);
    this.place(group);
    return group;
  }

  private async newSvg(svg: string, name: string): Promise<FabricObject | undefined> {
    const { objects, options } = await loadSVGFromString(svg);
    const parts = objects.filter((o): o is FabricObject => Boolean(o));
    if (!parts.length) return undefined;
    const group = util.groupSVGElements(parts, options) as FabricObject;
    (group as unknown as { oyn: OynData }).oyn = { kind: 'icon', name };
    return group;
  }

  // ---------- replace ----------

  /** The element type of an object, as the replace menu shows it. */
  kindOf(obj: FabricObject): ElementKind | undefined {
    const kind = oyn(obj).kind;
    if (obj instanceof Textbox) return kind === 'datetime' ? 'date' : kind === 'serial' ? 'serial' : 'text';
    if (obj instanceof LabelBarcode) {
      if (obj.format === 'qrcode') return 'qrcode';
      return barcodeFormat(obj.format).twoD ? undefined : 'barcode';
    }
    if (obj instanceof LabelTable) return 'table';
    if (obj instanceof FabricImage && kind === 'image') return 'image';
    if (obj instanceof FabricImage && kind === 'pdf') return 'pdf';
    if (obj instanceof Rect) return (obj.rx ?? 0) > 0 ? 'rounded' : 'rect';
    if (obj instanceof Ellipse) return 'circle';
    if (obj instanceof Line) return Math.abs((obj.x2 ?? 0) - (obj.x1 ?? 0)) < Math.abs((obj.y2 ?? 0) - (obj.y1 ?? 0)) ? 'vline' : 'line';
    if (kind === 'icon') return 'symbol';
    return undefined;
  }

  /**
   * Replaces an element with a new element of a different type. The new element
   * gets the same position, size, rotation and layer. Text and code values are
   * kept where the new type can show them. The change is one undo step.
   */
  async replace(old: FabricObject, kind: ElementKind, source: ReplaceSource = {}): Promise<FabricObject | undefined> {
    const canvas = this.canvas;
    if (!canvas || old instanceof ActiveSelection || oyn(old).locked) return undefined;
    const box = this.usableBox(this.boxOf(old), kind);
    const words = this.wordsOf(old);
    let obj: FabricObject | undefined;
    switch (kind) {
      case 'text':
        obj = this.newText(words ?? (old instanceof Textbox ? old.text : undefined) ?? t('editor.defaultText'), { kind: 'text' });
        break;
      case 'date':
        obj = this.newText(formatDate(new Date(), 'DD/MM/YYYY'), { kind: 'datetime', format: 'DD/MM/YYYY', offsetDays: 0 });
        break;
      case 'serial': {
        const serial = { ...DEFAULT_SERIAL };
        obj = this.newText(formatSerial(serial, 0), { kind: 'serial', serial });
        break;
      }
      case 'barcode':
        obj = this.newBarcode('code128', codeValue('code128', words));
        break;
      case 'qrcode':
        obj = this.newBarcode('qrcode', codeValue('qrcode', words));
        break;
      case 'table':
        obj = this.newTable(3, 2);
        break;
      case 'rect':
      case 'rounded':
        obj = this.newRect(kind === 'rounded');
        break;
      case 'circle':
        obj = this.newEllipse();
        break;
      case 'line':
      case 'vline':
        obj = this.newLine(kind === 'vline', kind === 'vline' ? box.h : box.w);
        break;
      case 'image':
        if (source.dataUrl) obj = await this.newImage(source.dataUrl, DEFAULT_IMAGE_SETTINGS, box.w, box.h);
        break;
      case 'symbol':
        if (source.svg) obj = await this.newSvg(source.svg, source.name ?? 'symbol');
        break;
      case 'pdf':
        if (source.pdf) obj = await this.newPdfFromFile(source.pdf, source.name, box.w, box.h, false, source.page);
        break;
    }
    if (!obj) return undefined;
    if (obj instanceof Textbox && old instanceof Textbox) {
      for (const key of TEXT_STYLE) obj.set(key, old[key]);
    }
    this.fitInto(obj, box, obj instanceof Textbox && old instanceof Textbox ? old.fontSize : undefined);
    // The label can change while an image loads.
    if (this.canvas !== canvas) return undefined;
    const index = canvas.getObjects().indexOf(old);
    if (index < 0) return undefined;
    this.swap(old, obj, index);
    return obj;
  }

  /**
   * Puts a new element in the layer of an old one and selects it. The removal
   * and the addition record one history step together.
   */
  private swap(old: FabricObject, obj: FabricObject, index: number): void {
    const canvas = this.canvas;
    if (!canvas) return;
    canvas.discardActiveObject();
    canvas.remove(old);
    canvas.insertAt(index, obj);
    canvas.setActiveObject(obj);
    canvas.requestRenderAll();
    this.emit();
  }

  /** Text that a replacement can keep: the words of a text element or the value of a code. */
  private wordsOf(obj: FabricObject): string | undefined {
    if (obj instanceof LabelBarcode) return obj.value || undefined;
    const kind = oyn(obj).kind;
    if (obj instanceof Textbox && kind !== 'datetime' && kind !== 'serial') return obj.text?.trim() || undefined;
    return undefined;
  }

  private boxOf(obj: FabricObject): Box {
    const { w: labelW, h: labelH } = this.labelUnits;
    let w = obj.getScaledWidth();
    let h = obj.getScaledHeight();
    // A line is almost flat. Give the replacement a size that it can use.
    const min = mmToUnits(2);
    if (h < min) h = Math.min(Math.max(min, w * 0.25), labelH * 0.5);
    if (w < min) w = Math.min(Math.max(min, h * 0.25), labelW * 0.5);
    return { center: obj.getCenterPoint(), w, h, angle: obj.angle ?? 0 };
  }

  /**
   * Makes a flat box taller for element types that need area. For example, a
   * QR code that replaces one line of text gets a usable size.
   */
  private usableBox(box: Box, kind: ElementKind): Box {
    const { w: labelW, h: labelH } = this.labelUnits;
    const area = Math.min(labelW, labelH) * 0.6;
    let { w, h } = box;
    if (kind === 'barcode') {
      h = Math.max(h, Math.min(labelH * 0.4, w * 0.5));
    } else if (kind === 'qrcode' || kind === 'image' || kind === 'symbol' || kind === 'table' || kind === 'circle') {
      if (h < w) h = Math.max(h, Math.min(w, area));
      else w = Math.max(w, Math.min(h, area));
    }
    return { ...box, w, h };
  }

  /** Sizes the new element to the box, then puts it at the centre of the box with the same rotation. */
  private fitInto(obj: FabricObject, box: Box, fontSize?: number): void {
    const { w, h } = box;
    if (obj instanceof Textbox) {
      // Start from the font size of the old text, or from the box height. Make it smaller until the text fits.
      const minSize = ptToUnits(5);
      let size = Math.max(minSize, Math.min(fontSize ?? h / 1.25, ptToUnits(48)));
      obj.set({ fontSize: size, width: w });
      obj.initDimensions();
      while (size > minSize && (obj.height > h * 1.05 || obj.width > w * 1.01)) {
        size = Math.max(minSize, size * 0.92);
        obj.set({ fontSize: size, width: w });
        obj.initDimensions();
      }
    } else if (obj instanceof LabelBarcode) {
      if (barcodeFormat(obj.format).twoD) {
        const side = Math.min(w, h);
        obj.set({ width: side, height: side });
      } else {
        obj.set({ width: w, height: h, textSize: Math.max(ptToUnits(5), Math.min(ptToUnits(9), h * 0.18)) });
      }
    } else if (obj instanceof LabelTable) {
      obj.set({ width: w, height: h, fontSize: Math.max(ptToUnits(4), Math.min(obj.fontSize, (h / obj.rows) * 0.55)) });
    } else if (obj instanceof Rect) {
      const sw = obj.strokeWidth ?? 0;
      obj.set({ width: Math.max(1, w - sw), height: Math.max(1, h - sw) });
    } else if (obj instanceof Ellipse) {
      const r = Math.max(1, Math.min(w, h) / 2 - (obj.strokeWidth ?? 0) / 2);
      obj.set({ rx: r, ry: r });
    } else if (!(obj instanceof Line)) {
      // Image or symbol: keep the aspect ratio and fit inside the box.
      const s = Math.min(w / (obj.width || 1), h / (obj.height || 1));
      obj.set({ scaleX: s, scaleY: s });
    }
    obj.set({ angle: box.angle });
    obj.setPositionByOrigin(box.center, 'center', 'center');
    obj.setCoords();
    // Move the element back onto the label if it is now bigger than the old one.
    const { w: labelW, h: labelH } = this.labelUnits;
    const r = obj.getBoundingRect();
    let dx = 0;
    let dy = 0;
    if (r.width <= labelW) dx = r.left < 0 ? -r.left : r.left + r.width > labelW ? labelW - r.left - r.width : 0;
    if (r.height <= labelH) dy = r.top < 0 ? -r.top : r.top + r.height > labelH ? labelH - r.top - r.height : 0;
    if (dx || dy) {
      obj.set({ left: (obj.left ?? 0) + dx, top: (obj.top ?? 0) + dy });
      obj.setCoords();
    }
  }

  // ---------- edit operations ----------

  deleteSelection(): void {
    if (!this.canvas) return;
    const objs = this.canvas.getActiveObjects().filter((o) => !oyn(o).locked);
    if (!objs.length) return;
    this.canvas.discardActiveObject();
    for (const o of objs) this.canvas.remove(o);
    this.canvas.requestRenderAll();
    this.emit();
  }

  async copy(): Promise<void> {
    const active = this.active;
    if (active) this.clipboard = await active.clone(SERIAL_PROPS);
  }

  async paste(): Promise<void> {
    if (!this.canvas || !this.clipboard) return;
    const clone = await this.clipboard.clone(SERIAL_PROPS);
    this.canvas.discardActiveObject();
    clone.set({ left: (clone.left ?? 0) + 20, top: (clone.top ?? 0) + 20, evented: true });
    const ownData = (o: FabricObject) => {
      const holder = o as unknown as { oyn?: OynData };
      if (holder.oyn) holder.oyn = structuredClone(holder.oyn);
      this.applyEditable(o);
    };
    if (clone instanceof ActiveSelection) {
      clone.canvas = this.canvas;
      clone.forEachObject((o) => {
        ownData(o);
        this.canvas!.add(o);
      });
      clone.setCoords();
    } else {
      ownData(clone);
      this.canvas.add(clone);
    }
    this.clipboard.set({ left: (this.clipboard.left ?? 0) + 20, top: (this.clipboard.top ?? 0) + 20 });
    this.canvas.setActiveObject(clone);
    this.canvas.requestRenderAll();
    this.emit();
  }

  async duplicate(): Promise<void> {
    await this.copy();
    await this.paste();
  }

  nudge(dxMm: number, dyMm: number): void {
    const active = this.active;
    if (!active || oyn(active).locked) return;
    active.set({ left: (active.left ?? 0) + mmToUnits(dxMm), top: (active.top ?? 0) + mmToUnits(dyMm) });
    active.setCoords();
    this.canvas?.requestRenderAll();
    this.recordHistory(true);
    this.emit();
  }

  align(op: AlignOp): void {
    const active = this.active;
    if (!active || !this.canvas) return;
    const { w, h } = this.labelUnits;
    for (const obj of [active]) {
      // Bounding rect in the scene plane, which is the same as label units.
      const { width: bw, height: bh, left: bl, top: bt } = obj.getBoundingRect();
      let dx = 0;
      let dy = 0;
      if (op === 'left') dx = -bl;
      if (op === 'hcenter') dx = (w - bw) / 2 - bl;
      if (op === 'right') dx = w - bw - bl;
      if (op === 'top') dy = -bt;
      if (op === 'vcenter') dy = (h - bh) / 2 - bt;
      if (op === 'bottom') dy = h - bh - bt;
      obj.set({ left: (obj.left ?? 0) + dx, top: (obj.top ?? 0) + dy });
      obj.setCoords();
    }
    this.canvas.requestRenderAll();
    this.recordHistory();
    this.emit();
  }

  rotate(deg: number): void {
    const active = this.active;
    if (!active || oyn(active).locked) return;
    const next = (((active.angle ?? 0) + deg) % 360 + 360) % 360;
    active.rotate(next);
    active.setCoords();
    this.canvas?.requestRenderAll();
    this.recordHistory();
    this.emit();
  }

  layer(op: 'front' | 'back' | 'forward' | 'backward'): void {
    const active = this.active;
    if (!active || !this.canvas) return;
    if (op === 'front') this.canvas.bringObjectToFront(active);
    if (op === 'back') this.canvas.sendObjectToBack(active);
    if (op === 'forward') this.canvas.bringObjectForward(active);
    if (op === 'backward') this.canvas.sendObjectBackwards(active);
    this.canvas.requestRenderAll();
    this.recordHistory();
    this.emit();
  }

  toggleLock(): void {
    const active = this.active;
    if (!active) return;
    const locked = !oyn(active).locked;
    this.applyLock(active, locked);
    this.canvas?.requestRenderAll();
    this.recordHistory();
    this.emit();
  }

  /** A date element that updates on print cannot be edited as text. */
  private applyEditable(obj: FabricObject): void {
    const data = oyn(obj);
    obj.set('editable', !(obj instanceof Textbox && data.kind === 'datetime' && data.updateOnPrint !== false));
  }

  private applyLock(obj: FabricObject, locked: boolean): void {
    oyn(obj).locked = locked;
    obj.set({
      lockMovementX: locked,
      lockMovementY: locked,
      lockRotation: locked,
      lockScalingX: locked,
      lockScalingY: locked,
      hasControls: !locked,
    });
  }

  /** Converts scale into size for objects where scaling would distort text. */
  private normaliseScale(obj: FabricObject): void {
    const sx = obj.scaleX ?? 1;
    const sy = obj.scaleY ?? 1;
    if (sx === 1 && sy === 1) return;
    if (obj instanceof Textbox) {
      obj.set({ fontSize: (obj.fontSize ?? 12) * sy, width: (obj.width ?? 0) * sx, scaleX: 1, scaleY: 1 });
    } else if (obj instanceof LabelBarcode || obj instanceof LabelTable) {
      obj.set({ width: obj.width * sx, height: obj.height * sy, scaleX: 1, scaleY: 1 });
    } else if (obj instanceof FabricImage && oyn(obj).kind === 'image') {
      void this.reprocessImage(obj, (oyn(obj).settings as ImageSettings) ?? DEFAULT_IMAGE_SETTINGS);
      return;
    } else if (obj instanceof FabricImage && oyn(obj).kind === 'pdf') {
      void this.updatePdf(obj, { width: obj.getScaledWidth() });
      return;
    }
    obj.setCoords();
  }

  // ---------- snapping ----------

  private handleMoving(obj: FabricObject | undefined): void {
    if (!obj || !this.canvas) return;
    const { w, h } = this.labelUnits;
    const threshold = 6 / this.zoom + 2;
    this.guides = {};
    if (this.snapToGrid) {
      const g = mmToUnits(this.gridMm);
      obj.set({ left: Math.round((obj.left ?? 0) / g) * g, top: Math.round((obj.top ?? 0) / g) * g });
    }
    const center = obj.getCenterPoint();
    if (Math.abs(center.x - w / 2) < threshold) {
      obj.setPositionByOrigin(new Point(w / 2, center.y), 'center', 'center');
      this.guides.x = w / 2;
    }
    const c2 = obj.getCenterPoint();
    if (Math.abs(c2.y - h / 2) < threshold) {
      obj.setPositionByOrigin(new Point(c2.x, h / 2), 'center', 'center');
      this.guides.y = h / 2;
    }
    obj.setCoords();
  }

  private drawGuides(): void {
    if (!this.canvas || (this.guides.x === undefined && this.guides.y === undefined)) return;
    const ctx = this.canvas.getTopContext();
    const z = this.zoom;
    const { l: ml, t: mt } = this.margins;
    const { w, h } = this.labelUnits;
    ctx.save();
    ctx.strokeStyle = '#ec4899';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    if (this.guides.x !== undefined) {
      ctx.beginPath();
      ctx.moveTo(ml + this.guides.x * z, mt);
      ctx.lineTo(ml + this.guides.x * z, mt + h * z);
      ctx.stroke();
    }
    if (this.guides.y !== undefined) {
      ctx.beginPath();
      ctx.moveTo(ml, mt + this.guides.y * z);
      ctx.lineTo(ml + w * z, mt + this.guides.y * z);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Objects that need data from a data source, for the print dialog. */
  usesData(): boolean {
    const json = JSON.stringify(this.toJSON());
    return /\{\{/.test(json);
  }

  hasSerial(): boolean {
    return (this.canvas?.getObjects() ?? []).some((o) => oyn(o).kind === 'serial');
  }

  allObjects(): FabricObject[] {
    return this.canvas?.getObjects() ?? [];
  }

  // ---------- print area ----------

  /** Elements that go outside the printable area. */
  elementsOutside(area: PrintArea): FabricObject[] {
    if (!area.clipped || !this.canvas) return [];
    return this.canvas.getObjects().filter((o) => {
      const r = o.getBoundingRect();
      return outsideArea({ x: r.left / UNITS_PER_MM, y: r.top / UNITS_PER_MM, width: r.width / UNITS_PER_MM, height: r.height / UNITS_PER_MM }, area);
    });
  }

  /**
   * Makes all elements smaller by the same amount, if necessary, and moves
   * them as little as possible so that they are inside the printable area.
   * The layout stays the same. One undo step.
   */
  fitToArea(area: PrintArea): void {
    const canvas = this.canvas;
    if (!canvas || !area.clipped) return;
    const objs = canvas.getObjects();
    if (!objs.length) return;
    canvas.discardActiveObject();
    const rects = objs.map((o) => o.getBoundingRect());
    const left = Math.min(...rects.map((r) => r.left));
    const top = Math.min(...rects.map((r) => r.top));
    const right = Math.max(...rects.map((r) => r.left + r.width));
    const bottom = Math.max(...rects.map((r) => r.top + r.height));
    // Keep a small margin, because the label can move a little in the printer.
    const margin = mmToUnits(0.5);
    const ax = mmToUnits(area.x) + margin;
    const ay = mmToUnits(area.y) + margin;
    const aw = mmToUnits(area.width) - 2 * margin;
    const ah = mmToUnits(area.height) - 2 * margin;
    const s = Math.min(1, aw / Math.max(1, right - left), ah / Math.max(1, bottom - top));
    // Scale around the centre of the content, then move it into the area.
    const cx = (left + right) / 2;
    const cy = (top + bottom) / 2;
    const nw = (right - left) * s;
    const nh = (bottom - top) * s;
    const dx = Math.min(Math.max(cx - nw / 2, ax), ax + aw - nw) - (cx - nw / 2);
    const dy = Math.min(Math.max(cy - nh / 2, ay), ay + ah - nh) - (cy - nh / 2);
    for (const o of objs) {
      o.set({
        left: cx + ((o.left ?? 0) - cx) * s + dx,
        top: cy + ((o.top ?? 0) - cy) * s + dy,
        scaleX: (o.scaleX ?? 1) * s,
        scaleY: (o.scaleY ?? 1) * s,
      });
      if (s !== 1) this.normaliseScale(o);
      o.setCoords();
    }
    canvas.requestRenderAll();
    this.recordHistory();
    this.emit();
  }

  isGroup(obj: FabricObject): obj is Group {
    return obj instanceof Group;
  }
}

/** A value for a new code: the old text if the format can encode it, or else the sample value. */
function codeValue(format: string, text: string | undefined): string {
  const f = barcodeFormat(format);
  if (!text) return f.sample;
  const value = f.twoD ? text : text.replace(/\s*\n\s*/g, ' ');
  return renderBars(format, value, 'M').error ? f.sample : value;
}

export const editor = new EditorController();
