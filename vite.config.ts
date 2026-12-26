import { defineConfig } from 'vite';
import { precompressWasm } from './scripts/precompress-wasm.mjs';
import { siteMeta } from './scripts/site-meta.mjs';
import { config } from './src/config';

export default defineConfig({
  // Relative base so the build runs from any subpath (GitHub Pages serves /<repo>/).
  base: './',
  build: { target: 'es2022', sourcemap: false },
  plugins: [precompressWasm(), siteMeta(config.publicUrl, config.colors)],
  optimizeDeps: { entries: ['index.html'], exclude: ['mujoco', 'onnxruntime-web'] },
  server: { host: '127.0.0.1', port: 5173, watch: { ignored: ['**/reference/**', '**/.tools/**', '**/tools/.venv/**'] } },
});
