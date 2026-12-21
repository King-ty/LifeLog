import { buildAssets, nativeChunks } from './scripts/build-assets';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/postcss';
import { fileURLToPath } from 'node:url';

// Static single-page build for GitHub Pages and other static hosts. Set
// TIMEFLOW_WEB_BASE=/repo/ for project pages; relative './' works anywhere.
const rawBase = process.env.TIMEFLOW_WEB_BASE || './';
const base =
  rawBase === './' || rawBase.endsWith('/') ? rawBase : rawBase + '/';

// macOS Seatbelt blocks FSEvents, so Codex previews need polling for HMR.
const isCodexSeatbeltSandbox = process.env.CODEX_SANDBOX === 'seatbelt';

export default defineConfig({
  root: 'web',
  base,
  publicDir: '../public',
  plugins: [react(), buildAssets('web')],
  css: { postcss: { plugins: [tailwindcss()] } },
  resolve: { alias: { '@': fileURLToPath(new URL('.', import.meta.url)) } },
  server: {
    host: '127.0.0.1',
    port: 5173,
    ...(isCodexSeatbeltSandbox
      ? { watch: { useFsEvents: false, usePolling: true } }
      : {}),
  },
  build: {
    rolldownOptions: { output: nativeChunks },
    outDir: '../dist-web',
    emptyOutDir: true,
    target: 'es2022',
  },
});
