import { useEffect, useRef, useState } from 'react';
import { PRESETS, type PresetId } from '../pdf/detectQuestions';
import { loadPdf } from '../pdf/loader';
import { runDetectionParts } from '../pdf/runDetection';
import { db, deleteAssignment } from '../store/db';
import { fromDetection } from '../store/fromDetection';
import { newId, useStore } from '../store/useStore';
import type { Assignment } from '../types';
import { convertWordToPdf, isDesktop, isStaticSite } from '../platform';
import { IconFile, IconUpload } from '../ui/icons';
import { ALL_PART, parseParts, PartsInput, type PartText } from '../ui/PartsInput';
import type { RangeSpec } from '../utils/range';
import { LangSwitch, plural, tr, useTr } from '../i18n';

const WORD_RE = /\.(docx?|rtf)$/i;


function friendlyError(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e);
  if (isStaticSite && /fake worker|dynamically imported module|Failed to fetch/i.test(msg))
    return tr('网络连接出了问题，请刷新页面再试。', 'A network problem occurred. Please refresh the page and try again.');
  if (!isDesktop && /fake worker|dynamically imported module|Failed to fetch/i.test(msg))
    return tr('连接不到本地服务（可能是启动窗口被关掉了）。请双击 start.bat 重新启动，然后刷新这个页面。', "Can't reach the local server (the start window may have been closed). Double-click start.bat to restart it, then refresh this page.");
  return msg;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

export function Upload() {
  const tr = useTr();
  const open = useStore((s) => s.open);
  const [list, setList] = useState<Assignment[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [parts, setParts] = useState<PartText[]>([ALL_PART]);
  const [splitSubs, setSplitSubs] = useState(false);
  const [preset, setPreset] = useState<PresetId>('auto');
  const [tolerance, setTolerance] = useState(24);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [drag, setDrag] = useState(false);
  const [numPages, setNumPages] = useState<number | null>(null);
  const bytesRef = useRef<ArrayBuffer | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const refresh = () => db.assignments.orderBy('updatedAt').reverse().toArray().then(setList);
  useEffect(() => {
    refresh();
  }, []);

  const pick = async (f: File | undefined) => {
    if (!f) return;
    setError('');
    setFile(f);
    setName(f.name.replace(/\.[^.]+$/, ''));
    bytesRef.current = null;
    setNumPages(null);
    try {
      if (WORD_RE.test(f.name)) {
        setBusy(tr('正在把 Word 转成 PDF…', 'Converting Word to PDF…'));
        bytesRef.current = await convertWordToPdf(f);
      } else if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') {
        bytesRef.current = await f.arrayBuffer();
      } else {
        throw new Error(tr('只支持 .pdf / .docx / .doc 文件', 'Only .pdf / .docx / .doc files are supported'));
      }
      const doc = await loadPdf(bytesRef.current);
      setNumPages(doc.numPages);
      void doc.loadingTask.destroy();
    } catch (e) {
      setFile(null);
      setError(friendlyError(e));
    } finally {
      setBusy('');
    }
  };

  const start = async (detect: boolean) => {
    const bytes = bytesRef.current;
    if (!bytes || !file) return;
    setError('');
    try {
      const specs = parseParts(parts);
      const fileId = newId();
      const doc = await loadPdf(bytes, fileId);
      let questions: Assignment['questions'] = [];
      let sharedMaterials: Assignment['sharedMaterials'] = [];
      let warnings: string[] = [];
      if (detect) {
        setBusy(tr('正在识别题目…', 'Detecting questions…'));
        const r = await runDetectionParts(doc, specs, { preset, splitSubs, leftTolerance: tolerance }, setBusy);
        ({ questions, sharedMaterials } = fromDetection(r));
        warnings = r.warnings;
      }
      const now = Date.now();
      const a: Assignment = {
        id: newId(),
        name: name.trim() || file.name,
        fileId,
        questions,
        sharedMaterials,
        background: 'blank',
        exportSettings: {
          paper: 'letter',
          name: '',
          subject: '',
          date: today(),
          newPagePerQuestion: false,
          pageNumbers: true,
          includeBackground: false,
        },
        createdAt: now,
        updatedAt: now,
      };
      await db.files.put({ id: fileId, name: file.name, data: bytes });
      await db.assignments.put(a);
      sessionStorage.setItem('homework-app:warnings', JSON.stringify(warnings));
      sessionStorage.setItem('homework-app:firstPage', String(firstPageOf(specs.map((x) => x.pages), doc.numPages)));
      await open(a, 'segment');
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy('');
    }
  };

  const remove = async (a: Assignment) => {
    if (!confirm(tr(`删除「${a.name}」？手写内容会一起删除，无法恢复。`, `Delete "${a.name}"? Its handwriting will be deleted too. This can't be undone.`))) return;
    await deleteAssignment(a);
    refresh();
  };

  const unfinished = list.filter((a) => !isFinished(a));
  const finished = list.filter(isFinished);

  let rangeError = '';
  try {
    parseParts(parts);
  } catch (e) {
    rangeError = (e as Error).message;
  }

  return (
    <div className="upload-page">
      <div className="title-row">
        <h1>{tr('作业切题 · 手写答题', 'Homework Splitter · Handwritten Answers')}</h1>
        <LangSwitch />
      </div>
      <p className="subtitle">
        {tr(
          '上传课本或试卷，自动切出每道题，用数位板直接在题目和答题纸上写，最后导出 PDF。全部在本机完成。',
          'Upload a textbook or worksheet. Each question is cut out automatically, you write on it with a pen tablet, then export a PDF. Everything stays on this computer.',
        )}
      </p>

      {unfinished.length > 0 && (
        <section className="card">
          <h2>{tr('未完成的作业', 'Unfinished homework')}</h2>
          <AssignmentList list={unfinished} onOpen={open} onRemove={remove} />
        </section>
      )}

      <section className="card">
        <h2>{tr('新作业', 'New homework')}</h2>
        <div
          className={`dropzone${drag ? ' over' : ''}`}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            pick(e.dataTransfer.files[0]);
          }}
        >
          {file ? (
            <>
              <IconFile size={28} />
              <span>
                <strong>{file.name}</strong>
                {numPages !== null && <span className="muted"> · {tr(`共 ${numPages} 页`, plural(numPages, 'page'))}</span>}
              </span>
            </>
          ) : (
            <>
              <IconUpload size={28} />
              <span>
                {isStaticSite
                  ? tr('把课本 PDF 拖到这里，或点击选择', 'Drop a textbook PDF here, or click to choose one')
                  : tr('把课本 PDF 或 Word 文件拖到这里，或点击选择', 'Drop a textbook PDF or Word file here, or click to choose one')}
              </span>
              <span className="small">
                {tr('支持扫描件（会自动识别文字）', 'Scanned files work too (text is recognised automatically)')}
                {isStaticSite && tr('。Word 文件请先另存为 PDF', '. Save Word files as PDF first')}
              </span>
            </>
          )}
          <input ref={inputRef} type="file" accept={isStaticSite ? '.pdf,application/pdf' : '.pdf,.doc,.docx,.rtf,application/pdf'} hidden onChange={(e) => pick(e.target.files?.[0])} />
        </div>

        <div className="form-grid">
          <label>
            {tr('作业名称', 'Homework name')}
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={tr('例如：2.3 练习', 'e.g. 2.3 Practice')} />
          </label>
          <PartsInput parts={parts} onChange={setParts} />
          <label>
            {tr('题号格式预设', 'Question number style')}
            <select value={preset} onChange={(e) => setPreset(e.target.value as PresetId)}>
              {PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {tr(p.name, p.nameEn)}
                </option>
              ))}
            </select>
          </label>
          <fieldset>
            <legend>{tr('小问 (a)(b)(c)', 'Sub-parts (a)(b)(c)')}</legend>
            <label className="inline">
              <input type="radio" checked={!splitSubs} onChange={() => setSplitSubs(false)} /> {tr('合在一起算一题', 'Keep together as one question')}
            </label>
            <label className="inline">
              <input type="radio" checked={splitSubs} onChange={() => setSplitSubs(true)} /> {tr('拆成单独的题', 'Split into separate questions')}
            </label>
          </fieldset>
          <label>
            {tr('题号离左边缘的容差（pt）', 'Question number distance from left edge (pt)')}
            <input type="number" min={2} max={200} value={tolerance} onChange={(e) => setTolerance(+e.target.value || 24)} />
          </label>
        </div>

        {numPages !== null && numPages > 30 && parts.some((p) => /^(all|全部)?$/i.test(p.pages.trim())) && (
          <p className="hint">
            {tr(
              `这份 PDF 有 ${numPages} 页，建议填写页码范围，只识别作业所在的几页，又快又准。`,
              `This PDF has ${numPages} pages. Enter a page range so only the homework pages are scanned — it's faster and more accurate.`,
            )}
          </p>
        )}
        {rangeError && <p className="error">{rangeError}</p>}
        {error && <p className="error">{error}</p>}
        {busy && <p className="busy">{busy}</p>}

        <div className="actions">
          <button className="primary" disabled={!bytesRef.current || !!busy || !!rangeError} onClick={() => start(true)}>
            {tr('自动识别题目', 'Detect questions')}
          </button>
          <button disabled={!bytesRef.current || !!busy || !!rangeError} onClick={() => start(false)}>
            {tr('跳过识别，手动画框', 'Skip detection, draw boxes myself')}
          </button>
        </div>
      </section>

      {finished.length > 0 && (
        <details className="card finished">
          <summary>{tr(`已完成的作业（${finished.length}）`, `Finished homework (${finished.length})`)}</summary>
          <AssignmentList list={finished} onOpen={open} onRemove={remove} />
        </details>
      )}
    </div>
  );
}

