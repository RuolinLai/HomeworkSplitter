import type { PDFDocumentProxy } from 'pdfjs-dist';
import { create } from 'zustand';
import type { EraserMode, Tool } from '../ink/tools';
import { PEN_COLORS, PEN_SIZES } from '../ink/strokes';
import { loadPdf } from '../pdf/loader';
import { sheetLayout } from '../ink/sheet';
import type { Assignment, Question, Stroke } from '../types';
import { db } from './db';
import { tr } from '../i18n';

export type View = 'home' | 'segment' | 'answer' | 'export';

export type InkPrefs = {
  tool: Tool;
  color: string;
  size: number;
  eraserMode: EraserMode;
  allowMouse: boolean;
  /** 作答页纸张缩放（1 = 适合宽度） */
  sheetZoom: number;
  /** 固定题目浮窗的位置（相对书写区左上角，屏幕像素）；没有时放在正上方 */
  pinPos?: { x: number; y: number };
};

const PREFS_KEY = 'homework-app:prefs';
const defaultPrefs: InkPrefs = {
  tool: 'pen',
  color: PEN_COLORS[0],
  size: PEN_SIZES[1],
  eraserMode: 'stroke',
  allowMouse: false,
  sheetZoom: 1,
};

function loadPrefs(): InkPrefs {
  try {
    return { ...defaultPrefs, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') };
  } catch {
    return defaultPrefs;
  }
}

type History = { past: Stroke[][]; future: Stroke[][] };
const HISTORY_MAX = 100;

type State = {
  view: View;
  assignment: Assignment | null;
  doc: PDFDocumentProxy | null;
  current: number;
  prefs: InkPrefs;
  history: Record<string, History>;
  saving: boolean;

  setView: (v: View) => void;
  open: (a: Assignment, view?: View) => Promise<void>;
  close: () => void;
  update: (fn: (a: Assignment) => Assignment) => void;
  updateQuestion: (id: string, fn: (q: Question) => Question) => void;
  setStrokes: (id: string, strokes: Stroke[]) => void;
  undo: () => void;
  redo: () => void;
  go: (index: number) => void;
  setPrefs: (p: Partial<InkPrefs>) => void;
};

export const useStore = create<State>((set, get) => ({
  view: 'home',
  assignment: null,
  doc: null,
  current: 0,
  prefs: loadPrefs(),
  history: {},
  saving: false,

  setView: (view) => set({ view }),

  open: async (a, view) => {
    const file = await db.files.get(a.fileId);
    if (!file) throw new Error(tr('找不到这份作业的 PDF 文件', "Can't find the PDF file for this homework"));
    const doc = await loadPdf(file.data, a.fileId);
    a = migrateToSheet(a);
    const firstUndone = a.questions.findIndex((q) => !q.done);
    set({
      assignment: a,
      doc,
      current: Math.max(0, firstUndone),
      history: {},
      view: view ?? (a.questions.length ? 'answer' : 'segment'),
    });
  },

  close: () => {
    flushSave();
    set({ assignment: null, doc: null, view: 'home', history: {} });
  },

  update: (fn) => {
    const a = get().assignment;
    if (!a) return;
    set({ assignment: { ...fn(a), updatedAt: Date.now() } });
    scheduleSave();
  },

  updateQuestion: (id, fn) =>
    get().update((a) => ({ ...a, questions: a.questions.map((q) => (q.id === id ? fn(q) : q)) })),

  setStrokes: (id, strokes) => {
    const q = get().assignment?.questions.find((x) => x.id === id);
    if (!q || q.strokes === strokes) return;
    const h = get().history[id] ?? { past: [], future: [] };
    set({ history: { ...get().history, [id]: { past: [...h.past, q.strokes].slice(-HISTORY_MAX), future: [] } } });
    get().updateQuestion(id, (x) => ({ ...x, strokes }));
  },

  undo: () => moveHistory(get, set, 'undo'),
  redo: () => moveHistory(get, set, 'redo'),

  go: (index) => {
    const a = get().assignment;
    if (!a) return;
    set({ current: Math.max(0, Math.min(a.questions.length - 1, index)) });
  },

  setPrefs: (p) => {
    const prefs = { ...get().prefs, ...p };
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // 存不了偏好也不影响使用
    }
    set({ prefs });
  },
}));

/** 旧数据：笔迹原来只在题目下方，换成整张纸坐标时整体下移题目区的高度 */
function migrateToSheet(a: Assignment): Assignment {
  if (a.questions.every((q) => q.sheet)) return a;
  return {
    ...a,
    questions: a.questions.map((q) => {
      if (q.sheet) return q;
      const dy = sheetLayout(q, a.sharedMaterials).answerTop;
      return {
        ...q,
        sheet: true,
        canvasHeight: q.canvasHeight + dy,
        strokes: q.strokes.map((s) => ({ ...s, points: s.points.map(([x, y, p]) => [x, y + dy, p] as [number, number, number]) })),
      };
    }),
  };
}

function moveHistory(get: () => State, set: (p: Partial<State>) => void, dir: 'undo' | 'redo') {
  const { assignment, current, history } = get();
  const q = assignment?.questions[current];
  if (!q) return;
  const h = history[q.id];
  if (!h) return;
  const from = dir === 'undo' ? h.past : h.future;
  if (!from.length) return;
  const target = from[from.length - 1];
  const rest = from.slice(0, -1);
  const next: History = dir === 'undo' ? { past: rest, future: [...h.future, q.strokes] } : { past: [...h.past, q.strokes], future: rest };
  set({ history: { ...history, [q.id]: next } });
  get().updateQuestion(q.id, (x) => ({ ...x, strokes: target }));
}

// ---------- 自动保存（约 1 秒防抖） ----------
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  useStore.setState({ saving: true });
  saveTimer = setTimeout(flushSave, 1000);
}

export function flushSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  const a = useStore.getState().assignment;
  if (!a) {
    useStore.setState({ saving: false });
    return;
  }
  db.assignments
    .put(a)
    .catch((e) => console.error('自动保存失败', e))
    .finally(() => useStore.setState({ saving: false }));
}

window.addEventListener('beforeunload', flushSave);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushSave();
});

export { newId } from '../utils/id';
