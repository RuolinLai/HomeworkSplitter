// 把运行时需要的静态文件复制到 web/public/ 下，保证完全离线可用：
// - pdf.js 的字体、CMap、wasm、ICC → web/public/pdfjs/
// - Tesseract OCR 的 worker、核心 wasm、英文识别数据 → web/public/tesseract/
import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nm = join(root, 'node_modules');
const pub = join(root, 'web', 'public');

const pdfjsSrc = join(nm, 'pdfjs-dist');
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  if (existsSync(join(pdfjsSrc, dir))) cpSync(join(pdfjsSrc, dir), join(pub, 'pdfjs', dir), { recursive: true });
}

const tess = join(pub, 'tesseract');
mkdirSync(join(tess, 'core'), { recursive: true });
mkdirSync(join(tess, 'lang'), { recursive: true });
cpSync(join(nm, 'tesseract.js', 'dist', 'worker.min.js'), join(tess, 'worker.min.js'));
const core = join(nm, 'tesseract.js-core');
for (const f of readdirSync(core)) {
  // 只用 LSTM 引擎，复制对应的几个核心文件即可
  if (/^tesseract-core.*lstm.*\.(js|wasm)$/.test(f)) cpSync(join(core, f), join(tess, 'core', f));
}
cpSync(join(nm, '@tesseract.js-data', 'eng', '4.0.0_best_int', 'eng.traineddata.gz'), join(tess, 'lang', 'eng.traineddata.gz'));
