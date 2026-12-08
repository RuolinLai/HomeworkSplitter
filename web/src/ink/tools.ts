// 橡皮擦 / 套索 的几何运算
import type { Stroke } from '../types';
import { strokeGeometry } from './strokes';

export type Tool = 'pen' | 'highlighter' | 'eraser' | 'lasso';
export type EraserMode = 'stroke' | 'partial';
export type Pt = { x: number; y: number };

const dist2 = (ax: number, ay: number, bx: number, by: number) => (ax - bx) ** 2 + (ay - by) ** 2;

/** 点到线段的距离平方 */
function segDist2(p: Pt, a: number[], b: number[]) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p.x - a[0]) * dx + (p.y - a[1]) * dy) / len)) : 0;
  return dist2(p.x, p.y, a[0] + t * dx, a[1] + t * dy);
}

function hits(s: Stroke, p: Pt, r: number) {
  const b = strokeGeometry(s).bounds;
  if (p.x < b.x1 - r || p.x > b.x2 + r || p.y < b.y1 - r || p.y > b.y2 + r) return false;
  const rr = (r + s.size / 2) ** 2;
  const pts = s.points;
  if (pts.length === 1) return dist2(p.x, p.y, pts[0][0], pts[0][1]) <= rr;
  for (let i = 1; i < pts.length; i++) if (segDist2(p, pts[i - 1], pts[i]) <= rr) return true;
  return false;
}

/** 返回擦除后的笔画数组；没有变化时返回原数组。 */
export function erase(strokes: Stroke[], p: Pt, r: number, mode: EraserMode): Stroke[] {
  let changed = false;
  const out: Stroke[] = [];
  for (const s of strokes) {
    if (!hits(s, p, r)) {
      out.push(s);
      continue;
    }
    changed = true;
    if (mode === 'stroke') continue;
    // 局部擦：去掉半径内的点，把剩下的拆成若干段
    const rr = (r + s.size / 2) ** 2;
    let seg: Stroke['points'] = [];
    const flush = () => {
      if (seg.length >= 2) out.push({ ...s, points: seg });
      seg = [];
    };
    for (const pt of s.points) {
      if (dist2(p.x, p.y, pt[0], pt[1]) <= rr) flush();
      else seg.push(pt);
    }
    flush();
  }
  return changed ? out : strokes;
}

function pointInPolygon(x: number, y: number, poly: Pt[]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** 套索选中：一笔中超过一半的点落在多边形内即选中。返回下标。 */
export function lassoSelect(strokes: Stroke[], poly: Pt[]): number[] {
  if (poly.length < 3) return [];
  const sel: number[] = [];
  strokes.forEach((s, i) => {
    let n = 0;
    for (const [x, y] of s.points) if (pointInPolygon(x, y, poly)) n++;
    if (n > s.points.length / 2) sel.push(i);
  });
  return sel;
}

export function translateStrokes(strokes: Stroke[], idx: Set<number>, dx: number, dy: number): Stroke[] {
  return strokes.map((s, i) => (idx.has(i) ? { ...s, points: s.points.map(([x, y, p]) => [x + dx, y + dy, p] as [number, number, number]) } : s));
}

export function selectionBounds(strokes: Stroke[], idx: Iterable<number>) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const i of idx) {
    const b = strokeGeometry(strokes[i]).bounds;
    x1 = Math.min(x1, b.x1); y1 = Math.min(y1, b.y1);
    x2 = Math.max(x2, b.x2); y2 = Math.max(y2, b.y2);
  }
  return x1 === Infinity ? null : { x1, y1, x2, y2 };
}
