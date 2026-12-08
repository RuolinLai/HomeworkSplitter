// 笔画数据 → 平滑轮廓（perfect-freehand），带缓存
import { getStroke } from 'perfect-freehand';
import type { Stroke } from '../types';

export type Bounds = { x1: number; y1: number; x2: number; y2: number };

export const PEN_COLORS = ['#1a1a1a', '#1d4ed8', '#c62828', '#2e7d32'];
// 单位是 INK_WIDTH=800 的逻辑单位；整张纸宽约 8.5 英寸，1 ≈ 0.27 mm
export const PEN_SIZES = [1, 1.5, 2.5, 4, 7];
export const HIGHLIGHTER_COLOR = '#facc15';
export const HIGHLIGHTER_SIZE = 18;
export const HIGHLIGHTER_OPACITY = 0.35;

function hasRealPressure(s: Stroke) {
  return s.points.some((p) => p[2] !== 0.5 && p[2] !== 0);
}

export function strokeOutline(s: Stroke, complete = true): number[][] {
  const pen = s.tool === 'pen';
  return getStroke(s.points, {
    size: s.size,
    thinning: pen ? 0.55 : 0,
    smoothing: 0.5,
    streamline: pen ? 0.35 : 0.5,
    simulatePressure: pen && !hasRealPressure(s),
    last: complete,
    start: { cap: true },
    end: { cap: true },
  });
}

export function outlineToSvg(pts: number[][]): string {
  if (pts.length < 2) return '';
  const f = (n: number) => n.toFixed(2);
  let d = `M${f(pts[0][0])} ${f(pts[0][1])} Q`;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    d += `${f(x0)} ${f(y0)} ${f((x0 + x1) / 2)} ${f((y0 + y1) / 2)} `;
  }
  return d + 'Z';
}

type Cached = { path: Path2D; svg: string; bounds: Bounds };
const cache = new WeakMap<Stroke, Cached>();

export function strokeGeometry(s: Stroke): Cached {
  let c = cache.get(s);
  if (!c) {
    const svg = outlineToSvg(strokeOutline(s));
    c = { svg, path: new Path2D(svg), bounds: strokeBounds(s) };
    cache.set(s, c);
  }
  return c;
}

export function strokeBounds(s: Stroke): Bounds {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const [x, y] of s.points) {
    if (x < x1) x1 = x;
    if (y < y1) y1 = y;
    if (x > x2) x2 = x;
    if (y > y2) y2 = y;
  }
  const r = s.size;
  return { x1: x1 - r, y1: y1 - r, x2: x2 + r, y2: y2 + r };
}

export function strokeStyle(s: Stroke): { fill: string; alpha: number } {
  return { fill: s.color, alpha: s.tool === 'highlighter' ? HIGHLIGHTER_OPACITY : 1 };
}

export function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke, path?: Path2D) {
  const { fill, alpha } = strokeStyle(s);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = fill;
  if (path) {
    ctx.fill(path);
  } else {
    const svg = outlineToSvg(strokeOutline(s, false));
    if (svg) ctx.fill(new Path2D(svg));
  }
  ctx.globalAlpha = 1;
}

export function contentBottom(strokes: Stroke[]): number {
  let b = 0;
  for (const s of strokes) b = Math.max(b, strokeGeometry(s).bounds.y2);
  return b;
}
