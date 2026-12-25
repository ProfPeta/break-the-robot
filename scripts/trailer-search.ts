/**
 * Trailer step 1: simulate many real free-play rounds (one intervention each) and keep the best-looking falls per item.
 *   N=150 ITEMS=wind,banana npx vite-node scripts/trailer-search.ts
 * Writes trailer/work/cand/<item>.json: the top candidates (RoundRecord + metrics), sorted by rating. The rating is a
 * pre-filter (airtime, tumble, a clear hit shortly before the fall, a fall in the screen plane); the final pick is made
 * by eye from the contact sheets. Deterministic: candidate i of an item always has the same seed, tick and aim.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pushOf } from '../src/game/items';
import type { ItemId } from '../src/game/items';
import { Rng } from '../src/sim/rng';
import { createSim } from '../tests/helpers/assets';
import { PUSH_BODIES } from './balance-lib';
import { poseOf, randomUseFor } from './levels-lib';
import { playTraced } from './trailer-lib';

const N = Number(process.env.N ?? 150);
const KEEP = Number(process.env.KEEP ?? 40);
const items = (process.env.ITEMS ?? 'wind,banana,ice,vacuum,ball,cake,fish,pan').split(',') as ItemId[];
const out = resolve(import.meta.dirname, '../trailer/work/cand');
mkdirSync(out, { recursive: true });
const sim = await createSim();
const TAU = Math.PI * 2;

for (const item of items) {
  const rng = new Rng(0x7a11 + item.charCodeAt(0) * 131 + item.length);
  const all: { record: unknown; m: unknown; rating: number }[] = [];
  const t0 = performance.now();
  let falls = 0;
  for (let i = 0; i < N; i++) {
    const seed = 1000 + Math.floor(rng.next() * 90000);
    const tick = 100 + Math.floor(rng.next() * 350);
    const aim = rng.next(); // fixed per candidate: the same draw sequence must be used inside make()
    const sub = new Rng(Math.floor(aim * 4e9));
    const { record, m } = await playTraced(sim, {
      seed, tick, item: item === 'push' ? undefined : item,
      make: (s) => {
        if (item === 'push') {
          return pushOf(PUSH_BODIES[Math.floor(sub.next() * 2)]!, [Math.cos(sub.range(0, TAU)), Math.sin(sub.range(0, TAU))], sub.range(0.12, 0.5));
        }
        return randomUseFor(item, poseOf(s), sub);
      },
    });
    if (m.fell) falls++;
    all.push({ record, m, rating: m.rating });
  }
  all.sort((a, b) => b.rating - a.rating);
  const seen = new Set<number>();
  const top = all.filter((c) => c.rating > 0).filter((c) => (seen.has((c.record as { seed: number }).seed) ? false : (seen.add((c.record as { seed: number }).seed), true))).slice(0, KEEP);
  writeFileSync(resolve(out, `${item}.json`), JSON.stringify(top));
  console.log(`${item}: ${falls}/${N} fell, kept ${top.length}, best rating ${top[0]?.rating.toFixed(2)}, ${((performance.now() - t0) / 1000).toFixed(0)} s`);
}
