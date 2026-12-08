// 生成"题目 + 手写答案"PDF。
// 每道题就是作答页上的那张"纸"：题目截图（从原 PDF 高清重新裁剪）+ 笔迹（矢量路径），
// 位置和作答页完全一致，所以写在题目上的圈画也能对上。纸太长时分页，尽量切在空白处。
import {
  clip,
  endPath,
  PDFDocument,
  type PDFFont,
  type PDFImage,
  type PDFPage,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  StandardFonts,
} from 'pdf-lib';
import { tr } from '../i18n';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { GRID_SPACING, LINE_SPACING } from '../ink/InkCanvas';
import { sheetLayout, type SheetBlock } from '../ink/sheet';
import { strokeGeometry, strokeStyle } from '../ink/strokes';
import { cropRegions } from '../pdf/crop';
import { INK_WIDTH, type Assignment, type Background, type Stroke } from '../types';

const PAPER = { letter: [612, 792], a4: [595.28, 841.89] } as const;
const MARGIN = 48;
const HEADER_H = 22;
const FOOTER_H = 18;
const EXPORT_SCALE = 3; // 约 216 DPI
const MIN_SLICE = 60; // 一页底部剩下不到这么高（逻辑单位）就换页
const TITLE_H = 22;

type Span = { y1: number; y2: number };
type PlacedImage = SheetBlock & { img: PDFImage };

export async function buildPdf(a: Assignment, doc: PDFDocumentProxy, onProgress?: (done: number, total: number) => void): Promise<Uint8Array> {
  const s = a.exportSettings;
  const out = await PDFDocument.create();
  out.setTitle(a.name);
  out.setCreator('homework-app');
  const font = await out.embedFont(StandardFonts.Helvetica);
  const bold = await out.embedFont(StandardFonts.HelveticaBold);
  const [W, H] = PAPER[s.paper];
  const contentW = W - 2 * MARGIN;
  const scale = contentW / INK_WIDTH; // 逻辑单位 → pt
  const headerText = [s.name, s.subject, s.date].filter(Boolean).join('   ·   ');
  const top = MARGIN + (headerText ? HEADER_H : 0);
  const bottom = H - MARGIN - (s.pageNumbers ? FOOTER_H : 0);

  // ---------- 排版游标 ----------
  let page: PDFPage = null!;
  let y = 0; // 距页面顶端的距离（pt）
  const newPage = () => {
    page = out.addPage([W, H]);
    y = top;
  };
  const pdfY = (fromTop: number) => H - fromTop;

  const text = async (str: string, x: number, yTop: number, size: number, f: PDFFont, color = rgb(0, 0, 0)) => {
    try {
      f.encodeText(str);
      page.drawText(str, { x, y: pdfY(yTop + size), size, font: f, color });
    } catch {
      // 标准字体不支持的字符（如中文）→ 渲染成图片
      const img = await textImage(out, str, size, f === bold);
      page.drawImage(img, { x, y: pdfY(yTop + size * 1.25), width: (img.width / img.height) * size * 1.25, height: size * 1.25 });
    }
  };

  // ---------- 逐题 ----------
  for (let i = 0; i < a.questions.length; i++) {
    const q = a.questions[i];
    const layout = sheetLayout(q, a.sharedMaterials);
    const images: PlacedImage[] = [];
    for (const b of layout.blocks) {
      const canvas = await cropRegions(doc, [b.region], EXPORT_SCALE);
      images.push({ ...b, img: await out.embedPng(await canvasPng(canvas)) });
    }

    // 纸的有效内容：题目区 + 笔迹，去掉下方空白
    let end = layout.answerTop;
    for (const st of q.strokes) end = Math.max(end, strokeGeometry(st).bounds.y2 + 10);
    const spans: Span[] = [
      ...images.map((b) => ({ y1: b.y, y2: b.y + b.h })),
      ...q.strokes.map((st) => {
        const bb = strokeGeometry(st).bounds;
        return { y1: bb.y1, y2: bb.y2 };
      }),
    ];

    // 题号标题和纸的开头放在同一页
    const firstChunk = Math.min(end, 160) * scale;
    if (!page || s.newPagePerQuestion || y + TITLE_H + firstChunk > bottom) newPage();
    else if (i > 0) y += 14;
    await text(/^\d/.test(q.label) ? `Question ${q.label}` : q.label, MARGIN, y, 13, bold);
    y += TITLE_H;

    let from = 0;
    while (from < end) {
      let avail = (bottom - y) / scale;
      if (avail < MIN_SLICE && y > top) {
        newPage();
        avail = (bottom - y) / scale;
      }
      let to = Math.min(end, from + avail);
      if (to < end) to = findCut(spans, from, to);
      drawSlice(page, { strokes: q.strokes, images, answerTop: layout.answerTop }, from, to, MARGIN, y, scale, H, s.includeBackground ? a.background : 'blank');
      y += (to - from) * scale;
      from = to;
      if (from < end) newPage();
    }
    onProgress?.(i + 1, a.questions.length);
  }
  if (!page) newPage();

  // ---------- 页眉页脚 ----------
  const pages = out.getPages();
  for (let i = 0; i < pages.length; i++) {
    page = pages[i];
    if (headerText) {
      await text(headerText, MARGIN, MARGIN - 6, 9, font, rgb(0.35, 0.35, 0.35));
      page.drawLine({ start: { x: MARGIN, y: pdfY(MARGIN + 10) }, end: { x: W - MARGIN, y: pdfY(MARGIN + 10) }, thickness: 0.5, color: rgb(0.75, 0.75, 0.75) });
    }
    if (s.pageNumbers) {
      const label = `${i + 1} / ${pages.length}`;
      page.drawText(label, { x: (W - font.widthOfTextAtSize(label, 9)) / 2, y: MARGIN - 18, size: 9, font, color: rgb(0.45, 0.45, 0.45) });
    }
  }
  return out.save();
}

