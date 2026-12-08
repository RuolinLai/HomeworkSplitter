// 题号识别 + 题目范围计算。纯函数，不依赖 DOM，便于测试。
import { tr } from '../i18n';
import type { Region } from '../types';
import { inRange, type RangeSpec } from '../utils/range';
import { columnOf, detectColumns, type Column } from './columns';
import type { Line } from './textLines';

export type PageInfo = {
  page: number;
  width: number;
  height: number;
  lines: Line[];
  /** 页面上的图（大块非文字内容）的外框，可选 */
  figures?: { x: number; y: number; w: number; h: number }[];
};

export type PresetId = 'auto' | 'dot' | 'paren' | 'question' | 'bare';

export const PRESETS: { id: PresetId; name: string; nameEn: string }[] = [
  { id: 'auto', name: '自动（1. / 1) / Question 1）', nameEn: 'Auto (1. / 1) / Question 1)' },
  { id: 'dot', name: '1.  2.  3.', nameEn: '1.  2.  3.' },
  { id: 'paren', name: '1)  2)  3)', nameEn: '1)  2)  3)' },
  { id: 'question', name: 'Question 1 / Q1', nameEn: 'Question 1 / Q1' },
  { id: 'bare', name: '粗体数字 1  2  3（无标点）', nameEn: 'Bold numbers 1  2  3 (no punctuation)' },
];

export type DetectOptions = {
  preset: PresetId;
  splitSubs: boolean;
  range: RangeSpec;
  /** 题号离栏左边缘的最大距离（pt） */
  leftTolerance: number;
};

export type Rect = { x: number; y: number; w: number; h: number };
/** 返回矩形内实际有内容（非白色像素）的紧致范围；没有内容时返回 null。 */
export type InkBoundsFn = (page: number, rect: Rect) => Rect | null;

export type DetectedQuestion = {
  label: string;
  num: number;
  sub?: string;
  group: number; // 属于第几组编号
  regions: Region[];
  materialIndices: number[];
};

/** 一组连续的编号（如"Part A 的 1–6"、"封面说明的 1–3"） */
export type NumberGroup = {
  first: number;
  last: number;
  page: number;
  section: string | null; // 前面最近的 "Part A" / "Section 2" 中的 "A" / "2"
  snippet: string; // 第一项的开头文字
  questionLike: number; // 像题目的项所占比例（0–1）
  selected: boolean; // 默认是否选中
};

export type DetectResult = {
  questions: DetectedQuestion[];
  groups: NumberGroup[];
  materials: { label: string; regions: Region[]; stemOf?: { group: number; num: number } }[];
  warnings: string[];
};

// 区块边界：大小写敏感，避免把正文里的 \"example, ...\" 当成例题标题
const MARKER_RE = /^(?:(?:Example|EXAMPLE|Section|SECTION|Chapter|CHAPTER|Lesson|Unit)\s+[\dA-Z]|(?:Solutions?|Answers?|Review|Summary|Key Concepts?)\s*:?\s*$)/;
const SUB_RE = /^\(?([a-h])[).]\s/;
const SHARED_RE = /\bquestions?\s+(\d{1,3})\s*(?:-|–|—|to|and|through)\s*(\d{1,3})\b/i;
const MARGIN_BAND = 0.05; // 页眉页脚带（页面高度比例）
const SECTION_RE = /^(?:part|section)\s+([a-z0-9][\w.]*)\b/i;
// 像题目的信号：问号，或句首的祈使动词（Determine… / Find… / Solve…）
const QUESTION_RE = /\?|(?:^|[.:;]\s+|\)\s*)(?:determine|find|prove|show|calculate|compute|solve|simplify|evaluate|explain|sketch|factor|expand|write|express|state|describe|graph|justify|draw|list|identify|estimate|convert|verify|rewrite|use|how|what|which|why)\b/i;
// 答案页的页脚/标题，如 "Answers 649"、"649 Answers"、"Answers"
const ANSWER_PAGE_RE = /^(?:\d{1,4}\s+)?answers(?:\s+\d{1,4})?$/i;
// 考试说明、注意事项里的常见词
const INSTRUCTION_RE = /\b(booklet|instructions?|calculators?|supervis\w*|marks? (?:will|are)|answer sheet|do not open|contest)\b/i;

