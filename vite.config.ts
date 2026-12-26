import { defineConfig } from 'vite';

export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/English-trainer/' : '/',
  server: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
    open: false
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true
  }
}));
