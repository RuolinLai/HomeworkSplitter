// 在浏览器中跑整套识别：取文字（没有文字层时用 OCR）→ 建行 → 像素范围 → detectQuestions
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { tr } from '../i18n';
import { inRange, type RangeSpec } from '../utils/range';
import { detectQuestions, mergeResults, type DetectOptions, type DetectResult, type PageInfo } from './detectQuestions';
import { buildInkMap, extractTextItems, findFigures, inkBoundsIn, maskInk, type InkMap } from './loader';
import { buildLines } from './textLines';

const MIN_TEXT_ITEMS = 5; // 少于这么多文字就当作扫描页

export async function runDetection(
  doc: PDFDocumentProxy,
  pageRange: RangeSpec,
  opts: DetectOptions,
  onProgress?: (message: string) => void,
): Promise<DetectResult> {
  const pageNums: number[] = [];
  for (let p = 1; p <= doc.numPages; p++) if (inRange(pageRange, p)) pageNums.push(p);
  if (pageNums.length === 0) throw new Error(tr('页码范围里没有页面', 'The page range has no pages'));

  const pages: PageInfo[] = [];
  const inkMaps = new Map<number, InkMap>();
  const ocrPages: number[] = [];
  for (let i = 0; i < pageNums.length; i++) {
    const p = pageNums[i];
    const page = await doc.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    let { items, rotated } = await extractTextItems(doc, p);
    if (items.length < MIN_TEXT_ITEMS) {
      onProgress?.(tr(`第 ${i + 1}/${pageNums.length} 页是扫描图片，正在本地识别文字（OCR），每页约需几秒…`, `Page ${i + 1}/${pageNums.length} is a scanned image. Recognising text (OCR), a few seconds per page…`));
      const { ocrTextItems } = await import('./ocr'); // 只有用到时才加载 OCR
      items = await ocrTextItems(doc, p);
      rotated = [];
      ocrPages.push(p);
    } else {
      onProgress?.(tr(`正在识别题目… 第 ${i + 1}/${pageNums.length} 页`, `Detecting questions… page ${i + 1}/${pageNums.length}`));
    }
    const lines = buildLines(items, p);
    const ink = await buildInkMap(doc, p, 1);
    maskInk(ink, rotated);
    inkMaps.set(p, ink);
    const textBoxes = lines.map((l) => ({ x: l.x - 1, y: l.y - 1, w: l.x2 - l.x + 2, h: l.y2 - l.y + 2 }));
    pages.push({ page: p, width: vp.width, height: vp.height, lines, figures: findFigures(ink, textBoxes) });
  }

  const totalText = pages.reduce((s, p) => s + p.lines.length, 0);
  const result = detectQuestions(pages, opts, (p, rect) => inkBoundsIn(inkMaps.get(p)!, rect));
  if (totalText === 0) result.warnings.unshift(tr('这些页面上识别不出文字，无法自动切题，请手动画框。', 'No text could be read on these pages, so questions can\'t be detected automatically. Please draw the boxes yourself.'));
  else if (ocrPages.length)
    result.warnings.unshift(tr(`第 ${ocrPages.join('、')} 页是扫描件，已用 OCR 识别文字。OCR 可能认错题号，请逐题核对一下。`, `Page ${ocrPages.join(', ')} is scanned and was read with OCR. OCR can misread question numbers, so please check each one.`));
  return result;
}

/** 一段：在哪几页里切哪几题 */
export type DetectPart = { pages: RangeSpec; range: RangeSpec };

/** 几段各自识别再合并，互不干扰（第 4 页不会切出只在 12–14 页要做的题，编号也不会跨段串在一起） */
export async function runDetectionParts(
  doc: PDFDocumentProxy,
  parts: DetectPart[],
  opts: Omit<DetectOptions, 'range'>,
  onProgress?: (message: string) => void,
): Promise<DetectResult> {
  const results: DetectResult[] = [];
  for (const [i, part] of parts.entries()) {
    const tag = parts.length > 1 ? tr(`第 ${i + 1}/${parts.length} 段：`, `Part ${i + 1}/${parts.length}: `) : '';
    results.push(await runDetection(doc, part.pages, { ...opts, range: part.range }, onProgress && ((m) => onProgress(tag + m))));
  }
  return mergeResults(results);
}
