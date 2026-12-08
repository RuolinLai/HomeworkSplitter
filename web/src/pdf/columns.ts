import type { Line } from './textLines';

export type Column = {
  x1: number; // 栏左边界（文字最左）
  x2: number; // 栏右边界（文字最右）
  left: number; // 用于判断"靠近左边缘"的基准线
};

/** 根据行的 x 分布判断是单栏还是双栏。 */
export function detectColumns(lines: Line[], pageW: number): Column[] {
  if (lines.length === 0) return [{ x1: 0, x2: pageW, left: 0 }];

  // 在页面中部寻找"被最少行横跨"的竖线
  let bestX = -1;
  let bestCross = Infinity;
  for (let x = Math.round(pageW * 0.3); x <= pageW * 0.7; x += 1) {
    let cross = 0;
    for (const l of lines) if (l.x < x - 1 && l.x2 > x + 1) cross++;
    if (cross < bestCross || (cross === bestCross && Math.abs(x - pageW / 2) < Math.abs(bestX - pageW / 2))) {
      bestCross = cross;
      bestX = x;
    }
  }

  const leftLines = lines.filter((l) => l.x2 <= bestX + 1);
  const rightLines = lines.filter((l) => l.x >= bestX - 1);
  const twoCols =
    bestCross <= lines.length * 0.1 &&
    leftLines.length >= Math.max(5, lines.length * 0.15) &&
    rightLines.length >= Math.max(5, lines.length * 0.15);

  if (!twoCols) return [makeColumn(lines)];
  return [makeColumn(leftLines), makeColumn(rightLines)];
}

function makeColumn(lines: Line[]): Column {
  const xs = lines.map((l) => l.x).sort((a, b) => a - b);
  return {
    x1: xs[0],
    x2: Math.max(...lines.map((l) => l.x2)),
    left: xs[Math.floor(xs.length * 0.05)],
  };
}

/** 某一行属于第几栏（按中心点就近归属）。 */
export function columnOf(line: Line, cols: Column[]): number {
  if (cols.length === 1) return 0;
  const cx = (line.x + line.x2) / 2;
  const split = (cols[0].x2 + cols[1].x1) / 2;
  if (line.x2 <= split + 1) return 0;
  if (line.x >= split - 1) return 1;
  return cx < split ? 0 : 1;
}
