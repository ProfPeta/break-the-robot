/**
 * Trailer step 1b: pushes. Two searches over real free-play rounds with one push each:
 *   MODE=survive  a hard push (many N·s) that the robot stays up through, with a deep stagger;
 *   MODE=tiny     the smallest pushes that still topple the robot, rated by how big the fall is.
 *   N=300 MODE=tiny npx vite-node scripts/trailer-search-push.ts
 * Writes trailer/work/cand/push-<mode>.json in the same format as trailer-search.ts.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pushOf } from '../src/game/items';
import { Rng } from '../src/sim/rng';
import { createSim } from '../tests/helpers/assets';
import { advanceTo, trial } from './balance-lib';
import { playTraced } from './trailer-lib';

const N = Number(process.env.N ?? 300);
const MODE: string = (process.env.MODE ?? 'tiny') as 'survive' | 'tiny';
const KEEP = Number(process.env.KEEP ?? 30);
const out = resolve(import.meta.dirname, '../trailer/work/cand');
mkdirSync(out, { recursive: true });
const sim = await createSim();
const rng = new Rng(MODE === 'tiny' ? 0x71a7 : 0x5a1e);
const BODIES = ['robot/torso_link', 'robot/pelvis'];
const all: { record: { seed: number; score: number }; m: { rating: number; minUp: number; fell: boolean; dx: number; dy: number }; rating: number }[] = [];
const t0 = performance.now();
/** Tiny mode: look ahead. At a random moment try random directions and bodies, raising the strength until the robot falls; keep the cheapest. */
async function cheapest(seed: number, tick: number): Promise<{ body: string; ang: number; strength: number } | null> {
  const snap = await advanceTo(sim, seed, tick);
  let best: { body: string; ang: number; strength: number } | null = null;
  for (let k = 0; k < 14; k++) {
    const body = BODIES[Math.floor(rng.next() * BODIES.length)]!;
    const ang = rng.next() < 0.7 ? (rng.next() < 0.5 ? 0 : Math.PI) + rng.range(-0.6, 0.6) : rng.range(0, Math.PI * 2);
    for (let st = 0.14; st <= (best ? best.strength - 0.02 : 0.7); st += 0.03) {
      const o = await trial(sim, snap, pushOf(body, [Math.cos(ang), Math.sin(ang)], st), 200);
      if (o.fell) { best = { body, ang, strength: st }; break; }
    }
  }
  return best;
}
for (let i = 0; i < N; i++) {
  if (MODE === 'tiny') {
    const seed = 1000 + Math.floor(rng.next() * 90000);
    const tick = 120 + Math.floor(rng.next() * 330);
    const c = await cheapest(seed, tick);
    if (!c) continue;
    const { record, m } = await playTraced(sim, { seed, tick, make: () => pushOf(c.body, [Math.cos(c.ang), Math.sin(c.ang)], c.strength) });
    all.push({ record, m: m as never, rating: m.fell ? m.rating * (24 / (record.score + 4)) : 0 });
    continue;
  }
  const seed = 1000 + Math.floor(rng.next() * 90000);
  const tick = 120 + Math.floor(rng.next() * 330);
  const body = BODIES[Math.floor(rng.next() * BODIES.length)]!;
  // directions: mostly in the screen plane (along x), some towards the camera
  const ang = rng.next() < 0.7 ? (rng.next() < 0.5 ? 0 : Math.PI) + rng.range(-0.5, 0.5) : rng.range(0, Math.PI * 2);
  const strength = MODE === 'tiny' ? rng.range(0.04, 0.3) : rng.range(0.55, 1);
  const { record, m } = await playTraced(sim, {
    seed, tick,
    make: () => pushOf(body, [Math.cos(ang), Math.sin(ang)], strength),
  });
  let rating = 0;
  if (MODE === 'tiny') rating = m.fell ? m.rating * (24 / (record.score + 4)) : 0;
  else if (!m.fell && m.minUp > 0.35) rating = (1 - m.minUp) * 10 + Math.abs(m.dx) * 0.5;
  all.push({ record, m: m as never, rating });
}
all.sort((a, b) => b.rating - a.rating);
const seen = new Set<number>();
const top = all.filter((c) => c.rating > 0 && !seen.has(c.record.seed) && (seen.add(c.record.seed), true)).slice(0, KEEP);
writeFileSync(resolve(out, `push-${MODE}.json`), JSON.stringify(top));
console.log(`${MODE}: ${top.length} kept of ${N}; best rating ${top[0]?.rating.toFixed(2)}; scores ${top.slice(0, 8).map((c) => c.record.score.toFixed(1)).join(', ')}; minUp ${top.slice(0, 8).map((c) => c.m.minUp.toFixed(2)).join(', ')}; ${((performance.now() - t0) / 1000).toFixed(0)} s`);
