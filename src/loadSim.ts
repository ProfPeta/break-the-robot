import loadMujoco from 'mujoco';
import { Sim, type Physics } from './sim/sim';

/**
 * Production builds ship the two big WASM binaries (MuJoCo 4.8 MB, ONNX Runtime 14.8 MB) as gzip
 * copies (`<asset>.wasm.gz`, written by scripts/precompress-wasm.mjs) because a static host may not
 * compress `.wasm`. They are inflated here with DecompressionStream and handed to the loaders as
 * `wasmBinary`. The bytes are identical to the raw files, so the simulation is unchanged. If anything
 * fails (no DecompressionStream, 404, host already decoded the file) the raw `.wasm` is fetched.
 * `?rawwasm` forces the raw files (used to measure the difference). Dev and Node use the loaders'
 * default paths.
 */
const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d];

const hasMagic = (b: Uint8Array, magic: number[]): boolean => magic.every((m, i) => b[i] === m);

async function inflate(compressed: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([compressed as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Fetches `<rawUrl>.gz` and inflates it; falls back to the raw file. Always returns valid WASM bytes. */
async function fetchWasm(rawUrl: string): Promise<Uint8Array<ArrayBuffer>> {
  const forceRaw = new URLSearchParams(location.search).has('rawwasm');
  if (!forceRaw && typeof DecompressionStream === 'function') {
    try {
      const res = await fetch(`${rawUrl}.gz`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      let bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = await inflate(bytes);
      if (hasMagic(bytes, WASM_MAGIC)) return bytes; // else: a host decoded it for us or served junk
    } catch (e) {
      console.warn('compressed wasm unavailable, using the raw file', e);
    }
  }
  const res = await fetch(rawUrl);
  if (!res.ok) throw new Error(`wasm fetch failed: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function loadMujocoModule() {
  if (!import.meta.env.PROD) return loadMujoco();
  const { default: url } = await import('mujoco/mujoco.wasm?url');
  const wasmBinary = await fetchWasm(url);
  return loadMujoco({ wasmBinary });
}

/** The three real steps of loading, reported to the loading screen as each one finishes (in any order). */
export type LoadStage = 'physics' | 'policy' | 'model';

/** Loads MuJoCo WASM, ONNX Runtime Web (CPU, one thread) and the model files, then creates a Sim. */
export async function loadSim(onStage?: (done: LoadStage) => void, physics: Physics = 2): Promise<Sim> {
  const base = import.meta.env.BASE_URL;
  const done = <T>(p: Promise<T>, stage: LoadStage) => p.then((v) => (onStage?.(stage), v));
  // Start every download at once; the big ones are the critical path.
  const mujocoP = done(loadMujocoModule(), 'physics');
  const modelP = done(fetch(`${base}model/g1_sim.xml`).then((r) => r.text()), 'model');
  const policyP = fetch(`${base}model/policy.onnx`).then((r) => r.arrayBuffer());
  const ort = await import('onnxruntime-web/wasm');
  ort.env.wasm.numThreads = 1; // determinism: one thread, WASM backend, never WebGPU
  ort.env.wasm.proxy = false;
  if (import.meta.env.PROD) {
    const { default: url } = await import('../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url');
    ort.env.wasm.wasmBinary = await fetchWasm(url);
  }
  const policyDone = done(policyP, 'policy'); // the runtime and the policy file are both here
  const [mujoco, modelXml, policy] = await Promise.all([mujocoP, modelP, policyDone]);
  return Sim.create({ mujoco, ort, physics, modelXml, policy: new Uint8Array(policy) });
}
