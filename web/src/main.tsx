import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import { tr, useLangStore } from './i18n';
import { isDesktop } from './platform';

// 桌面版的窗口标题跟着界面语言变
if (isDesktop) {
  const syncTitle = () =>
    import('@tauri-apps/api/window').then(({ getCurrentWindow }) => getCurrentWindow().setTitle(tr('作业手写', 'Homework'))).catch(() => {});
  syncTitle();
  useLangStore.subscribe(syncTitle);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
