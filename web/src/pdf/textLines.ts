// 文字片段 → 行
export type TextItem = {
  str: string;
  x: number; // 左边界
  y: number; // 上边界
  w: number;
  h: number; // 字号
  bold: boolean;
};

export type Line = {
  page: number;
  text: string;
  x: number;
  y: number;
  x2: number;
  y2: number;
  size: number; // 行内最大字号
  bold: boolean; // 行首片段是否粗体
};

export function buildLines(items: TextItem[], page: number): Line[] {
  const clean = items.filter((it) => it.str.trim() !== '' && it.h > 0);
  clean.sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2) || a.x - b.x);

  // 1) 按竖直中心聚成"行带"
  const rows: { cy: number; h: number; items: TextItem[] }[] = [];
  for (const it of clean) {
    const cy = it.y + it.h / 2;
    const row = rows.find((r) => Math.abs(r.cy - cy) < Math.min(r.h, it.h) * 0.5);
    if (row) {
      row.items.push(it);
      row.h = Math.max(row.h, it.h);
    } else {
      rows.push({ cy, h: it.h, items: [it] });
    }
  }

  // 2) 行带内按 x 排序，遇到大空隙（如双栏之间）就拆成多行
  const lines: Line[] = [];
  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
    let cur: TextItem[] = [];
    const flush = () => {
      if (cur.length) lines.push(makeLine(cur, page));
      cur = [];
    };
    for (const it of row.items) {
      const prev = cur[cur.length - 1];
      if (prev && it.x - (prev.x + prev.w) > Math.max(1.5 * Math.max(prev.h, it.h), 12)) flush();
      cur.push(it);
    }
    flush();
  }
  lines.sort((a, b) => a.y - b.y || a.x - b.x);
  return lines;
}

function makeLine(items: TextItem[], page: number): Line {
  let text = '';
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (i > 0) {
      const prev = items[i - 1];
      const gap = it.x - (prev.x + prev.w);
      if (gap > it.h * 0.15 && !text.endsWith(' ') && !it.str.startsWith(' ')) text += ' ';
    }
    text += it.str;
  }
  return {
    page,
    text: text.replace(/\s+/g, ' ').trim(),
    x: Math.min(...items.map((i) => i.x)),
    y: Math.min(...items.map((i) => i.y)),
    x2: Math.max(...items.map((i) => i.x + i.w)),
    y2: Math.max(...items.map((i) => i.y + i.h)),
    size: Math.max(...items.map((i) => i.h)),
    bold: items[0].bold,
  };
}
