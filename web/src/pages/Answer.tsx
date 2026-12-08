import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useEffect, useMemo, useRef, useState } from 'react';
import { InkCanvas, MAX_ZOOM, MIN_ZOOM, type InkCanvasHandle, type SheetImage } from '../ink/InkCanvas';
import { sheetHeight, sheetLayout, type SheetBlock } from '../ink/sheet';
import { HIGHLIGHTER_COLOR, PEN_COLORS, PEN_SIZES } from '../ink/strokes';
import type { Tool } from '../ink/tools';
import { cropUrl } from '../pdf/crop';
import { flushSave, useStore } from '../store/useStore';
import type { Background } from '../types';
import {
  IconBlank, IconCheck, IconChevronLeft, IconChevronRight, IconDownload, IconEraser, IconFit, IconGrid,
  IconHighlighter, IconHome, IconLasso, IconLines, IconMouse, IconPen, IconRedo, IconScissors, IconTrash,
  IconUndo, IconZoomIn, IconZoomOut,
} from '../ui/icons';
import { LangSwitch, useTr } from '../i18n';

// 题目截图做成 <img>，在各题之间缓存
const imageCache = new Map<string, Promise<HTMLImageElement>>();
function loadRegionImage(doc: PDFDocumentProxy, b: SheetBlock) {
  const key = JSON.stringify(b.region);
  if (!imageCache.has(key)) {
    imageCache.set(
      key,
      cropUrl(doc, [b.region]).then(
        (url) =>
          new Promise<HTMLImageElement>((res, rej) => {
            const img = new Image();
            img.onload = () => res(img);
            img.onerror = rej;
            img.src = url;
          }),
      ),
    );
  }
  return imageCache.get(key)!;
}

function useSheetImages(doc: PDFDocumentProxy, blocks: SheetBlock[]): SheetImage[] {
  const [loaded, setLoaded] = useState(() => new Map<string, HTMLImageElement>());
  const keys = blocks.map((b) => JSON.stringify(b.region)).join('|');
  useEffect(() => {
    let alive = true;
    for (const b of blocks) {
      const key = JSON.stringify(b.region);
      loadRegionImage(doc, b).then((img) => {
        if (alive) setLoaded((m) => (m.get(key) === img ? m : new Map(m).set(key, img)));
      });
    }
    return () => {
      alive = false;
    };
  }, [doc, keys]);
  return useMemo(() => blocks.map((b) => ({ ...b, img: loaded.get(JSON.stringify(b.region)) })), [blocks, loaded]);
}

const BACKGROUNDS: { id: Background; name: string; nameEn: string; Icon: typeof IconBlank }[] = [
  { id: 'blank', name: '空白', nameEn: 'Blank', Icon: IconBlank },
  { id: 'lines', name: '横线', nameEn: 'Lines', Icon: IconLines },
  { id: 'grid', name: '方格', nameEn: 'Grid', Icon: IconGrid },
];

