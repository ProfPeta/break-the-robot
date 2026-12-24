/**
 * Full-round balance simulation: random players and simple greedy players, through the real Round rules.
 *   RANDOM=500 GREEDY=150 npx vite-node scripts/balance-run.ts
 * Writes .tools/balance-run.json with the raw per-round results and prints the summary.
 */
import { writeFileSync } from 'node:fs';
import { config } from '../src/config';
import { Round, type NewIntervention } from '../src/game/round';
import { Rng } from '../src/sim/rng';
import { createSim } from '../tests/helpers/assets';
import { ITEMS, cost, randomUse, robotPose, trial } from './balance-lib';
import type { Sim } from '../src/sim/sim';

const NR = Number(process.env.N_RANDOM ?? 500);
const NG = Number(process.env.N_GREEDY ?? 150);
const M = Number(process.env.M ?? 4); // greedy: candidate uses tried per item at each decision
const sim = await createSim();
const S0 = Number(process.env.SEED0 ?? 0);
const rng = new Rng(2024 + S0);

interface Result { policy: string; seed: number; fell: boolean; score: number; items: string[]; last: string | null; seconds: number }

/** Three decision moments between 1 s and 17 s, sorted. */
const decisionTicks = (r: Rng) => [0, 0, 0].map(() => 50 + Math.floor(r.next() * 800)).sort((a, b) => a - b);

async function play(policy: 'random' | 'greedy', seed: number): Promise<Result> {
  const round = new Round(sim);
  round.start(seed);
  const times = decisionTicks(rng);
  const used: string[] = [];
  while (!round.finished) {
    if (times.length && round.tick >= times[0]! && round.canAct) {
      times.shift();
      const iv = policy === 'random' ? randomUse(ITEMS[Math.floor(rng.next() * ITEMS.length)]!, robotPose(sim), rng) : await greedyChoice(sim);
      if (round.schedule(iv)) used.push(iv.kind === 'place' || iv.kind === 'throw' ? iv.item : iv.kind);
    } else if (times.length && !round.canAct) times.length = 0;
    await round.step();
  }
  return { policy, seed, fell: round.status === 'fell', score: round.impulse, items: used, last: used.length ? used[used.length - 1]! : null, seconds: round.seconds };
}

/** Try M random uses of every item from here; pick the cheapest that topples the robot, else the most destabilising. */
async function greedyChoice(s: Sim): Promise<NewIntervention> {
  const snap = s.snapshot();
  let best: { iv: NewIntervention; value: number } | null = null;
  for (const item of ITEMS) {
    for (let k = 0; k < M; k++) {
      s.restore(snap);
      const iv = randomUse(item, robotPose(s), rng);
      const o = await trial(s, snap, iv, 150);
      const value = (o.fell ? 1000 : 100 * (1 - o.minUp)) - cost(iv);
      if (!best || value > best.value) best = { iv, value };
    }
  }
  s.restore(snap);
  return best!.iv;
}

const results: Result[] = [];
const t0 = performance.now();
for (let i = 0; i < NR; i++) {
  results.push(await play('random', 1000 + S0 + i));
  if (i % 100 === 99) console.log(`random ${i + 1}/${NR}  ${((performance.now() - t0) / 1000).toFixed(0)} s`);
}
for (let i = 0; i < NG; i++) {
  results.push(await play('greedy', 5000 + S0 + i));
  if (i % 10 === 9) console.log(`greedy ${i + 1}/${NG}  ${((performance.now() - t0) / 1000).toFixed(0)} s`);
}
writeFileSync(process.env.OUT ?? '.tools/balance-run.json', JSON.stringify(results));

const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const median = (a: number[]) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)]! : NaN; };
for (const policy of ['random', 'greedy']) {
  const rs = results.filter((r) => r.policy === policy);
  const wins = rs.filter((r) => r.fell);
  console.log(`\n${policy}: ${rs.length} rounds, player knocks the robot down in ${((100 * wins.length) / rs.length).toFixed(0)}% (robot wins ${rs.length - wins.length})`);
  console.log(`  score on a win: mean ${mean(wins.map((r) => r.score)).toFixed(1)} N·s, median ${median(wins.map((r) => r.score)).toFixed(1)} N·s, min ${Math.min(...wins.map((r) => r.score)).toFixed(1)}`);
  const by: Record<string, { used: number; won: number }> = {};
  for (const r of rs) for (const it of r.items) (by[it] ??= { used: 0, won: 0 }).used++;
  for (const r of wins) if (r.last) by[r.last]!.won++;
  console.log('  item        times used   times it was the last item before a fall');
  for (const it of Object.keys(by).sort()) console.log(`  ${it.padEnd(10)} ${String(by[it]!.used).padStart(8)}   ${String(by[it]!.won).padStart(8)}`);
}
console.log(`\nconfig round: ${config.round.interventions} interventions in ${config.round.seconds} s`);
