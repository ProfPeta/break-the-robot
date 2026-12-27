import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import loadMujoco from 'mujoco';
import * as ort from 'onnxruntime-web/wasm';
import { Sim, type Physics } from '../../src/sim/sim';

const root = resolve(import.meta.dirname, '../..');
let mujocoPromise: ReturnType<typeof loadMujoco> | null = null;

export async function createSim(physics: Physics = 2): Promise<Sim> {
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  mujocoPromise ??= loadMujoco();
  return Sim.create({
    mujoco: await mujocoPromise,
    ort,
    physics,
    modelXml: readFileSync(resolve(root, 'public/model/g1_sim.xml'), 'utf8'),
    policy: new Uint8Array(readFileSync(resolve(root, 'public/model/policy.onnx'))),
  });
}

export const fixture = <T>(name: string): T => JSON.parse(readFileSync(resolve(root, 'tests/fixtures', name), 'utf8')) as T;