function matchNumber(line: Line, preset: PresetId): { num: number; rest: string } | null {
  const t = line.text;
  const tryRe = (re: RegExp) => {
    const m = t.match(re);
    return m ? { num: +m[1], rest: t.slice(m[0].length).trim() } : null;
  };
  const dot = /^(\d{1,3})\.(?!\d)\s*/;
  const paren = /^(\d{1,3})\)\s*/;
  const question = /^(?:question|q\.?)\s*(\d{1,3})\b[.:)]?\s*/i;
  const bare = /^(\d{1,3})\s+(?=[A-Z(])/;
  switch (preset) {
    case 'dot':
      return tryRe(dot);
    case 'paren':
      return tryRe(paren);
    case 'question':
      return tryRe(question);
    case 'bare':
      return line.bold ? tryRe(bare) : null;
    case 'auto':
      return tryRe(dot) ?? tryRe(paren) ?? tryRe(question) ?? (line.bold ? tryRe(bare) : null);
  }
}

// ---------- 阅读顺序中的位置 ----------
type Pos = { page: number; col: number; y: number };
const cmpPos = (a: Pos, b: Pos) => a.page - b.page || a.col - b.col || a.y - b.y;

type PageLayout = {
  info: PageInfo;
  cols: Column[];
  lineCol: Map<Line, number>;
  contentTop: number;
  contentBottom: number;
};

type Boundary = Pos & { kind: 'question' | 'marker' | 'material'; line: Line };

