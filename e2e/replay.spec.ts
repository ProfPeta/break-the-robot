/**
 * Cross-browser determinism: replays the 50 rounds recorded in Node (tests/fixtures/replay_rounds.json,
 * made by scripts/make-replay-fixture.ts) with the browser's own MuJoCo WASM + ONNX Runtime and asserts that
 * every final hash equals the recorded one. On a mismatch the failure names the round, the first tick whose
 * hash differs (the fixture has a checkpoint every 10 control steps) and the number of diverging rounds.
 *
 * Uses an independent Sim loaded through the dev server's modules in a blank page (not the running game).
 * ROUNDS=n limits the number of rounds (default: all).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { config } from '../src/config';
import { levelPhysics } from '../src/game/levels';
import type { ReplayFixture } from '../scripts/make-replay-fixture';

const read = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, '../tests/fixtures', name), 'utf8')) as ReplayFixture;
const current = read('replay_rounds.json');
/** Recorded by version 0.2.0 and never written again: old links must play as they did. */
const legacy = read('replay_legacy.json');
/** Same as `fingerprint` in scripts/make-replay-fixture.ts (keep in sync): tells a stale fixture from a real divergence. */
const fnv = (bytes: Uint8Array): string => {
  let h = 0x811c9dc5;
  for (const b of bytes) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
};
const staleParts = (): string[] => {
  const file = (...p: string[]) => new Uint8Array(Buffer.concat(p.map((f) => readFileSync(resolve(import.meta.dirname, '..', f)))));
  const c = config;
  const now: Record<string, string> = {
    model: fnv(file('public/model/g1_sim.xml')),
    policy: fnv(file('public/model/policy.onnx')),
    code: fnv(file('src/sim/sim.ts', 'src/sim/world.ts', 'src/sim/phaseTable.ts', 'src/sim/rng.ts', 'src/game/round.ts', 'src/game/record.ts')),
    config: fnv(new TextEncoder().encode(JSON.stringify({ sim: c.sim, round: c.round, push: c.push, items: c.items, version: c.version }))),
    levels: fnv(new TextEncoder().encode(JSON.stringify(levelPhysics()))),
  };
  return Object.keys(now).filter((k) => now[k] !== current.fingerprint[k]);
};

const COUNT = Math.min(Number(process.env.ROUNDS ?? current.rounds.length), current.rounds.length);

interface Outcome { index: number; hash: string; firstBadTick: number | null; matches: boolean; ms: number }

for (const [fixture, physics] of [[current, 2], [legacy, 1]] as const) test(`${COUNT} recorded rounds of version ${fixture.version} replay to the recorded hash in the browser engine`, async ({ page }, info) => {
  // A blank page on the dev server's origin: module imports work, the game does not run next to the test.
  await page.route('**/__replay_blank.html', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>replay</title>' }));
  await page.goto('/__replay_blank.html');
  const rounds = fixture.rounds.slice(0, COUNT);

  // The first visit may make Vite re-optimise its dependencies and reload the page; retry once if that happens.
  const run = () => page.evaluate(
    async ({ rounds, every, physics }) => {
      const load = new Function('p', 'return import(p)') as (p: string) => Promise<any>;
      const { loadSim } = await load('/src/loadSim.ts');
      const { replay } = await load('/src/game/record.ts');
      const sim = await loadSim(undefined, physics);
      const out: Outcome[] = [];
      for (let index = 0; index < rounds.length; index++) {
        const { record, checkpoints } = rounds[index]!;
        const seen: string[] = [];
        const t0 = performance.now();
        const r = await replay(sim, record, { onTick: (rd: any) => { if (rd.tick % every === 0) seen.push(sim.hash()); } });
        let firstBadTick: number | null = null;
        for (let k = 0; k < Math.max(seen.length, checkpoints.length); k++) {
          if (seen[k] !== checkpoints[k]) { firstBadTick = (k + 1) * every; break; }
        }
        out.push({ index, hash: r.hash, firstBadTick, matches: r.hash === record.finalHash && r.matches, ms: performance.now() - t0 });
      }
      return out;
    },
    { rounds, every: fixture.checkpointEvery, physics },
  );
  let outcomes: Outcome[];
  try {
    outcomes = await run();
  } catch (e) {
    if (!String(e).includes('Execution context was destroyed')) throw e;
    await page.goto('/__replay_blank.html');
    outcomes = await run();
  }

  const bad = outcomes.filter((o) => !o.matches);
  const secs = outcomes.reduce((a, o) => a + o.ms, 0) / 1000;
  console.log(`[${info.project.name}] ${outcomes.length - bad.length}/${outcomes.length} rounds replayed to the recorded final hash (${secs.toFixed(1)} s)`);
  const stale = physics === 2 ? staleParts() : [];
  if (bad.length && stale.length) {
    console.log(`[${info.project.name}] NOTE: the fixture is STALE (${stale.join(', ')} changed since it was generated), so judge nothing yet. Regenerate: npx vite-node scripts/make-replay-fixture.ts`);
  } else if (bad.length) {
    console.log(`[${info.project.name}] the fixture is current (model, policy, code and config unchanged), so these are real browser differences`);
  }
  for (const o of bad) {
    const rec = rounds[o.index]!.record;
    console.log(`[${info.project.name}] DIVERGED round ${o.index} (level ${rec.level}, seed ${rec.seed}, ${rec.inputs.map((i) => i.kind).join('+') || 'no input'}, ${rec.result}): recorded ${rec.finalHash}, got ${o.hash}, first differing checkpoint at tick ${o.firstBadTick} (first input at tick ${rec.inputs[0]?.tick ?? '-'})`);
  }
  expect(bad.map((o) => o.index), `diverging rounds in ${info.project.name}`).toEqual([]);
});
