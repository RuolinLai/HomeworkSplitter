// 页码 + 题目范围，可以分几段填（如第 4 页做 1,2,5,7；第 12-14 页做 3,6,9）
import { tr, useTr } from '../i18n';
import { parseRange, type RangeSpec } from '../utils/range';

export type PartText = { pages: string; range: string };

export const ALL_PART: PartText = { pages: 'all', range: 'all' };

/** 解析所有段；有写错的地方时抛出带段号的错误 */
export function parseParts(parts: PartText[]): { pages: RangeSpec; range: RangeSpec }[] {
  return parts.map((p, i) => {
    const tag = parts.length > 1 ? tr(`第 ${i + 1} 段：`, `Part ${i + 1}: `) : '';
    if (parts.length > 1 && !p.pages.trim()) throw new Error(tag + tr('请填写页码', 'Please enter the pages'));
    try {
      return { pages: parseRange(p.pages), range: parseRange(p.range) };
    } catch (e) {
      throw new Error(tag + (e as Error).message);
    }
  });
}

export function PartsInput({ parts, onChange }: { parts: PartText[]; onChange: (parts: PartText[]) => void }) {
  const tr = useTr();
  const set = (i: number, patch: Partial<PartText>) => onChange(parts.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const multi = parts.length > 1;
  return (
    <fieldset className="parts">
      <legend>{tr('页码和题目', 'Pages and questions')}</legend>
      {parts.map((p, i) => (
        <div key={i} className="part-row">
          {multi && <span className="part-no">{i + 1}</span>}
          <label>
            {tr('页码', 'Pages')} <span className="muted">{tr('（PDF 第几页）', '(PDF page numbers)')}</span>
            <input value={p.pages} onChange={(e) => set(i, { pages: e.target.value })} placeholder={tr('all 或 45-47', 'all or 45-47')} />
          </label>
          <label>
            {tr('题号', 'Questions')}
            <input value={p.range} onChange={(e) => set(i, { range: e.target.value })} placeholder="all / 2-8 / 1,3,5-9 / 12a-12d" />
          </label>
          {multi && (
            <button className="danger" title={tr('删除这一段', 'Remove this part')} onClick={() => onChange(parts.filter((_, j) => j !== i))}>
              {tr('删除', 'Remove')}
            </button>
          )}
        </div>
      ))}
      <button className="add-part" onClick={() => onChange([...parts, { pages: '', range: '' }])}>
        {tr('＋ 再加一段（别的页要做别的题）', '+ Add another part (different questions on other pages)')}
      </button>
    </fieldset>
  );
}
