import { beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config';
import { ITEM_ORDER, placeOf, pushOf } from '../src/game/items';
import { Round } from '../src/game/round';
import {
  SHIFT, dailySeed, newShift, offerDue, offers, readShiftBest, roundSeed, settle, shiftFromHash, shiftRules, shiftToHash, takeChange, waveOf, writeShiftBest, type ShiftState,
} from '../src/game/shift';
import { MAX_ROBOTS } from '../src/sim/world';
import { SCENARIO_LIMITS, type Sim } from '../src/sim/sim';
import { createSim } from './helpers/assets';

describe('the robots of a shift', () => {
  it('follow from the seed, start simple, and stay within what the simulation can do', () => {
    for (let seed = 0; seed < 60; seed++) {
      expect(waveOf(seed, 1)).toEqual({ robots: 1, speed: 0.6, mass: 1, friction: 1, label: '' });
      for (let n = 1; n <= 60; n++) {
        const w = waveOf(seed, n);
        expect(waveOf(seed, n)).toEqual(w);
        expect(w.robots).toBeGreaterThanOrEqual(1);
        expect(w.robots).toBeLessThanOrEqual(n < 4 ? 1 : n < 10 ? 2 : MAX_ROBOTS);
        expect(w.speed).toBeLessThanOrEqual(SCENARIO_LIMITS.command.vx[1]);
        expect(w.mass).toBeLessThanOrEqual(1.6);
        expect(w.label).not.toMatch(/!/);
      }
    }
  });
  it('differ from seed to seed', () => {
    const plan = (seed: number) => Array.from({ length: 12 }, (_, i) => waveOf(seed, i + 1).label).join('|');
    expect(new Set(Array.from({ length: 30 }, (_, s) => plan(s))).size).toBeGreaterThan(20);
  });
});

describe('the account', () => {
  it('a fall gives force back, one intervention a little more, a robot that passes costs a pass', () => {
    const s = newShift(1);
    const one = settle(s, { robots: 1, down: 1, spent: 40, used: 1 });
    expect(one.back).toBe(SHIFT.refund + SHIFT.clean);
    expect(one.state).toMatchObject({ left: SHIFT.reserve - 40 + one.back, stopped: 1, passes: 3, round: 2 });
    expect(settle(s, { robots: 1, down: 1, spent: 40, used: 2 }).back).toBe(SHIFT.refund);
    const half = settle(s, { robots: 2, down: 1, spent: 20, used: 1 });
    expect(half).toMatchObject({ passed: 1, back: SHIFT.refund, over: false });
    expect(half.state.passes).toBe(2);
    expect(settle(s, { robots: 3, down: 0, spent: 0, used: 0 })).toMatchObject({ passed: 3, over: true });
    expect(s).toEqual(newShift(1)); // nothing was changed in place
  });
  it('never leaves the player without anything to use', () => {
    const r = settle(newShift(1), { robots: 1, down: 0, spent: 150, used: 4 });
    expect(r.state.left).toBe(SHIFT.least);
    expect(SHIFT.tools.some((t) => t !== 'push' && config.items[t].cost <= SHIFT.least)).toBe(true);
  });
});

describe('changes', () => {
  it('come after every second round, three different ones, and can be taken until none is left', () => {
    for (let seed = 1; seed < 40; seed++) {
      let s: ShiftState = newShift(seed);
      expect(offerDue(s)).toBe(false);
      for (let k = 0; k < 30; k++) {
        s = settle(s, { robots: 1, down: 1, spent: 10, used: 1 }).state;
        expect(offerDue(s)).toBe(s.round % 2 === 1);
        if (!offerDue(s)) continue;
        const o = offers(s);
        expect(offers(s)).toEqual(o);
        expect(o.length).toBe(3);
        expect(new Set(o.map((c) => c.id)).size).toBe(3);
        for (const c of o) expect(`${c.title} ${c.text}`).not.toMatch(/!|undefined/);
        s = takeChange(s, o[k % 3]!.id);
        expect(offerDue(s)).toBe(false);
        expect(new Set(s.tools).size).toBe(s.tools.length);
        expect(s.tools).toEqual(ITEM_ORDER.filter((i) => s.tools.includes(i)));
        for (const p of Object.values(s.price)) expect(p).toBeGreaterThan(0.3);
        expect(s.friction).toBeGreaterThanOrEqual(0.5);
        expect(s.line).toBeLessThanOrEqual(13);
      }
    }
  });
  it('a new thing costs what its group costs, and nonsense is refused', () => {
    const s = takeChange(takeChange(newShift(1), 'floor'), 'tool:crate');
    expect(s.price.crate).toBe(0.75);
    expect(() => takeChange(s, 'tool:crate')).toThrow();
    expect(() => takeChange(s, 'nope')).toThrow();
  });
});

describe('links, the day and the best', () => {
  it('round-trip, and anything else is ignored', () => {
    expect(shiftFromHash(shiftToHash(4294967295, 12))).toEqual({ seed: 4294967295, stopped: 12 });
    for (const bad of ['', '#s=', '#s=1', '#s=1.', '#s=-1.2', '#s=4294967296.1', '#s=1.99999', '#c=abc', '#s=1.2x', null, 5, `#s=${'1'.repeat(500)}.1`]) expect(shiftFromHash(bad)).toBeNull();
  });
  it('one seed per UTC day', () => {
    expect(dailySeed(new Date('2026-12-27T23:59:59Z'))).toBe(20261227);
    expect(dailySeed(new Date('2026-12-28T00:00:00Z'))).toBe(20261228);
  });
  it('the best survives broken storage', () => {
    const box = new Map<string, string>();
    const st = { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => void box.set(k, v) };
    expect(readShiftBest(st)).toBe(0);
    writeShiftBest(st, 9);
    expect(readShiftBest(st)).toBe(9);
    box.set('btr.shift', 'x');
    expect(readShiftBest(st)).toBe(0);
    const broken = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); } };
    expect(readShiftBest(broken)).toBe(0);
    expect(() => writeShiftBest(broken, 1)).not.toThrow();
  });
});

