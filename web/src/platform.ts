// 网页版和桌面版（Tauri）的差异集中在这里。
import { invoke } from '@tauri-apps/api/core';
import { getLang, tr } from './i18n';

export const isDesktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** 部署在 GitHub Pages 上的在线版：没有本地服务，不能转换 Word */
export const isStaticSite = !isDesktop && import.meta.env.VITE_STATIC_SITE === '1';

/** Word → PDF：桌面版直接在本机转换，网页版请求本地 Node 服务 */
export async function convertWordToPdf(file: File): Promise<ArrayBuffer> {
  if (isDesktop) {
    const data = new Uint8Array(await file.arrayBuffer());
    try {
      return await invoke<ArrayBuffer>('convert_word', data, { headers: { 'x-name': encodeURIComponent(file.name), 'x-lang': getLang() } });
    } catch (e) {
      throw new Error(String(e));
    }
  }
  if (isStaticSite) {
    throw new Error(
      tr(
        '在线版不能转换 Word 文件。请先在 Word 里"另存为 PDF"，再上传 PDF；或者使用桌面版。',
        "The online version can't convert Word files. Save the file as PDF in Word first, then upload the PDF — or use the desktop version.",
      ),
    );
  }
  const form = new FormData();
  form.append('file', file);
  let res: Response;
  try {
    res = await fetch('/convert', { method: 'POST', body: form, headers: { 'x-lang': getLang() } });
  } catch {
    throw new Error(
      tr(
        '连接不到本地服务。请用 start.bat 启动软件后再上传 Word 文件，或先在 Word 里"另存为 PDF"。',
        "Can't reach the local server. Start the app with start.bat before uploading a Word file, or save it as PDF in Word first.",
      ),
    );
  }
  if (!res.ok) throw new Error((await res.text()) || tr('Word 转 PDF 失败', 'Word to PDF conversion failed'));
  return res.arrayBuffer();
}

/** 桌面版：弹出"另存为"对话框并写入文件，返回保存的路径（取消时返回 null） */
export async function saveFileDesktop(bytes: Uint8Array, defaultName: string): Promise<string | null> {
  const { save } = await import('@tauri-apps/plugin-dialog');
  const path = await save({ defaultPath: defaultName, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (!path) return null;
  await invoke('write_file', bytes, { headers: { 'x-path': encodeURIComponent(path), 'x-lang': getLang() } });
  return path;
}

/** 桌面版：用默认程序打开文件，或在资源管理器中显示 */
export function openPathDesktop(path: string, reveal = false) {
  return invoke('open_path', { path, reveal });
}
