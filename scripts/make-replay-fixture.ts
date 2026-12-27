/**
 * Generates tests/fixtures/replay_rounds.json: 50 rounds played LIVE through the real Round rules (free play and
 * all 24 levels, random seeds in free play, 0-3 random interventions of all fourteen kinds within each level's item set
 * and action limit, a mix of wins and losses), each with its RoundRecord
 * and a hash checkpoint every 10 control steps. The vitest suite and e2e/replay.spec.ts (Chromium, Firefox,
 * WebKit) replay them and compare the hashes.
 *
 *   npx vite-node scripts/make-replay-fixture.ts
 *
 * tests/fixtures/replay_legacy.json was made by version 0.2.0. It proves that old links still play the same: never write it again.
 *
 * The hash covers the whole physical state, so the fixture MUST be regenerated after any change to
 * public/model/g1_sim.xml, public/model/policy.onnx, src/sim/*, src/game/round.ts or the numbers in
 * src/config.ts (items, push, sim, round). Replays of a stale fixture fail by design.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { LEVELS, FREE_PLAY, levelPhysics, rulesOf, type Level } from '../src/game/levels';
import { Round } from '../src/game/round';
import { recordOf, type RoundRecord } from '../src/game/record';
import { Rng } from '../src/sim/rng';
import type { Sim } from '../src/sim/sim';
import { createSim } from '../tests/helpers/assets';
import { poseOf, randomUseFor } from './levels-lib';

export const CHECKPOINT_EVERY = 10;
export const ROUND_COUNT = 50;
export const FIXTURE_SEED = 20240611;
/** Falls kept in the fixture; the rest are wins (random play wins most rounds, so falls are collected until the quota is full). */
export const FALL_QUOTA = 20;

export interface FixtureRound {
  record: RoundRecord;
  /** `sim.hash()` after control steps 10, 20, 30, ... of the live round. */
  checkpoints: string[];
}
/** FNV-1a of a byte string, 8 hex digits. e2e/replay.spec.ts has the same function: keep them in sync. */
const fnv = (bytes: Uint8Array): string => {
  let h = 0x811c9dc5;
  for (const b of bytes) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
};
const root = resolve(import.meta.dirname, '..');
/**
 * What the recorded hashes depend on, hashed in parts so a stale fixture can be told apart from a real
 * browser divergence (and which part changed): the physics model, the policy, the sim/round code, the numbers.
 */
export function fingerprint(cfg: unknown): Record<string, string> {
  const file = (...p: string[]) => new Uint8Array(Buffer.concat(p.map((f) => readFileSync(resolve(root, f)))));
  const text = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
  const c = cfg as { sim: unknown; round: unknown; push: unknown; items: unknown; version: unknown };
  return {
    model: fnv(file('public/model/g1_sim.xml')),
    policy: fnv(file('public/model/policy.onnx')),
    code: fnv(file('src/sim/sim.ts', 'src/sim/world.ts', 'src/sim/phaseTable.ts', 'src/sim/rng.ts', 'src/game/round.ts', 'src/game/record.ts')),
    config: fnv(text({ sim: c.sim, round: c.round, push: c.push, items: c.items, version: c.version })),
    levels: fnv(text(levelPhysics())),
  };
}

export interface ReplayFixture {
  version: string;
  /** See `fingerprint`. */
  fingerprint: Record<string, string>;
  checkpointEvery: number;
  rounds: FixtureRound[];
}

/** Play `n` rounds live (schedule() at random moments, like a player) and record them. */
export async function generateRounds(sim: Sim, n = ROUND_COUNT, fixtureSeed = FIXTURE_SEED): Promise<FixtureRound[]> {
  const rng = new Rng(fixtureSeed);
  const out: FixtureRound[] = [];
  const quota = Math.round((n * FALL_QUOTA) / ROUND_COUNT);
  let fells = 0;
  for (let k = 0; out.length < n; k++) {
    // The first four rounds are free play with 0..3 interventions; after that the rounds cycle through level 0 and the 24 levels.
    const level: Level = k < 4 ? FREE_PLAY : (k % (LEVELS.length + 1) === 0 ? FREE_PLAY : LEVELS[(k % (LEVELS.length + 1)) - 1]!);
    const rnd = Math.floor(rng.next() * 4294967296) >>> 0;
    const seed = level.id === 0 ? rnd : level.seed;
    const count = k < 4 ? k : Math.floor(rng.next() * (level.maxActions + 1)); // 0..maxActions interventions
    const items = level.items;
    const lastMoment = Math.max(100, level.seconds * 50 - 120);
    const moments = Array.from({ length: count }, () => 20 + Math.floor(rng.next() * (lastMoment - 20))).sort((a, b) => a - b);
    const round = new Round(sim);
    round.start(seed, rulesOf(level));
    const checkpoints: string[] = [];
    while (!round.finished) {
      while (moments.length && round.tick >= moments[0]!) {
        moments.shift();
        const item = items[Math.floor(rng.next() * items.length)]!;
        round.schedule(randomUseFor(item, poseOf(sim), rng));
      }
      await round.step();
      if (round.tick % CHECKPOINT_EVERY === 0) checkpoints.push(sim.hash());
    }
    const fell = round.status === 'fell';
    if (fell ? fells >= quota : out.length - fells >= n - quota) continue; // keep the wins/falls mix
    if (fell) fells++;
    out.push({ record: recordOf(round, sim), checkpoints });
  }
  return out;
}

// Run as a script (not when vitest imports generateRounds).
if (!process.env.VITEST) {
  const sim = await createSim();
  const t0 = performance.now();
  const rounds = await generateRounds(sim);
  const { config } = await import('../src/config');
  const fixture: ReplayFixture = { version: config.version, fingerprint: fingerprint(config), checkpointEvery: CHECKPOINT_EVERY, rounds };
  writeFileSync(resolve(import.meta.dirname, '../tests/fixtures/replay_rounds.json'), JSON.stringify(fixture));
  const kinds = new Map<string, number>();
  for (const r of rounds) for (const i of r.record.inputs) { const key = i.kind === 'place' || i.kind === 'throw' ? i.item : i.kind; kinds.set(key, (kinds.get(key) ?? 0) + 1); }
  const fell = rounds.filter((r) => r.record.result === 'fell').length;
  console.log(`wrote ${rounds.length} rounds in ${((performance.now() - t0) / 1000).toFixed(1)} s: ${fell} fell, ${rounds.length - fell} survived`);
  console.log(`inputs per round: ${[0, 1, 2, 3].map((c) => `${c}:${rounds.filter((r) => r.record.inputs.length === c).length}`).join(' ')}`);
  console.log(`kinds: ${[...kinds].map(([k, v]) => `${k}=${v}`).join(' ')}`);
  console.log(`ticks: min ${Math.min(...rounds.map((r) => r.checkpoints.length * CHECKPOINT_EVERY))} max ${Math.max(...rounds.map((r) => r.checkpoints.length * CHECKPOINT_EVERY))}`);
}
