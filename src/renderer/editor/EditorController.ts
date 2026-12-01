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
import { formatDate, formatSerial, type SerialSettings } from './placeholders';
import { mmToUnits, ptToUnits, UNITS_PER_MM } from './units';
import { outsideArea, type PrintArea } from '../../printer/printArea';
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
  | 'symbol';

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

export class EditorController {
  canvas?: Canvas;
  widthMm = 50;
  heightMm = 30;
  zoom = 4;
  snapToGrid = true;
  gridMm = 0.5;
  /** Dots per mm of the selected printer. Used to process images at print resolution. */
  dotsPerMm = 8;
  version = 0;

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
    });
    this.canvas = canvas;
    canvas.on('selection:created', () => this.emit());
    canvas.on('selection:updated', () => this.emit());
    canvas.on('selection:cleared', () => this.emit());
    canvas.on('object:added', () => this.recordHistory());
    canvas.on('object:removed', () => this.recordHistory());
    canvas.on('object:modified', (e) => {
      if (e.target) this.normaliseScale(e.target);
      this.recordHistory();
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

  setZoom(zoom: number): void {
    this.zoom = Math.max(0.5, Math.min(40, zoom));
    this.applySize();
    this.emit();
  }

  fitZoom(viewWidth: number, viewHeight: number): void {
    const z = Math.min((viewWidth - 80) / mmToUnits(this.widthMm), (viewHeight - 80) / mmToUnits(this.heightMm));
    this.setZoom(Math.max(0.5, Math.min(20, z)));
  }

  private applySize(): void {
    if (!this.canvas) return;
    const w = mmToUnits(this.widthMm);
    const h = mmToUnits(this.heightMm);
    this.canvas.setDimensions({ width: Math.round(w * this.zoom), height: Math.round(h * this.zoom) });
    this.canvas.setZoom(this.zoom);
    this.canvas.requestRenderAll();
  }

  get labelUnits(): { w: number; h: number } {
    return { w: mmToUnits(this.widthMm), h: mmToUnits(this.heightMm) };
  }

  // ---------- serialise ----------

  toJSON(): { objects?: unknown[]; [key: string]: unknown } {
    if (!this.canvas) return { objects: [] };
    return this.canvas.toObject(SERIAL_PROPS) as { objects?: unknown[] };
  }

  /**
   * Shows a label. With `state` (a tab that was open before), its undo
   * history and zoom come back; without it, the history starts again.
   */
  async load(json: object | undefined, widthMm: number, heightMm: number, state?: { history: string[]; index: number; zoom: number }): Promise<void> {
    if (!this.canvas) return;
    // A change of the label before must not be saved in the history of this one.
    this.cancelPendingHistory();
    this.suspendHistory = true;
    this.widthMm = widthMm;
    this.heightMm = heightMm;
    this.canvas.discardActiveObject();
    await this.canvas.loadFromJSON(json ?? { objects: [] });
    this.canvas.backgroundColor = '#ffffff';
    for (const obj of this.canvas.getObjects()) {
      this.applyLock(obj, Boolean(oyn(obj).locked));
      const data = oyn(obj);
      // Show today's date in date fields when a saved label opens.
      if (obj instanceof Textbox && data.kind === 'datetime') {
        obj.set('text', formatDate(new Date(Date.now() + (data.offsetDays ?? 0) * 86400000), data.format ?? 'DD/MM/YYYY'));
      }
    }
    this.suspendHistory = false;
    if (state && state.history.length && state.index >= 0 && state.index < state.history.length) {
      this.history = [...state.history];
      this.historyIndex = state.index;
      this.zoom = Math.max(0.5, Math.min(40, state.zoom));
    } else {
      this.history = [JSON.stringify(this.toJSON())];
      this.historyIndex = 0;
    }
    this.applySize();
    this.emit();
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
    this.suspendHistory = true;
    this.canvas.discardActiveObject();
    await this.canvas.loadFromJSON(JSON.parse(snap));
    this.canvas.backgroundColor = '#ffffff';
    for (const obj of this.canvas.getObjects()) this.applyLock(obj, Boolean(oyn(obj).locked));
    this.canvas.requestRenderAll();
    this.suspendHistory = false;
    this.emit();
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
    ctx.save();
    ctx.strokeStyle = '#ec4899';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    if (this.guides.x !== undefined) {
      ctx.beginPath();
      ctx.moveTo(this.guides.x * z, 0);
      ctx.lineTo(this.guides.x * z, this.canvas.height);
      ctx.stroke();
    }
    if (this.guides.y !== undefined) {
      ctx.beginPath();
      ctx.moveTo(0, this.guides.y * z);
      ctx.lineTo(this.canvas.width, this.guides.y * z);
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
