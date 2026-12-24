// Vite plugin: after the bundle is written, store a gzip -9 copy of every large .wasm next to it
// (`assets/<name>-<hash>.wasm.gz`). The game fetches the `.gz` as a plain static file and inflates it
// in the browser with DecompressionStream (see src/loadSim.ts), so the first load stays small on a
// static host that does not compress `.wasm` (GitHub Pages does not guarantee it). The raw `.wasm`
// stays in dist/ as a cheap fallback for browsers without DecompressionStream; it is never fetched
// when the `.gz` works, so it costs deploy size, not transferred bytes.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { constants, gzipSync } from 'node:zlib';

const MIN_BYTES = 256 * 1024;

/** @returns {import('vite').Plugin} */
export function precompressWasm() {
  let outDir = 'dist';
  return {
    name: 'btr-precompress-wasm',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const dir = join(outDir, 'assets');
      let total = 0;
      let packed = 0;
      for (const name of readdirSync(dir)) {
        const file = join(dir, name);
        if (!name.endsWith('.wasm') || statSync(file).size < MIN_BYTES) continue;
        const raw = readFileSync(file);
        const gz = gzipSync(raw, { level: 9, memLevel: 9, strategy: constants.Z_DEFAULT_STRATEGY });
        writeFileSync(`${file}.gz`, gz);
        total += raw.length;
        packed += gz.length;
        console.log(`[precompress-wasm] ${name}: ${(raw.length / 1e6).toFixed(2)} MB -> ${(gz.length / 1e6).toFixed(2)} MB`);
      }
      if (total === 0) throw new Error('precompress-wasm: no .wasm found in ' + dir);
    },
  };
}
