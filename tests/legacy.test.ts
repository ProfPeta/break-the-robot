/** Links made with version 0.2.0 must play exactly as they did: the fixture was recorded by that version and never changes. */
import { describe, expect, it } from 'vitest';
import type { ReplayFixture } from '../scripts/make-replay-fixture';
import { config } from '../src/config';
import { challengeFromHash, challengeToHash, physicsOf } from '../src/game/challenge';
import { recordOf, replay } from '../src/game/record';
import { createSim, fixture } from './helpers/assets';

const legacy = fixture<ReplayFixture>('replay_legacy.json');

describe('version 0.2.0', () => {
  it('is played with the first physics, this version with the second', () => {
    expect(legacy.version).toBe(config.legacyVersion);
    expect(physicsOf(legacy.version)).toBe(1);
    expect(physicsOf(config.version)).toBe(2);
  });

  it('all 50 recorded rounds replay to the same state, step by step', async () => {
    const sim = await createSim(1);
    for (const { record, checkpoints } of legacy.rounds) {
      const seen: string[] = [];
      const r = await replay(sim, record, { onTick: (rd) => rd.tick % legacy.checkpointEvery === 0 && seen.push(sim.hash()) });
      expect(r.hash).toBe(record.finalHash);
      expect(seen).toEqual(checkpoints);
      expect(r.matches).toBe(true);
      expect(recordOf(r.round, sim)).toEqual(record);
    }
  });

  it('its links still open, and give back the same inputs', () => {
    for (const { record } of legacy.rounds) {
      const back = challengeFromHash(challengeToHash(record));
      expect(back).toEqual({ ok: true, value: { v: record.v, level: record.level, seed: record.seed, inputs: record.inputs } });
    }
  });
});
