import { buildAssets, nativeChunks } from './scripts/build-assets';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/postcss';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  root: 'desktop',
  publicDir: '../public',
  plugins: [react(), buildAssets('desktop')],
  css: { postcss: { plugins: [tailwindcss()] } },
  resolve: { alias: { '@': fileURLToPath(new URL('.', import.meta.url)) } },
  server: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true,
    watch: { ignored: ['**/src-tauri/**'] },
  },
  build: {
    rolldownOptions: { output: nativeChunks },
    outDir: '../dist-desktop',
    emptyOutDir: true,
    target: 'safari15',
  },
});