export function detectQuestions(pages: PageInfo[], opts: DetectOptions, inkBounds?: InkBoundsFn): DetectResult {
  const warnings: string[] = [];
  const layouts: PageLayout[] = [];
  const allSizes: number[] = [];

  // 课本后面的答案页（页脚/标题是 "Answers"）整页跳过：上面的编号是答案，不是题目
  const answerPages = pages.filter((p) => p.lines.some((l) => ANSWER_PAGE_RE.test(l.text))).map((p) => p.page);
  if (answerPages.length) {
    warnings.push(tr(`第 ${answerPages.join('、')} 页像是答案页，已跳过。`, `Page ${answerPages.join(', ')} looks like an answer page and was skipped.`));
    pages = pages.filter((p) => !answerPages.includes(p.page));
  }
  const marginLines = findHeadersFooters(pages);

  for (const info of pages) {
    let top = info.height * MARGIN_BAND;
    let bottom = info.height * (1 - MARGIN_BAND);
    for (const l of info.lines) {
      if (!marginLines.has(l)) continue;
      if (l.y < info.height / 2) top = Math.max(top, l.y2 + 2);
      else bottom = Math.min(bottom, l.y - 2);
    }
    const body = info.lines.filter((l) => l.y >= top && l.y2 <= bottom && !marginLines.has(l));
    const cols = detectColumns(body, info.width);
    const lineCol = new Map<Line, number>();
    for (const l of body) lineCol.set(l, columnOf(l, cols));
    for (const l of body) allSizes.push(l.size);
    layouts.push({ info, cols, lineCol, contentTop: top, contentBottom: bottom });
  }
  allSizes.sort((a, b) => a - b);
  const bodySize = allSizes.length ? allSizes[Math.floor(allSizes.length / 2)] : 10;

  // 1) 候选题号 & 其他边界
  const cands: Cand[] = [];
  const boundaries: Boundary[] = [];
  const materialLines: (Pos & { line: Line; a: number; b: number })[] = [];

  for (const lay of layouts) {
    for (const [line, col] of lay.lineCol) {
      const pos = { page: lay.info.page, col, y: line.y };
      // 先看题号：扫描件里含分数的题号行会被 OCR 认成很高的一行，不能当成标题
      const m = matchNumber(line, opts.preset);
      if (m && Math.abs(line.x - lay.cols[col].left) <= opts.leftTolerance) {
        cands.push({ ...pos, line, num: m.num, rest: m.rest });
        continue;
      }
      if (MARKER_RE.test(line.text) || isHeading(line, bodySize)) {
        boundaries.push({ ...pos, kind: 'marker', line });
        continue;
      }
      const sm = line.text.match(SHARED_RE);
      if (sm && +sm[2] > +sm[1]) materialLines.push({ ...pos, line, a: +sm[1], b: +sm[2] });
    }
  }
  for (const c of cands) c.y = liftTop(c.line, layouts.find((x) => x.info.page === c.page)!, c.col, bodySize, inkBounds);
  cands.sort(cmpPos);

  // 2) 找出所有递增的编号序列：每次用动态规划取出最可信的一条（连续 +1 得分最高，粗体加分），
  //    从候选里拿掉，再找下一条。这样"说明 1–3""注意 1–6""Part A 1–6""Part B 1–3"会分成不同组。
  const chains: Cand[][] = [];
  let remaining = cands;
  while (remaining.length) {
    const ch = bestChain(remaining);
    if (ch.length < 2 && chains.length) break;
    chains.push(ch);
    const used = new Set(ch);
    remaining = remaining.filter((c) => !used.has(c));
  }
  chains.sort((p, q) => cmpPos(p[0], q[0]));

  // OCR 偶尔认错题号（如把 "9." 认成 "8 The…"）。两题之间缺了 k 个号时，如果正好有 k 行
  // 对齐在题号那一列、以数字开头，就按顺序补上。
  const allLines: (Pos & { line: Line })[] = [];
  for (const lay of layouts) for (const [line, col] of lay.lineCol) allLines.push({ page: lay.info.page, col, y: line.y, line });
  allLines.sort(cmpPos);
  const candLines = new Set(cands.map((c) => c.line));
  for (const ch of chains) {
    for (let i = ch.length - 1; i > 0; i--) {
      const a = ch[i - 1], b = ch[i];
      const k = b.num - a.num;
      if (k < 2 || k > 4) continue;
      const fill = allLines.filter(
        (l) =>
          cmpPos(l, a) > 0 && cmpPos(l, b) < 0 && !candLines.has(l.line) &&
          (Math.abs(l.line.x - a.line.x) <= 6 || Math.abs(l.line.x - b.line.x) <= 6) &&
          /^\d{1,3}[.,]?\s/.test(l.line.text) && !SUB_RE.test(l.line.text),
      );
      if (fill.length !== k - 1) continue;
      const inserted = fill.map((l, j) => {
        const lay = layouts.find((x) => x.info.page === l.page)!;
        return { ...l, y: liftTop(l.line, lay, l.col, bodySize, inkBounds), num: a.num + j + 1, rest: l.line.text.replace(/^\S+\s*/, '') };
      });
      ch.splice(i, 0, ...inserted);
      warnings.push(tr(`第 ${inserted.map((c) => c.num).join('、')} 题的题号没认清，是按顺序推断的，请核对。`, `The number of question ${inserted.map((c) => c.num).join(', ')} wasn't clear and was guessed from the order. Please check.`));
    }
  }

  for (const ch of chains) {
    for (let i = 1; i < ch.length; i++) {
      if (ch[i].num !== ch[i - 1].num + 1)
        warnings.push(tr(`第 ${ch[i - 1].num} 题之后直接跳到第 ${ch[i].num} 题（第 ${ch[i].page} 页），可能漏识别了，请检查。`, `Question ${ch[i - 1].num} is followed directly by question ${ch[i].num} (page ${ch[i].page}). Some questions may have been missed — please check.`));
    }
  }
  const chain = chains.flat();
  if (remaining.length > Math.max(2, chain.length * 0.3))
    warnings.push(tr(`有 ${remaining.length} 行像题号但被忽略了（可能是正文中的列表）。`, `${remaining.length} line(s) looked like question numbers but were ignored (probably a list in the text).`));

  for (const c of chain) boundaries.push({ ...c, kind: 'question', line: c.line });
  const chainLines = new Set(chain.map((c) => c.line));
  for (const m of materialLines) if (!chainLines.has(m.line)) boundaries.push({ ...m, kind: 'material', line: m.line });
  boundaries.sort(cmpPos);

  // 3) 由起止位置算出各段区域
  const layoutByPage = new Map(layouts.map((l) => [l.info.page, l]));
  const lastPage = Math.max(0, ...pages.map((p) => p.page));

  const nextBoundaryAfter = (pos: Pos): Pos | null => {
    for (const b of boundaries) if (cmpPos(b, pos) > 0) return b;
    return null;
  };

  // 没有后续边界时，结束于起始页最后一栏底部
  const endOfPage = (page: number): Pos => {
    const lay = layoutByPage.get(page)!;
    return { page, col: lay.cols.length - 1, y: lay.contentBottom };
  };

  /** 矩形 → 贴合内容的区域；没有内容时返回 null */
  const tighten = (lay: PageLayout, c: number, rect: Rect): Region | null => {
    if (inkBounds) {
      const tight = inkBounds(lay.info.page, rect);
      return tight ? { page: lay.info.page, ...padClamp(tight, rect, 4) } : null;
    }
    // 没有像素信息时，只保留含有文字的段
    for (const [l, lc] of lay.lineCol)
      if (lc === c && l.y >= rect.y && l.y2 <= rect.y + rect.h + 2 && l.x2 > rect.x && l.x < rect.x + rect.w) return { page: lay.info.page, ...rect };
    return null;
  };

  const regionsBetween = (start: Pos, end: Pos): Region[] => {
    const out: Region[] = [];
    for (let p = start.page; p <= Math.min(end.page, lastPage); p++) {
      const lay = layoutByPage.get(p);
      if (!lay) continue;
      for (let c = 0; c < lay.cols.length; c++) {
        const here = { page: p, col: c };
        if (cmpPos({ ...here, y: Infinity }, start) < 0) continue;
        if (cmpPos({ ...here, y: -Infinity }, end) > 0) continue;
        const y1 = p === start.page && c === start.col ? start.y - 3 : lay.contentTop;
        const y2 = p === end.page && c === end.col ? end.y - 2 : lay.contentBottom;
        if (y2 - y1 < 4) continue;
        const col = lay.cols[c];
        const single = lay.cols.length === 1;
        const x1 = Math.max(0, col.x1 - (single ? 10 : 4));
        const x2 = Math.min(lay.info.width, col.x2 + (single ? 10 : 4));
        let rect: Rect = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
        const owned: Rect[] = [];
        for (const f of lay.info.figures ?? []) {
          const fcx = f.x + f.w / 2;
          // 图归哪一栏：按栏与栏之间的中线划分（单栏时整页宽度都算）
          const lo = c === 0 ? 0 : (lay.cols[c - 1].x2 + col.x1) / 2;
          const hi = c === lay.cols.length - 1 ? lay.info.width : (col.x2 + lay.cols[c + 1].x1) / 2;
          if (fcx < lo || fcx > hi) continue;
          // 图常常比题号那行略高一点开始，所以用"顶边往下一行"的位置判断它从哪一题开始
          const anchor = f.y + bodySize * 0.8;
          if (anchor >= y1 && anchor < y2) owned.push(f);
          else if (anchor < y1 && f.y + f.h > y1 + 4) {
            // 上一题的图伸到了这一题旁边：把这一题的框收窄，避开图
            const cx = rect.x + rect.w / 2;
            if (fcx > cx) rect = { ...rect, w: Math.max(10, f.x - 4 - rect.x) };
            else rect = { ...rect, x: f.x + f.w + 4, w: Math.max(10, rect.x + rect.w - f.x - f.w - 4) };
          }
        }
        let r = tighten(lay, c, rect);
        // 从这一题开始的图整张归这一题，哪怕伸到了下一题旁边
        for (const f of owned) r = union(r ?? { page: p, ...f }, { x: f.x - 3, y: f.y - 3, w: f.w + 6, h: f.h + 6 });
        // 续段只有一点点高时，多半是下一题伸上来的分子之类，丢掉
        const isContinuation = !(p === start.page && c === start.col);
        if (r && !(isContinuation && r.h < bodySize * 1.5)) out.push(r);
      }
    }
    return out;
  };

  const endFor = (start: Pos) => nextBoundaryAfter(start) ?? endOfPage(start.page);

  // 4) 共享材料
  const materials: DetectResult['materials'] = [];
  const materialRanges: { a: number; b: number; index: number }[] = [];
  for (const b of boundaries) {
    if (b.kind !== 'material') continue;
    const m = materialLines.find((x) => x.line === b.line)!;
    const regions = regionsBetween(b, endFor(b));
    if (!regions.length) continue;
    materialRanges.push({ a: m.a, b: m.b, index: materials.length });
    materials.push({ label: tr(`第 ${m.a}–${m.b} 题共用`, `Shared by ${m.a}–${m.b}`), regions });
  }

  // 5) 每组的信息：所属 Part、像不像题目
  const textBetween = (a: Pos, b: Pos) =>
    allLines.filter((l) => cmpPos(l, a) >= 0 && cmpPos(l, b) < 0).map((l) => l.line.text).join(' ');

  const groups: NumberGroup[] = chains.map((ch) => {
    let section: string | null = null;
    for (const l of allLines) {
      if (cmpPos(l, ch[0]) >= 0) break;
      const m = l.line.text.match(SECTION_RE);
      if (m) section = m[1].toUpperCase();
    }
  const like =
      ch.filter((c) => {
        const t = `${c.rest} ${textBetween(c, endFor(c))}`;
        return QUESTION_RE.test(c.rest) || (QUESTION_RE.test(t) && !INSTRUCTION_RE.test(t));
      }).length / ch.length;
    return {
      first: ch[0].num,
      last: ch[ch.length - 1].num,
      page: ch[0].page,
      section,
      snippet: ch[0].rest.slice(0, 60),
      questionLike: like,
      selected: false,
    };
  });
  // 默认选中"像题目"的组；都不像时选最像的那组
  for (const g of groups) g.selected = g.questionLike >= 0.5;
  if (groups.length && !groups.some((g) => g.selected)) {
    let best = groups[0];
    for (const g of groups) if (g.questionLike > best.questionLike) best = g;
    best.selected = true;
  }

  // 6) 逐题（必要时拆小问）
  const questions: DetectedQuestion[] = [];
  for (const [group, ch] of chains.entries()) for (const q of ch) {
    const qEnd = endFor(q);
    const matIdx = materialRanges.filter((r) => q.num >= r.a && q.num <= r.b).map((r) => r.index);

    // 范围里只点名了部分小问（如 "4ef"）
    const pickedSubs = !opts.range.all && !opts.range.whole.has(q.num) ? opts.range.subs.get(q.num) : undefined;
    const subs = opts.splitSubs ? findSubs(q, qEnd, layouts, bodySize, inkBounds) : [];
    if (opts.splitSubs && pickedSubs && subs.length < 2)
      warnings.push(tr(`第 ${q.num} 题的小问没认出来，整道题放在一起（标为 ${q.num}${[...pickedSubs].sort().join('')}）。`, `The sub-parts of question ${q.num} weren't recognised, so the whole question was kept together (labelled ${q.num}${[...pickedSubs].sort().join('')}).`));
    if (subs.length >= 2) {
      const grid = isGrid(subs);
      const firstRow: Pos = grid ? { ...subs[0], y: Math.min(...subs.map((x) => x.y)) } : subs[0];
      let stemIndex: number | null = null;
      if (cmpPos(firstRow, q) > 0) {
        const stem = regionsBetween(q, firstRow);
        if (stem.length) {
          stemIndex = materials.length;
          materials.push({ label: tr(`第 ${q.num} 题题干`, `Question ${q.num} stem`), regions: stem, stemOf: { group, num: q.num } });
        }
      }
      subs.forEach((s, i) => {
        if (!inRange(opts.range, q.num, s.letter)) return;
        let regions: Region[];
        if (grid) {
          // 小问排成几列（a b c 在左、d e f 在右）：每个小问取自己那一格
          const lay = layoutByPage.get(s.page)!;
          const col = lay.cols[s.col];
          const right = subs.filter((t) => t.x > s.x + 20).map((t) => t.x);
          const below = subs.filter((t) => Math.abs(t.x - s.x) <= 20 && t.y > s.y + 2).map((t) => t.y);
          const x1 = s.x - 4;
          const x2 = right.length ? Math.min(...right) - 4 : Math.min(lay.info.width, col.x2 + 6);
          const y1 = s.y - 3;
          const y2 = below.length ? Math.min(...below) - 2 : qEnd.page === s.page && qEnd.col === s.col ? qEnd.y - 2 : lay.contentBottom;
          const r = tighten(lay, s.col, { x: x1, y: y1, w: x2 - x1, h: y2 - y1 });
          regions = r ? [r] : [];
        } else {
          const start = i === 0 && stemIndex === null ? q : s;
          const end = i + 1 < subs.length ? subs[i + 1] : qEnd;
          regions = regionsBetween(start, end);
        }
        questions.push({
          label: `${q.num}${s.letter}`,
          num: q.num,
          sub: s.letter,
          group,
          regions,
          materialIndices: stemIndex === null ? matIdx : [...matIdx, stemIndex],
        });
      });
    } else {
      if (!inRange(opts.range, q.num)) continue;
      // 只做部分小问、又没拆开时，题号写成 "4ef"，提醒自己做哪几小问
      const label = pickedSubs ? `${q.num}${[...pickedSubs].sort().join('')}` : String(q.num);
      questions.push({ label, num: q.num, group, regions: regionsBetween(q, qEnd), materialIndices: matIdx });
    }
  }

  // 只保留被选中题目用到的材料，并重排下标
  const used = [...new Set(questions.flatMap((q) => q.materialIndices))].sort((a, b) => a - b);
  const remap = new Map(used.map((old, i) => [old, i]));
  for (const q of questions) q.materialIndices = q.materialIndices.map((i) => remap.get(i)!);

  if (groups.length > 1)
    warnings.push(tr(`找到 ${groups.length} 组编号，已自动选了像题目的 ${groups.filter((g) => g.selected).length} 组。不对的话在右边「编号组」里勾选。`, `Found ${groups.length} numbered groups and selected the ${groups.filter((g) => g.selected).length} that look like questions. If that's wrong, change them under "Number groups" on the right.`));
  if (chain.length === 0) warnings.push(tr('没有识别到题号。可以换一个"题号格式预设"，或在切题页手动画框。', 'No question numbers were found. Try another "Question number style", or draw the boxes yourself.'));

  return { questions, groups, materials: used.map((i) => materials[i]), warnings };
}

