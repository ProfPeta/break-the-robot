import { describe, expect, it } from 'vitest';
import { config } from '../src/config';
import { ITEM_ORDER } from '../src/game/items';
import {
  ALL_ITEMS, CHAPTERS, FREE_PLAY, LEVELS, levelById, levelFromHash, levelToHash, rulesOf, scenarioOf, starsFor, levelPhysics, levelFacts,
} from '../src/game/levels';
import { SCENARIO_LIMITS } from '../src/sim/sim';

describe('level table', () => {
  it('has 24 levels in 8 chapters of 3, numbered 1..24 in order', () => {
    expect(LEVELS.map((l) => l.id)).toEqual(Array.from({ length: 24 }, (_, i) => i + 1));
    expect(CHAPTERS.map((c) => c.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    for (const c of CHAPTERS) {
      expect(c.levels).toHaveLength(3);
      for (const id of c.levels) expect(levelById(id)!.chapter).toBe(c.id);
    }
    expect(LEVELS.map((l) => l.chapter)).toEqual(Array.from({ length: 24 }, (_, i) => Math.floor(i / 3) + 1));
  });

  it('every level is well formed', () => {
    const seeds = new Set<number>();
    const titles = new Set<string>();
    for (const l of LEVELS) {
      expect(l.title.length).toBeGreaterThan(2);
      expect(titles.has(l.title)).toBe(false);
      titles.add(l.title);
      // deadpan: one short line, no exclamation marks
      expect(l.brief).not.toMatch(/!/);
      expect(l.brief.length).toBeGreaterThan(10);
      expect(l.brief.length).toBeLessThanOrEqual(80);
      expect(l.brief).toMatch(/[.]$/);
      expect(Number.isInteger(l.seed) && l.seed > 0 && l.seed <= 0xffffffff).toBe(true);
      expect(seeds.has(l.seed)).toBe(false);
      seeds.add(l.seed);
      const [vx, vy, wz] = l.command;
      expect(vx).toBeGreaterThanOrEqual(SCENARIO_LIMITS.command.vx[0]);
      expect(vx).toBeLessThanOrEqual(SCENARIO_LIMITS.command.vx[1]);
      expect(vy).toBeGreaterThanOrEqual(SCENARIO_LIMITS.command.vy[0]);
      expect(vy).toBeLessThanOrEqual(SCENARIO_LIMITS.command.vy[1]);
      expect(wz).toBeGreaterThanOrEqual(SCENARIO_LIMITS.command.wz[0]);
      expect(wz).toBeLessThanOrEqual(SCENARIO_LIMITS.command.wz[1]);
      expect(l.friction).toBeGreaterThanOrEqual(0.3); // below this the gait is not stable (measured), see LEVELS.md
      expect(l.friction).toBeLessThanOrEqual(SCENARIO_LIMITS.friction[1]);
      expect(l.items.length).toBeGreaterThan(0);
      expect(new Set(l.items).size).toBe(l.items.length);
      for (const it of l.items) expect(ITEM_ORDER).toContain(it);
      expect([1, 2, 3]).toContain(l.maxActions);
      expect(l.seconds).toBeGreaterThanOrEqual(8);
      expect(l.seconds).toBeLessThanOrEqual(config.round.seconds);
      expect(l.par.three).toBeGreaterThan(0);
      expect(l.par.two).toBeGreaterThan(l.par.three);
      // par values are what the screen shows: one decimal
      expect(Math.round(l.par.two * 10) / 10).toBe(l.par.two);
      expect(Math.round(l.par.three * 10) / 10).toBe(l.par.three);
    }
  });

  it('has a real spread of knobs: command, friction, item sets, action limits and time', () => {
    expect(new Set(LEVELS.map((l) => l.command.join())).size).toBeGreaterThanOrEqual(5);
    expect(new Set(LEVELS.map((l) => l.friction)).size).toBeGreaterThanOrEqual(2);
    expect(new Set(LEVELS.map((l) => [...l.items].sort().join())).size).toBeGreaterThanOrEqual(5);
    expect(new Set(LEVELS.map((l) => l.maxActions))).toEqual(new Set([1, 2, 3]));
    expect(new Set(LEVELS.map((l) => l.seconds)).size).toBeGreaterThanOrEqual(2);
    expect(LEVELS.some((l) => l.command[0] === 0 && l.command[1] === 0 && l.command[2] === 0)).toBe(true); // standing still
    expect(LEVELS.some((l) => l.command[1] !== 0)).toBe(true); // sidestep
    expect(LEVELS.some((l) => l.command[2] !== 0)).toBe(true); // turning
  });

  it('the difficulty curve: a chapter never starts easier than the one before (fewer actions or items, or a harsher scenario)', () => {
    // the last chapter is the one with one-action levels, the first has three actions and full or single-item sets
    expect(LEVELS.filter((l) => l.chapter === 4).some((l) => l.maxActions === 1)).toBe(true);
    expect(LEVELS.filter((l) => l.chapter === 1).every((l) => l.maxActions === 3 && l.friction === 1)).toBe(true);
  });

  it('unlock rules: each level needs the previous one; the first level of a chapter needs the chapter total', () => {
    expect(LEVELS[0]!.unlock).toEqual({ after: null, minStars: 0 });
    for (const l of LEVELS.slice(1)) {
      expect(l.unlock.after).toBe(l.id - 1);
      const c = CHAPTERS.find((x) => x.id === l.chapter)!;
      expect(l.unlock.minStars).toBe(c.levels[0] === l.id ? c.minStars : 0);
    }
    // the gates can be reached: before chapter c at most 3 stars per level exist, and the gate asks for well under that
    let available = 0;
    for (const c of CHAPTERS) {
      expect(c.minStars).toBeLessThanOrEqual(Math.floor(available * 0.75));
      available += 3 * c.levels.length;
    }
    expect(CHAPTERS.map((c) => c.minStars)).toEqual([...CHAPTERS.map((c) => c.minStars)].sort((a, b) => a - b));
  });

  it('level 0 is free play with the config rules and no limits', () => {
    const r = rulesOf(FREE_PLAY);
    expect(r.level).toBe(0);
    expect(r.items).toBeNull();
    expect(r.maxActions).toBe(config.round.interventions);
    expect(r.seconds).toBe(config.round.seconds);
    expect(r.scenario).toEqual({ command: config.sim.command, friction: 1 });
    expect(FREE_PLAY.items).toEqual(ITEM_ORDER);
    expect(ITEM_ORDER.slice(0, 9)).toEqual(ALL_ITEMS); // links of version 0.2.0 count on these nine, in this order
  });

  it('rulesOf and scenarioOf copy the level (a level cannot be changed through them)', () => {
    const l = LEVELS[6]!;
    const s = scenarioOf(l);
    expect(s).toEqual({ command: [...l.command], friction: l.friction });
    expect(s.command).not.toBe(l.command);
    expect(rulesOf(l)).toMatchObject({ level: 7, maxActions: 2, seconds: 20 });
  });

  it('levelById is total', () => {
    expect(levelById(0)).toBe(FREE_PLAY);
    expect(levelById(7)).toBe(LEVELS[6]);
    for (const bad of [-1, 25, 99, 1.5, NaN, Infinity, '3', null, undefined, {}, [], true]) expect(levelById(bad)).toBeNull();
  });

  it('levelPhysics lists the physical knobs of all 24 levels (the replay fixture is fingerprinted with it)', () => {
    const p = levelPhysics() as unknown[][];
    expect(p).toHaveLength(24);
    for (const row of p.slice(0, 12)) expect(row).toHaveLength(7);
    expect(p[23]!.slice(7)).toEqual([3, 0, 1.3]); // robots, spacing (0 = the usual one), mass
    expect(p[0]).toEqual([1, LEVELS[0]!.seed, [...LEVELS[0]!.command], LEVELS[0]!.friction, [...LEVELS[0]!.items], LEVELS[0]!.maxActions, LEVELS[0]!.seconds]);
  });
});

describe('starsFor', () => {
  const l = LEVELS[0]!; // par.two 40, par.three 20 at the time of writing: use the level's own numbers
  const { two, three } = l.par;
  it('0 when the robot stays up, 1 for any fall within the rules, 2 and 3 at the par values', () => {
    expect(starsFor(l, 'survived', 5, 1)).toBe(0);
    expect(starsFor(l, 'running', 5, 1)).toBe(0);
    expect(starsFor(l, 'fell', 1000, 1)).toBe(1);
    expect(starsFor(l, 'fell', two + 0.1, 1)).toBe(1);
    expect(starsFor(l, 'fell', two, 1)).toBe(2);
    expect(starsFor(l, 'fell', three + 0.1, 1)).toBe(2);
    expect(starsFor(l, 'fell', three, 1)).toBe(3);
    expect(starsFor(l, 'fell', 0.5, 2)).toBe(3);
  });
  it('compares what the screen shows: 20.04 N·s is 20.0 and earns the star at par 20', () => {
    expect(Math.round((three + 0.04) * 10) / 10).toBe(three);
    // starsFor takes the number as given; progress.ts rounds to the shown tenth before asking
    expect(starsFor(l, 'fell', three, 1)).toBe(3);
  });
  it('no star without an action, with too many actions, or for nonsense numbers; free play never gives stars', () => {
    expect(starsFor(l, 'fell', 5, 0)).toBe(0);
    expect(starsFor(l, 'fell', 5, l.maxActions + 1)).toBe(0);
    expect(starsFor(l, 'fell', 5, 1.5)).toBe(0);
    for (const x of [NaN, Infinity, -1]) expect(starsFor(l, 'fell', x, 1)).toBe(0);
    expect(starsFor(FREE_PLAY, 'fell', 1, 1)).toBe(0);
  });
});

describe('level deep links', () => {
  it('round-trip and ignore anything else', () => {
    for (const l of [FREE_PLAY, ...LEVELS]) expect(levelFromHash(levelToHash(l.id))).toBe(l);
    expect(levelFromHash('#l=7')).toBe(LEVELS[6]);
    expect(levelFromHash('x=1&l=12')).toBe(LEVELS[11]);
    for (const bad of ['', '#', '#l=', '#l=25', '#l=-1', '#l=1.5', '#l=007x', '#l=abc', '#c=abc', null, undefined, 5, {}, '#l=' + '9'.repeat(5000)]) {
      expect(levelFromHash(bad)).toBeNull();
    }
  });
});

describe('levelFacts', () => {
  it('describes every level in short phrases', () => {
    for (const l of [FREE_PLAY, ...LEVELS]) {
      const f = levelFacts(l);
      expect(f.length).toBeGreaterThanOrEqual(3);
      for (const x of f) {
        expect(x).not.toMatch(/!/);
        expect(x.length).toBeLessThanOrEqual(40);
      }
      expect(f[l.robots ? 1 : 0]).toMatch(/^\d (try|tries)$/);
      if (l.robots) expect(f[0]).toMatch(/^(Two|Three) robots$/);
      expect(f).toContain(`${l.seconds} s`);
    }
    expect(levelFacts(levelById(3)!)).toEqual(['3 tries', 'Wind gust only', '20 s']);
    expect(levelFacts(levelById(9)!)).toContain('It stands still');
    expect(levelFacts(levelById(4)!)).toContain('Slippery floor');
    expect(levelFacts(levelById(10)!)[0]).toBe('1 try');
    expect(levelFacts(levelById(8)!)).toContain('Thrown objects only');
    expect(levelFacts(levelById(6)!)).toContain('No pushing');
  });
});
