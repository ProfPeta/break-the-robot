/**
 * Trailer step 1c: the cheapest well-placed push. For random free-play rounds, at one start tick, scan timing offsets,
 * directions and bodies (knees, ankles, pelvis, torso) at rising strengths and keep the cheapest that topples the robot.
 *   SEED0=1 SCEN=10 npx vite-node scripts/trailer-search-knee.ts
 * Writes trailer/work/cand/knee-<SEED0>.json (same format as trailer-search.ts, sorted cheapest first).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pushOf } from '../src/game/items';
import { Rng } from '../src/sim/rng';
import { createSim } from '../tests/helpers/assets';
import { advanceTo, trial } from './balance-lib';
import { playTraced } from './trailer-lib';

const SEED0 = Number(process.env.SEED0 ?? 1);
const SCEN = Number(process.env.SCEN ?? 10);
const MAX = Number(process.env.MAXS ?? 0.24);
const BODIES = ['robot/right_knee_link', 'robot/left_knee_link', 'robot/right_ankle_roll_link', 'robot/left_ankle_roll_link', 'robot/pelvis'];
const ANGLES = [0, 45, -45, 180, 135];
const out = resolve(import.meta.dirname, '../trailer/work/cand');
mkdirSync(out, { recursive: true });
const sim = await createSim();
const rng = new Rng(0x6b1ee + SEED0);
const all: { record: { seed: number; score: number }; m: { rating: number }; pick: string }[] = [];
const t0 = performance.now();
for (let sc = 0; sc < SCEN; sc++) {
  const seed = 1000 + Math.floor(rng.next() * 90000);
  const base = 150 + Math.floor(rng.next() * 250);
  const snap0 = await advanceTo(sim, seed, base);
  let found = 0;
  for (let s = 0.1; s <= MAX && found < 4; s += 0.025) {
    for (let k = 0; k < 30 && found < 4; k += 2) {
      sim.restore(snap0);
      for (let i = 0; i < k; i++) await sim.step();
      const sk = sim.snapshot();
      for (const body of BODIES) for (const a of ANGLES) {
        const ang = (a * Math.PI) / 180;
        const o = await trial(sim, sk, pushOf(body, [Math.cos(ang), Math.sin(ang)], s), 160);
        if (!o.fell) continue;
        const { record, m } = await playTraced(sim, { seed, tick: base + k, make: () => pushOf(body, [Math.cos(ang), Math.sin(ang)], s) });
        if (m.fell) { all.push({ record, m: m as never, pick: `${body.replace('robot/', '')} ${a}deg +${k}` }); found++; }
        if (found >= 4) break;
      }
    }
  }
  console.log(`scenario ${sc} seed ${seed} t=${base}: ${found} found, ${((performance.now() - t0) / 1000).toFixed(0)} s`);
}
all.sort((x, y) => x.record.score - y.record.score);
writeFileSync(resolve(out, `knee-${SEED0}.json`), JSON.stringify(all.map((c) => ({ record: c.record, m: c.m, rating: c.m.rating, pick: c.pick }))));
console.log(`kept ${all.length}; cheapest ${all.slice(0, 10).map((c) => `${c.record.score.toFixed(1)}(${c.pick})`).join(', ')}`);
