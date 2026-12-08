import { describe, expect, it } from 'vitest';
import { inRange, parseRange } from './range';

describe('parseRange', () => {
  it('all', () => {
    expect(parseRange('all').all).toBe(true);
    expect(parseRange('  ').all).toBe(true);
    expect(inRange(parseRange('ALL'), 99)).toBe(true);
  });

  it('simple range', () => {
    const r = parseRange('2-8');
    expect(inRange(r, 1)).toBe(false);
    expect(inRange(r, 2)).toBe(true);
    expect(inRange(r, 8)).toBe(true);
    expect(inRange(r, 9)).toBe(false);
  });

  it('list with ranges', () => {
    const r = parseRange('1, 3,5-9');
    expect([1, 2, 3, 4, 5, 9, 10].map((n) => inRange(r, n))).toEqual([true, false, true, false, true, true, false]);
  });

  it('sub-question ranges', () => {
    const r = parseRange('12a-12c');
    expect(inRange(r, 12, 'a')).toBe(true);
    expect(inRange(r, 12, 'c')).toBe(true);
    expect(inRange(r, 12, 'd')).toBe(false);
    expect(inRange(r, 12)).toBe(true);
    expect(inRange(r, 11)).toBe(false);
    expect(inRange(parseRange('4b-d'), 4, 'c')).toBe(true);
  });

  it('en dash and whole question covers subs', () => {
    const r = parseRange('3–4');
    expect(inRange(r, 4, 'b')).toBe(true);
  });

  it('letter lists like 4ef and textbook style "#1, 4ef, 5cef, 6-9"', () => {
    const r = parseRange('#1, 4ef, 5cef, 6-9');
    expect(inRange(r, 1, 'a')).toBe(true);
    expect([inRange(r, 4, 'd'), inRange(r, 4, 'e'), inRange(r, 4, 'f')]).toEqual([false, true, true]);
    expect(['a', 'b', 'c', 'd', 'e', 'f'].map((c) => inRange(r, 5, c))).toEqual([false, false, true, false, true, true]);
    expect(inRange(r, 7)).toBe(true);
    expect(inRange(r, 10)).toBe(false);
  });

  it('rejects garbage', () => {
    expect(() => parseRange('abc')).toThrow();
    expect(() => parseRange('8-2')).toThrow();
    expect(() => parseRange('3a-4b')).toThrow();
  });
});
