/**
 * Dev-only Vite server for the trailer page. Not part of the game build: the game's `vite build` only has index.html
 * as an entry, so nothing under trailer/ ever reaches dist/. Run by scripts/trailer-render.mjs on its own port.
 */
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const root = resolve(import.meta.dirname, '..');
export default defineConfig({
  root,
  base: '/',
  publicDir: resolve(root, 'public'),
  cacheDir: resolve(root, 'trailer/work/.vite'),
  optimizeDeps: { entries: ['trailer/index.html'], exclude: ['mujoco', 'onnxruntime-web'] },
  server: {
    host: '127.0.0.1',
    port: Number(process.env.TRAILER_PORT ?? 5191),
    strictPort: true,
    watch: { ignored: ['**/reference/**', '**/.tools/**', '**/tools/.venv/**', '**/trailer/work/**', '**/trailer/out/**'] },
  },
  logLevel: 'warn',
});
