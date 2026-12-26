/** The force light reads the simulation: it must follow the interventions, stay on one scale, and change nothing. */
import { expect, it } from 'vitest';
import { createContactState, extractContactEvents } from '../src/audio/contacts';
import { config } from '../src/config';
import { replay, type RoundRecord } from '../src/game/record';
import { costOf } from '../src/game/round';
import { ForceTracker } from '../src/render/force';
import { createSim, fixture } from './helpers/assets';

const { rounds } = fixture<{ rounds: { record: RoundRecord }[] }>('replay_rounds.json');

it('lights follow the recorded rounds: same hashes, no light before the first intervention, never above what was scored', async () => {
  const sim = await createSim();
  const seen = { push: 0, item: 0, ground: 0 };
  const rows: string[] = [];
  for (const { record } of rounds.slice(0, 30)) {
    const contacts = createContactState();
    const force = new ForceTracker(sim);
    const peak = { player: 0, ground: 0, newtons: 0 };
    let early = 0;
    const res = await replay(sim, record, {
      onTick: (round) => {
        const f = force.step(round, extractContactEvents(sim, contacts));
        const first = record.inputs[0]?.tick ?? Infinity;
        if (round.tick <= first) early += f.lights.length;
        peak.newtons = Math.max(peak.newtons, f.newtons);
        for (const l of f.lights) {
          expect(l.p).toBeGreaterThan(0);
          expect(l.p).toBeLessThanOrEqual(1);
          if (l.ground) peak.ground = Math.max(peak.ground, l.p);
          else peak.player = Math.max(peak.player, l.impulse);
        }
      },
    });
    expect(res.matches).toBe(true); // reading the forces changed nothing
    expect(early).toBe(0);
    const most = Math.max(0, ...record.inputs.map((i) => costOf(i)));
    expect(peak.player).toBeLessThanOrEqual(most + 0.06); // the score is rounded to 0.1
    const only = record.inputs.every((i) => i.kind === 'push');
    if (only && record.inputs.length) {
      expect(Math.abs(peak.player - most)).toBeLessThan(0.06);
      seen.push++;
    }
    if (record.inputs.some((i) => i.kind === 'throw' || i.kind === 'place') && peak.player > 0) seen.item++;
    if (record.result === 'fell') {
      expect(peak.ground).toBeGreaterThan(0.05);
      seen.ground++;
    }
    rows.push(`${record.result} ${record.inputs.map((i) => ('item' in i ? i.item : i.kind)).join('+')} most ${most} player ${peak.player.toFixed(1)} ground ${(peak.ground * config.fullScale).toFixed(0)} N·s peak ${peak.newtons.toFixed(0)} N`);
  }
  if (process.env.BTR_VERBOSE) (await import('node:fs')).writeFileSync(process.env.BTR_VERBOSE, rows.join('\n'));
  expect(seen.push).toBeGreaterThan(0);
  expect(seen.item).toBeGreaterThan(3);
  expect(seen.ground).toBeGreaterThan(3);
});
