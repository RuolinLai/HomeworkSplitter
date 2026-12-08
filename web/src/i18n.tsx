// 界面语言（中文 / English）。文字直接写成 tr('中文', 'English') 两份，不用单独的词典文件。
import { create } from 'zustand';

export type Lang = 'zh' | 'en';

const LANG_KEY = 'homework-app:lang';

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === 'zh' || saved === 'en') return saved;
  } catch {
    // 读不了就按系统语言
  }
  return typeof navigator !== 'undefined' && /^zh/i.test(navigator.language) ? 'zh' : 'en';
}

export const useLangStore = create<{ lang: Lang; setLang: (l: Lang) => void }>((set) => ({
  lang: initialLang(),
  setLang: (lang) => {
    try {
      localStorage.setItem(LANG_KEY, lang);
    } catch {
      // 存不了也不影响本次使用
    }
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    document.title = tr('作业手写', 'Homework');
    set({ lang });
  },
}));

export const getLang = () => useLangStore.getState().lang;

/** 按当前语言选一份文字。组件里请用 useTr()，语言切换时才会重新渲染。 */
export function tr(zh: string, en: string) {
  return getLang() === 'zh' ? zh : en;
}

/** 在组件里用：订阅语言，返回 tr */
export function useTr() {
  useLangStore((s) => s.lang);
  return tr;
}

/** 英文复数：plural(3, 'page') → "3 pages" */
export function plural(n: number, word: string, many = `${word}s`) {
  return `${n} ${n === 1 ? word : many}`;
}

/** 语言切换按钮 */
export function LangSwitch() {
  const lang = useLangStore((s) => s.lang);
  const setLang = useLangStore((s) => s.setLang);
  return (
    <button className="lang-switch" title={lang === 'zh' ? 'Switch to English' : '切换到中文'} onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}>
      {lang === 'zh' ? 'EN' : '中文'}
    </button>
  );
}

// 启动时同步 <html lang> 和标题
if (typeof document !== 'undefined') {
  document.documentElement.lang = getLang() === 'zh' ? 'zh-CN' : 'en';
  document.title = tr('作业手写', 'Homework');
}
