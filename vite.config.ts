import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the build runs from any subpath (GitHub Pages serves /<repo>/).
  base: './',
  build: { target: 'es2022', sourcemap: false },
  optimizeDeps: { entries: ['index.html'], exclude: ['mujoco', 'onnxruntime-web'] },
  server: { host: '127.0.0.1', port: 5173, watch: { ignored: ['**/reference/**', '**/.tools/**', '**/tools/.venv/**'] } },
});
