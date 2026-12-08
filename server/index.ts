// 本地小后端：提供网页文件 + POST /convert（Word → PDF）
// 运行：node server/index.ts [--open]（Node 23.6+ 可直接运行 .ts）
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import multer from 'multer';

const PORT = Number(process.env.PORT) || 5317;
const HOST = '127.0.0.1';
const root = dirname(fileURLToPath(import.meta.url));
const distDir = join(root, '..', 'web', 'dist');
const TIMEOUT_MS = 180_000;

function run(cmd: string, args: string[], env: Record<string, string> = {}): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    let out = '';
    let child;
    try {
      child = spawn(cmd, args, { env: { ...process.env, ...env }, windowsHide: true });
    } catch (e) {
      resolve({ code: -1, out: String(e) });
      return;
    }
    const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ code: -1, out: String(e) });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, out });
    });
  });
}

// 1) Microsoft Word：通过 COM 接口另存为 PDF（17 = wdFormatPDF）
const WORD_SCRIPT = `
$ErrorActionPreference = 'Stop'
$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0
try {
  $doc = $word.Documents.Open($env:HW_IN, $false, $true)
  $doc.SaveAs2($env:HW_OUT, 17)
  $doc.Close(0)
} finally {
  $word.Quit()
}
`;

async function convertWithWord(input: string, output: string) {
  if (process.platform !== 'win32') return false;
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WORD_SCRIPT], {
    HW_IN: input,
    HW_OUT: output,
  });
  if (r.code !== 0) console.log('[convert] Word not available / Word 不可用:',r.out.trim().split('\n')[0]);
  return r.code === 0 && existsSync(output);
}

// 2) LibreOffice：soffice --headless --convert-to pdf
function sofficeCandidates() {
  const list = ['soffice'];
  if (process.platform === 'win32') {
    for (const base of [process.env['ProgramFiles'], process.env['ProgramFiles(x86)']]) {
      if (base) list.push(join(base, 'LibreOffice', 'program', 'soffice.exe'));
    }
  }
  return list;
}

async function convertWithLibreOffice(input: string, outDir: string) {
  const expected = join(outDir, basename(input, extname(input)) + '.pdf');
  for (const exe of sofficeCandidates()) {
    if (exe !== 'soffice' && !existsSync(exe)) continue;
    const r = await run(exe, ['--headless', '--convert-to', 'pdf', '--outdir', outDir, input]);
    if (r.code === 0 && existsSync(expected)) return expected;
  }
  return null;
}

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 200 * 1024 * 1024 } });

app.post('/convert', upload.single('file'), async (req, res) => {
  // 界面语言由前端放在 x-lang 请求头里
  const zh = req.get('x-lang') === 'zh';
  const t = (zhText: string, en: string) => (zh ? zhText : en);
  const file = req.file;
  if (!file) {
    res.status(400).send(t('没有收到文件', 'No file was received'));
    return;
  }
  const ext = extname(file.originalname).toLowerCase() || '.docx';
  if (!['.doc', '.docx', '.rtf'].includes(ext)) {
    res.status(400).send(t('只支持 .doc / .docx / .rtf', 'Only .doc / .docx / .rtf files are supported'));
    return;
  }
  const dir = await mkdtemp(join(tmpdir(), 'homework-'));
  try {
    const input = join(dir, `input${ext}`);
    const output = join(dir, 'output.pdf');
    await writeFile(input, file.buffer);

    let pdfPath: string | null = null;
    if (await convertWithWord(input, output)) pdfPath = output;
    else pdfPath = await convertWithLibreOffice(input, dir);

    if (!pdfPath) {
      res
        .status(500)
        .send(
          t(
            '这台电脑上没有找到 Microsoft Word 或 LibreOffice，无法自动转换。请在 Word 里打开文件，选择"另存为 → PDF"，再上传 PDF。',
            "Neither Microsoft Word nor LibreOffice was found on this computer, so the file can't be converted. Open it in Word, choose \"Save As → PDF\", then upload the PDF.",
          ),
        );
      return;
    }
    res.type('application/pdf').send(await readFile(pdfPath));
  } catch (e) {
    console.error('[convert]', e);
    res.status(500).send(t('转换失败：', 'Conversion failed: ') + (e instanceof Error ? e.message : String(e)));
  } finally {
    rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

if (existsSync(distDir)) {
  app.use(express.static(distDir));
} else {
  app.get('/', (_req, res) => {
    res.send('The web page has not been built yet. Run npm run build, or start with start.bat.<br>还没有构建网页。请先运行 npm run build，或用 start.bat 启动。');
  });
}

app.listen(PORT, HOST, () => {
  const url = `http://localhost:${PORT}/`;
  console.log(`Homework is running / 作业软件已启动: ${url}`);
  console.log('Close this window to quit. / 关闭这个窗口即可退出。');
  if (process.argv.includes('--open')) {
    if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { detached: true, windowsHide: true });
    else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true });
  }
});
