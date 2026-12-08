// 加载 PDF、渲染页面、读取文字坐标
import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { TextItem } from './textLines';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const ASSET_BASE = `${import.meta.env.BASE_URL}pdfjs/`;
const docCache = new Map<string, Promise<PDFDocumentProxy>>();

export function loadPdf(bytes: ArrayBuffer, cacheKey?: string): Promise<PDFDocumentProxy> {
  if (cacheKey && docCache.has(cacheKey)) return docCache.get(cacheKey)!;
  const task = pdfjs.getDocument({
    data: new Uint8Array(bytes.slice(0)), // pdf.js 会转移 buffer，传一份拷贝
    cMapUrl: `${ASSET_BASE}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${ASSET_BASE}standard_fonts/`,
    wasmUrl: `${ASSET_BASE}wasm/`,
    iccUrl: `${ASSET_BASE}iccs/`,
  }).promise;
  if (cacheKey) {
    docCache.set(cacheKey, task);
    task.catch(() => docCache.delete(cacheKey));
  }
  return task;
}

export type PageSize = { width: number; height: number };

export async function getPageSize(doc: PDFDocumentProxy, pageNum: number): Promise<PageSize> {
  const page = await doc.getPage(pageNum);
  const vp = page.getViewport({ scale: 1 });
  return { width: vp.width, height: vp.height };
}

// ---------- 渲染（带一个小的 LRU 缓存） ----------
const renderCache = new Map<string, Promise<HTMLCanvasElement>>();
const RENDER_CACHE_MAX = 8;
const docIds = new WeakMap<PDFDocumentProxy, number>();
let nextDocId = 1;
const docId = (doc: PDFDocumentProxy) => {
  if (!docIds.has(doc)) docIds.set(doc, nextDocId++);
  return docIds.get(doc)!;
};

export function renderPage(doc: PDFDocumentProxy, pageNum: number, scale: number): Promise<HTMLCanvasElement> {
  const key = `${docId(doc)}:${pageNum}:${scale}`;
  const hit = renderCache.get(key);
  if (hit) {
    renderCache.delete(key);
    renderCache.set(key, hit);
    return hit;
  }
  const job = (async () => {
    const page = await doc.getPage(pageNum);
    const vp = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(vp.width);
    canvas.height = Math.ceil(vp.height);
    await page.render({ canvas, viewport: vp }).promise;
    return canvas;
  })();
  renderCache.set(key, job);
  job.catch(() => renderCache.delete(key));
  while (renderCache.size > RENDER_CACHE_MAX) renderCache.delete(renderCache.keys().next().value!);
  return job;
}

// ---------- 文字坐标 ----------
export type Box = { x: number; y: number; w: number; h: number };

/** 读取页面文字。横排文字作为 TextItem 返回；旋转的文字（如页边竖排的标签）只返回其外框，用于从像素中排除。 */
export async function extractTextItems(doc: PDFDocumentProxy, pageNum: number): Promise<{ items: TextItem[]; rotated: Box[] }> {
  const page = await doc.getPage(pageNum);
  const vp = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const boldFonts = await findBoldFonts(page, content.styles);
  const out: TextItem[] = [];
  const rotated: Box[] = [];
  for (const raw of content.items) {
    if (!('str' in raw) || !raw.str) continue;
    const tx = pdfjs.Util.transform(vp.transform, raw.transform);
    const h = Math.hypot(tx[2], tx[3]);
    if (h <= 0) continue;
    if (Math.abs(tx[1]) > Math.abs(tx[0]) * 0.1) {
      // 旋转文字：从基线起点沿书写方向 (tx[0],tx[1]) 走 width，沿字高方向 (tx[2],tx[3]) 走一个字高
      const len = Math.hypot(tx[0], tx[1]);
      const dx = (tx[0] / len) * raw.width * vp.scale, dy = (tx[1] / len) * raw.width * vp.scale;
      const xs = [tx[4], tx[4] + dx, tx[4] + tx[2], tx[4] + dx + tx[2], tx[4] - tx[2] * 0.3, tx[4] + dx - tx[2] * 0.3];
      const ys = [tx[5], tx[5] + dy, tx[5] + tx[3], tx[5] + dy + tx[3], tx[5] - tx[3] * 0.3, tx[5] + dy - tx[3] * 0.3];
      const x1 = Math.min(...xs) - 3, y1 = Math.min(...ys) - 3;
      rotated.push({ x: x1, y: y1, w: Math.max(...xs) + 3 - x1, h: Math.max(...ys) + 3 - y1 });
      continue;
    }
    const baseline = tx[5];
    out.push({
      str: raw.str,
      x: tx[4],
      y: baseline - h * 0.8,
      w: raw.width * vp.scale,
      h,
      bold: boldFonts.has(raw.fontName) || /bold|black|heavy/i.test(raw.fontName),
    });
  }
  return { items: out, rotated };
}

