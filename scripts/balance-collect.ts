/**
 * Collect raw trial data for tuning: S scenarios (seed, moment), every item used K ways in each.
 * Writes .tools/balance-data.json; scripts/balance-analyze.ts turns it into costs and tables.
 */
import { writeFileSync } from 'node:fs';
import { Rng } from '../src/sim/rng';
import { createSim } from '../tests/helpers/assets';
import { ITEMS, advanceTo, cost, randomUse, robotPose, trial } from './balance-lib';

const S = Number(process.env.S ?? 40);
const K = Number(process.env.K ?? 20);
const sim = await createSim();
const rng = new Rng(777);
const rows: { scen: number; item: string; fell: boolean; cost: number; fellAt: number | null; minUp: number }[] = [];
const t0 = performance.now();
for (let s = 0; s < S; s++) {
  const tick = 100 + Math.floor(rng.next() * 700); // 2 s .. 16 s
  const snap = await advanceTo(sim, 100 + s, tick);
  for (const item of ITEMS) {
    for (let k = 0; k < K; k++) {
      sim.restore(snap);
      const iv = randomUse(item, robotPose(sim), rng);
      const o = await trial(sim, snap, iv);
      rows.push({ scen: s, item, fell: o.fell, cost: cost(iv), fellAt: o.fellAt, minUp: o.minUp });
    }
  }
  if (s % 5 === 4) console.log(`scenario ${s + 1}/${S}  ${((performance.now() - t0) / 1000).toFixed(0)} s`);
}
writeFileSync('.tools/balance-data.json', JSON.stringify(rows));
console.log('wrote', rows.length, 'trials');
