/** For every item: random uses at random moments; how often does the robot fall within 4 s? */
import { Rng } from '../src/sim/rng';
import { createSim } from '../tests/helpers/assets';
import { ITEMS, advanceTo, pct, randomUse, robotPose, trial } from './balance-lib';

const N = Number(process.env.N ?? 120);
const sim = await createSim();
const rng = new Rng(12345);
console.log(`random single use, ${N} trials per item, robot must fall within 4 s`);
const scenarios: { seed: number; tick: number; snap: Awaited<ReturnType<typeof advanceTo>> }[] = [];
for (let i = 0; i < 40; i++) {
  const seed = i;
  const tick = 100 + Math.floor(rng.next() * 400);
  scenarios.push({ seed, tick, snap: await advanceTo(sim, seed, tick) });
}
const base = { fell: 0 };
for (const s of scenarios) if ((await trial(sim, s.snap, null)).fell) base.fell++;
console.log(`no intervention: ${base.fell}/${scenarios.length} fell`);
for (const item of ITEMS) {
  let fell = 0;
  const t0 = performance.now();
  for (let k = 0; k < N; k++) {
    const sc = scenarios[k % scenarios.length]!;
    sim.restore(sc.snap);
    const iv = randomUse(item, robotPose(sim), rng);
    if ((await trial(sim, sc.snap, iv)).fell) fell++;
  }
  console.log(`${item.padEnd(7)} falls ${String(fell).padStart(3)}/${N} (${pct(fell, N)})   ${((performance.now() - t0) / N).toFixed(0)} ms/trial`);
}
