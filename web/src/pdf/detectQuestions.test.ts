import { describe, expect, it } from 'vitest';
import { parseRange } from '../utils/range';
import { detectQuestions, mergeResults, type DetectOptions, type PageInfo } from './detectQuestions';
import { buildLines, type TextItem } from './textLines';

const W = 612, H = 792;

function item(str: string, x: number, y: number, opts: Partial<TextItem> = {}): TextItem {
  return { str, x, y, w: str.length * 5, h: 10, bold: false, ...opts };
}

function page(page: number, items: TextItem[]): PageInfo {
  return { page, width: W, height: H, lines: buildLines(items, page) };
}

const opts = (o: Partial<DetectOptions> = {}): DetectOptions => ({
  preset: 'auto',
  splitSubs: false,
  range: parseRange('all'),
  leftTolerance: 20,
  ...o,
});

// 单栏页：正文和题号左对齐在 x=72
function singleColumnPage(): PageInfo {
  return page(1, [
    item('Exercises 2.1', 72, 60, { h: 16 }),
    item('1.', 72, 100, { bold: true }), item('Solve for x: 3x + 2 = 11.', 90, 100),
    item('2.', 72, 140, { bold: true }), item('Simplify 4(x - 2) + 3x.', 90, 140),
    item('The value 3. is a decimal, not a question.', 120, 160),
    item('3.', 72, 200, { bold: true }), item('Use the graph below.', 90, 200),
    item('4.', 72, 400, { bold: true }), item('Factor completely.', 90, 400),
    item('(a) x^2 - 9', 90, 420),
    item('(b) x^2 + 5x + 6', 90, 440),
    item('5.', 72, 500, { bold: true }), item('Expand (x + 1)^2.', 90, 500),
    item('Example 3', 72, 560, { bold: true }),
    item('24', 300, 770),
  ]);
}

describe('buildLines', () => {
  it('merges items on the same row and splits wide gaps', () => {
    const lines = buildLines([item('1.', 72, 100), item('Solve', 90, 101), item('Right column', 330, 100)], 1);
    expect(lines.map((l) => l.text)).toEqual(['1. Solve', 'Right column']);
  });
});

