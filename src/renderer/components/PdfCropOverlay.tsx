import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Point, type FabricImage } from 'fabric';
import { Check as CheckIcon, Maximize, RotateCcw, ScanLine, X } from 'lucide-react';
import { editor, pdfOf } from '../editor/EditorController';
import { contentBounds, openPdf, type PdfDoc } from '../editor/pdf';
import { clampRect, type PdfPageSize } from '../editor/pdfData';
import { mmToUnits, ptToUnits } from '../editor/units';
import { useEditor } from '../views/DesignView';
import { toast } from '../state/app';
import { pdfErrorMessage } from '../editor/pickPdf';
import { isMacPlatform } from '../editor/shortcuts';
import { t } from '../i18n';

// Crop mode of a PDF element, like the crop tools of word processors and
// design apps. The whole page shows faintly, also outside the label, and the
// part inside the crop frame shows at full strength. The edges and corners of
// the frame crop. A drag inside the page moves the page under the frame. The
// round handles at the corners of the page, or the mouse wheel, make the page
// larger or smaller. With Ctrl (Cmd on a Mac), a drag or an arrow key moves
// the whole element: the frame and the page together. Enter or a click outside the page applies the crop; Esc
// cancels it. The whole change is one undo step.
//
// All sizes here are in label units, in the frame of the element before its
// rotation, with (0, 0) at the centre of the element when crop mode started.

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The page on the label: its top-left corner and its scale in units per point. */
interface Placement {
  x: number;
  y: number;
  s: number;
}

type Handle = 'tl' | 't' | 'tr' | 'r' | 'br' | 'b' | 'bl' | 'l';
type Corner = 'tl' | 'tr' | 'bl' | 'br';
type Hit = { kind: 'frame'; handle: Handle } | { kind: 'page'; corner: Corner } | { kind: 'pan' } | { kind: 'move' } | { kind: 'outside' };

const ACCENT = '#2563eb';
/** Distance in screen pixels within which a handle reacts to the pointer. */
const GRAB_PX = 9;
const GHOST_ALPHA = 0.38;
const MAX_PREVIEW_SIDE = 4096;
const MAC = isMacPlatform();
/** The key that makes a drag move the whole element: Ctrl, or Cmd on a Mac (Ctrl-click is a right-click there). */
const moveKey = (e: { ctrlKey: boolean; metaKey: boolean }) => (MAC ? e.metaKey : e.ctrlKey);

/** Shows crop mode for the PDF element in `editor.cropping`. */
export function PdfCropOverlay({ stage }: { stage: HTMLDivElement | null }) {
  useEditor();
  const img = editor.cropping;
  if (!img || !stage) return null;
  return <Cropper img={img} stage={stage} />;
}