type Cand = Pos & { line: Line; num: number; rest: string };

/**
 * 标题：字号明显偏大，而且看起来像标题（大写开头、基本是字母、没有数学符号）。
 * 扫描件里带分数的行会被 OCR 认得很高（如 "b)"、"CE"），不能算标题。
 */
function isHeading(line: Line, bodySize: number) {
  const t = line.text;
  const letters = (t.match(/[A-Za-z]/g) ?? []).length;
  const titleLike = /^[A-Z0-9]/.test(t) && letters >= 3 && letters / t.replace(/\s/g, '').length >= 0.6 && !/[=<>()|{}[\]≥≤+]/.test(t);
  if (!titleLike) return false;
  if (line.size >= bodySize * 1.25) return true;
  return line.size >= bodySize * 1.1 && t.length <= 25 && /^[A-Z][A-Za-z]*(?: [A-Za-z]+){0,2}$/.test(t);
}

/**
 * 同一行里有叠起来的分数时，分子在题号上方一点。把起点上移到分子顶部，免得裁掉。
 * 分子可能被读成单独的短行；扫描件里 OCR 常常读不出分子，就看像素：
 * 行首缩进处没有墨迹（不是上一行正文），而右边有墨迹，就是分子。
 */
function liftTop(line: Line, lay: PageLayout, col: number, bodySize: number, inkBounds?: InkBoundsFn): number {
  let y = line.y;
  for (const [l, c] of lay.lineCol) {
    if (c !== col || l === line) continue;
    const gap = line.y - l.y;
    if (gap > 0 && gap < bodySize * 0.9 && l.x > line.x + 25 && l.x2 - l.x < 80) y = Math.min(y, l.y);
  }
  if (inkBounds) {
    const h = bodySize * 0.9;
    const right = lay.cols[col].x2;
    const indent = inkBounds(lay.info.page, { x: line.x + 10, y: y - h, w: 30, h: h - 1 });
    const above = inkBounds(lay.info.page, { x: line.x + 40, y: y - h, w: Math.max(1, right - line.x - 40), h: h - 1 });
    if (!indent && above && above.y + above.h >= y - h * 0.6) y = Math.min(y, above.y);
  }
  return y;
}

