// 整页手写板：一张向下无限延伸的"纸"，上方贴着题目截图，笔迹可以写在纸上任何位置（包括题目上）。
//
// 结构：外层是原生滚动容器（只负责滚动条和滚动位置），里面放一个撑开尺寸的空 div；
// 两层 canvas 叠在滚动容器上方、大小等于可见区域：
//   底层 —— 纸、背景线、题目图片、已完成的笔画（只在滚动/缩放/内容变化时重画）
//   上层 —— 正在写的这一笔、橡皮光标、套索
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import type { InkPrefs } from '../store/useStore';
import { useTr } from '../i18n';
import { INK_WIDTH, type Background, type Stroke } from '../types';
import type { SheetBlock } from './sheet';
import { drawStroke, HIGHLIGHTER_COLOR, HIGHLIGHTER_SIZE, strokeGeometry } from './strokes';
import { erase, lassoSelect, selectionBounds, translateStrokes, type Pt } from './tools';

export const LINE_SPACING = 36;
export const GRID_SPACING = 30;
const GROW_MARGIN = 300;
const GROW_STEP = 600;
const ERASER_RADIUS = 10;
const PEN_GRACE_MS = 1500;
const MARGIN = 24; // 纸四周露出的灰色边（屏幕像素）
const MAX_FIT_WIDTH = 980; // "适合宽度"时纸的最大宽度
export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 3;

export type InkCanvasHandle = { deleteSelection: () => boolean; clearSelection: () => void };
export type SheetImage = SheetBlock & { img?: HTMLImageElement };

type Props = {
  strokes: Stroke[];
  height: number;
  answerTop: number;
  images: SheetImage[];
  background: Background;
  prefs: InkPrefs;
  onCommit: (strokes: Stroke[]) => void;
  onGrow: (height: number) => void;
  onZoom: (zoom: number) => void;
  onPinMove: (pos: { x: number; y: number }) => void;
  handle?: Ref<InkCanvasHandle>;
};

type Action =
  | { kind: 'draw'; id: number; stroke: Stroke }
  | { kind: 'erase'; id: number; strokes: Stroke[] }
  | { kind: 'lasso'; id: number; poly: Pt[] }
  | { kind: 'move'; id: number; start: Pt; from: Stroke[]; strokes: Stroke[] }
  | { kind: 'pan'; id: number; lastX: number; lastY: number };

/** 背景线只画在作答区（题目区以下） */
export function drawBackground(ctx: CanvasRenderingContext2D, bg: Background, top: number, y1: number, y2: number, lineWidth: number) {
  if (bg === 'blank') return;
  const from = Math.max(top, y1);
  if (from >= y2) return;
  ctx.save();
  ctx.strokeStyle = bg === 'lines' ? '#c7d7ee' : '#dde5f0';
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  const sp = bg === 'lines' ? LINE_SPACING : GRID_SPACING;
  for (let y = top + Math.ceil((from - top) / sp) * sp; y <= y2; y += sp) {
    ctx.moveTo(0, y);
    ctx.lineTo(INK_WIDTH, y);
  }
  if (bg === 'grid') {
    for (let x = sp; x < INK_WIDTH; x += sp) {
      ctx.moveTo(x, from);
      ctx.lineTo(x, y2);
    }
  }
  ctx.stroke();
  ctx.restore();
}