describe('detectQuestions', () => {
  it('finds numbered questions in order and ignores decimals / examples', () => {
    const r = detectQuestions([singleColumnPage()], opts());
    expect(r.questions.map((q) => q.label)).toEqual(['1', '2', '3', '4', '5']);
    expect(r.warnings).toEqual([]);
  });

  it('question regions run from its top to the next question top', () => {
    const r = detectQuestions([singleColumnPage()], opts());
    const q1 = r.questions[0].regions[0];
    const q2 = r.questions[1].regions[0];
    expect(q1.y).toBeLessThan(100);
    expect(q1.y + q1.h).toBeLessThanOrEqual(140);
    expect(q2.y).toBeGreaterThan(q1.y);
    // 第 5 题在 Example 3 之前结束
    const q5 = r.questions[4].regions[0];
    expect(q5.y + q5.h).toBeLessThanOrEqual(560);
  });

  it('filters by range', () => {
    const r = detectQuestions([singleColumnPage()], opts({ range: parseRange('2-3,5') }));
    expect(r.questions.map((q) => q.label)).toEqual(['2', '3', '5']);
  });

  it('splits sub-questions and attaches the stem', () => {
    const r = detectQuestions([singleColumnPage()], opts({ splitSubs: true, range: parseRange('4') }));
    expect(r.questions.map((q) => q.label)).toEqual(['4a', '4b']);
    expect(r.materials.map((m) => m.label)).toEqual(['第 4 题题干']);
    expect(r.questions[0].materialIndices).toEqual([0]);
  });

  it('warns on skipped numbers', () => {
    const p = page(1, [
      item('1.', 72, 100), item('A', 90, 100),
      item('2.', 72, 200), item('B', 90, 200),
      item('4.', 72, 300), item('C', 90, 300),
    ]);
    const r = detectQuestions([p], opts());
    expect(r.questions.map((q) => q.label)).toEqual(['1', '2', '4']);
    expect(r.warnings.length).toBe(1);
  });

  it('handles two columns and questions crossing pages', () => {
    const body = (x: number, from: number, count: number, y0: number) =>
      Array.from({ length: count }, (_, i) => item('text text text text text text text text', x, y0 + i * 14));
    const p1 = page(1, [
      item('1.', 50, 100), ...body(62, 0, 10, 100),
      item('2.', 50, 300), ...body(62, 0, 10, 300),
      item('3.', 320, 100), ...body(332, 0, 40, 114),
    ]);
    const p2 = page(2, [
      ...body(62, 0, 5, 60),
      item('4.', 50, 200), ...body(62, 0, 5, 200),
      ...body(332, 0, 10, 60),
    ]);
    const r = detectQuestions([p1, p2], opts());
    expect(r.questions.map((q) => q.label)).toEqual(['1', '2', '3', '4']);
    // 第 2 题在左栏底部结束，不跨到右栏
    expect(r.questions[1].regions).toHaveLength(1);
    // 第 3 题从第 1 页右栏延续到第 2 页左栏
    expect(r.questions[2].regions.map((g) => g.page)).toEqual([1, 2]);
    expect(r.questions[2].regions[0].x).toBeGreaterThan(300);
    expect(r.questions[2].regions[1].x).toBeLessThan(100);
  });

  it('attaches shared material by "questions 5-8" phrase', () => {
    const p = page(1, [
      item('4.', 72, 100), item('Before.', 90, 100),
      item('Use the graph below for questions 5-6.', 72, 150),
      item('5.', 72, 300), item('Read the slope.', 90, 300),
      item('6.', 72, 340), item('Read the intercept.', 90, 340),
      item('7.', 72, 380), item('Unrelated.', 90, 380),
    ]);
    const r = detectQuestions([p], opts());
    expect(r.questions.map((q) => q.label)).toEqual(['4', '5', '6', '7']);
    expect(r.materials).toHaveLength(1);
    expect(r.questions.map((q) => q.materialIndices.length)).toEqual([0, 1, 1, 0]);
    // 第 4 题在材料文字之前结束
    const q4 = r.questions[0].regions[0];
    expect(q4.y + q4.h).toBeLessThanOrEqual(150);
  });

  it('uses ink bounds to tighten regions', () => {
    const r = detectQuestions([singleColumnPage()], opts({ range: parseRange('1') }), (_p, rect) => ({
      x: rect.x + 5, y: rect.y + 5, w: 100, h: 20,
    }));
    expect(r.questions[0].regions[0].w).toBeLessThanOrEqual(108);
  });
});

describe('multiple numbering groups (contest paper layout)', () => {
  // 第 1 页：封面说明 1–2；第 2 页：NOTE 1–3，然后 PART A 的真题 1–3；第 3 页：PART B 的真题 1–2
  const pages = () => [
    page(1, [
      item('PART A', 72, 300, { bold: true }),
      item('1.', 72, 320), item('This part consists of six questions, each worth 5 marks.', 90, 320),
      item('2.', 72, 340), item('Enter the answer in the appropriate box in the answer booklet.', 90, 340),
    ]),
    page(2, [
      item('NOTE:', 72, 80),
      item('1.', 72, 100), item('Please read the instructions on the front cover of this booklet.', 90, 100),
      item('2.', 72, 120), item('Write solutions in the answer booklet provided.', 90, 120),
      item('3.', 72, 140), item('Diagrams are not drawn to scale.', 90, 140),
      item('PART A', 250, 200, { h: 14 }),
      item('1.', 80, 240), item('What is the value of k?', 98, 240),
      item('2.', 80, 300), item('How many cookies does he have after Friday?', 98, 300),
      item('3.', 80, 360), item('A die is rolled twice. What is the probability of a 6?', 98, 360),
    ]),
    page(3, [
      item('PART B', 250, 60, { h: 14 }),
      item('1.', 80, 100), item('(a) Determine the value of p.', 98, 100),
      item('(b) Find the vertex of the parabola.', 98, 130),
      item('2.', 80, 300), item('Prove that the sequence is geometric.', 98, 300),
      item('A geometric sequence is one where... for example, 2, 4, 8.', 98, 330),
      item('example, 2, 5, 8 are terms of an arithmetic sequence.', 98, 350),
    ]),
  ];

  it('separates groups and auto-selects only the real questions', () => {
    const r = detectQuestions(pages(), opts({ leftTolerance: 24 }));
    expect(r.groups.map((g) => [g.page, g.first, g.last, g.selected])).toEqual([
      [1, 1, 2, false],
      [2, 1, 3, false],
      [2, 1, 3, true],
      [3, 1, 2, true],
    ]);
    expect(r.groups.map((g) => g.section)).toEqual(['A', 'A', 'A', 'B']);
  });

  it('does not treat lowercase "example," in text as a section boundary', () => {
    const r = detectQuestions(pages(), opts({ leftTolerance: 24 }));
    const last = r.questions.find((q) => q.group === 3 && q.num === 2)!;
    const g = last.regions[0];
    expect(g.y + g.h).toBeGreaterThan(355);
  });
});

