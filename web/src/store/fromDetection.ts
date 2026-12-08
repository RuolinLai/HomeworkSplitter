import type { DetectResult } from '../pdf/detectQuestions';
import { INK_INITIAL_HEIGHT, type Question, type Region, type SharedMaterial } from '../types';
import { newId } from '../utils/id';
import { tr } from '../i18n';

export function newQuestion(label: string, regions: Region[], sharedMaterialIds: string[] = []): Question {
  return { id: newId(), label, regions, sharedMaterialIds, strokes: [], canvasHeight: INK_INITIAL_HEIGHT, done: false, sheet: true };
}

// 最近一次识别的完整结果（含没选中的编号组），切题页用它来切换编号组。只在内存里，刷新后需重新识别。
let lastDetection: DetectResult | null = null;
let detectionVersion = 0;
export const getLastDetection = () => lastDetection;
export const getDetectionVersion = () => detectionVersion;

/**
 * 把识别结果变成题目列表。selected[i] 表示第 i 组编号是否保留，默认用识别时的自动选择。
 * 几组编号的题号重复时（如 Part A 和 Part B 都从 1 开始），加上前缀："A1"、"B1"。
 */
export function fromDetection(r: DetectResult, selected = r.groups.map((g) => g.selected)) {
  if (r !== lastDetection) detectionVersion++;
  lastDetection = r;
  const keep = r.questions.filter((q) => selected[q.group] ?? true);

  const groupsOfNum = new Map<number, Set<number>>();
  for (const q of keep) {
    if (!groupsOfNum.has(q.num)) groupsOfNum.set(q.num, new Set());
    groupsOfNum.get(q.num)!.add(q.group);
  }
  const needPrefix = [...groupsOfNum.values()].some((s) => s.size > 1);
  const keptGroups = [...new Set(keep.map((q) => q.group))].sort((a, b) => a - b);
  const sections = keptGroups.map((g) => r.groups[g]?.section);
  const sectionsUnique = sections.every((s) => s) && new Set(sections).size === sections.length;
  const prefixOf = (g: number) => {
    if (!needPrefix) return '';
    const sec = r.groups[g]?.section;
    if (sectionsUnique && sec) return /^\d/.test(sec) ? `${sec}-` : sec;
    return `${keptGroups.indexOf(g) + 1}-`;
  };

  const usedMats = [...new Set(keep.flatMap((q) => q.materialIndices))].sort((a, b) => a - b);
  const sharedMaterials: SharedMaterial[] = usedMats.map((i) => {
    const m = r.materials[i];
    const label = m.stemOf ? tr(`第 ${prefixOf(m.stemOf.group)}${m.stemOf.num} 题题干`, `Question ${prefixOf(m.stemOf.group)}${m.stemOf.num} stem`) : m.label;
    return { id: newId(), label, regions: m.regions };
  });
  const matId = new Map(usedMats.map((old, i) => [old, sharedMaterials[i].id]));
  const questions = keep.map((q) =>
    newQuestion(prefixOf(q.group) + q.label, q.regions, q.materialIndices.map((i) => matId.get(i)!)),
  );
  return { questions, sharedMaterials };
}

/** 题号标签里的数字部分，"12b" → 12，"B2a" → 2 */
export function labelNumber(label: string): number | null {
  const m = label.match(/(\d+)[a-z]?$/i) ?? label.match(/(\d+)/);
  return m ? +m[1] : null;
}

export function nextLabel(questions: Question[]): string {
  const nums = questions.map((q) => labelNumber(q.label)).filter((n): n is number => n !== null);
  return String(nums.length ? Math.max(...nums) + 1 : 1);
}
