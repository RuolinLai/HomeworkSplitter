import { useEffect, useMemo, useRef, useState } from 'react';
import { PRESETS, type PresetId } from '../pdf/detectQuestions';
import { getPageSize, renderPage, type PageSize } from '../pdf/loader';
import { runDetectionParts } from '../pdf/runDetection';
import { ALL_PART, parseParts, PartsInput, type PartText } from '../ui/PartsInput';
import { fromDetection, getDetectionVersion, getLastDetection, labelNumber, newQuestion, nextLabel } from '../store/fromDetection';
import { flushSave, newId, useStore } from '../store/useStore';
import type { Assignment, Region } from '../types';
import { IconHome } from '../ui/icons';
import { inRange, parseRange } from '../utils/range';
import { LangSwitch, useTr } from '../i18n';

const COLORS = ['#e11d48', '#2563eb', '#16a34a', '#d97706', '#9333ea', '#0891b2', '#db2777', '#65a30d'];
const MATERIAL_COLOR = '#64748b';
const RENDER_SCALE = 2;

type Mode = 'select' | 'question' | 'material';
type Sel = { kind: 'q' | 'm'; id: string; idx: number };
type Pt = { x: number; y: number };
type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
type Drag =
  | { mode: 'move' | 'resize'; sel: Sel; handle?: Handle; start: Pt; orig: Region; cur: Region }
  | { mode: 'create'; kind: 'q' | 'm'; start: Pt; cur: Region };

const sameSel = (a: Sel | null, b: Sel | null) => !!a && !!b && a.kind === b.kind && a.id === b.id && a.idx === b.idx;

