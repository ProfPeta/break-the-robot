/** Exploration: walk with no intervention under a scenario, report survival and drift. N seeds, SECONDS. */
import { Round } from '../src/game/round';
import { createSim } from '../tests/helpers/assets';
import type { Scenario } from '../src/sim/sim';
import { robotPose } from './balance-lib';

const sim = await createSim();
const N = Number(process.env.N ?? 6);
const SECONDS = Number(process.env.SECONDS ?? 23);
const cases: [string, Scenario][] = JSON.parse(process.env.CASES!);
for (const [name, sc] of cases) {
  let up = 0, fellAt: number[] = [];
  let last = { x: 0, y: 0 };
  const t0 = performance.now();
  for (let s = 0; s < N; s++) {
    sim.reset(100 + s, { scenario: sc });
    let fell = false;
    for (let t = 0; t < SECONDS * 50; t++) {
      await sim.step();
      if (sim.getState().fallen) { fell = true; fellAt.push(t / 50); break; }
    }
    if (!fell) up++;
    const p = robotPose(sim); last = { x: p.x, y: p.y };
  }
  console.log(`${name.padEnd(22)} up ${up}/${N} fell at [${fellAt.map((f) => f.toFixed(1))}]  last pos ${last.x.toFixed(1)},${last.y.toFixed(1)}  ${((performance.now() - t0) / 1000 / N).toFixed(1)} s/round`);
}