describe('sub-questions laid out in a grid', () => {
  // 4. 题干，下面 a) d) / b) e) / c) f) 两列排
  const p = () =>
    page(1, [
      item('4.', 72, 100), item('Use algebra to find the solution set for each inequality.', 90, 100),
      item('a)', 90, 130), item('1/(x+5) > 2', 110, 130), item('d)', 330, 130), item('7/(x-3) >= 2', 350, 130),
      item('b)', 90, 170), item('1/(2x+10) < 1', 110, 170), item('e)', 330, 170), item('-6/(x+1) > 1/x', 350, 170),
      item('c)', 90, 210), item('3/(x-2) < 4/x', 110, 210), item('f)', 330, 210), item('-5/(x-4) < 3', 350, 210),
      item('5.', 72, 260), item('Next question.', 90, 260),
    ]);

  it('gives each sub-question its own cell', () => {
    const r = detectQuestions([p()], opts({ splitSubs: true, range: parseRange('4') }));
    expect(r.questions.map((q) => q.label)).toEqual(['4a', '4b', '4c', '4d', '4e', '4f']);
    const cell = (l: string) => r.questions.find((q) => q.label === l)!.regions[0];
    expect(cell('4a').x + cell('4a').w).toBeLessThanOrEqual(330);
    expect(cell('4d').x).toBeGreaterThanOrEqual(320);
    expect(cell('4a').y + cell('4a').h).toBeLessThanOrEqual(170);
    expect(cell('4f').y + cell('4f').h).toBeLessThanOrEqual(260);
    expect(r.materials.map((m) => m.label)).toEqual(['第 4 题题干']);
  });

  it('range "4ef" picks only those sub-questions when splitting', () => {
    const r = detectQuestions([p()], opts({ splitSubs: true, range: parseRange('4ef, 5') }));
    expect(r.questions.map((q) => q.label)).toEqual(['4e', '4f', '5']);
  });

  it('range "4ef" without splitting keeps the whole question, labelled 4ef', () => {
    const r = detectQuestions([p()], opts({ splitSubs: false, range: parseRange('4ef, 5') }));
    expect(r.questions.map((q) => q.label)).toEqual(['4ef', '5']);
  });

  it('skips answer pages entirely', () => {
    const ans = page(2, [
      item('6.', 72, 100), item('What is x? x = 3', 90, 100),
      item('7.', 72, 130), item('Find y: y = 4', 90, 130),
      item('Answers 649', 400, 700),
    ]);
    const r = detectQuestions([p(), ans], opts());
    expect(r.questions.map((q) => q.label)).toEqual(['4', '5']);
    expect(r.questions.every((q) => q.regions.every((g) => g.page === 1))).toBe(true);
  });
});