const isFinished = (a: Assignment) => a.questions.length > 0 && a.questions.every((q) => q.done);

function AssignmentList({ list, onOpen, onRemove }: { list: Assignment[]; onOpen: (a: Assignment, view: 'answer' | 'segment') => void; onRemove: (a: Assignment) => void }) {
  const tr = useTr();
  return (
    <ul className="assignment-list">
      {list.map((a) => {
        const done = a.questions.filter((q) => q.done).length;
        return (
          <li key={a.id}>
            <div>
              <strong>{a.name}</strong>
              <span className="muted">
                {' '}
                · {tr(`${done}/${a.questions.length} 题完成`, `${done}/${a.questions.length} done`)} · {new Date(a.updatedAt).toLocaleString(tr('zh-CN', 'en-CA'))}
              </span>
            </div>
            <div className="row-actions">
              <button onClick={() => onOpen(a, a.questions.length ? 'answer' : 'segment')}>{isFinished(a) ? tr('打开', 'Open') : tr('继续', 'Continue')}</button>
              <button onClick={() => onOpen(a, 'segment')}>{tr('切题', 'Edit boxes')}</button>
              <button className="danger" onClick={() => onRemove(a)}>
                {tr('删除', 'Delete')}
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function firstPageOf(specs: RangeSpec[], numPages: number) {
  if (specs.some((s) => s.all)) return 1;
  const nums = specs.flatMap((s) => (s.all ? [] : [...s.whole])).filter((n) => n >= 1 && n <= numPages);
  return nums.length ? Math.min(...nums) : 1;
}
