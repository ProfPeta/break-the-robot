import { beforeAll, describe, expect, it } from 'vitest';
import { challengeFromHash, challengeToHash, decodeChallenge, encodeChallenge } from '../src/game/challenge';
import { levelById } from '../src/game/levels';
import { recordOf, replay } from '../src/game/record';
import { Round } from '../src/game/round';
import type { Sim } from '../src/sim/sim';
import { CHECKPOINT_EVERY, generateRounds, type FixtureRound } from '../scripts/make-replay-fixture';
import { createSim } from './helpers/assets';

let sim: Sim;
let rounds: FixtureRound[];

describe('round records and replay (headless, Node)', () => {
  beforeAll(async () => {
    sim = await createSim();
    // 50 rounds played live, with a seed that differs from the committed browser fixture.
    rounds = await generateRounds(sim, 50, 4242);
  });

  it('the 50 live rounds cover wins, losses, 0-3 inputs and all fourteen kinds', () => {
    const kinds = new Set<string>();
    for (const r of rounds) for (const i of r.record.inputs) kinds.add(i.kind === 'place' || i.kind === 'throw' ? i.item : i.kind);
    expect([...kinds].sort()).toEqual(['ball', 'banana', 'bar', 'bowl', 'cake', 'crate', 'fish', 'ice', 'jack', 'pan', 'push', 'swing', 'vacuum', 'wind']);
    expect(new Set(rounds.map((r) => r.record.inputs.length))).toEqual(new Set([0, 1, 2, 3]));
    const fell = rounds.filter((r) => r.record.result === 'fell').length;
    console.log(`live rounds: ${fell} fell, ${rounds.length - fell} survived`);
    expect(fell).toBeGreaterThan(5);
    expect(rounds.length - fell).toBeGreaterThan(5);
  });

  it('the 50 live rounds cover free play and all 24 levels', () => {
    expect(new Set(rounds.map((r) => r.record.level))).toEqual(new Set(Array.from({ length: 25 }, (_, i) => i)));
    for (const r of rounds) if (r.record.level > 0) expect(r.record.inputs.length).toBeLessThanOrEqual(levelById(r.record.level)!.maxActions);
  });

  it('record -> replay gives the same final hash, result, fall tick, score and hash checkpoints for 50 rounds', async () => {
    let bad = 0;
    for (const { record, checkpoints } of rounds) {
      const seen: string[] = [];
      const r = await replay(sim, record, { onTick: (rd) => rd.tick % CHECKPOINT_EVERY === 0 && seen.push(sim.hash()) });
      if (!r.matches || r.hash !== record.finalHash || seen.join() !== checkpoints.join()) bad++;
      expect(r.hash).toBe(record.finalHash);
      expect(r.round.status).toBe(record.result);
      expect(r.round.fallTick).toBe(record.fallTick);
      expect(r.round.impulse).toBe(record.score);
      expect(seen).toEqual(checkpoints);
    }
    expect(bad).toBe(0);
  });

  it('encode -> decode -> replay round-trips to the same hash (inputs survive the wire bit for bit)', async () => {
    let bytes = 0;
    let maxChars = 0;
    for (const { record } of rounds) {
      const s = encodeChallenge(record);
      bytes += s.length;
      maxChars = Math.max(maxChars, s.length);
      const d = decodeChallenge(s);
      if (!d.ok) throw new Error(d.reason);
      expect(d.value).toEqual({ v: record.v, level: record.level, seed: record.seed, inputs: record.inputs });
      const h = challengeFromHash(challengeToHash(record));
      expect(h).toEqual(d);
      const r = await replay(sim, d.value);
      expect(r.hash).toBe(record.finalHash);
      expect(r.round.impulse).toBe(record.score);
    }
    console.log(`challenge strings: mean ${(bytes / rounds.length).toFixed(0)} chars, max ${maxChars}`);
  });

  it('a changed record does not match', async () => {
    const { record } = rounds.find((r) => r.record.inputs.length > 0)!;
    const other = await replay(sim, { ...record, seed: record.seed ^ 1 });
    expect(other.matches).toBe(false);
    const noInputs = await replay(sim, { ...record, inputs: [] });
    expect(noInputs.matches).toBe(false);
  });

  it('recordOf refuses a round that is still running', async () => {
    const r = new Round(sim);
    r.start(1);
    await r.step();
    expect(() => recordOf(r, sim)).toThrow();
  });
});