describe('scanned textbook quirks', () => {
  it('ignores repeated headers and page-number footers', () => {
    const mk = (n: number, num: number) =>
      page(n, [
        item('5.5', 520, 60), item('Chapter 5', 450, 740), item(String(290 + n), 520, 740),
        item(`${num}.`, 100, 100), item('Solve the inequality.', 118, 100),
        item(`${num + 1}.`, 100, 400), item('Graph the function.', 118, 400),
      ]);
    const r = detectQuestions([mk(1, 1), mk(2, 3)], opts());
    expect(r.questions.map((q) => q.label)).toEqual(['1', '2', '3', '4']);
    // 第 2 题延续到第 2 页时，不会把页眉 "5.5" 包进去
    for (const q of r.questions) for (const g of q.regions) expect(g.y).toBeGreaterThan(65);
    // 也不会把页脚包进去
    for (const q of r.questions) for (const g of q.regions) expect(g.y + g.h).toBeLessThan(740);
  });

  it('a tall OCR line starting with a question number is still a question, not a heading', () => {
    const p1 = page(1, [
      item('13.', 100, 100), item('Solve |x/(x-4)| >= 1.', 118, 100),
      item('14.', 100, 140, { h: 16 }), item('Solve 1/sin x < 4.', 118, 140, { h: 16 }),
      item('15.', 100, 180), item('Solve cos(x)/x > 0.5.', 118, 180),
    ]);
    expect(detectQuestions([p1], opts()).questions.map((q) => q.label)).toEqual(['13', '14', '15']);
  });

  it('fills in a question number that OCR misread', () => {
    const p1 = page(1, [
      item('8.', 100, 100), item('a) Use an algebraic strategy.', 118, 100),
      item('8', 100, 160), item('The equation f(t) models the bacteria count.', 118, 160),
      item('10.', 96, 240), item('Consider the inequality.', 118, 240),
    ]);
    const r = detectQuestions([p1], opts());
    expect(r.questions.map((q) => q.label)).toEqual(['8', '9', '10']);
  });
});

describe('figures beside questions', () => {
  it('a figure that starts in question 1 goes to question 1, and question 2 avoids it', () => {
    const p1: PageInfo = {
      ...page(1, [
        item('1.', 72, 100), item('Use the graph shown to answer.', 90, 100),
        item('2.', 72, 160), item('Show that the inequality holds.', 90, 160),
        item('c) Write the solution.', 100, 200),
        item('3.', 72, 300), item('Next.', 90, 300),
      ]),
      figures: [{ x: 400, y: 95, w: 150, h: 150 }],
    };
    const r = detectQuestions([p1], opts({ leftTolerance: 24 }));
    const [q1, q2] = r.questions.map((q) => q.regions[0]);
    expect(q1.y + q1.h).toBeGreaterThanOrEqual(245); // 整张图都在第 1 题里
    expect(q1.x + q1.w).toBeGreaterThanOrEqual(550);
    expect(q2.x + q2.w).toBeLessThanOrEqual(400); // 第 2 题不含这张图
  });
});

describe('several parts (different pages, different questions)', () => {
  // 第 4 页和第 12 页各有一套 1–9 题
  const numbered = (p: number) =>
    page(p, Array.from({ length: 9 }, (_, i) => [item(`${i + 1}.`, 72, 100 + i * 60, { bold: true }), item(`Solve equation ${p}-${i + 1}.`, 90, 100 + i * 60)]).flat());

  it('each part only keeps its own questions, in part order', () => {
    const a = detectQuestions([numbered(4)], opts({ range: parseRange('1,2,5,7') }));
    const b = detectQuestions([numbered(12)], opts({ range: parseRange('3,6,9') }));
    const r = mergeResults([a, b]);
    expect(r.questions.map((q) => q.label)).toEqual(['1', '2', '5', '7', '3', '6', '9']);
    expect(r.questions.map((q) => q.regions[0].page)).toEqual([4, 4, 4, 4, 12, 12, 12]);
    expect(r.questions.map((q) => q.group)).toEqual([0, 0, 0, 0, 1, 1, 1]);
    expect(r.groups).toHaveLength(2);
  });
});
