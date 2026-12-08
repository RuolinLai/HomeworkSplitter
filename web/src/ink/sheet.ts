// 作答页"整张纸"的版面：上方是共享材料和题目截图，下方是作答区，笔迹可以写在任何位置。
// 作答页和导出 PDF 都用这里算出的位置，保证题目上的批注导出后对得上。
import { INK_WIDTH, type Question, type Region, type SharedMaterial } from '../types';

/** 1 个逻辑单位对应导出 Letter 纸上的多少 pt（内容宽 612 - 2×48 = 516pt 对应 INK_WIDTH） */
export const PT_PER_UNIT = (612 - 96) / INK_WIDTH;
const PAD_X = 20;
const PAD_TOP = 18;
const GAP = 12;
const AFTER_HEADER = 20;
/** 作答区至少留这么高 */
export const MIN_ANSWER_HEIGHT = 900;

export type SheetBlock = { region: Region; x: number; y: number; w: number; h: number; material: boolean };

export type SheetLayout = { blocks: SheetBlock[]; answerTop: number };

export function sheetLayout(q: Pick<Question, 'regions' | 'sharedMaterialIds'>, materials: SharedMaterial[]): SheetLayout {
  const blocks: SheetBlock[] = [];
  let y = PAD_TOP;
  const add = (r: Region, material: boolean) => {
    // 题目按原大小显示（导出到 Letter 纸上正好 1:1），太宽就缩到纸宽
    const w = Math.min(INK_WIDTH - 2 * PAD_X, r.w / PT_PER_UNIT);
    const h = (r.h / r.w) * w;
    blocks.push({ region: r, x: PAD_X, y, w, h, material });
    y += h + GAP;
  };
  for (const id of q.sharedMaterialIds) {
    const m = materials.find((x) => x.id === id);
    if (m) for (const r of m.regions) add(r, true);
  }
  for (const r of q.regions) add(r, false);
  return { blocks, answerTop: blocks.length ? y - GAP + AFTER_HEADER : 0 };
}

/** 整张纸当前应有的高度 */
export function sheetHeight(q: Pick<Question, 'canvasHeight'>, layout: SheetLayout) {
  return Math.max(q.canvasHeight, layout.answerTop + MIN_ANSWER_HEIGHT);
}