async function findBoldFonts(page: PDFPageProxy, styles: Record<string, { fontFamily?: string }>): Promise<Set<string>> {
  const bold = new Set<string>();
  try {
    await page.getOperatorList(); // 让字体对象加载进 commonObjs
    for (const name of Object.keys(styles)) {
      if (!page.commonObjs.has(name)) continue;
      const font = page.commonObjs.get(name);
      if (font?.bold || font?.black) bold.add(name);
    }
  } catch {
    // 拿不到字体信息时忽略粗体加分
  }
  return bold;
}

// ---------- 像素内容范围（用来让框贴合图片和文字） ----------
export type InkMap = { width: number; height: number; scale: number; dark: Uint8Array };

export async function buildInkMap(doc: PDFDocumentProxy, pageNum: number, scale = 1): Promise<InkMap> {
  const canvas = await renderPage(doc, pageNum, scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const dark = new Uint8Array(width * height);
  for (let i = 0, p = 0; p < dark.length; i += 4, p++) {
    const lum = data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11;
    if (lum < 235) dark[p] = 1;
  }
  return { width, height, scale, dark };
}

/** 把这些框里的像素当作空白（不算内容） */
export function maskInk(map: InkMap, boxes: Box[]) {
  for (const b of boxes) {
    const x1 = Math.max(0, Math.floor(b.x * map.scale)), x2 = Math.min(map.width, Math.ceil((b.x + b.w) * map.scale));
    const y1 = Math.max(0, Math.floor(b.y * map.scale)), y2 = Math.min(map.height, Math.ceil((b.y + b.h) * map.scale));
    for (let y = y1; y < y2; y++) map.dark.fill(0, y * map.width + x1, y * map.width + x2);
  }
}

/**
 * 找页面上的图：去掉文字后剩下的墨迹，按 4pt 的格子连成块，取够大的块。
 * （分数、零散符号块很小，会被过滤掉。）
 */
export function findFigures(map: InkMap, textBoxes: Box[], minW = 50, minH = 40): Box[] {
  const CELL = 4;
  const s = map.scale;
  const gw = Math.ceil(map.width / s / CELL), gh = Math.ceil(map.height / s / CELL);
  const masked = { ...map, dark: map.dark.slice() };
  maskInk(masked, textBoxes);
  const grid = new Uint8Array(gw * gh);
  for (let y = 0; y < map.height; y++) {
    const gy = Math.floor(y / s / CELL) * gw;
    const row = y * map.width;
    for (let x = 0; x < map.width; x++) if (masked.dark[row + x]) grid[gy + Math.floor(x / s / CELL)] = 1;
  }
  const seen = new Uint8Array(gw * gh);
  const out: Box[] = [];
  const stack: number[] = [];
  for (let i = 0; i < grid.length; i++) {
    if (!grid[i] || seen[i]) continue;
    let x1 = gw, y1 = gh, x2 = 0, y2 = 0, n = 0;
    stack.push(i);
    seen[i] = 1;
    while (stack.length) {
      const k = stack.pop()!;
      const cx = k % gw, cy = (k - cx) / gw;
      n++;
      if (cx < x1) x1 = cx;
      if (cx > x2) x2 = cx;
      if (cy < y1) y1 = cy;
      if (cy > y2) y2 = cy;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
          const j = ny * gw + nx;
          if (grid[j] && !seen[j]) {
            seen[j] = 1;
            stack.push(j);
          }
        }
    }
    const w = (x2 - x1 + 1) * CELL, h = (y2 - y1 + 1) * CELL;
    if (w >= minW && h >= minH && n >= 12) out.push({ x: x1 * CELL, y: y1 * CELL, w, h });
  }
  return out;
}

export function inkBoundsIn(map: InkMap, rect: { x: number; y: number; w: number; h: number }) {
  const s = map.scale;
  const x1 = Math.max(0, Math.floor(rect.x * s));
  const y1 = Math.max(0, Math.floor(rect.y * s));
  const x2 = Math.min(map.width, Math.ceil((rect.x + rect.w) * s));
  const y2 = Math.min(map.height, Math.ceil((rect.y + rect.h) * s));
  let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  for (let y = y1; y < y2; y++) {
    const row = y * map.width;
    for (let x = x1; x < x2; x++) {
      if (map.dark[row + x]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX / s, y: minY / s, w: (maxX - minX + 1) / s, h: (maxY - minY + 1) / s };
}
