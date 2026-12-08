import { useEffect, useState } from 'react';
import { buildPdf } from '../export/buildPdf';
import { flushSave, useStore } from '../store/useStore';
import type { ExportSettings } from '../types';
import { isDesktop, openPathDesktop, saveFileDesktop } from '../platform';
import { IconChevronLeft, IconDownload } from '../ui/icons';
import { LangSwitch, useTr } from '../i18n';

export function Export() {
  const tr = useTr();
  const a = useStore((s) => s.assignment)!;
  const doc = useStore((s) => s.doc)!;
  const { update, setView } = useStore.getState();
  const s = a.exportSettings;
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [url, setUrl] = useState<string | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);

  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);

  const set = (p: Partial<ExportSettings>) => {
    update((x) => ({ ...x, exportSettings: { ...x.exportSettings, ...p } }));
    setUrl(null);
    setSavedPath(null);
  };

  // 文件名：留空时用点"生成"那一刻的日期时间，如 2026-10-21 16-05
  const [customName, setCustomName] = useState('');
  const [fileName, setFileName] = useState('');

  const run = async () => {
    setError('');
    setBusy(tr('正在生成…', 'Generating…'));
    try {
      flushSave();
      const fileName = `${customName.trim().replace(/[\\/:*?"<>|]/g, '_').replace(/\.pdf$/i, '') || timestamp()}.pdf`;
      setFileName(fileName);
      const bytes = await buildPdf(a, doc, (d, t) => setBusy(tr(`正在生成… ${d}/${t} 题`, `Generating… ${d}/${t} questions`)));
      if (isDesktop) {
        // 桌面版：弹出"另存为"
        setBusy(tr('选择保存位置…', 'Choose where to save…'));
        const path = await saveFileDesktop(bytes, fileName);
        if (path) setSavedPath(path);
        return;
      }
      const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
      const u = URL.createObjectURL(blob);
      setUrl(u);
      const link = document.createElement('a');
      link.href = u;
      link.download = fileName;
      link.click();
    } catch (e) {
      console.error(e);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  };

  const empty = a.questions.filter((q) => !q.strokes.length);

  return (
    <div className="export-page">
      <header className="topbar">
        <button className="ghost" onClick={() => setView('answer')}><IconChevronLeft /> {tr('回到作答', 'Back to answers')}</button>
        <strong className="title">{tr('导出：', 'Export: ')}{a.name}</strong>
        <span className="spacer" />
        <LangSwitch />
      </header>
      <section className="card export-card">
        <div className="form-grid">
          <label>
            {tr('姓名', 'Name')}
            <input value={s.name} onChange={(e) => set({ name: e.target.value })} />
          </label>
          <label>
            {tr('科目', 'Subject')}
            <input value={s.subject} onChange={(e) => set({ subject: e.target.value })} />
          </label>
          <label>
            {tr('日期', 'Date')}
            <input value={s.date} onChange={(e) => set({ date: e.target.value })} />
          </label>
          <label>
            {tr('纸张', 'Paper')}
            <select value={s.paper} onChange={(e) => set({ paper: e.target.value as ExportSettings['paper'] })}>
              <option value="letter">{tr('Letter（8.5 × 11 in）', 'Letter (8.5 × 11 in)')}</option>
              <option value="a4">A4</option>
            </select>
          </label>
          <label>
            {tr('文件名', 'File name')} <span className="muted">{tr('（留空就用当前日期时间）', '(leave empty to use the current date and time)')}</span>
            <input value={customName} onChange={(e) => setCustomName(e.target.value)} placeholder={timestamp()} />
          </label>
          <label className="inline">
            <input type="checkbox" checked={s.newPagePerQuestion} onChange={(e) => set({ newPagePerQuestion: e.target.checked })} /> {tr('每道题新起一页', 'Start each question on a new page')}
          </label>
          <label className="inline">
            <input type="checkbox" checked={s.pageNumbers} onChange={(e) => set({ pageNumbers: e.target.checked })} /> {tr('页脚显示页码', 'Page numbers in the footer')}
          </label>
          <label className="inline">
            <input type="checkbox" checked={s.includeBackground} onChange={(e) => set({ includeBackground: e.target.checked })} disabled={a.background === 'blank'} />{' '}
            {tr('导出横线/方格背景', 'Include the lined/grid background')}
          </label>
        </div>

        {empty.length > 0 && (
          <p className="hint">
            {tr(
              `还有 ${empty.length} 道题没写：${empty.map((q) => q.label).join(', ')}。没写的题只导出题目。`,
              `${empty.length} question(s) have no answer yet: ${empty.map((q) => q.label).join(', ')}. Only the question will be exported for these.`,
            )}
          </p>
        )}
        {error && <p className="error">{tr('导出失败：', 'Export failed: ')}{error}</p>}
        {savedPath && <p className="muted">{tr('已保存到 ', 'Saved to ')}{savedPath}</p>}

        <div className="actions">
          <button className="primary" onClick={run} disabled={!!busy}>
            <IconDownload size={16} /> {busy || tr('生成 PDF', 'Create PDF')}
          </button>
          {savedPath && (
            <>
              <button onClick={() => openPathDesktop(savedPath)}>{tr('打开 PDF', 'Open PDF')}</button>
              <button onClick={() => openPathDesktop(savedPath, true)}>{tr('在文件夹中显示', 'Show in folder')}</button>
            </>
          )}
          {url && (
            <>
              <a className="button" href={url} download={fileName}>{tr('再次下载', 'Download again')}</a>
              <a className="button" href={url} target="_blank" rel="noreferrer">{tr('在新标签页预览', 'Preview in a new tab')}</a>
            </>
          )}
        </div>
      </section>
    </div>
  );
}

/** 当前日期时间，用作默认文件名（Windows 文件名不能有冒号） */
function timestamp() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}`;
}