function Cropper({ img, stage }: { img: FabricImage; stage: HTMLDivElement }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // The crop buttons cover the editor toolbar and the hint covers the status line, so that neither hides the label.
  const sibling = (cls: string) => stage.parentElement?.querySelector<HTMLElement>(`:scope > .${cls}`)?.getBoundingClientRect();
  const [box, setBox] = useState<DOMRect>(() => stage.getBoundingClientRect());
  const [bars, setBars] = useState(() => ({ top: sibling('toolbar'), bottom: sibling('stage-status') }));
  const [scalePct, setScalePct] = useState(100);
  const [busy, setBusy] = useState(false);

  // Everything that changes during a drag lives in a ref, so that a drag does not render React.
  const st = useRef<{
    doc?: PdfDoc;
    size?: PdfPageSize;
    preview?: { canvas: HTMLCanvasElement; ptPx: number };
    previewJob: number;
    frame: Rect;
    page: Placement;
    start: { frame: Rect; page: Placement };
    center: Point;
    angle: number;
    drag?: { hit: Hit; x: number; y: number; frame: Rect; page: Placement; moved: boolean };
    /** The last pointer position, to change the cursor when the move key goes down or up. */
    pointer?: { x: number; y: number };
  }>(null as never);
  if (!st.current) {
    const data = pdfOf(img);
    const w = img.getScaledWidth();
    const h = img.getScaledHeight();
    const s = w / data.crop.w;
    const frame = { x: -w / 2, y: -h / 2, w, h };
    const page = { x: -w / 2 - s * data.crop.x, y: -h / 2 - s * data.crop.y, s };
    st.current = {
      previewJob: 0,
      frame,
      page,
      start: { frame: { ...frame }, page: { ...page } },
      center: img.getCenterPoint(),
      angle: ((img.angle ?? 0) * Math.PI) / 180,
    };
  }

  /** Screen position of the label's top-left corner, and pixels per unit. */
  const view = () => {
    const p = editor.labelOrigin();
    return { ox: p.x, oy: p.y, z: editor.zoom };
  };

  const toLocal = (clientX: number, clientY: number) => {
    const { ox, oy, z } = view();
    const { center, angle } = st.current;
    const dx = (clientX - ox) / z - center.x;
    const dy = (clientY - oy) / z - center.y;
    const c = Math.cos(-angle);
    const s = Math.sin(-angle);
    return { x: dx * c - dy * s, y: dx * s + dy * c };
  };

  const pageRect = (): Rect | undefined => {
    const { size, page } = st.current;
    return size ? { x: page.x, y: page.y, w: page.s * size.w, h: page.s * size.h } : undefined;
  };

  // ---------- drawing ----------

  const draw = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d')!;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const { ox, oy, z } = view();
    const { center, angle, frame, preview } = st.current;
    const sr = stage.getBoundingClientRect();
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const k = dpr * z;
    ctx.setTransform(k * c, k * s, -k * s, k * c, dpr * (ox - sr.left + z * center.x), dpr * (oy - sr.top + z * center.y));
    const px = 1 / z;
    const pr = pageRect();
    if (pr && preview) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.globalAlpha = GHOST_ALPHA;
      ctx.drawImage(preview.canvas, pr.x, pr.y, pr.w, pr.h);
      ctx.globalAlpha = 1;
      ctx.save();
      ctx.beginPath();
      ctx.rect(frame.x, frame.y, frame.w, frame.h);
      ctx.clip();
      ctx.fillStyle = '#fff';
      ctx.fillRect(frame.x, frame.y, frame.w, frame.h);
      ctx.drawImage(preview.canvas, pr.x, pr.y, pr.w, pr.h);
      ctx.restore();
      // The edge of the page and its four round handles.
      ctx.setLineDash([4 * px, 3 * px]);
      ctx.lineWidth = px;
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.8)';
      ctx.strokeRect(pr.x, pr.y, pr.w, pr.h);
      ctx.setLineDash([]);
      for (const [hx, hy] of [
        [pr.x, pr.y],
        [pr.x + pr.w, pr.y],
        [pr.x, pr.y + pr.h],
        [pr.x + pr.w, pr.y + pr.h],
      ]) {
        ctx.beginPath();
        ctx.arc(hx, hy, 5.5 * px, 0, Math.PI * 2);
        ctx.fillStyle = '#fff';
        ctx.fill();
        ctx.lineWidth = 1.5 * px;
        ctx.strokeStyle = ACCENT;
        ctx.stroke();
      }
    }
    // The crop frame: a thin line with thick corners and edge bars.
    ctx.lineWidth = 1.5 * px;
    ctx.strokeStyle = ACCENT;
    ctx.strokeRect(frame.x, frame.y, frame.w, frame.h);
    const arm = Math.min(14 * px, frame.w / 3, frame.h / 3);
    const bar = Math.min(18 * px, frame.w / 4, frame.h / 4);
    const thick = 4 * px;
    const r = frame;
    const pieces: [number, number, number, number][] = [
      // Corners, two bars each
      [r.x - thick / 2, r.y - thick / 2, arm, thick],
      [r.x - thick / 2, r.y - thick / 2, thick, arm],
      [r.x + r.w - arm + thick / 2, r.y - thick / 2, arm, thick],
      [r.x + r.w - thick / 2, r.y - thick / 2, thick, arm],
      [r.x - thick / 2, r.y + r.h - thick / 2, arm, thick],
      [r.x - thick / 2, r.y + r.h - arm + thick / 2, thick, arm],
      [r.x + r.w - arm + thick / 2, r.y + r.h - thick / 2, arm, thick],
      [r.x + r.w - thick / 2, r.y + r.h - arm + thick / 2, thick, arm],
      // Edge bars
      [r.x + r.w / 2 - bar / 2, r.y - thick / 2, bar, thick],
      [r.x + r.w / 2 - bar / 2, r.y + r.h - thick / 2, bar, thick],
      [r.x - thick / 2, r.y + r.h / 2 - bar / 2, thick, bar],
      [r.x + r.w - thick / 2, r.y + r.h / 2 - bar / 2, thick, bar],
    ];
    ctx.fillStyle = '#fff';
    ctx.lineWidth = px;
    for (const [x, y, w, h] of pieces) {
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
    }
  };

  const redraw = useRef(0);
  const schedule = () => {
    if (redraw.current) return;
    redraw.current = requestAnimationFrame(() => {
      redraw.current = 0;
      draw();
    });
  };

  /** Draws the page for the screen at the zoom and scale now. A larger zoom later draws it again. */
  const ensurePreview = async () => {
    const { doc, size, page, preview } = st.current;
    if (!doc || !size) return;
    const dpr = window.devicePixelRatio || 1;
    const want = Math.min(page.s * editor.zoom * dpr, MAX_PREVIEW_SIDE / Math.max(size.w, size.h));
    if (preview && preview.ptPx >= want * 0.75) return;
    const job = ++st.current.previewJob;
    const ptPx = Math.max(want, 400 / Math.max(size.w, size.h));
    try {
      const canvas = await doc.render(pdfOf(img).page, { x: 0, y: 0, w: size.w, h: size.h }, size.w * ptPx, size.h * ptPx);
      if (job !== st.current.previewJob) return;
      if (st.current.preview) st.current.preview.canvas.width = st.current.preview.canvas.height = 0;
      st.current.preview = { canvas, ptPx: canvas.width / size.w };
      schedule();
    } catch (err) {
      toast(pdfErrorMessage(err), 'error');
    }
  };

  const updateScaleLabel = () => setScalePct(Math.round((st.current.page.s / ptToUnits(1)) * 100));

  // ---------- geometry rules ----------

  /** Keeps the page under the whole frame. */
  const clampPan = (page: Placement, frame: Rect): Placement => {
    const size = st.current.size!;
    const w = page.s * size.w;
    const h = page.s * size.h;
    return {
      s: page.s,
      x: Math.min(frame.x, Math.max(frame.x + frame.w - w, page.x)),
      y: Math.min(frame.y, Math.max(frame.y + frame.h - h, page.y)),
    };
  };

  /** The smallest crop is 1 mm on the label and 1 pt of the page. */
  const minSide = (s: number) => Math.max(mmToUnits(1), s);

  const applyFrameDrag = (handle: Handle, q: { x: number; y: number }, f0: Rect, keepAspect: boolean) => {
    const pr = pageRect()!;
    const min = minSide(st.current.page.s);
    let x0 = f0.x;
    let y0 = f0.y;
    let x1 = f0.x + f0.w;
    let y1 = f0.y + f0.h;
    if (handle.includes('l')) x0 = Math.min(Math.max(q.x, pr.x), x1 - min);
    if (handle.includes('r')) x1 = Math.max(Math.min(q.x, pr.x + pr.w), x0 + min);
    if (handle.includes('t')) y0 = Math.min(Math.max(q.y, pr.y), y1 - min);
    if (handle.includes('b')) y1 = Math.max(Math.min(q.y, pr.y + pr.h), y0 + min);
    if (keepAspect && handle.length === 2) {
      const a = f0.w / f0.h;
      let w = x1 - x0;
      let h = y1 - y0;
      if (w / f0.w > h / f0.h) h = w / a;
      else w = h * a;
      // The opposite corner stays. Make the frame smaller if the page ends first.
      const ax = handle.includes('l') ? f0.x + f0.w : f0.x;
      const ay = handle.includes('t') ? f0.y + f0.h : f0.y;
      const roomW = handle.includes('l') ? ax - pr.x : pr.x + pr.w - ax;
      const roomH = handle.includes('t') ? ay - pr.y : pr.y + pr.h - ay;
      const f = Math.min(1, roomW / w, roomH / h);
      w *= f;
      h *= f;
      x0 = handle.includes('l') ? ax - w : ax;
      x1 = x0 + w;
      y0 = handle.includes('t') ? ay - h : ay;
      y1 = y0 + h;
    }
    st.current.frame = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };

  /** Scales the page about a point. The page always covers the frame. */
  const scalePageAbout = (anchor: { x: number; y: number }, from: Placement, s: number) => {
    const { frame, size } = st.current;
    if (!size) return;
    const minS = Math.max(frame.w / size.w, frame.h / size.h);
    // At most 1 pt of the page across the smaller side of the frame.
    const maxS = Math.min(frame.w, frame.h);
    const next = Math.min(maxS, Math.max(minS, s));
    const f = next / from.s;
    st.current.page = clampPan({ s: next, x: anchor.x - (anchor.x - from.x) * f, y: anchor.y - (anchor.y - from.y) * f }, frame);
    updateScaleLabel();
    void ensurePreview();
  };

  const applyPageCorner = (corner: Corner, q: { x: number; y: number }, p0: Placement) => {
    const { frame, size } = st.current;
    if (!size) return;
    const w0 = p0.s * size.w;
    const h0 = p0.s * size.h;
    // The opposite corner of the page stays where it is.
    const left = corner.includes('r');
    const top = corner.includes('b');
    const ax = left ? p0.x : p0.x + w0;
    const ay = top ? p0.y : p0.y + h0;
    const dx = (left ? p0.x + w0 : p0.x) - ax;
    const dy = (top ? p0.y + h0 : p0.y) - ay;
    const along = ((q.x - ax) * dx + (q.y - ay) * dy) / (dx * dx + dy * dy);
    // The page must still cover the frame.
    const needX = left ? (frame.x + frame.w - ax) / size.w : (ax - frame.x) / size.w;
    const needY = top ? (frame.y + frame.h - ay) / size.h : (ay - frame.y) / size.h;
    const s = Math.min(Math.min(frame.w, frame.h), Math.max(needX, needY, p0.s * along));
    st.current.page = { s, x: left ? ax : ax - s * size.w, y: top ? ay : ay - s * size.h };
    updateScaleLabel();
    void ensurePreview();
  };

  // ---------- hit test ----------

  const hitTest = (clientX: number, clientY: number, move = false): Hit => {
    const q = toLocal(clientX, clientY);
    if (move) {
      const pr = pageRect();
      const f = st.current.frame;
      const inside = (r: Rect) => q.x >= r.x && q.x <= r.x + r.w && q.y >= r.y && q.y <= r.y + r.h;
      return (pr && inside(pr)) || inside(f) ? { kind: 'move' } : { kind: 'outside' };
    }
    const tol = GRAB_PX / editor.zoom;
    const f = st.current.frame;
    const near = (a: number, b: number) => Math.abs(a - b) <= tol;
    const inX = q.x >= f.x - tol && q.x <= f.x + f.w + tol;
    const inY = q.y >= f.y - tol && q.y <= f.y + f.h + tol;
    const l = near(q.x, f.x) && inY;
    const r = near(q.x, f.x + f.w) && inY;
    const tp = near(q.y, f.y) && inX;
    const b = near(q.y, f.y + f.h) && inX;
    if (tp && l) return { kind: 'frame', handle: 'tl' };
    if (tp && r) return { kind: 'frame', handle: 'tr' };
    if (b && l) return { kind: 'frame', handle: 'bl' };
    if (b && r) return { kind: 'frame', handle: 'br' };
    const pr = pageRect();
    if (pr) {
      const corners: Record<Corner, [number, number]> = { tl: [pr.x, pr.y], tr: [pr.x + pr.w, pr.y], bl: [pr.x, pr.y + pr.h], br: [pr.x + pr.w, pr.y + pr.h] };
      for (const key of ['tl', 'tr', 'bl', 'br'] as const) {
        const [cx, cy] = corners[key];
        if (Math.hypot(q.x - cx, q.y - cy) <= tol * 1.2) return { kind: 'page', corner: key };
      }
    }
    if (tp) return { kind: 'frame', handle: 't' };
    if (b) return { kind: 'frame', handle: 'b' };
    if (l) return { kind: 'frame', handle: 'l' };
    if (r) return { kind: 'frame', handle: 'r' };
    if (pr && q.x >= pr.x && q.x <= pr.x + pr.w && q.y >= pr.y && q.y <= pr.y + pr.h) return { kind: 'pan' };
    return { kind: 'outside' };
  };

  const cursorFor = (hit: Hit): string => {
    if (hit.kind === 'pan') return st.current.drag ? 'grabbing' : 'grab';
    if (hit.kind === 'move') return 'move';
    if (hit.kind === 'outside') return 'default';
    const name = hit.kind === 'frame' ? hit.handle : hit.corner;
    // Screen direction of the handle, after the rotation of the element.
    const dirs: Record<string, number> = { r: 0, br: 45, b: 90, bl: 135, l: 180, tl: 225, t: 270, tr: 315 };
    const deg = (((dirs[name] + (st.current.angle * 180) / Math.PI) % 180) + 180) % 180;
    return ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][Math.round(deg / 45) % 4];
  };

  // ---------- buttons ----------

  const finish = (apply: boolean) => {
    const { frame, page, size, center, angle } = st.current;
    if (!apply || !size) {
      void editor.endCrop();
      return;
    }
    const crop = clampRect({ x: (frame.x - page.x) / page.s, y: (frame.y - page.y) / page.s, w: frame.w / page.s, h: frame.h / page.s }, size);
    const mx = frame.x + frame.w / 2;
    const my = frame.y + frame.h / 2;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const result = { crop, width: crop.w * page.s, center: new Point(center.x + mx * c - my * s, center.y + mx * s + my * c) };
    void editor.endCrop(result).catch((err: unknown) => toast(pdfErrorMessage(err), 'error'));
  };

  const wholePage = () => {
    const pr = pageRect();
    if (!pr) return;
    st.current.frame = { ...pr };
    schedule();
  };

  const trim = async () => {
    const { doc, page } = st.current;
    if (!doc) return;
    setBusy(true);
    try {
      const b = await contentBounds(doc, pdfOf(img).page);
      if (!b) {
        toast(t('crop.empty'));
        return;
      }
      st.current.frame = { x: page.x + b.x * page.s, y: page.y + b.y * page.s, w: b.w * page.s, h: b.h * page.s };
      schedule();
    } catch (err) {
      toast(pdfErrorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    st.current.frame = { ...st.current.start.frame };
    st.current.page = { ...st.current.start.page };
    updateScaleLabel();
    schedule();
  };

  // ---------- set-up ----------

  useEffect(() => {
    let alive = true;
    const data = pdfOf(img);
    void (async () => {
      try {
        const doc = await openPdf(data.pdf);
        const size = await doc.pageSize(data.page);
        if (!alive) return;
        st.current.doc = doc;
        st.current.size = size;
        updateScaleLabel();
        await ensurePreview();
      } catch (err) {
        toast(pdfErrorMessage(err), 'error');
        void editor.endCrop();
      }
    })();
    return () => {
      alive = false;
      const p = st.current.preview;
      if (p) p.canvas.width = p.canvas.height = 0;
    };
  }, [img]);

  // The overlay covers the visible part of the design area and follows its size, scroll position and zoom.
  useLayoutEffect(() => {
    const update = () => {
      setBox(stage.getBoundingClientRect());
      setBars({ top: sibling('toolbar'), bottom: sibling('stage-status') });
      schedule();
      void ensurePreview();
    };
    const ro = new ResizeObserver(update);
    ro.observe(stage);
    stage.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    const off = editor.subscribe(update);
    return () => {
      ro.disconnect();
      stage.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      off();
    };
  }, [stage]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(box.width * dpr);
    canvas.height = Math.round(box.height * dpr);
    draw();
  }, [box]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('[role="dialog"]')) return;
      if (e.key === 'Control' || e.key === 'Meta') {
        refreshCursor(moveKey(e));
        return;
      }
      const step = mmToUnits(e.shiftKey ? 5 : 0.5);
      const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (e.key === 'Enter') finish(true);
      else if (e.key === 'Escape') finish(false);
      else if (moves[e.key] && st.current.size) {
        const [dx, dy] = moves[e.key];
        if (moveKey(e)) moveWhole(screenToLocalDelta(dx, dy));
        else {
          const { page, frame } = st.current;
          st.current.page = clampPan({ ...page, x: page.x + dx, y: page.y + dy }, frame);
        }
        schedule();
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Control' || e.key === 'Meta') refreshCursor(moveKey(e));
    };
    // Capture, so that the editor shortcuts do not get these keys.
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, []);

  // ---------- moving the whole element ----------

  /**
   * Moves the frame and the page together by (dx, dy) in the frame of the
   * element. The element moves with them when the crop is applied.
   */
  const moveWhole = (delta: { x: number; y: number }, from?: { frame: Rect; page: Placement }) => {
    const f = from?.frame ?? st.current.frame;
    const p = from?.page ?? st.current.page;
    st.current.frame = { ...f, x: f.x + delta.x, y: f.y + delta.y };
    st.current.page = { ...p, x: p.x + delta.x, y: p.y + delta.y };
  };

  /** A move on the label (arrow keys go along the label, not along a rotated element) in the frame of the element. */
  const screenToLocalDelta = (dx: number, dy: number) => {
    const c = Math.cos(-st.current.angle);
    const s = Math.sin(-st.current.angle);
    return { x: dx * c - dy * s, y: dx * s + dy * c };
  };

  const refreshCursor = (move: boolean) => {
    const canvas = canvasRef.current;
    const p = st.current.pointer;
    if (!canvas || !p || st.current.drag) return;
    canvas.style.cursor = cursorFor(hitTest(p.x, p.y, move));
  };

  // ---------- pointer ----------

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 || !st.current.size) return;
    const hit = hitTest(e.clientX, e.clientY, moveKey(e));
    e.currentTarget.setPointerCapture(e.pointerId);
    const q = toLocal(e.clientX, e.clientY);
    st.current.drag = { hit, x: q.x, y: q.y, frame: { ...st.current.frame }, page: { ...st.current.page }, moved: false };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    st.current.pointer = { x: e.clientX, y: e.clientY };
    const d = st.current.drag;
    if (!d) {
      e.currentTarget.style.cursor = cursorFor(hitTest(e.clientX, e.clientY, moveKey(e)));
      return;
    }
    const q = toLocal(e.clientX, e.clientY);
    if (Math.hypot(q.x - d.x, q.y - d.y) * editor.zoom > 2) d.moved = true;
    if (!d.moved) return;
    if (d.hit.kind === 'frame') applyFrameDrag(d.hit.handle, q, d.frame, e.shiftKey);
    else if (d.hit.kind === 'page') applyPageCorner(d.hit.corner, q, d.page);
    else if (d.hit.kind === 'pan') st.current.page = clampPan({ ...d.page, x: d.page.x + q.x - d.x, y: d.page.y + q.y - d.y }, st.current.frame);
    else if (d.hit.kind === 'move') moveWhole({ x: q.x - d.x, y: q.y - d.y }, d);
    if (d.hit.kind === 'pan') e.currentTarget.style.cursor = 'grabbing';
    schedule();
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = st.current.drag;
    st.current.drag = undefined;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    // A click outside the page applies the crop, as in other apps.
    if (d && !d.moved && d.hit.kind === 'outside') finish(true);
    e.currentTarget.style.cursor = cursorFor(hitTest(e.clientX, e.clientY, moveKey(e)));
  };

  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (e.ctrlKey) {
      editor.setZoom(editor.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
      return;
    }
    if (!st.current.size) return;
    const q = toLocal(e.clientX, e.clientY);
    const from = st.current.page;
    scalePageAbout(q, from, from.s * Math.exp(-e.deltaY * 0.0015));
    schedule();
  };

  // The wheel listener of React is passive, so the design area would also scroll. Stop that here.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const stop = (e: WheelEvent) => e.preventDefault();
    canvas.addEventListener('wheel', stop, { passive: false });
    return () => canvas.removeEventListener('wheel', stop);
  }, []);

  const fixed = (r: DOMRect | undefined) => (r ? { left: r.left, top: r.top, width: r.width, height: r.height } : undefined);
  return (
    <>
      <div className="crop-overlay" style={{ left: box.left, top: box.top, width: box.width, height: box.height }}>
        <canvas
          ref={canvasRef}
          style={{ width: box.width, height: box.height }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => (st.current.drag = undefined)}
          onWheel={onWheel}
          onContextMenu={(e) => e.preventDefault()}
        />
      </div>
      <div className={`crop-bar${bars.top ? ' docked' : ''}`} style={fixed(bars.top)} role="toolbar" aria-label={t('crop.title')}>
        <span className="crop-scale" title={t('crop.scaleHint')}>
          {t('crop.scale', { value: scalePct })}
        </span>
        <div className="sep" />
        <button className="btn ghost small" onClick={wholePage} title={t('crop.wholePageHint')}>
          <Maximize size={15} />
          {t('crop.wholePage')}
        </button>
        <button className="btn ghost small" onClick={() => void trim()} disabled={busy} title={t('crop.trimHint')}>
          <ScanLine size={15} />
          {t('crop.trim')}
        </button>
        <button className="btn ghost small" onClick={reset} title={t('crop.resetHint')}>
          <RotateCcw size={15} />
          {t('crop.reset')}
        </button>
        <div className="sep" />
        <button className="btn small" onClick={() => finish(false)}>
          <X size={15} />
          {t('common.cancel')}
        </button>
        <button className="btn small primary" onClick={() => finish(true)}>
          <CheckIcon size={15} />
          {t('crop.done')}
        </button>
      </div>
      <div className={`crop-hint${bars.bottom ? ' docked' : ''}`} style={fixed(bars.bottom)} title={t('crop.hint', { key: MAC ? 'Cmd' : 'Ctrl' })}>
        <span>{t('crop.hint', { key: MAC ? 'Cmd' : 'Ctrl' })}</span>
      </div>
    </>
  );
}
