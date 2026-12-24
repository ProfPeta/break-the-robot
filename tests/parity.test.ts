import { describe, expect, it } from 'vitest';
import { createSim, fixture } from './helpers/assets';

interface Ref {
  command: number[];
  trace: { obs: number[]; action: number[]; qpos: number[] }[];
  states: { tick: number; qpos: number[]; qvel: number[]; last_action: number[]; obs: number[]; action: number[] }[];
}
const ref = fixture<Ref>('ref_trace.json');
const maxAbs = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]! - b[i]!));
  return m;
};

describe('parity with native MuJoCo + onnxruntime (same state in, same obs and action out)', () => {
  it('observation and action match for 20 injected full states', async () => {
    const sim = await createSim();
    sim.reset(0, { jointNoise: 0 });
    let worstObs = 0;
    let worstAct = 0;
    for (const s of ref.states) {
      sim.loadState(s.qpos, s.qvel, s.last_action, s.tick);
      const { obs, action } = await sim.probe();
      worstObs = Math.max(worstObs, maxAbs(obs, s.obs));
      worstAct = Math.max(worstAct, maxAbs(action, s.action));
    }
    console.log(`state-injection: worst |obs diff| ${worstObs.toExponential(2)}, worst |action diff| ${worstAct.toExponential(2)}`);
    expect(worstObs).toBeLessThan(1e-5);
    expect(worstAct).toBeLessThan(1e-4);
  });

  it('a free rollout from the keyframe tracks the reference closely for the first 100 steps', async () => {
    const sim = await createSim();
    sim.reset(0, { jointNoise: 0 });
    const devs: number[] = [];
    for (let i = 0; i < 100; i++) {
      await sim.step();
      const q = sim.getState().qpos;
      devs.push(maxAbs(q.subarray(0, 7), ref.trace[i]!.qpos));
    }
    console.log(`free rollout: pelvis qpos deviation at step 10/50/100: ${devs[9]!.toExponential(2)} ${devs[49]!.toExponential(2)} ${devs[99]!.toExponential(2)}`);
    expect(devs[99]!).toBeLessThan(1e-2);
  });
});