export function Answer() {
  const tr = useTr();
  const a = useStore((s) => s.assignment)!;
  const doc = useStore((s) => s.doc)!;
  const current = useStore((s) => s.current);
  const prefs = useStore((s) => s.prefs);
  const history = useStore((s) => s.history);
  const saving = useStore((s) => s.saving);
  const { go, setStrokes, updateQuestion, update, setPrefs, undo, redo, setView, close } = useStore.getState();
  const inkRef = useRef<InkCanvasHandle>(null);

  const q = a.questions[current];
  const layout = useMemo(() => (q ? sheetLayout(q, a.sharedMaterials) : { blocks: [], answerTop: 0 }), [q, a.sharedMaterials]);
  const images = useSheetImages(doc, layout.blocks);
  const h = q ? history[q.id] : undefined;

  const goTo = (i: number) => {
    // 离开一道写过的题时自动标记完成
    if (q && q.strokes.length && !q.done) updateQuestion(q.id, (x) => ({ ...x, done: true }));
    go(i);
  };

  const pickTool = (tool: Tool, extra: Partial<typeof prefs> = {}) => setPrefs({ tool, ...extra });
  const zoomBy = (f: number) => setPrefs({ sheetZoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(prefs.sheetZoom * f * 100) / 100)) });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,select')) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (ctrl && k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      else if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); redo(); }
      else if (ctrl && (k === '=' || k === '+')) { e.preventDefault(); zoomBy(1.2); }
      else if (ctrl && k === '-') { e.preventDefault(); zoomBy(1 / 1.2); }
      else if (ctrl && k === '0') { e.preventDefault(); setPrefs({ sheetZoom: 1 }); }
      else if (ctrl) return;
      else if (k === 'delete' || k === 'backspace') { if (inkRef.current?.deleteSelection()) e.preventDefault(); }
      else if (k === 'pagedown' || (k === 'arrowright' && e.altKey)) goTo(current + 1);
      else if (k === 'pageup' || (k === 'arrowleft' && e.altKey)) goTo(current - 1);
      else if (k === 'p') pickTool('pen');
      else if (k === 'h') pickTool('highlighter');
      else if (k === 'e') pickTool('eraser');
      else if (k === 'l') pickTool('lasso');
      else if (k === 'escape') inkRef.current?.clearSelection();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!q) {
    return (
      <div className="empty">
        <p>{tr('没有题目。', 'No questions yet.')}</p>
        <button onClick={() => setView('segment')}>{tr('去切题', 'Mark questions')}</button>
      </div>
    );
  }

  const doneCount = a.questions.filter((x) => x.done).length;
  const isLast = current === a.questions.length - 1;
  const toolBtn = (tool: Tool, title: string, Icon: typeof IconPen) => (
    <button className={`icon-btn${prefs.tool === tool ? ' active' : ''}`} title={title} onClick={() => pickTool(tool)}>
      <Icon />
    </button>
  );

  return (
    <div className="answer-page">
      <header className="topbar">
        <button className="ghost" onClick={close} title={tr('回到首页', 'Home')}><IconHome /></button>
        <div className="title-block">
          <strong className="title">{a.name}</strong>
          <span className="progress" title={tr(`${doneCount}/${a.questions.length} 题完成`, `${doneCount}/${a.questions.length} done`)}>
            <span style={{ width: `${(doneCount / a.questions.length) * 100}%` }} />
          </span>
          <span className="muted small">{tr(`${doneCount}/${a.questions.length} 完成`, `${doneCount}/${a.questions.length} done`)} · {saving ? tr('保存中…', 'Saving…') : tr('已保存', 'Saved')}</span>
        </div>
        <span className="spacer" />
        <button className="ghost" onClick={() => { flushSave(); setView('segment'); }}><IconScissors /> {tr('调整切题', 'Edit boxes')}</button>
        <button className="primary" onClick={() => { flushSave(); setView('export'); }}><IconDownload /> {tr('导出 PDF', 'Export PDF')}</button>
        <LangSwitch />
      </header>

      <div className="answer-body">
        <nav className="q-rail">
          {a.questions.map((x, i) => (
            <button
              key={x.id}
              className={`q-chip${i === current ? ' current' : ''}${x.done ? ' done' : ''}${x.strokes.length && !x.done ? ' started' : ''}`}
              onClick={() => goTo(i)}
              title={x.done ? tr('已完成', 'Done') : x.strokes.length ? tr('写了一部分', 'Started') : tr('未开始', 'Not started')}
            >
              <span>{x.label}</span>
              {x.done && <IconCheck size={12} />}
            </button>
          ))}
        </nav>

        <main className="answer-main">
          <div className="toolbar">
            <div className="tb-group">
              {toolBtn('pen', tr('笔 (P)', 'Pen (P)'), IconPen)}
              {toolBtn('highlighter', tr('荧光笔 (H)', 'Highlighter (H)'), IconHighlighter)}
              {toolBtn('eraser', tr('橡皮 (E)', 'Eraser (E)'), IconEraser)}
              {toolBtn('lasso', tr('套索 (L)：圈选后拖动移动，Delete 删除', 'Lasso (L): circle strokes, drag to move, Delete to remove'), IconLasso)}
            </div>

            {prefs.tool === 'eraser' ? (
              <div className="tb-group segmented">
                <button className={prefs.eraserMode === 'stroke' ? 'active' : ''} onClick={() => setPrefs({ eraserMode: 'stroke' })}>{tr('整笔擦', 'Whole stroke')}</button>
                <button className={prefs.eraserMode === 'partial' ? 'active' : ''} onClick={() => setPrefs({ eraserMode: 'partial' })}>{tr('局部擦', 'Partial')}</button>
              </div>
            ) : prefs.tool === 'highlighter' ? (
              <div className="tb-group"><span className="swatch static" style={{ background: HIGHLIGHTER_COLOR }} /></div>
            ) : (
              <>
                <div className="tb-group">
                  {PEN_COLORS.map((c) => (
                    <button
                      key={c}
                      className={`swatch${prefs.color === c ? ' active' : ''}`}
                      style={{ background: c }}
                      title={tr('颜色', 'Colour')}
                      onClick={() => pickTool('pen', { color: c })}
                    />
                  ))}
                </div>
                <div className="tb-group">
                  {PEN_SIZES.map((s, i) => (
                    <button key={s} className={`size-btn${prefs.size === s ? ' active' : ''}`} title={tr(`粗细 ${s}`, `Size ${s}`)} onClick={() => pickTool('pen', { size: s })}>
                      {/* 圆点按档位递增，最细的几档也看得清 */}
                      <span style={{ width: 3 + i * 2.5, height: 3 + i * 2.5, background: prefs.color }} />
                    </button>
                  ))}
                </div>
              </>
            )}

            <div className="tb-group">
              <button className="icon-btn" disabled={!h?.past.length} onClick={undo} title={tr('撤销 (Ctrl+Z)', 'Undo (Ctrl+Z)')}><IconUndo /></button>
              <button className="icon-btn" disabled={!h?.future.length} onClick={redo} title={tr('重做 (Ctrl+Y)', 'Redo (Ctrl+Y)')}><IconRedo /></button>
            </div>

            <span className="spacer" />

            <div className="tb-group">
              {BACKGROUNDS.map(({ id, name, nameEn, Icon }) => (
                <button key={id} className={`icon-btn${a.background === id ? ' active' : ''}`} title={tr(`背景：${name}`, `Background: ${nameEn}`)} onClick={() => update((x) => ({ ...x, background: id }))}>
                  <Icon />
                </button>
              ))}
            </div>
            <div className="tb-group">
              <button className="icon-btn" onClick={() => zoomBy(1 / 1.2)} title={tr('缩小 (Ctrl -)', 'Zoom out (Ctrl -)')}><IconZoomOut /></button>
              <button className="zoom-label" onClick={() => setPrefs({ sheetZoom: 1 })} title={tr('适合宽度 (Ctrl 0)', 'Fit width (Ctrl 0)')}>
                {prefs.sheetZoom === 1 ? <IconFit size={16} /> : `${Math.round(prefs.sheetZoom * 100)}%`}
              </button>
              <button className="icon-btn" onClick={() => zoomBy(1.2)} title={tr('放大 (Ctrl +)', 'Zoom in (Ctrl +)')}><IconZoomIn /></button>
            </div>
            <div className="tb-group">
              <button className={`icon-btn${prefs.allowMouse ? ' active' : ''}`} onClick={() => setPrefs({ allowMouse: !prefs.allowMouse })} title={tr('允许鼠标绘画（没有数位板时用）', 'Allow mouse drawing (when you have no pen tablet)')}>
                <IconMouse />
              </button>
              <button
                className="icon-btn"
                title={tr('清空本题笔迹（可以撤销）', 'Clear this question (can be undone)')}
                disabled={!q.strokes.length}
                onClick={() => {
                  if (confirm(tr(`清空第 ${q.label} 题的所有笔迹？（可以撤销）`, `Clear all writing on question ${q.label}? (You can undo this.)`))) setStrokes(q.id, []);
                }}
              >
                <IconTrash />
              </button>
            </div>
          </div>

          <InkCanvas
            key={q.id}
            handle={inkRef}
            strokes={q.strokes}
            height={sheetHeight(q, layout)}
            answerTop={layout.answerTop}
            images={images}
            background={a.background}
            prefs={prefs}
            onCommit={(s) => setStrokes(q.id, s)}
            onGrow={(height) => updateQuestion(q.id, (x) => ({ ...x, canvasHeight: height }))}
            onZoom={(z) => setPrefs({ sheetZoom: z })}
            onPinMove={(pos) => setPrefs({ pinPos: pos })}
          />

          <div className="float-nav">
            <button className="round" disabled={current === 0} onClick={() => goTo(current - 1)} title={tr('上一题 (PageUp)', 'Previous question (PageUp)')}><IconChevronLeft /></button>
            <span className="q-title">{tr(`第 ${q.label} 题`, `Question ${q.label}`)}</span>
            <button
              className={`done-toggle${q.done ? ' on' : ''}`}
              onClick={() => updateQuestion(q.id, (x) => ({ ...x, done: !x.done }))}
              title={tr('标记本题完成', 'Mark this question done')}
            >
              <IconCheck size={14} /> {q.done ? tr('已完成', 'Done') : tr('完成', 'Mark done')}
            </button>
            {isLast ? (
              <button className="primary pill" onClick={() => { goTo(current); flushSave(); setView('export'); }}>
                {tr('导出', 'Export')} <IconDownload size={16} />
              </button>
            ) : (
              <button className="round primary" onClick={() => goTo(current + 1)} title={tr('下一题 (PageDown)', 'Next question (PageDown)')}><IconChevronRight /></button>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