export function Segment() {
  const tr = useTr();
  const a = useStore((s) => s.assignment)!;
  const doc = useStore((s) => s.doc)!;
  const update = useStore((s) => s.update);
  const setView = useStore((s) => s.setView);
  const close = useStore((s) => s.close);

  const [pageNum, setPageNum] = useState(() => {
    const first = Number(sessionStorage.getItem('homework-app:firstPage'));
    sessionStorage.removeItem('homework-app:firstPage');
    return first || a.questions[0]?.regions[0]?.page || 1;
  });
  const [pageSize, setPageSize] = useState<PageSize | null>(null);
  const [zoom, setZoom] = useState(1);
  const [mode, setMode] = useState<Mode>('select');
  const [sel, setSel] = useState<Sel | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [splitting, setSplitting] = useState(false);
  const [warnings, setWarnings] = useState<string[]>(() => {
    const w = JSON.parse(sessionStorage.getItem('homework-app:warnings') ?? '[]');
    sessionStorage.removeItem('homework-app:warnings');
    return w;
  });
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  // ---------- 渲染当前页 ----------
  useEffect(() => {
    let cancelled = false;
    getPageSize(doc, pageNum).then((s) => !cancelled && setPageSize(s));
    renderPage(doc, pageNum, RENDER_SCALE).then((src) => {
      const c = canvasRef.current;
      if (cancelled || !c) return;
      c.width = src.width;
      c.height = src.height;
      c.getContext('2d')!.drawImage(src, 0, 0);
    });
    return () => {
      cancelled = true;
    };
  }, [doc, pageNum]);

  const qColor = useMemo(() => new Map(a.questions.map((q, i) => [q.id, COLORS[i % COLORS.length]])), [a.questions]);
  const selQ = sel?.kind === 'q' ? a.questions.find((q) => q.id === sel.id) : undefined;
  const selM = sel?.kind === 'm' ? a.sharedMaterials.find((m) => m.id === sel.id) : undefined;

  // ---------- 编辑操作 ----------
  const setRegion = (s: Sel, r: Region) =>
    update((x) =>
      s.kind === 'q'
        ? { ...x, questions: x.questions.map((q) => (q.id === s.id ? { ...q, regions: q.regions.map((g, i) => (i === s.idx ? r : g)) } : q)) }
        : { ...x, sharedMaterials: x.sharedMaterials.map((m) => (m.id === s.id ? { ...m, regions: m.regions.map((g, i) => (i === s.idx ? r : g)) } : m)) },
    );

  const addQuestion = (r: Region) => {
    const q = newQuestion(nextLabel(a.questions), [r]);
    update((x) => ({ ...x, questions: insertByPosition(x.questions, q) }));
    setSel({ kind: 'q', id: q.id, idx: 0 });
  };

  const addMaterial = (r: Region) => {
    const m = { id: newId(), label: tr(`共享材料 ${a.sharedMaterials.length + 1}`, `Shared material ${a.sharedMaterials.length + 1}`), regions: [r] };
    update((x) => ({ ...x, sharedMaterials: [...x.sharedMaterials, m] }));
    setSel({ kind: 'm', id: m.id, idx: 0 });
  };

  const deleteRegion = () => {
    if (!sel) return;
    update((x) => {
      if (sel.kind === 'q') {
        const qs = x.questions
          .map((q) => (q.id === sel.id ? { ...q, regions: q.regions.filter((_, i) => i !== sel.idx) } : q))
          .filter((q) => q.regions.length || q.strokes.length);
        return { ...x, questions: qs };
      }
      const ms = x.sharedMaterials.map((m) => (m.id === sel.id ? { ...m, regions: m.regions.filter((_, i) => i !== sel.idx) } : m));
      const gone = new Set(ms.filter((m) => !m.regions.length).map((m) => m.id));
      return {
        ...x,
        sharedMaterials: ms.filter((m) => !gone.has(m.id)),
        questions: x.questions.map((q) => ({ ...q, sharedMaterialIds: q.sharedMaterialIds.filter((id) => !gone.has(id)) })),
      };
    });
    setSel(null);
  };

  const deleteQuestion = (id: string) => {
    const q = a.questions.find((x) => x.id === id);
    if (q?.strokes.length && !confirm(tr(`第 ${q.label} 题已经有手写内容，确定删除？`, `Question ${q.label} already has handwriting. Delete it anyway?`))) return;
    update((x) => ({ ...x, questions: x.questions.filter((q) => q.id !== id) }));
    setSel(null);
  };

  /** 把选中的题和下一题合并成一题（下一题的框变成续段） */
  const mergeWithNext = () => {
    if (!selQ) return;
    const i = a.questions.findIndex((q) => q.id === selQ.id);
    const next = a.questions[i + 1];
    if (!next) return;
    if (next.strokes.length && !confirm(tr(`第 ${next.label} 题已有手写内容，合并后会丢失，继续？`, `Question ${next.label} already has handwriting, which will be lost when merging. Continue?`))) return;
    update((x) => ({
      ...x,
      questions: x.questions
        .filter((q) => q.id !== next.id)
        .map((q) =>
          q.id === selQ.id
            ? { ...q, regions: [...q.regions, ...next.regions], sharedMaterialIds: [...new Set([...q.sharedMaterialIds, ...next.sharedMaterialIds])] }
            : q,
        ),
    }));
  };

  /** 把选中的框作为上一题的续段（跨页、跨栏时用） */
  const attachToPrevious = () => {
    if (!sel || sel.kind !== 'q' || !selQ) return;
    const i = a.questions.findIndex((q) => q.id === selQ.id);
    const prev = a.questions[i - 1];
    if (!prev) return;
    const region = selQ.regions[sel.idx];
    update((x) => ({
      ...x,
      questions: x.questions
        .map((q) => {
          if (q.id === prev.id) return { ...q, regions: [...q.regions, region] };
          if (q.id === selQ.id) return { ...q, regions: q.regions.filter((_, j) => j !== sel.idx) };
          return q;
        })
        .filter((q) => q.regions.length || q.strokes.length),
    }));
    setSel({ kind: 'q', id: prev.id, idx: prev.regions.length });
  };

  /** 在 y 处把框拆成两半，下半部分成为新的一题 */
  const splitAt = (y: number) => {
    setSplitting(false);
    if (!sel || sel.kind !== 'q' || !selQ) return;
    const r = selQ.regions[sel.idx];
    if (y <= r.y + 4 || y >= r.y + r.h - 4) return;
    const top: Region = { ...r, h: y - r.y };
    const bottom: Region = { ...r, y, h: r.y + r.h - y };
    const rest = selQ.regions.slice(sel.idx + 1);
    const n = labelNumber(selQ.label);
    const q = newQuestion(n !== null ? selQ.label.replace(/\d+[a-z]?$/i, String(n + 1)) : `${selQ.label}-2`, [bottom, ...rest], selQ.sharedMaterialIds);
    update((x) => {
      const qs = x.questions.map((o) => (o.id === selQ.id ? { ...o, regions: [...o.regions.slice(0, sel.idx), top] } : o));
      const i = qs.findIndex((o) => o.id === selQ.id);
      qs.splice(i + 1, 0, q);
      return { ...x, questions: qs };
    });
    setSel({ kind: 'q', id: q.id, idx: 0 });
  };

  const moveQuestion = (id: string, d: -1 | 1) =>
    update((x) => {
      const qs = [...x.questions];
      const i = qs.findIndex((q) => q.id === id);
      const j = i + d;
      if (j < 0 || j >= qs.length) return x;
      [qs[i], qs[j]] = [qs[j], qs[i]];
      return { ...x, questions: qs };
    });

  const sortByPosition = () => update((x) => ({ ...x, questions: [...x.questions].sort(cmpQuestion) }));

  // ---------- 鼠标交互 ----------
  const toPage = (e: { clientX: number; clientY: number }): Pt => {
    const svg = svgRef.current!;
    const m = svg.getScreenCTM()!.inverse();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    return { x: p.x, y: p.y };
  };

  const onBgDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !pageSize) return;
    const p = toPage(e);
    if (mode === 'select') {
      setSel(null);
      setSplitting(false);
      return;
    }
    svgRef.current!.setPointerCapture(e.pointerId);
    setDrag({ mode: 'create', kind: mode === 'question' ? 'q' : 'm', start: p, cur: { page: pageNum, x: p.x, y: p.y, w: 0, h: 0 } });
  };

  const onRegionDown = (e: React.PointerEvent, s: Sel, r: Region, handle?: Handle) => {
    if (e.button !== 0) return;
    if (mode !== 'select') return; // 画框模式下让事件落到背景上
    e.stopPropagation();
    const p = toPage(e);
    if (splitting && sameSel(s, sel)) {
      splitAt(p.y);
      return;
    }
    setSplitting(false);
    setSel(s);
    svgRef.current!.setPointerCapture(e.pointerId);
    setDrag({ mode: handle ? 'resize' : 'move', sel: s, handle, start: p, orig: r, cur: r });
  };

  const onMove = (e: React.PointerEvent) => {
    if (!drag || !pageSize) return;
    const p = toPage(e);
    const clampX = (v: number) => Math.max(0, Math.min(pageSize.width, v));
    const clampY = (v: number) => Math.max(0, Math.min(pageSize.height, v));
    if (drag.mode === 'create') {
      const x1 = clampX(Math.min(drag.start.x, p.x)), x2 = clampX(Math.max(drag.start.x, p.x));
      const y1 = clampY(Math.min(drag.start.y, p.y)), y2 = clampY(Math.max(drag.start.y, p.y));
      setDrag({ ...drag, cur: { page: pageNum, x: x1, y: y1, w: x2 - x1, h: y2 - y1 } });
      return;
    }
    const dx = p.x - drag.start.x, dy = p.y - drag.start.y;
    const o = drag.orig;
    let { x, y, w, h } = o;
    if (drag.mode === 'move') {
      x = Math.max(0, Math.min(pageSize.width - w, o.x + dx));
      y = Math.max(0, Math.min(pageSize.height - h, o.y + dy));
    } else {
      const hd = drag.handle!;
      let x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h;
      if (hd.includes('w')) x1 = clampX(Math.min(x2 - 8, o.x + dx));
      if (hd.includes('e')) x2 = clampX(Math.max(x1 + 8, x2 + dx));
      if (hd.includes('n')) y1 = clampY(Math.min(y2 - 8, o.y + dy));
      if (hd.includes('s')) y2 = clampY(Math.max(y1 + 8, y2 + dy));
      x = x1; y = y1; w = x2 - x1; h = y2 - y1;
    }
    setDrag({ ...drag, cur: { ...o, x, y, w, h } });
  };

  const onUp = () => {
    if (!drag) return;
    setDrag(null);
    if (drag.mode === 'create') {
      if (drag.cur.w < 10 || drag.cur.h < 10) return;
      if (drag.kind === 'q') addQuestion(drag.cur);
      else addMaterial(drag.cur);
      setMode('select');
      return;
    }
    if (drag.cur !== drag.orig) setRegion(drag.sel, drag.cur);
  };

  // Delete 键删除选中的框
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,textarea,select')) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel) deleteRegion();
      if (e.key === 'Escape') {
        setSel(null);
        setSplitting(false);
        setMode('select');
      }
      if (e.key === 'PageDown') setPageNum((p) => Math.min(doc.numPages, p + 1));
      if (e.key === 'PageUp') setPageNum((p) => Math.max(1, p - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const jumpTo = (s: Sel, r: Region | undefined) => {
    setSel(s);
    setSplitting(false);
    if (r) setPageNum(r.page);
    // 等页面和框渲染完后，把选中的框滚动到可见区域
    setTimeout(() => document.querySelector('.box.active')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 150);
  };

  // ---------- 绘制框 ----------
  const shown = (s: Sel, r: Region) => (drag && drag.mode !== 'create' && sameSel(drag.sel, s) ? drag.cur : r);
  const boxes: { s: Sel; r: Region; color: string; label: string }[] = [];
  a.questions.forEach((q) =>
    q.regions.forEach((r, idx) => {
      if (r.page === pageNum)
        boxes.push({ s: { kind: 'q', id: q.id, idx }, r, color: qColor.get(q.id)!, label: q.regions.length > 1 ? `${q.label} (${idx + 1}/${q.regions.length})` : q.label });
    }),
  );
  a.sharedMaterials.forEach((m) =>
    m.regions.forEach((r, idx) => {
      if (r.page === pageNum) boxes.push({ s: { kind: 'm', id: m.id, idx }, r, color: MATERIAL_COLOR, label: m.label });
    }),
  );
  // 选中的框画在最上层
  boxes.sort((p, q) => Number(sameSel(p.s, sel)) - Number(sameSel(q.s, sel)));

  const fontSize = pageSize ? pageSize.width / 60 : 10;
  const hs = pageSize ? pageSize.width / 120 : 5; // 拖拽手柄大小

  const goAnswer = () => {
    if (!a.questions.length) {
      alert(tr('还没有题目。请先自动识别，或用「画题框」手动框出题目。', 'There are no questions yet. Detect them automatically, or use "Draw question" to box them yourself.'));
      return;
    }
    flushSave();
    useStore.setState({ current: 0 });
    setView('answer');
  };

  return (
    <div className="segment-page">
      <header className="topbar">
        <button className="ghost" onClick={close} title={tr('回到首页', 'Home')}><IconHome /></button>
        <strong className="title">{a.name}</strong>
        <div className="group">
          <button disabled={pageNum <= 1} onClick={() => setPageNum(pageNum - 1)}>‹</button>
          <span>
            {tr('第', 'Page')}{' '}
            <input
              className="page-input"
              type="number"
              min={1}
              max={doc.numPages}
              value={pageNum}
              onChange={(e) => setPageNum(Math.max(1, Math.min(doc.numPages, +e.target.value || 1)))}
            />{' '}
            / {doc.numPages}{tr(' 页', '')}
          </span>
          <button disabled={pageNum >= doc.numPages} onClick={() => setPageNum(pageNum + 1)}>›</button>
        </div>
        <div className="group">
          <button onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}>−</button>
          <span>{Math.round(zoom * 100)}%</span>
          <button onClick={() => setZoom((z) => Math.min(3, z + 0.25))}>+</button>
        </div>
        <div className="group">
          <button className={mode === 'select' ? 'active' : ''} onClick={() => setMode('select')}>{tr('选择/调整', 'Select / adjust')}</button>
          <button className={mode === 'question' ? 'active' : ''} onClick={() => setMode('question')}>{tr('画题框', 'Draw question')}</button>
          <button className={mode === 'material' ? 'active' : ''} onClick={() => setMode('material')}>{tr('画共享材料', 'Draw shared material')}</button>
        </div>
        <span className="spacer" />
        <button className="primary" onClick={goAnswer}>
          {tr('确认，开始作答 →', 'Done, start answering →')}
        </button>
        <LangSwitch />
      </header>

      <div className="segment-body">
        <div className="page-view">
          <div className="page-frame" style={{ width: `${zoom * 100}%` }}>
            <canvas ref={canvasRef} className="page-canvas" />
            {pageSize && (
              <svg
                ref={svgRef}
                className={`overlay mode-${mode}${splitting ? ' splitting' : ''}`}
                viewBox={`0 0 ${pageSize.width} ${pageSize.height}`}
                onPointerDown={onBgDown}
                onPointerMove={onMove}
                onPointerUp={onUp}
                onPointerCancel={() => setDrag(null)}
              >
                {boxes.map(({ s, r: raw, color, label }) => {
                  const r = shown(s, raw);
                  const active = sameSel(s, sel);
                  return (
                    <g key={`${s.kind}${s.id}${s.idx}`} className={active ? 'box active' : 'box'}>
                      <rect
                        x={r.x} y={r.y} width={r.w} height={r.h}
                        fill={color} fillOpacity={active ? 0.12 : 0.06}
                        stroke={color} strokeWidth={active ? 2 : 1.2}
                        strokeDasharray={s.kind === 'm' ? '6 3' : undefined}
                        onPointerDown={(e) => onRegionDown(e, s, raw)}
                      />
                      <text x={r.x + 2} y={r.y - 3} fontSize={fontSize} fill={color} className="box-label">
                        {label}
                      </text>
                      {active && mode === 'select' &&
                        handlesOf(r).map(([hd, hx, hy]) => (
                          <rect
                            key={hd}
                            className={`handle h-${hd}`}
                            x={hx - hs / 2} y={hy - hs / 2} width={hs} height={hs}
                            fill="#fff" stroke={color} strokeWidth={1}
                            onPointerDown={(e) => onRegionDown(e, s, raw, hd)}
                          />
                        ))}
                      {active && splitting && <text x={r.x + r.w / 2} y={r.y + r.h / 2} fontSize={fontSize} textAnchor="middle" fill={color}>{tr('点击要拆开的位置', 'Click where to split')}</text>}
                    </g>
                  );
                })}
                {drag?.mode === 'create' && (
                  <rect
                    x={drag.cur.x} y={drag.cur.y} width={drag.cur.w} height={drag.cur.h}
                    fill="none" stroke={drag.kind === 'q' ? COLORS[0] : MATERIAL_COLOR} strokeWidth={1.5} strokeDasharray="5 3"
                  />
                )}
              </svg>
            )}
          </div>
        </div>

        <aside className="segment-side">
          {warnings.length > 0 && (
            <div className="warnings">
              {warnings.map((w, i) => (
                <p key={i}>⚠ {w}</p>
              ))}
              <button onClick={() => setWarnings([])}>{tr('知道了', 'Got it')}</button>
            </div>
          )}

          {selQ && sel && (
            <div className="card editor">
              <h3>
                {tr(`第 ${selQ.label} 题`, `Question ${selQ.label}`)}
                {selQ.regions.length > 1 ? tr(`（第 ${sel.idx + 1}/${selQ.regions.length} 段）`, ` (part ${sel.idx + 1}/${selQ.regions.length})`) : ''}
              </h3>
              <label>
                {tr('题号', 'Number')}
                <input value={selQ.label} onChange={(e) => update((x) => ({ ...x, questions: x.questions.map((q) => (q.id === selQ.id ? { ...q, label: e.target.value } : q)) }))} />
              </label>
              <div className="btn-col">
                <button onClick={() => setSplitting(true)}>{tr('拆成两题（再点框内位置）', 'Split in two (then click inside the box)')}</button>
                <button onClick={mergeWithNext} disabled={a.questions[a.questions.length - 1]?.id === selQ.id}>
                  {tr('与下一题合并', 'Merge with next question')}
                </button>
                <button onClick={attachToPrevious} disabled={a.questions[0]?.id === selQ.id}>
                  {tr('这个框是上一题的续段', 'This box continues the previous question')}
                </button>
                <button onClick={deleteRegion}>{tr('删除这个框', 'Delete this box')}</button>
                <button className="danger" onClick={() => deleteQuestion(selQ.id)}>{tr('删除整道题', 'Delete whole question')}</button>
              </div>
              <MaterialPicker a={a} qid={selQ.id} />
            </div>
          )}

          {selM && sel && (
            <div className="card editor">
              <h3>{tr('共享材料', 'Shared material')}</h3>
              <label>
                {tr('名称', 'Name')}
                <input value={selM.label} onChange={(e) => update((x) => ({ ...x, sharedMaterials: x.sharedMaterials.map((m) => (m.id === selM.id ? { ...m, label: e.target.value } : m)) }))} />
              </label>
              <AttachInput a={a} mid={selM.id} />
              <div className="btn-col">
                <button onClick={deleteRegion}>{tr('删除这个框', 'Delete this box')}</button>
              </div>
            </div>
          )}

          <GroupPicker key={getDetectionVersion()} a={a} onDone={() => setSel(null)} />

          <div className="card">
            <div className="card-head">
              <h3>{tr(`题目（${a.questions.length}）`, `Questions (${a.questions.length})`)}</h3>
              <button className="small" onClick={sortByPosition} title={tr('按页码和位置重新排序', 'Re-sort by page and position')}>{tr('按位置排序', 'Sort by position')}</button>
            </div>
            {a.questions.length === 0 && <p className="muted">{tr('还没有题目。用「画题框」在页面上框出题目。', 'No questions yet. Use "Draw question" to box them on the page.')}</p>}
            <ul className="q-list">
              {a.questions.map((q, i) => (
                <li key={q.id} className={selQ?.id === q.id ? 'selected' : ''} onClick={() => jumpTo({ kind: 'q', id: q.id, idx: 0 }, q.regions[0])}>
                  <span className="dot" style={{ background: qColor.get(q.id) }} />
                  <span className="q-label">{q.label}</span>
                  <span className="muted">
                    p.{[...new Set(q.regions.map((r) => r.page))].join(', ') || '—'}
                    {q.sharedMaterialIds.length > 0 && ' · 📎'}
                  </span>
                  <span className="spacer" />
                  <button className="tiny" disabled={i === 0} onClick={(e) => { e.stopPropagation(); moveQuestion(q.id, -1); }}>↑</button>
                  <button className="tiny" disabled={i === a.questions.length - 1} onClick={(e) => { e.stopPropagation(); moveQuestion(q.id, 1); }}>↓</button>
                </li>
              ))}
            </ul>
          </div>

          {a.sharedMaterials.length > 0 && (
            <div className="card">
              <h3>{tr(`共享材料（${a.sharedMaterials.length}）`, `Shared materials (${a.sharedMaterials.length})`)}</h3>
              <ul className="q-list">
                {a.sharedMaterials.map((m) => {
                  const used = a.questions.filter((q) => q.sharedMaterialIds.includes(m.id)).map((q) => q.label);
                  return (
                    <li key={m.id} className={selM?.id === m.id ? 'selected' : ''} onClick={() => jumpTo({ kind: 'm', id: m.id, idx: 0 }, m.regions[0])}>
                      <span className="dot" style={{ background: MATERIAL_COLOR }} />
                      <span>{m.label}</span>
                      <span className="muted">→ {used.length ? used.join(', ') : tr('未挂到任何题', 'not attached to any question')}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <Redetect a={a} onWarnings={setWarnings} onDone={() => setSel(null)} />
        </aside>
      </div>
    </div>
  );
}

function handlesOf(r: Region): [Handle, number, number][] {
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2, x2 = r.x + r.w, y2 = r.y + r.h;
  return [
    ['nw', r.x, r.y], ['n', cx, r.y], ['ne', x2, r.y], ['e', x2, cy],
    ['se', x2, y2], ['s', cx, y2], ['sw', r.x, y2], ['w', r.x, cy],
  ];
}

function cmpQuestion(p: Assignment['questions'][number], q: Assignment['questions'][number]) {
  const a = p.regions[0], b = q.regions[0];
  if (!a || !b) return 0;
  return a.page - b.page || a.y - b.y || a.x - b.x;
}

function insertByPosition(qs: Assignment['questions'], q: Assignment['questions'][number]) {
  const i = qs.findIndex((o) => cmpQuestion(q, o) < 0);
  return i < 0 ? [...qs, q] : [...qs.slice(0, i), q, ...qs.slice(i)];
}

/** 在题目编辑框里勾选挂哪些共享材料 */
function MaterialPicker({ a, qid }: { a: Assignment; qid: string }) {
  const tr = useTr();
  const update = useStore((s) => s.update);
  const q = a.questions.find((x) => x.id === qid)!;
  if (!a.sharedMaterials.length) return null;
  const toggle = (mid: string) =>
    update((x) => ({
      ...x,
      questions: x.questions.map((o) =>
        o.id === qid
          ? { ...o, sharedMaterialIds: o.sharedMaterialIds.includes(mid) ? o.sharedMaterialIds.filter((i) => i !== mid) : [...o.sharedMaterialIds, mid] }
          : o,
      ),
    }));
  return (
    <fieldset>
      <legend>{tr('挂上的共享材料', 'Attached shared materials')}</legend>
      {a.sharedMaterials.map((m) => (
        <label key={m.id} className="inline">
          <input type="checkbox" checked={q.sharedMaterialIds.includes(m.id)} onChange={() => toggle(m.id)} /> {m.label}
        </label>
      ))}
    </fieldset>
  );
}

/** 输入 "5-8" 把共享材料挂到这些题上 */
function AttachInput({ a, mid }: { a: Assignment; mid: string }) {
  const tr = useTr();
  const update = useStore((s) => s.update);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const apply = () => {
    try {
      const spec = parseRange(text);
      update((x) => ({
        ...x,
        questions: x.questions.map((q) => {
          const n = labelNumber(q.label);
          const sub = q.label.match(/\d+([a-z])$/i)?.[1]?.toLowerCase();
          const hit = n !== null && inRange(spec, n, sub);
          const has = q.sharedMaterialIds.includes(mid);
          if (hit && !has) return { ...q, sharedMaterialIds: [...q.sharedMaterialIds, mid] };
          if (!hit && has) return { ...q, sharedMaterialIds: q.sharedMaterialIds.filter((i) => i !== mid) };
          return q;
        }),
      }));
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <label>
      {tr('用于题目', 'Use for questions')}
      <span className="row">
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={tr('例如 5-8', 'e.g. 5-8')} onKeyDown={(e) => e.key === 'Enter' && apply()} />
        <button onClick={apply}>{tr('应用', 'Apply')}</button>
      </span>
      {err && <span className="error">{err}</span>}
    </label>
  );
}

/** 识别到多组编号时（说明、注意事项、Part A、Part B…），勾选哪些组是真正的题目 */
function GroupPicker({ a, onDone }: { a: Assignment; onDone: () => void }) {
  const tr = useTr();
  const update = useStore((s) => s.update);
  const r = getLastDetection();
  const [sel, setSel] = useState(() => r?.groups.map((g) => g.selected) ?? []);
  if (!r || r.groups.length < 2) return null;

  const toggle = (i: number) => {
    const next = sel.map((v, j) => (j === i ? !v : v));
    if (a.questions.some((q) => q.strokes.length) && !confirm(tr('切换编号组会重建题目列表，已写的答案会丢失。继续？', 'Changing number groups rebuilds the question list, and your written answers will be lost. Continue?'))) return;
    const { questions, sharedMaterials } = fromDetection(r, next);
    update((x) => ({ ...x, questions, sharedMaterials }));
    setSel(next);
    onDone();
  };

  return (
    <div className="card">
      <h3>{tr('编号组', 'Number groups')}</h3>
      <p className="muted small-label">
        {tr(
          '这几页里有好几组 1. 2. 3. 编号。只勾选真正的题目，说明、注意事项不要勾。',
          'These pages have several sets of 1. 2. 3. numbers. Tick only the real questions, not instructions or notes.',
        )}
      </p>
      {r.groups.map((g, i) => (
        <label key={i} className="group-row">
          <input type="checkbox" checked={sel[i]} onChange={() => toggle(i)} />
          <span>
            <strong>
              {tr(`第 ${g.page} 页`, `Page ${g.page}`)}{g.section ? ` · Part ${g.section}` : ''} · {g.first}–{g.last}
            </strong>
            <span className="muted"> {g.snippet}…</span>
          </span>
        </label>
      ))}
    </div>
  );
}

/** 用新的设置重新识别（会替换当前题目列表） */
function Redetect({ a, onWarnings, onDone }: { a: Assignment; onWarnings: (w: string[]) => void; onDone: () => void }) {
  const tr = useTr();
  const doc = useStore((s) => s.doc)!;
  const update = useStore((s) => s.update);
  const [parts, setParts] = useState<PartText[]>([ALL_PART]);
  const [preset, setPreset] = useState<PresetId>('auto');
  const [splitSubs, setSplitSubs] = useState(false);
  const [tolerance, setTolerance] = useState(24);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  const run = async () => {
    if (a.questions.some((q) => q.strokes.length) && !confirm(tr('重新识别会替换现有题目，已写的答案会丢失。继续？', 'Detecting again replaces the current questions, and your written answers will be lost. Continue?'))) return;
    setErr('');
    try {
      const r = await runDetectionParts(doc, parseParts(parts), { preset, splitSubs, leftTolerance: tolerance }, setBusy);
      const { questions, sharedMaterials } = fromDetection(r);
      update((x) => ({ ...x, questions, sharedMaterials }));
      onWarnings(r.warnings);
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  return (
    <details className="card">
      <summary>{tr('重新自动识别…', 'Detect again…')}</summary>
      <div className="form-grid compact">
        <PartsInput parts={parts} onChange={setParts} />
        <label>
          {tr('题号格式', 'Question number style')}
          <select value={preset} onChange={(e) => setPreset(e.target.value as PresetId)}>
            {PRESETS.map((p) => <option key={p.id} value={p.id}>{tr(p.name, p.nameEn)}</option>)}
          </select>
        </label>
        <label>{tr('左边缘容差（pt）', 'Left-edge tolerance (pt)')}<input type="number" value={tolerance} onChange={(e) => setTolerance(+e.target.value || 24)} /></label>
        <label className="inline"><input type="checkbox" checked={splitSubs} onChange={(e) => setSplitSubs(e.target.checked)} /> {tr('小问拆成单独的题', 'Split sub-parts into separate questions')}</label>
      </div>
      {err && <p className="error">{err}</p>}
      <button onClick={run} disabled={!!busy}>{busy || tr('重新识别', 'Detect again')}</button>
    </details>
  );
}