/**
 * 页眉页脚：从页面最上（最下）往里数、连续的几行，位于上下 20% 内、不长，并且
 * - 在别的页同一位置出现过（数字忽略，如 "Chapter 5 295" 与 "Chapter 5 297"），或
 * - 以页码开头或结尾（如 "296 5.5 Solving Rational Inequalities"）。
 */
function findHeadersFooters(pages: PageInfo[]): Set<Line> {
  const out = new Set<Line>();
  const norm = (t: string) => t.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
  const isMargin = (l: Line, p: PageInfo) => {
    if (l.text.length > 60 || /^\d{1,3}[.)](\s|$)/.test(l.text)) return false; // 题号行不是页眉
    const repeated = pages.some(
      (o) => o !== p && o.lines.some((m) => Math.abs(m.y - l.y) < 12 && norm(m.text) === norm(l.text)),
    );
    // 页码在页面外侧（图里的刻度数字不算）
    const pageNumber = /^\d{1,4}\s|\s\d{1,4}$|^\d{1,4}$/.test(l.text) && (l.x < p.width * 0.2 || l.x2 > p.width * 0.82);
    return repeated || pageNumber;
  };
  for (const p of pages) {
    // 同一高度的几行（如 "NEL" 和 "Chapter 5 297"）算作一排
    const rows: Line[][] = [];
    for (const l of [...p.lines].sort((a, b) => a.y - b.y)) {
      const last = rows[rows.length - 1];
      if (last && Math.abs(last[0].y - l.y) < l.size * 0.6) last.push(l);
      else rows.push([l]);
    }
    const scan = (list: Line[][], inBand: (l: Line) => boolean) => {
      for (const row of list) {
        const plain = (l: Line) => inBand(l) && l.text.length <= 60 && !SUB_RE.test(l.text) && !/^\d{1,3}[.)]\s/.test(l.text);
        if (!row.every(plain) || !row.some((l) => isMargin(l, p))) break;
        row.forEach((l) => out.add(l));
      }
    };
    scan(rows, (l) => l.y2 < p.height * 0.2);
    scan([...rows].reverse(), (l) => l.y > p.height * 0.8);
  }
  return out;
}

