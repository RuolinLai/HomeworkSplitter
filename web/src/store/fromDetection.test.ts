import { describe, expect, it } from 'vitest';
import type { DetectResult } from '../pdf/detectQuestions';
import { fromDetection, labelNumber } from './fromDetection';

const r = (sections: (string | null)[]): DetectResult => ({
  groups: sections.map((section, i) => ({ first: 1, last: 2, page: i + 1, section, snippet: '', questionLike: 1, selected: true })),
  questions: sections.flatMap((_, group) =>
    [1, 2].map((num) => ({ label: String(num), num, group, regions: [], materialIndices: [] })),
  ),
  materials: [],
  warnings: [],
});

describe('fromDetection labels', () => {
  it('prefixes with Part letters when numbers repeat', () => {
    expect(fromDetection(r(['A', 'B'])).questions.map((q) => q.label)).toEqual(['A1', 'A2', 'B1', 'B2']);
  });
  it('falls back to group ordinals when sections are missing or repeated', () => {
    expect(fromDetection(r(['A', 'A'])).questions.map((q) => q.label)).toEqual(['1-1', '1-2', '2-1', '2-2']);
  });
  it('no prefix when only one group is kept', () => {
    expect(fromDetection(r(['A', 'B']), [false, true]).questions.map((q) => q.label)).toEqual(['1', '2']);
  });
  it('labelNumber reads the trailing number', () => {
    expect([labelNumber('12b'), labelNumber('B2a'), labelNumber('2-3')]).toEqual([12, 2, 3]);
  });
});
