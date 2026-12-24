import { describe, expect, it } from 'vitest';
import { createSim } from './helpers/assets';

const SEEDS = 20;
const SECONDS = 60;

describe('walking policy, headless, WASM MuJoCo + ORT (1 thread)', () => {
  it(`walks ${SECONDS} s without falling in ${SEEDS} of ${SEEDS} seeds`, async () => {
    const sim = await createSim();
    const results: string[] = [];
    let survived = 0;
    const t0 = performance.now();
    for (let seed = 0; seed < SEEDS; seed++) {
      sim.reset(seed);
      let fellAt: number | null = null;
      let minUp = 1;
      for (let i = 0; i < SECONDS * 50; i++) {
        await sim.step();
        const s = sim.getState();
        minUp = Math.min(minUp, s.uprightness);
        if (s.fallen) {
          fellAt = (i + 1) / 50;
          break;
        }
      }
      if (fellAt === null) survived++;
      const x = sim.getState().qpos[0]!;
      results.push(`seed ${seed}: ${fellAt === null ? 'upright' : `FELL at ${fellAt}s`}, x=${x.toFixed(1)} m, min up=${minUp.toFixed(4)}`);
    }
    const secs = (performance.now() - t0) / 1000;
    console.log(results.join('\n') + `\nsurvived ${survived}/${SEEDS} in ${secs.toFixed(1)} s wall (${((SEEDS * SECONDS) / secs).toFixed(0)}x real time)`);
    expect(survived).toBe(SEEDS);
  });
});