function bestChain(cands: Cand[]): Cand[] {
  const n = cands.length;
  const score = new Array<number>(n).fill(0);
  const prev = new Array<number>(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const bonus = cands[i].line.bold ? 0.2 : 0;
    score[i] = 1 + bonus;
    for (let j = 0; j < i; j++) {
      const d = cands[i].num - cands[j].num;
      if (d <= 0) continue;
      const w = d === 1 ? 1 : d <= 5 ? 0.4 : 0.1;
      // >=：同分时选位置最近的前一项，避免把两组编号交叉连在一起
      if (score[j] + w + bonus >= score[i]) {
        score[i] = score[j] + w + bonus;
        prev[i] = j;
      }
    }
  }
  let best = -1;
  for (let i = 0; i < n; i++) if (best < 0 || score[i] > score[best]) best = i;
  const chain: Cand[] = [];
  for (let i = best; i >= 0; i = prev[i]) chain.unshift(cands[i]);
  return chain;
}

type Sub = Pos & { letter: string; x: number };

/** 在一道题的范围内找 (a)(b)(c)… 小问的起始位置，按字母顺序返回。小问可能排成多列，所以不要求阅读顺序。 */
function findSubs(q: Pos & { line: Line; rest: string }, end: Pos, layouts: PageLayout[], bodySize: number, inkBounds?: InkBoundsFn): Sub[] {
  const found = new Map<string, Sub>();
  const inline = q.rest.match(SUB_RE);
  if (inline && inline[1] === 'a') found.set('a', { page: q.page, col: q.col, y: q.y, letter: 'a', x: q.line.x + 15 });
  const lines: (Pos & { line: Line })[] = [];
  for (const lay of layouts) {
    for (const [line, col] of lay.lineCol) {
      const pos = { page: lay.info.page, col, y: line.y };
      if (cmpPos(pos, q) > 0 && cmpPos(pos, end) < 0) lines.push({ ...pos, line });
    }
  }
  lines.sort(cmpPos);
  for (const l of lines) {
    const m = l.line.text.match(SUB_RE);
    if (m && !found.has(m[1])) {
      const lay = layouts.find((x) => x.info.page === l.page)!;
      found.set(m[1], { page: l.page, col: l.col, y: liftTop(l.line, lay, l.col, bodySize, inkBounds), letter: m[1], x: l.line.x });
    }
  }
  const subs: Sub[] = [];
  for (let c = 'a'; found.has(c); c = String.fromCharCode(c.charCodeAt(0) + 1)) subs.push(found.get(c)!);
  return subs;
}