describe('a round of a shift in the simulation', () => {
  let sim: Sim;
  beforeAll(async () => { sim = await createSim(); });
  const start = (s: ShiftState) => {
    const r = new Round(sim);
    r.start(roundSeed(s), shiftRules(s));
    return r;
  };
  it('a robot that is left alone walks over the line', async () => {
    const r = start(newShift(3));
    await r.run();
    expect(r.crossed).toBe(true);
    expect(r.status).toBe('survived');
    expect(sim.data.xpos[3 * sim.robot(0).pelvis]!).toBeGreaterThan(SHIFT.line);
  });
  it('the reserve is the limit: a push takes what is left, an item that costs more is refused', async () => {
    const r = start({ ...newShift(3), left: 30 });
    expect(r.canUse('banana')).toBe(true);
    expect(r.schedule(pushOf('robot/torso_link', [1, 0], 0.1))).toBe(true);
    await r.step();
    expect(r.canUse('banana')).toBe(false);
    expect(r.schedule(placeOf('banana', 1, 0, 0))).toBe(false);
    expect(r.schedule(pushOf('robot/torso_link', [0, 1], 1))).toBe(true);
    await r.step();
    expect(r.impulse).toBeGreaterThan(29.9);
    expect(r.impulse).toBeLessThanOrEqual(30);
    expect(r.canAct && r.canUse('push')).toBe(false);
  });
  it('a price cut is what the player pays', async () => {
    const r = start(takeChange(newShift(3), 'floor'));
    r.schedule(placeOf('banana', 1, 0, 0));
    await r.step();
    expect(r.impulse).toBe(config.items.banana.cost * 0.75);
  });
});
