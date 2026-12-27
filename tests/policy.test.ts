import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as ort from 'onnxruntime-web/wasm';
import { describe, expect, it } from 'vitest';
import { Policy } from '../src/sim/policy';
import { Rng } from '../src/sim/rng';

const file = () => new Uint8Array(readFileSync(resolve(import.meta.dirname, '../public/model/policy.onnx')));

describe('the walking policy', () => {
  it('gives what ONNX Runtime gives, to the last bit', async () => {
    ort.env.wasm.numThreads = 1;
    const session = await ort.InferenceSession.create(file(), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    const policy = await Policy.create(file());
    const rng = new Rng(7);
    for (let n = 0; n < 4000; n++) {
      // from standing still to a robot that is thrown about
      const wide = [0, 0.1, 1, 3, 10, 60, 400][n % 7]!;
      const obs = new Float32Array(98).map(() => rng.range(-wide, wide));
      const want = (await session.run({ obs: new ort.Tensor('float32', obs.slice(), [1, 98]) }))['actions']!.data as Float32Array;
      const got = policy.run(obs);
      if (got.some((v, i) => !Object.is(v, want[i]))) expect(Array.from(got), `input ${n}`).toEqual(Array.from(want));
    }
  });

  it('refuses a file that is not this network', async () => {
    await expect(Policy.create(new Uint8Array(20))).rejects.toThrow(/policy file/);
  });
});