export function InkCanvas(props: Props) {
  const { strokes, height, answerTop, images, background, prefs, handle } = props;
  const propsRef = useRef(props);
  propsRef.current = props;

  const scrollRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<HTMLCanvasElement>(null);
  const liveRef = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState({ w: 0, h: 0 });
  const viewRef = useRef(view);
  viewRef.current = view;

  const action = useRef<Action | null>(null);
  const selection = useRef<Set<number>>(new Set());
  const lastPen = useRef(0);
  const hover = useRef<Pt | null>(null);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; zoom: number } | null>(null);
  const zoomAnchor = useRef<{ lx: number; ly: number; sx: number; sy: number } | null>(null);
  // 题目顶部滚出屏幕时，把题目固定在上方；滚回题目开头时自动收起，下次滚走再出现
  const [pinned, setPinned] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  // ---------- 几何：逻辑坐标 ↔ 屏幕 ----------
  const geom = useCallback(() => {
    const { w, h } = viewRef.current;
    const fit = Math.max(200, Math.min(w - 2 * MARGIN, MAX_FIT_WIDTH));
    const paperW = fit * propsRef.current.prefs.sheetZoom;
    const k = paperW / INK_WIDTH;
    const contentW = Math.max(w, paperW + 2 * MARGIN);
    const offX = (contentW - paperW) / 2; // 纸在内容里的左边距
    const sc = scrollRef.current;
    return { w, h, k, paperW, contentW, offX, sl: sc?.scrollLeft ?? 0, st: sc?.scrollTop ?? 0 };
  }, []);

  const toLogical = (e: { clientX: number; clientY: number }): Pt => {
    const g = geom();
    const r = liveRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left + g.sl - g.offX) / g.k, y: (e.clientY - r.top + g.st - MARGIN) / g.k };
  };

  // ---------- 尺寸 ----------
  useLayoutEffect(() => {
    const el = scrollRef.current!;
    const update = () => setView({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    update();
    return () => ro.disconnect();
  }, []);

  const setupCtx = useCallback(
    (canvas: HTMLCanvasElement | null) => {
      if (!canvas) return null;
      const g = geom();
      const dpr = window.devicePixelRatio || 1;
      const pw = Math.round(g.w * dpr), ph = Math.round(g.h * dpr);
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }
      const ctx = canvas.getContext('2d')!;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, pw, ph);
      // 逻辑 (x, y) → 屏幕 (offX - sl + x·k, MARGIN - st + y·k)
      ctx.setTransform(dpr * g.k, 0, 0, dpr * g.k, dpr * (g.offX - g.sl), dpr * (MARGIN - g.st));
      return { ctx, g, y1: (g.st - MARGIN) / g.k, y2: (g.st - MARGIN + g.h) / g.k };
    },
    [geom],
  );

  const shownStrokes = () => {
    const a = action.current;
    if (a?.kind === 'erase' || a?.kind === 'move') return a.strokes;
    return propsRef.current.strokes;
  };

  const drawBase = useCallback(() => {
    const s = setupCtx(baseRef.current);
    if (!s) return;
    const { ctx, g, y1, y2 } = s;
    const p = propsRef.current;
    const px = 1 / g.k; // 一个屏幕像素对应的逻辑长度

    // 纸
    ctx.save();
    ctx.shadowColor = 'rgba(15, 23, 42, 0.12)';
    ctx.shadowBlur = 12 * px * g.k;
    ctx.shadowOffsetY = 2;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, INK_WIDTH, p.height);
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, INK_WIDTH, p.height);
    ctx.clip();

    // 题目区：图片 + 一条分隔线
    for (const b of p.images) {
      if (b.y + b.h < y1 || b.y > y2) continue;
      if (b.img) ctx.drawImage(b.img, b.x, b.y, b.w, b.h);
      else {
        ctx.fillStyle = '#f1f5f9';
        ctx.fillRect(b.x, b.y, b.w, b.h);
      }
    }
    if (p.answerTop > 0 && p.answerTop - 10 >= y1 && p.answerTop - 10 <= y2) {
      ctx.save();
      ctx.strokeStyle = '#d6dbe3';
      ctx.lineWidth = px;
      ctx.setLineDash([6 * px, 5 * px]);
      ctx.beginPath();
      ctx.moveTo(20, p.answerTop - 10);
      ctx.lineTo(INK_WIDTH - 20, p.answerTop - 10);
      ctx.stroke();
      ctx.restore();
    }
    drawBackground(ctx, p.background, p.answerTop, y1, y2, px);

    // 笔画
    const list = shownStrokes();
    for (const st of list) {
      const geo = strokeGeometry(st);
      if (geo.bounds.y2 < y1 || geo.bounds.y1 > y2) continue;
      drawStroke(ctx, st, geo.path);
    }
    ctx.restore();

    const sb = selection.current.size ? selectionBounds(list, selection.current) : null;
    if (sb) {
      ctx.save();
      ctx.setLineDash([6 * px, 4 * px]);
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 1.5 * px;
      ctx.strokeRect(sb.x1, sb.y1, sb.x2 - sb.x1, sb.y2 - sb.y1);
      ctx.restore();
    }
  }, [setupCtx]);

  const drawLive = useCallback(() => {
    const s = setupCtx(liveRef.current);
    if (!s) return;
    const { ctx, g } = s;
    const px = 1 / g.k;
    const a = action.current;
    const p = propsRef.current.prefs;
    if (a?.kind === 'draw') drawStroke(ctx, a.stroke);
    if (a?.kind === 'lasso' && a.poly.length > 1) {
      ctx.save();
      ctx.setLineDash([6 * px, 4 * px]);
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 1.5 * px;
      ctx.beginPath();
      a.poly.forEach((pt, i) => (i ? ctx.lineTo(pt.x, pt.y) : ctx.moveTo(pt.x, pt.y)));
      ctx.stroke();
      ctx.restore();
    }
    const h = hover.current;
    if (h && (p.tool === 'eraser' || a?.kind === 'erase')) {
      ctx.beginPath();
      ctx.arc(h.x, h.y, ERASER_RADIUS, 0, Math.PI * 2);
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = px;
      ctx.stroke();
    }
  }, [setupCtx]);

  const updatePin = useCallback(() => {
    const { images } = propsRef.current;
    if (!images.length) return setPinned(false);
    const g = geom();
    const past = (g.st - MARGIN) / g.k > Math.min(...images.map((b) => b.y)) + 2;
    setPinned(past);
    if (!past) setDismissed(false);
  }, [geom]);

  const redraw = useCallback(() => {
    drawBase();
    drawLive();
    updatePin();
  }, [drawBase, drawLive, updatePin]);

  // 缩放后保持锚点（手指/鼠标所在位置，或屏幕中心）不动
  useLayoutEffect(() => {
    const anchor = zoomAnchor.current;
    const sc = scrollRef.current;
    if (anchor && sc) {
      zoomAnchor.current = null;
      const g = geom();
      sc.scrollLeft = g.offX + anchor.lx * g.k - anchor.sx;
      sc.scrollTop = MARGIN + anchor.ly * g.k - anchor.sy;
    }
    redraw();
  }, [strokes, background, view, height, images, answerTop, prefs.sheetZoom, redraw, geom]);

  useEffect(() => {
    selection.current.clear();
    drawBase();
  }, [prefs.tool, drawBase]);

  useImperativeHandle(handle, () => ({
    deleteSelection: () => {
      if (!selection.current.size) return false;
      const sel = selection.current;
      propsRef.current.onCommit(propsRef.current.strokes.filter((_, i) => !sel.has(i)));
      selection.current = new Set();
      return true;
    },
    clearSelection: () => {
      selection.current = new Set();
      drawBase();
    },
  }));

  const zoomTo = useCallback(
    (z: number, clientX?: number, clientY?: number) => {
      const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100));
      if (zoom === propsRef.current.prefs.sheetZoom) return;
      const g = geom();
      const r = liveRef.current!.getBoundingClientRect();
      const sx = clientX !== undefined ? clientX - r.left : g.w / 2;
      const sy = clientY !== undefined ? clientY - r.top : g.h / 2;
      zoomAnchor.current = { lx: (sx + g.sl - g.offX) / g.k, ly: (sy + g.st - MARGIN) / g.k, sx, sy };
      propsRef.current.onZoom(zoom);
    },
    [geom],
  );

  // 滚轮：普通滚动交给滚动容器；Ctrl+滚轮缩放（需要非被动监听才能阻止浏览器缩放）
  useEffect(() => {
    const el = liveRef.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey) zoomTo(propsRef.current.prefs.sheetZoom * Math.exp(-e.deltaY * 0.002), e.clientX, e.clientY);
      else scrollRef.current!.scrollBy(e.deltaX, e.deltaY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomTo]);

  // ---------- 输入 ----------
  const maybeGrow = (y: number) => {
    const { height: h, onGrow } = propsRef.current;
    if (y > h - GROW_MARGIN) onGrow(h + GROW_STEP);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { prefs: p, strokes: list } = propsRef.current;
    if (e.pointerType === 'pen') lastPen.current = Date.now();

    if (e.pointerType === 'touch') {
      if (Date.now() - lastPen.current < PEN_GRACE_MS) return; // 防手掌误触
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      e.currentTarget.setPointerCapture(e.pointerId);
      if (touches.current.size === 2) {
        // 两根手指：捏合缩放
        const [a, b] = [...touches.current.values()];
        pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom: p.sheetZoom };
        action.current = null;
      } else if (!action.current) {
        action.current = { kind: 'pan', id: e.pointerId, lastX: e.clientX, lastY: e.clientY };
      }
      return;
    }
    if (action.current) return;
    if (e.pointerType === 'mouse' && (!p.allowMouse || e.button !== 0)) return;

    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = toLogical(e);
    // 笔的橡皮端（buttons & 32）或侧键（buttons & 2）→ 临时橡皮
    const penEraser = e.pointerType === 'pen' && (e.buttons & 32 || e.buttons & 2);
    const tool = penEraser ? 'eraser' : p.tool;

    if (tool === 'eraser') {
      const after = erase(list, pt, ERASER_RADIUS, p.eraserMode);
      action.current = { kind: 'erase', id: e.pointerId, strokes: after };
      if (after !== list) drawBase();
    } else if (tool === 'lasso') {
      const sb = selection.current.size ? selectionBounds(list, selection.current) : null;
      if (sb && pt.x >= sb.x1 && pt.x <= sb.x2 && pt.y >= sb.y1 && pt.y <= sb.y2) {
        action.current = { kind: 'move', id: e.pointerId, start: pt, from: list, strokes: list };
      } else {
        selection.current = new Set();
        action.current = { kind: 'lasso', id: e.pointerId, poly: [pt] };
        drawBase();
      }
    } else {
      if (pt.x < -10 || pt.x > INK_WIDTH + 10 || pt.y < -10) return; // 纸外不落笔
      const hl = tool === 'highlighter';
      action.current = {
        kind: 'draw',
        id: e.pointerId,
        stroke: {
          tool: hl ? 'highlighter' : 'pen',
          color: hl ? HIGHLIGHTER_COLOR : p.color,
          size: hl ? HIGHLIGHTER_SIZE : p.size,
          points: [[pt.x, pt.y, pressureOf(e)]],
        },
      };
    }
    drawLive();
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'pen') lastPen.current = Date.now();
    if (e.pointerType === 'touch' && touches.current.has(e.pointerId)) {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch.current && touches.current.size >= 2) {
        const [a, b] = [...touches.current.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        zoomTo((pinch.current.zoom * d) / pinch.current.dist, (a.x + b.x) / 2, (a.y + b.y) / 2);
        return;
      }
    }
    const a = action.current;
    if (!a || a.id !== e.pointerId) {
      if (e.pointerType !== 'touch') {
        hover.current = toLogical(e);
        if (propsRef.current.prefs.tool === 'eraser') drawLive();
      }
      return;
    }
    if (a.kind === 'pan') {
      scrollRef.current!.scrollBy(a.lastX - e.clientX, a.lastY - e.clientY);
      a.lastX = e.clientX;
      a.lastY = e.clientY;
      return;
    }
    const events = typeof e.nativeEvent.getCoalescedEvents === 'function' ? e.nativeEvent.getCoalescedEvents() : [];
    const samples = events.length ? events : [e.nativeEvent];
    const { prefs: p } = propsRef.current;
    for (const ev of samples) {
      const pt = toLogical(ev);
      hover.current = pt;
      if (a.kind === 'draw') {
        a.stroke = { ...a.stroke, points: [...a.stroke.points, [pt.x, pt.y, pressureOf(ev)]] };
        maybeGrow(pt.y);
      } else if (a.kind === 'erase') {
        a.strokes = erase(a.strokes, pt, ERASER_RADIUS, p.eraserMode);
      } else if (a.kind === 'lasso') {
        a.poly.push(pt);
      } else if (a.kind === 'move') {
        a.strokes = translateStrokes(a.from, selection.current, pt.x - a.start.x, pt.y - a.start.y);
        maybeGrow(pt.y);
      }
    }
    if (a.kind === 'erase' || a.kind === 'move') drawBase();
    drawLive();
  };

  const finish = (e: React.PointerEvent<HTMLCanvasElement>, cancelled: boolean) => {
    if (e.pointerType === 'touch') {
      touches.current.delete(e.pointerId);
      if (touches.current.size < 2) pinch.current = null;
    }
    const a = action.current;
    if (!a || a.id !== e.pointerId) return;
    action.current = null;
    const { strokes: list, onCommit } = propsRef.current;
    if (!cancelled) {
      if (a.kind === 'draw') onCommit([...list, a.stroke]);
      else if (a.kind === 'erase' && a.strokes !== list) onCommit(a.strokes);
      else if (a.kind === 'move' && a.strokes !== a.from) onCommit(a.strokes);
      else if (a.kind === 'lasso') selection.current = new Set(lassoSelect(list, a.poly));
    }
    redraw();
  };

  const onPointerLeave = () => {
    hover.current = null;
    if (!action.current) drawLive();
  };

  const g = geom();
  return (
    <div className="ink-board">
      <div className="ink-scroll" ref={scrollRef} onScroll={() => requestAnimationFrame(redraw)}>
        <div style={{ width: g.contentW, height: height * g.k + 2 * MARGIN }} />
      </div>
      <canvas ref={baseRef} className="ink-layer" style={{ width: view.w, height: view.h }} />
      <canvas
        ref={liveRef}
        className={`ink-layer ink-live tool-${prefs.tool}${prefs.allowMouse ? ' mouse-ok' : ''}`}
        style={{ width: view.w, height: view.h }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => finish(e, false)}
        onPointerCancel={(e) => finish(e, true)}
        onPointerLeave={onPointerLeave}
        onContextMenu={(e) => e.preventDefault()}
      />
      {pinned && !dismissed && (
        <PinnedQuestion
          images={images}
          strokes={strokes}
          answerTop={answerTop}
          width={Math.min(g.paperW, view.w - 32)}
          board={view}
          pos={prefs.pinPos}
          onMove={props.onPinMove}
          onClose={() => setDismissed(true)}
        />
      )}
    </div>
  );
}

