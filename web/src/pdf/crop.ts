// 按 Region 裁剪页面；跨页的多段上下拼接成一张图
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Region } from '../types';
import { renderPage } from './loader';
import { tr } from '../i18n';

export const CROP_SCALE = 2.5; // ≈180 DPI
const GAP = 6; // 拼接时段与段之间的空隙（pt）

export async function cropRegions(doc: PDFDocumentProxy, regions: Region[], scale = CROP_SCALE): Promise<HTMLCanvasElement> {
  const parts: HTMLCanvasElement[] = [];
  for (const r of regions) {
    const page = await renderPage(doc, r.page, scale);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(r.w * scale));
    c.height = Math.max(1, Math.round(r.h * scale));
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(page, -Math.round(r.x * scale), -Math.round(r.y * scale));
    parts.push(c);
  }
  if (parts.length === 1) return parts[0];
  const out = document.createElement('canvas');
  out.width = Math.max(1, ...parts.map((p) => p.width));
  out.height = Math.max(1, parts.reduce((s, p) => s + p.height, 0) + GAP * scale * (parts.length - 1));
  const ctx = out.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out.width, out.height);
  let y = 0;
  for (const p of parts) {
    ctx.drawImage(p, 0, y);
    y += p.height + GAP * scale;
  }
  return out;
}

const urlCache = new Map<string, Promise<string>>();

/** 生成可直接放进 <img> 的图片地址，按区域缓存。 */
export function cropUrl(doc: PDFDocumentProxy, regions: Region[]): Promise<string> {
  const key = JSON.stringify(regions);
  if (!urlCache.has(key)) {
    urlCache.set(
      key,
      cropRegions(doc, regions).then(
        (c) => new Promise<string>((res, rej) => c.toBlob((b) => (b ? res(URL.createObjectURL(b)) : rej(new Error(tr('裁剪失败', 'Cropping failed')))), 'image/png')),
      ),
    );
    if (urlCache.size > 200) urlCache.delete(urlCache.keys().next().value!);
  }
  return urlCache.get(key)!;
}
