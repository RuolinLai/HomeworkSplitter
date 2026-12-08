// 扫描件（没有文字层）用本地 Tesseract OCR 取得文字和坐标，完全离线。
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { createWorker, type OEM, type Worker } from 'tesseract.js';
import { renderPage } from './loader';
import type { TextItem } from './textLines';

const BASE = `${import.meta.env.BASE_URL}tesseract/`;
const OCR_SCALE = 3; // 约 216 DPI，识别更准
const LSTM_ONLY = 1 as OEM;
const MIN_CONFIDENCE = 20;

let workerPromise: Promise<Worker> | null = null;

function getWorker() {
  workerPromise ??= createWorker('eng', LSTM_ONLY, {
    workerPath: `${BASE}worker.min.js`,
    corePath: `${BASE}core`,
    langPath: `${BASE}lang`,
    gzip: true,
    workerBlobURL: false,
  });
  workerPromise.catch(() => (workerPromise = null));
  return workerPromise;
}

export async function ocrTextItems(doc: PDFDocumentProxy, pageNum: number): Promise<TextItem[]> {
  const canvas = await renderPage(doc, pageNum, OCR_SCALE);
  const worker = await getWorker();
  const { data } = await worker.recognize(canvas, {}, { blocks: true });
  const items: TextItem[] = [];
  for (const block of data.blocks ?? []) {
    for (const para of block.paragraphs) {
      for (const line of para.lines) {
        // 用整行的字高（rowHeight）和基线，避免分数、上下标让同一行的字高低不齐
        const rowH = line.rowAttributes?.rowHeight || line.bbox.y1 - line.bbox.y0;
        const h = rowH / OCR_SCALE;
        const b = line.baseline;
        const baselineAt = (x: number) => (b.x1 === b.x0 ? b.y0 : b.y0 + ((b.y1 - b.y0) * (x - b.x0)) / (b.x1 - b.x0));
        line.words
          .filter((w) => w.confidence >= MIN_CONFIDENCE && w.text.trim())
          .forEach((w, i) => {
            let str = w.text;
            // OCR 常把题号 "4." 认成 "4,"
            if (i === 0 && /^\d{1,3},$/.test(str)) str = str.replace(',', '.');
            const baseline = baselineAt(w.bbox.x0) / OCR_SCALE;
            items.push({
              str,
              x: w.bbox.x0 / OCR_SCALE,
              y: baseline - h * 0.8,
              w: (w.bbox.x1 - w.bbox.x0) / OCR_SCALE,
              h,
              bold: false,
            });
          });
      }
    }
  }
  return items;
}
