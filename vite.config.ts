import { defineConfig } from 'vite';

const base = process.env.GITHUB_ACTIONS === 'true'
  ? '/English-trainer/'
  : '/';

export default defineConfig({
  base,
  server: { host: '127.0.0.1', port: 4173, strictPort: true, open: false },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
  build: { outDir: 'dist', emptyOutDir: true },
});
