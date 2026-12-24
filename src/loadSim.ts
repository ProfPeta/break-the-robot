import loadMujoco from 'mujoco';
import { Sim } from './sim/sim';

/** Loads MuJoCo WASM, ONNX Runtime Web (CPU, one thread) and the model files, then creates a Sim. */
export async function loadSim(): Promise<Sim> {
  const ort = await import('onnxruntime-web/wasm');
  ort.env.wasm.numThreads = 1; // determinism: one thread, WASM backend, never WebGPU
  ort.env.wasm.proxy = false;
  const base = import.meta.env.BASE_URL;
  const [mujoco, modelXml, policy] = await Promise.all([
    loadMujoco(),
    fetch(`${base}model/g1_sim.xml`).then((r) => r.text()),
    fetch(`${base}model/policy.onnx`).then((r) => r.arrayBuffer()),
  ]);
  return Sim.create({ mujoco, ort, modelXml, policy: new Uint8Array(policy) });
}