/** 在 [from, limit] 内找一个尽量靠下、且不穿过任何笔画或图片的切分位置；实在找不到就切在 limit。 */
export function findCut(spans: Span[], from: number, limit: number): number {
  const free = (y: number) => spans.every((b) => y <= b.y1 || y >= b.y2);
  const lowest = from + (limit - from) * 0.4;
  const cands = [limit, ...spans.flatMap((b) => [b.y1 - 2, b.y2 + 2])].filter((c) => c <= limit && c >= lowest);
  cands.sort((p, q) => q - p);
  for (const c of cands) if (free(c)) return c;
  return limit;
}

function drawSlice(
  page: PDFPage,
  sheet: { strokes: Stroke[]; images: PlacedImage[]; answerTop: number },
  from: number, to: number, x: number, yTop: number, scale: number, H: number, bg: Background,
) {
  const h = (to - from) * scale;
  const originY = H - yTop + from * scale; // 逻辑 y=0 在 PDF 中的位置（PDF 的 y 向上）
  const at = (ly: number) => originY - ly * scale;
  page.pushOperators(pushGraphicsState(), rectangle(x, H - yTop - h, INK_WIDTH * scale, h), clip(), endPath());

  for (const b of sheet.images) {
    if (b.y + b.h < from || b.y > to) continue;
    page.drawImage(b.img, { x: x + b.x * scale, y: at(b.y + b.h), width: b.w * scale, height: b.h * scale });
  }

  if (bg !== 'blank') {
    const sp = bg === 'lines' ? LINE_SPACING : GRID_SPACING;
    const color = rgb(0.84, 0.88, 0.94);
    const y0 = Math.max(from, sheet.answerTop);
    for (let ly = sheet.answerTop + Math.ceil((y0 - sheet.answerTop) / sp) * sp; ly <= to; ly += sp)
      page.drawLine({ start: { x, y: at(ly) }, end: { x: x + INK_WIDTH * scale, y: at(ly) }, thickness: 0.4, color });
    if (bg === 'grid' && y0 < to)
      for (let lx = sp; lx < INK_WIDTH; lx += sp)
        page.drawLine({ start: { x: x + lx * scale, y: at(y0) }, end: { x: x + lx * scale, y: at(to) }, thickness: 0.4, color });
  }

  for (const st of sheet.strokes) {
    const g = strokeGeometry(st);
    if (g.bounds.y2 < from || g.bounds.y1 > to || !g.svg) continue;
    const { fill, alpha } = strokeStyle(st);
    page.drawSvgPath(g.svg, { x, y: originY, scale, color: hexToRgb(fill), opacity: alpha, borderWidth: 0 });
  }
  page.pushOperators(popGraphicsState());
}

function hexToRgb(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function canvasPng(c: HTMLCanvasElement): Promise<ArrayBuffer> {
  return new Promise((res, rej) => c.toBlob((b) => (b ? b.arrayBuffer().then(res, rej) : rej(new Error(tr('图片编码失败', 'Image encoding failed')))), 'image/png'));
}

async function textImage(out: PDFDocument, str: string, size: number, isBold: boolean): Promise<PDFImage> {
  const px = size * 4;
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d')!;
  const fontCss = `${isBold ? 'bold ' : ''}${px}px "Segoe UI", "Microsoft YaHei", sans-serif`;
  ctx.font = fontCss;
  c.width = Math.ceil(ctx.measureText(str).width) + 4;
  c.height = Math.ceil(px * 1.25);
  ctx.font = fontCss;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#000';
  ctx.fillText(str, 2, c.height / 2);
  return out.embedPng(await canvasPng(c));
}
