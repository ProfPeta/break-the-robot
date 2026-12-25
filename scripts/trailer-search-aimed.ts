/**
 * Trailer step 1c: for items that rarely hit by chance (the robot vacuum), look ahead like the balance bot does:
 * at a random moment of a random seed try many random uses on a snapshot, and only record rounds whose use really
 * topples the robot. The recorded round is then played through the real Round rules from the start.
 *   ITEM=vacuum SNAPS=60 TRIES=40 npx vite-node scripts/trailer-search-aimed.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ItemId } from '../src/game/items';
import { Rng } from '../src/sim/rng';
import { createSim } from '../tests/helpers/assets';
import { advanceTo, trial } from './balance-lib';
import { poseOf, randomUseFor } from './levels-lib';
import { playTraced } from './trailer-lib';

const item = (process.env.ITEM ?? 'vacuum') as ItemId;
const SNAPS = Number(process.env.SNAPS ?? 60);
const TRIES = Number(process.env.TRIES ?? 40);
const KEEP = Number(process.env.KEEP ?? 30);
const out = resolve(import.meta.dirname, '../trailer/work/cand');
mkdirSync(out, { recursive: true });
const sim = await createSim();
const rng = new Rng(0xa13d + item.charCodeAt(0));
const all: { record: unknown; m: { rating: number }; rating: number }[] = [];
const t0 = performance.now();
for (let s = 0; s < SNAPS; s++) {
  const seed = 1000 + Math.floor(rng.next() * 90000);
  const tick = 100 + Math.floor(rng.next() * 350);
  const snap = await advanceTo(sim, seed, tick);
  const hits = [];
  for (let k = 0; k < TRIES && hits.length < 2; k++) {
    sim.restore(snap);
    const iv = randomUseFor(item, poseOf(sim), rng);
    const o = await trial(sim, snap, iv, 220);
    if (o.fell) hits.push(iv);
  }
  for (const iv of hits) {
    const { record, m } = await playTraced(sim, { seed, tick, item, make: () => iv });
    if (m.fell) all.push({ record, m, rating: m.rating });
  }
}
all.sort((a, b) => b.rating - a.rating);
writeFileSync(resolve(out, `${item}.json`), JSON.stringify(all.slice(0, KEEP)));
console.log(`${item}: ${all.length} falls from ${SNAPS} snapshots, best rating ${all[0]?.rating.toFixed(2)}, ${((performance.now() - t0) / 1000).toFixed(0)} s`);
