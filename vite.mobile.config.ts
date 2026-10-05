import { buildAssets, nativeChunks } from './scripts/build-assets';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/postcss';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  root: 'mobile',
  publicDir: false,
  plugins: [
    react(),
    buildAssets('mobile'),
    {
      name: 'timeflow-mobile-target',
      transformIndexHtml(html) {
        const target = process.env.TIMEFLOW_MOBILE_TARGET || 'harmonyos';
        if (!['harmonyos', 'android', 'ios'].includes(target))
          throw new Error('Invalid mobile target');
        return html.replace('content="harmonyos"', `content="${target}"`);
      },
    },
  ],
  css: { postcss: { plugins: [tailwindcss()] } },
  resolve: { alias: { '@': fileURLToPath(new URL('.', import.meta.url)) } },
  build: {
    rolldownOptions: { output: nativeChunks },
    outDir: '../dist-mobile',
    emptyOutDir: true,
    target: 'es2020',
    sourcemap: false,
  },
});
