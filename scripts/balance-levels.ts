/**
 * Level validation by bots (reuses the look-ahead player of the balance tools).
 *   LEVELS=1,2 N_SEEDS=20 N_RANDOM=40 N_GREEDY=20 N_FIXED=5 npx vite-node scripts/balance-levels.ts
 * Per level: (a) no intervention on N_SEEDS seeds (robot must stay up), (b) random player, (c) look-ahead player on
 * different seeds, (d) look-ahead player on the level's own seed. Prints a table and writes .tools/levels-<ids>.json.
 */
import { writeFileSync } from 'node:fs';
import { LEVELS } from '../src/game/levels';
import { starsFor } from '../src/game/levels';
import { Rng } from '../src/sim/rng';
import { createSim } from '../tests/helpers/assets';
import { median, playLevel, quantile, walkAlone, type Play } from './levels-lib';

const ids = (process.env.LEVELS ?? LEVELS.map((l) => l.id).join(',')).split(',').map(Number);
const N_SEEDS = Number(process.env.N_SEEDS ?? 20);
const N_RANDOM = Number(process.env.N_RANDOM ?? 40);
const N_GREEDY = Number(process.env.N_GREEDY ?? 20);
const N_FIXED = Number(process.env.N_FIXED ?? 5);
const M = process.env.M ? Number(process.env.M) : undefined;
const K = Number(process.env.K ?? 5);
const sim = await createSim();
const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : '-');
const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : '-');
const out: Record<number, unknown> = {};

console.log('| Level | Alone stays up | Random falls | Random median N.s | Bot falls | Bot p25 / median / p75 N.s | Bot on level seed: falls, median | stars of random play (0/1/2/3) | s per bot round |');
console.log('|---|---|---|---|---|---|---|---|---|');
for (const id of ids) {
  const level = LEVELS[id - 1]!;
  const t0 = performance.now();
  let up = 0;
  for (let s = 0; s < N_SEEDS; s++) if (await walkAlone(sim, level, 9000 + s)) up++;
  const rng = new Rng(777 + id);
  const stars = [0, 0, 0, 0];
  const rand: Play[] = [];
  for (let s = 0; s < N_RANDOM; s++) {
    const p = await playLevel(sim, level, 'random', rng, 7000 + s);
    rand.push(p);
    stars[starsFor(level, p.fell ? 'fell' : 'survived', p.score, p.used)]!++;
  }
  const t1 = performance.now();
  const greedy: Play[] = [];
  for (let s = 0; s < N_GREEDY; s++) greedy.push(await playLevel(sim, level, 'greedy', rng, 5000 + s, { ...(M ? { M } : {}), K }));
  const t2 = performance.now();
  const fixed: Play[] = [];
  for (let s = 0; s < N_FIXED; s++) fixed.push(await playLevel(sim, level, 'greedy', rng, level.seed, { ...(M ? { M } : {}), K }));
  const sc = (a: Play[]) => a.filter((p) => p.fell).map((p) => p.score);
  const row = [
    `${level.id} ${level.title}`,
    `${up}/${N_SEEDS}`,
    pct(rand.filter((p) => p.fell).length, rand.length),
    f1(median(sc(rand))),
    pct(greedy.filter((p) => p.fell).length, greedy.length),
    `${f1(quantile(sc(greedy), 0.25))} / ${f1(median(sc(greedy)))} / ${f1(quantile(sc(greedy), 0.75))}`,
    `${pct(fixed.filter((p) => p.fell).length, fixed.length)}, ${f1(median(sc(fixed)))}`,
    stars.join('/'),
    f1((t2 - t1) / 1000 / Math.max(1, N_GREEDY)),
  ];
  console.log(`| ${row.join(' | ')} |`);
  out[id] = { alone: [up, N_SEEDS], rand, greedy, fixed, ms: [t1 - t0, t2 - t1] };
}
writeFileSync(`.tools/levels-${ids.join('-')}.json`, JSON.stringify(out));
