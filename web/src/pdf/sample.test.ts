// 用 samples/sample-textbook.pdf 跑一遍真实的 pdf.js 文字提取 + 识别（不含像素范围）
import { readFileSync, existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { parseRange } from '../utils/range';
import { detectQuestions, type PageInfo } from './detectQuestions';
import { buildLines, type TextItem } from './textLines';

const SAMPLE = new URL('../../../samples/sample-textbook.pdf', import.meta.url);

async function loadPages(): Promise<PageInfo[]> {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(readFileSync(SAMPLE)) }).promise;
  const pages: PageInfo[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const items: TextItem[] = [];
    for (const raw of content.items) {
      if (!('str' in raw) || !raw.str) continue;
      const tx = pdfjs.Util.transform(vp.transform, raw.transform);
      const h = Math.hypot(tx[2], tx[3]);
      items.push({ str: raw.str, x: tx[4], y: tx[5] - h * 0.8, w: raw.width, h, bold: /bold/i.test(raw.fontName) });
    }
    pages.push({ page: n, width: vp.width, height: vp.height, lines: buildLines(items, n) });
  }
  return pages;
}

describe.skipIf(!existsSync(SAMPLE))('sample textbook', () => {
  it('detects all questions with materials and continuation', async () => {
    const pages = await loadPages();
    const r = detectQuestions(pages, { preset: 'auto', splitSubs: false, range: parseRange('all'), leftTolerance: 24 });
    expect(r.questions.map((q) => q.label)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15']);
    expect(r.materials).toHaveLength(1);
    expect(r.questions[4].materialIndices).toEqual([0]);
    expect(r.questions[5].materialIndices).toEqual([0]);
    // 第 7 题跨页
    expect(r.questions[6].regions.map((g) => g.page)).toEqual([1, 2]);
    // 第 11 题在左栏结束，第 12 题在右栏
    expect(r.questions[10].regions).toHaveLength(1);
    expect(r.questions[11].regions[0].x).toBeGreaterThan(300);
  });

  it('splits sub-questions', async () => {
    const pages = await loadPages();
    const r = detectQuestions(pages, { preset: 'auto', splitSubs: true, range: parseRange('4'), leftTolerance: 24 });
    expect(r.questions.map((q) => q.label)).toEqual(['4a', '4b', '4c']);
  });
});
