import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'web',
  // GitHub Pages 的网址在子路径下（/HomeworkSplitter/），由部署流程设置 VITE_BASE
  base: process.env.VITE_BASE || '/',
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/convert': 'http://localhost:5317' },
  },
  build: { outDir: 'dist', emptyOutDir: true },
  test: { root: '.', include: ['web/src/**/*.test.ts'], setupFiles: ['web/src/test-setup.ts'] },
});