function pressureOf(e: PointerEvent | React.PointerEvent) {
  if (e.pointerType === 'pen' && e.pressure > 0) return e.pressure;
  return 0.5;
}

/** 浮在书写区上方的题目（含写在题目上的笔迹）。拖标题栏移动，点 × 收起。 */
function PinnedQuestion(props: {
  images: SheetImage[];
  strokes: Stroke[];
  answerTop: number;
  width: number;
  board: { w: number; h: number };
  pos?: { x: number; y: number };
  onMove: (pos: { x: number; y: number }) => void;
  onClose: () => void;
}) {
  const { images, strokes, answerTop, width, board } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const top = Math.min(...images.map((b) => b.y)) - 6;
  const bottom = answerTop - 10;
  const k = width / INK_WIDTH;
  const height = Math.max(1, (bottom - top) * k);

  useLayoutEffect(() => {
    const c = canvasRef.current!;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(width * dpr);
    c.height = Math.round(height * dpr);
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr * k, 0, 0, dpr * k, 0, -dpr * k * top);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, top, INK_WIDTH, bottom - top);
    ctx.beginPath();
    ctx.rect(0, top, INK_WIDTH, bottom - top);
    ctx.clip();
    for (const b of images) if (b.img) ctx.drawImage(b.img, b.x, b.y, b.w, b.h);
    for (const st of strokes) {
      const geo = strokeGeometry(st);
      if (geo.bounds.y1 < bottom) drawStroke(ctx, st, geo.path);
    }
  }, [images, strokes, width, height, k, top, bottom]);

  // 拖动时先只改本地位置，松手再保存
  const tr = useTr();
  const [live, setLive] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<{ id: number; sx: number; sy: number; x0: number; y0: number } | null>(null);
  const clamp = (x: number, y: number) => ({
    x: Math.min(board.w - 80, Math.max(80 - width, x)),
    y: Math.min(board.h - 40, Math.max(0, y)),
  });
  const want = live ?? props.pos ?? { x: (board.w - width) / 2, y: 8 };
  const pos = clamp(want.x, want.y);

  return (
    <div className="pinned-q" style={{ left: pos.x, top: pos.y, width }}>
      <div
        className="pinned-bar"
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, x0: pos.x, y0: pos.y };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d?.id === e.pointerId) setLive(clamp(d.x0 + e.clientX - d.sx, d.y0 + e.clientY - d.sy));
        }}
        onPointerUp={() => {
          if (live) props.onMove(live);
          drag.current = null;
          setLive(null);
        }}
      >
        <span>{tr('题目（拖这里移动）', 'Question (drag here to move)')}</span>
        <button className="pinned-close" title={tr('收起（滚回题目时会自动收起）', 'Close (closes by itself when you scroll back to the question)')} onClick={props.onClose}>×</button>
      </div>
      <div className="pinned-body" style={{ maxHeight: board.h * 0.45 }}>
        <canvas ref={canvasRef} style={{ width, height, display: 'block' }} />
      </div>
    </div>
  );
}
