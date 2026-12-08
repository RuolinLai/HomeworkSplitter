// 解析题目范围："all"、"2-8"、"1,3,5-9"、"12a-12d"、"12a-d"、"4ef"（= 4e, 4f）、"#1, 4ef, 6-9"
import { tr } from '../i18n';

export type RangeSpec =
  | { all: true }
  | { all: false; whole: Set<number>; subs: Map<number, Set<string>> };

const MAX_SPAN = 1000;

export function parseRange(input: string): RangeSpec {
  const text = input.trim().toLowerCase().replace(/[–—~]/g, '-').replace(/#/g, '');
  if (text === '' || text === 'all' || text === '全部') return { all: true };

  const whole = new Set<number>();
  const subs = new Map<number, Set<string>>();
  const addSub = (n: number, s: string) => {
    if (!subs.has(n)) subs.set(n, new Set());
    subs.get(n)!.add(s);
  };

  for (const rawPart of text.split(/[,，;\s]+/)) {
    const part = rawPart.trim();
    if (!part) continue;
    let m: RegExpMatchArray | null;
    if ((m = part.match(/^(\d+)$/))) {
      whole.add(+m[1]);
    } else if ((m = part.match(/^(\d+)-(\d+)$/))) {
      const a = +m[1], b = +m[2];
      if (b < a) throw new Error(tr(`范围倒序：${part}`, `Range is backwards: ${part}`));
      if (b - a > MAX_SPAN) throw new Error(tr(`范围太大：${part}`, `Range is too large: ${part}`));
      for (let n = a; n <= b; n++) whole.add(n);
    } else if ((m = part.match(/^(\d+)([a-z]+)$/))) {
      for (const c of m[2]) addSub(+m[1], c);
    } else if ((m = part.match(/^(\d+)([a-z])-(?:(\d+))?([a-z])$/))) {
      const n = +m[1];
      if (m[3] !== undefined && +m[3] !== n) throw new Error(tr(`小问范围必须在同一题内：${part}`, `A sub-part range must stay within one question: ${part}`));
      const a = m[2].charCodeAt(0), b = m[4].charCodeAt(0);
      if (b < a) throw new Error(tr(`范围倒序：${part}`, `Range is backwards: ${part}`));
      for (let c = a; c <= b; c++) addSub(n, String.fromCharCode(c));
    } else {
      throw new Error(tr(`看不懂的写法：${part}`, `Can't understand: ${part}`));
    }
  }
  if (whole.size === 0 && subs.size === 0) return { all: true };
  return { all: false, whole, subs };
}

/** 题号 num（可选小问 sub）是否在范围内。合并模式下传 sub=undefined，只要该题有任何小问被选中即算在内。 */
export function inRange(spec: RangeSpec, num: number, sub?: string): boolean {
  if (spec.all) return true;
  if (spec.whole.has(num)) return true;
  const s = spec.subs.get(num);
  if (!s) return false;
  return sub === undefined ? true : s.has(sub);
}