/** 小问是否排成网格：都在同一页同一栏，且至少有两个在同一行 */
function isGrid(subs: Sub[]): boolean {
  if (subs.some((s) => s.page !== subs[0].page || s.col !== subs[0].col)) return false;
  return subs.some((a, i) => subs.some((b, j) => i !== j && Math.abs(a.y - b.y) < 6 && Math.abs(a.x - b.x) > 20));
}

function union(a: Region, b: Rect): Region {
  const x1 = Math.min(a.x, b.x), y1 = Math.min(a.y, b.y);
  const x2 = Math.max(a.x + a.w, b.x + b.w), y2 = Math.max(a.y + a.h, b.y + b.h);
  return { page: a.page, x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

function padClamp(r: Rect, bound: Rect, pad: number): Rect {
  const x1 = Math.max(bound.x, r.x - pad);
  const y1 = Math.max(bound.y, r.y - pad);
  const x2 = Math.min(bound.x + bound.w, r.x + r.w + pad);
  const y2 = Math.min(bound.y + bound.h, r.y + r.h + pad);
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/**
 * 把几段分别识别的结果合成一份（如"第 4 页的 1、2、5、7 题"+"第 12–14 页的 3、6、9 题"）。
 * 编号组、材料的下标依次顺延，题目按段的先后排列。
 */
export function mergeResults(results: DetectResult[]): DetectResult {
  if (results.length === 1) return results[0];
  const out: DetectResult = { questions: [], groups: [], materials: [], warnings: [] };
  for (const r of results) {
    const g0 = out.groups.length, m0 = out.materials.length;
    out.groups.push(...r.groups);
    out.materials.push(...r.materials.map((m) => (m.stemOf ? { ...m, stemOf: { ...m.stemOf, group: m.stemOf.group + g0 } } : m)));
    out.questions.push(...r.questions.map((q) => ({ ...q, group: q.group + g0, materialIndices: q.materialIndices.map((i) => i + m0) })));
    for (const w of r.warnings) if (!out.warnings.includes(w)) out.warnings.push(w);
  }
  return out;
}
