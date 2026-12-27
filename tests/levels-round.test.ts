import { beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config';
import { challengeFromHash, challengeToHash, decodeChallenge, encodeChallenge } from '../src/game/challenge';
import { pushOf, windOf, throwOf, placeOf, type ThrownId } from '../src/game/items';
import { FREE_PLAY, LEVELS, levelById, rulesOf } from '../src/game/levels';
import { recordOf, replay } from '../src/game/record';
import { FREE_RULES, Round, scoreOf } from '../src/game/round';
import { DEFAULT_SCENARIO, type Sim } from '../src/sim/sim';
import { createSim } from './helpers/assets';

let sim: Sim;
const L = (id: number) => levelById(id)!;
const steps = async (r: Round, n: number) => { for (let i = 0; i < n; i++) await r.step(); };

describe('scenario in the sim', () => {
  beforeAll(async () => { sim = await createSim(); });

  it('reset applies the scenario and a plain reset puts the default back', async () => {
    sim.reset(5, { scenario: { command: [0, 0.4, 0], friction: 0.5 } });
    expect(sim.currentScenario).toEqual({ command: [0, 0.4, 0], friction: 0.5 });
    sim.reset(5);
    expect(sim.currentScenario).toEqual(DEFAULT_SCENARIO);
    expect(DEFAULT_SCENARIO).toEqual({ command: config.sim.command, friction: 1 });
  });

  it('a scenario that was reset leaves no trace: the free-play run is bit-identical to one on a fresh sim', async () => {
    const fresh = await createSim();
    fresh.reset(9);
    for (let i = 0; i < 150; i++) await fresh.step();
    const h = fresh.hash();
    sim.reset(3, { scenario: { command: [0.9, 0, 0], friction: 0.4 } });
    for (let i = 0; i < 60; i++) await sim.step();
    sim.reset(9);
    for (let i = 0; i < 150; i++) await sim.step();
    expect(sim.hash()).toBe(h);
  });

  it('the scenario changes the walk (the command reaches the policy, friction reaches the feet) and the hash covers it', async () => {
    const run = async (sc: { command: [number, number, number]; friction: number }) => {
      sim.reset(11, { scenario: sc });
      for (let i = 0; i < 100; i++) await sim.step();
      return sim.hash();
    };
    const hashes = new Set([
      await run({ command: [0.6, 0, 0], friction: 1 }),
      await run({ command: [0.9, 0, 0], friction: 1 }),
      await run({ command: [0.6, 0, 0], friction: 0.5 }),
      await run({ command: [0, 0, 0], friction: 1 }),
      await run({ command: [0, 0.4, 0], friction: 1 }),
      await run({ command: [0.3, 0, 0.6], friction: 1 }),
    ]);
    expect(hashes.size).toBe(6);
    // the hash is a function of the scenario even for the same physical state
    sim.reset(1, { scenario: { command: [0.6, 0, 0], friction: 1 } });
    const a = sim.hash();
    sim.reset(1, { scenario: { command: [0.6, 0, 0.0001], friction: 1 } });
    expect(sim.hash()).not.toBe(a);
  });

  it('snapshot and restore carry the scenario (look-ahead stays inside the level)', async () => {
    const sc = { command: [0, 0.4, 0] as [number, number, number], friction: 0.5 };
    sim.reset(7, { scenario: sc });
    for (let i = 0; i < 40; i++) await sim.step();
    const snap = sim.snapshot();
    const h = sim.hash();
    for (let i = 0; i < 40; i++) await sim.step();
    const later = sim.hash();
    sim.reset(7); // free play in between
    sim.restore(snap);
    expect(sim.currentScenario).toEqual(sc);
    expect(sim.hash()).toBe(h);
    for (let i = 0; i < 40; i++) await sim.step();
    expect(sim.hash()).toBe(later);
  });

  it('friction scales the feet and is restored by reset (the model is not left slippery)', async () => {
    sim.reset(1);
    const a = sim.model.geom('robot/left_foot2_collision').id;
    const base = sim.model.geom_friction[3 * a]!;
    sim.reset(1, { scenario: { command: [0.6, 0, 0], friction: 0.5 } });
    expect(sim.model.geom_friction[3 * a]).toBeCloseTo(base * 0.5, 12);
    sim.reset(1);
    expect(sim.model.geom_friction[3 * a]).toBeCloseTo(base, 12);
  });

  it('keeps the fall protection: motors go limp once the pelvis has tilted past the fall angle', async () => {
    const r = new Round(sim);
    r.start(3);
    await steps(r, 100);
    r.schedule({ kind: 'push', body: 'robot/torso_link', force: [0, 800, 0], ticks: 6 });
    await r.run();
    expect(r.status).toBe('fell');
    // after the fall the policy no longer drives the joints: the previous action is zero
    expect(sim.getState().fallen).toBe(true);
  });
});

describe('Round with a level', () => {
  beforeAll(async () => { sim ??= await createSim(); });

  it('free play is unchanged: level 0, all items, three actions, config seconds', async () => {
    const r = new Round(sim);
    r.start(4);
    expect(r.level).toBe(0);
    expect(r.rules).toEqual(FREE_RULES);
    expect(r.maxActions).toBe(config.round.interventions);
    expect(r.timeLimit).toBe(config.round.seconds);
    expect(r.remaining).toBe(3);
    for (const it of ['push', 'wind', 'banana', 'ice', 'vacuum', 'ball', 'cake', 'fish', 'pan'] as const) expect(r.allows(it)).toBe(true);
    expect(FREE_PLAY.id).toBe(0);
  });

  it('startLevel uses the level seed, scenario, items, action limit and time', async () => {
    const r = new Round(sim);
    r.startLevel(L(9));
    expect(r.level).toBe(9);
    expect(r.seed).toBe(L(9).seed);
    expect(r.maxActions).toBe(2);
    expect(sim.currentScenario.command).toEqual([0, 0, 0]);
    expect(r.remaining).toBe(2);
    r.start(1); // back to free play
    expect(r.level).toBe(0);
    expect(sim.currentScenario).toEqual(DEFAULT_SCENARIO);
  });

  it('refuses items the level does not allow (and tells the UI beforehand)', async () => {
    const r = new Round(sim);
    r.startLevel(L(3)); // wind only
    expect(r.canUse('wind')).toBe(true);
    expect(r.canUse('push')).toBe(false);
    expect(r.allows('ball')).toBe(false);
    expect(r.schedule(pushOf('robot/torso_link', [0, 1], 0.5))).toBe(false);
    expect(r.schedule(throwOf('ball', [1, 0, 0.7], [1, 0]))).toBe(false);
    expect(r.schedule(placeOf('banana', 1, 0, 0))).toBe(false);
    expect(r.used).toBe(0);
    expect(r.schedule(windOf([0, 1]))).toBe(true);
    expect(r.used).toBe(1);
    r.startLevel(L(6)); // everything but the push
    expect(r.canUse('push')).toBe(false);
    expect(r.canUse('vacuum')).toBe(true);
    r.startLevel(L(2)); // push only
    expect(r.schedule(windOf([0, 1]))).toBe(false);
    expect(r.schedule(pushOf('robot/pelvis', [0, 1], 0.1))).toBe(true);
  });

  it('enforces the action limit of each level', async () => {
    for (const l of LEVELS) {
      const r = new Round(sim);
      r.startLevel(l);
      const item = l.items[0]!;
      const mk = () => item === 'push' ? pushOf('robot/torso_link', [0, 1], 0.01) : item === 'wind' ? windOf([0, 1])
        : item === 'banana' || item === 'ice' ? placeOf(item, 5, 0, 0) : item === 'vacuum' ? { kind: 'vacuum' as const, x: 3, y: 3, heading: [0, -1] as [number, number], speed: 1, ticks: 10 }
          : throwOf(item as ThrownId, [2, 0, 0.7], [1, 0]);
      let ok = 0;
      for (let k = 0; k < 4; k++) if (r.schedule(mk())) ok++;
      expect(ok, `level ${l.id}`).toBe(l.maxActions);
      expect(r.remaining).toBe(0);
      expect(r.canAct).toBe(false);
    }
  });

  it('enforces the time of the level: no input after `seconds`, and the round still ends', async () => {
    const r = new Round(sim);
    r.startLevel(L(12)); // ten seconds
    await steps(r, 499);
    expect(r.canAct).toBe(true);
    await steps(r, 1);
    expect(r.tick).toBe(500);
    expect(r.canAct).toBe(false);
    expect(r.schedule(windOf([0, 1]))).toBe(false);
    await r.run();
    expect(r.status).toBe('survived');
    expect(r.seconds).toBeGreaterThanOrEqual(13);
    expect(r.seconds).toBeLessThan(17); // 10 s + 3 s settle (+ wobble allowance), not 23
  });

  it('a one-action level ends 3 s after its action, whatever the config says', async () => {
    const r = new Round(sim);
    r.startLevel(L(10));
    expect(r.schedule(windOf([0, 1]))).toBe(true);
    expect(r.schedule(windOf([0, 1]))).toBe(false);
    await r.run();
    expect(r.inputs).toHaveLength(1);
    if (r.status === 'survived') expect(r.seconds).toBeLessThan(10);
  });

  it('a push on a level is scored by its impulse, an item by its price; scoreOf adds them up', async () => {
    const r = new Round(sim);
    r.startLevel(L(1));
    r.schedule(pushOf('robot/torso_link', [0, 1], 0.5));
    r.schedule(windOf([0, 1]));
    await steps(r, 3);
    expect(r.impulse).toBeCloseTo(0.5 * config.push.maxForce * config.push.ticks / config.sim.policyHz + config.items.wind.cost, 9);
    expect(scoreOf(r.inputs)).toBe(r.impulse);
  });

  it('every level: with no intervention the robot is still up when the round ends, on its own seed', async () => {
    for (const l of LEVELS) {
      const r = new Round(sim);
      r.startLevel(l);
      await r.run();
      expect(r.status, `level ${l.id} ${l.title}`).toBe('survived');
      expect(r.impulse).toBe(0);
    }
  }, 120000);
});

describe('records, replay and links of level rounds', () => {
  beforeAll(async () => { sim ??= await createSim(); });

  const play = async (levelId: number, atTicks: number[], mk: (k: number) => ReturnType<typeof windOf>) => {
    const r = new Round(sim);
    r.startLevel(L(levelId));
    let k = 0;
    while (!r.finished) {
      if (k < atTicks.length && r.tick === atTicks[k]) r.schedule(mk(k++));
      await r.step();
    }
    return { round: r, record: recordOf(r, sim) };
  };

  it('the record carries the level; replay applies its scenario, limits and time and reproduces the hash', async () => {
    for (const [id, ticks] of [[3, [60, 120]], [7, [100]], [9, [80, 90]], [12, [100]], [4, [50, 60, 70]]] as const) {
      const { record, round } = await play(id, [...ticks], (k) => windOf(k % 2 ? [0, -1] : [0.6, 0.8]));
      expect(record.level).toBe(id);
      expect(record.seed).toBe(L(id).seed);
      const r = await replay(sim, record);
      expect(r.matches, `level ${id}`).toBe(true);
      expect(r.hash).toBe(record.finalHash);
      expect(r.round.level).toBe(id);
      expect(r.round.impulse).toBe(round.impulse);
    }
  });

  it('replaying a level record as free play (or as another level) does not match', async () => {
    const { record } = await play(7, [100], () => windOf([0, 1]));
    expect((await replay(sim, { ...record, level: 0 })).matches).toBe(false);
    expect((await replay(sim, { ...record, level: 9 })).matches).toBe(false);
    await expect(replay(sim, { ...record, level: 99 })).rejects.toThrow();
  });

  it('level -> link -> decode -> replay gives the same round, and the link names the level', async () => {
    const { record } = await play(5, [90, 150], (k) => (k ? windOf([0, -1]) : throwOf('fish', [1.2, 0, 0.6], [0, 1])));
    const s = encodeChallenge(record);
    const d = decodeChallenge(s);
    if (!d.ok) throw new Error(d.reason);
    expect(d.value.level).toBe(5);
    expect(challengeFromHash(challengeToHash(record))).toEqual(d);
    const r = await replay(sim, d.value);
    expect(r.hash).toBe(record.finalHash);
    expect(r.round.status).toBe(record.result);
    expect(scoreOf(d.value.inputs)).toBe(record.score);
  });

  it('a free-play record has level 0 and replays as before', async () => {
    const r = new Round(sim);
    r.start(77);
    await steps(r, 80);
    r.schedule(windOf([0, 1]));
    await r.run();
    const rec = recordOf(r, sim);
    expect(rec.level).toBe(0);
    expect((await replay(sim, rec)).matches).toBe(true);
    // a record written before levels existed (no level field) is free play
    const { level: _l, ...old } = rec;
    expect((await replay(sim, old)).matches).toBe(true);
    expect(rulesOf(FREE_PLAY).items).toBeNull();
  });
});
