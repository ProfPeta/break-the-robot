import { describe, expect, it } from 'vitest';
import { GENERAL, TEMPLATES, linesFor, resultLine, type ItemKind, type RoundSummary, type Side } from '../src/game/protocol';
import { Rng } from '../src/sim/rng';

const KINDS: ItemKind[] = ['push', 'wind', 'banana', 'ice', 'vacuum', 'ball', 'cake', 'fish', 'pan', 'bowl', 'crate', 'bar', 'jack', 'swing'];
const SIDES: Side[] = ['front', 'back', 'left', 'right'];
const BANNED = [/unitree/i, /!/, /\bmeme/i, /\blol\b/i, /attack|culprit|certified|\bsafe|danger|proven|AI-powered|leader|revolution/i, /coming/i];
const words = (s: string) => s.trim().split(/\s+/).length;
const SEEDS = Array.from({ length: 80 }, (_, i) => i);

const one = (kind: ItemKind, over: Partial<RoundSummary> = {}, item: Partial<RoundSummary['items'][number]> = {}): RoundSummary => ({
  won: true, score: 41.3, seconds: 8.4, delay: 1.7, fellTo: 'front', maxActions: 3,
  items: [{ kind, impulse: 41.3, touched: true, direction: 'back', force: kind === 'push' ? 344 : undefined, ...item }],
  ...over,
});
const stood = (kind: ItemKind, touched: boolean) => one(kind, { won: false, delay: undefined, fellTo: undefined, seconds: 20 }, { touched });

/** A wide grid of rounds that can really happen. */
const grid: RoundSummary[] = [];
for (const kind of KINDS) for (const won of [true, false]) for (const touched of [true, false]) for (const n of [0, 1, 2, 3]) for (const [score, delay] of [[14, 0.6], [33.3, 1.4], [88.8, 2.6]] as const) {
  const items = ([
    { kind: 'wind', impulse: 20, touched: true, direction: 'left' },
    { kind: 'fish', impulse: 16, touched, direction: 'right' },
    { kind, impulse: score, touched, direction: SIDES[n], force: kind === 'push' ? score * 8.33 : undefined },
  ] as RoundSummary['items']).slice(3 - n);
  for (const side of SIDES) {
    const s: RoundSummary = { won, score: n ? score : 0, seconds: 8.4 + n, delay: won && n ? delay : undefined, items, fellTo: won ? side : undefined, maxActions: 3 };
    grid.push(s);
    for (const robots of [2, 3]) grid.push({ ...s, robots, down: won ? robots : n ? 1 : 0 }, { ...s, robots, down: won ? robots : 0 });
  }
}

describe('result lines: the pool', () => {
  it('has at least 40 lines, each with its own id and text, and every one can really appear', () => {
    const all = [...TEMPLATES, ...GENERAL];
    expect(TEMPLATES.length).toBeGreaterThanOrEqual(40);
    expect(new Set(all.map((t) => t.id)).size).toBe(all.length);
    expect(new Set(all.map((t) => t.text)).size).toBe(all.length);
    for (const t of all) expect(grid.some((s) => t.when(s)), t.id).toBe(true);
  });

  it('every line is under 12 words, filled in, and in the voice', () => {
    for (const s of grid) for (const l of linesFor(s)) {
      expect(words(l), l).toBeLessThan(12);
      expect(l, l).toMatch(/^[A-Z0-9].*[.?]$/);
      expect(l, l).not.toMatch(/[{}]|\?.+\?|undefined|NaN/);
      expect(/\p{Extended_Pictographic}/u.test(l), l).toBe(false);
      for (const b of BANNED) expect(b.test(l), `${b} in "${l}"`).toBe(false);
    }
  });

  it('every round has at least one line, and the same round and seed give the same one', () => {
    for (const s of grid) for (const seed of [0, 1, 7]) {
      const l = resultLine(s, new Rng(seed));
      expect(linesFor(s)).toContain(l);
      expect(resultLine(structuredClone(s), new Rng(seed))).toBe(l);
    }
  });
});

describe('result lines: only what the simulation supports', () => {
  it.each(KINDS)('%s: two or more lines for a fall, and lines for a robot that stayed up', (kind) => {
    const fell = TEMPLATES.filter((t) => t.when(one(kind)));
    expect(fell.length).toBeGreaterThanOrEqual(2);
    expect(fell.every((t) => t.id.startsWith(kind))).toBe(true);
    expect(TEMPLATES.filter((t) => t.when(stood(kind, true))).length).toBeGreaterThanOrEqual(1);
    for (const l of linesFor(stood(kind, true))) expect(l).not.toMatch(/It fell|is down/);
  });

  it('an item that never touched the robot is never named as the cause of a fall', () => {
    for (const kind of KINDS) {
      const ids = TEMPLATES.filter((t) => t.when(one(kind, {}, { touched: false }))).map((t) => t.id);
      expect(ids).toEqual(['unknown']);
    }
  });

  it('several interventions: no line names a single cause', () => {
    const s = one('fish', { items: [one('push').items[0]!, one('fish').items[0]!] });
    for (const t of TEMPLATES.filter((x) => x.when(s))) expect(t.id).toMatch(/^(two|many)-/);
  });

  it('every number comes from the round', () => {
    for (const s of grid) {
      const ok = new Set([s.score.toFixed(1), s.seconds.toFixed(1), s.delay?.toFixed(1), ...s.items.map((i) => String(Math.round(i.force ?? 0)))]);
      for (const l of linesFor(s)) for (const m of l.match(/\d+(?:\.\d+)?/g) ?? []) expect(ok.has(m), `"${l}" has ${m}`).toBe(true);
    }
  });

  it('knows the sides, the force and the time', () => {
    const phrase = { front: ['the front', 'forward'], back: ['behind', 'backward'], left: ['the left', 'to the left'], right: ['the right', 'to the right'] };
    for (const side of SIDES) {
      const all = linesFor(one('push', { fellTo: side }, { direction: side })).join(' ');
      expect(all).toContain(phrase[side][0]);
      expect(all).toContain(phrase[side][1]);
    }
    expect(linesFor(one('push')).join(' ')).toContain('344 N');
    expect(linesFor(one('push', { delay: 0.5 })).join(' ')).toContain('no time to step');
    expect(linesFor(one('push', { delay: 1.7 })).join(' ')).not.toContain('no time to step');
    expect(new Set(SEEDS.map((x) => resultLine(one('push'), new Rng(x)))).size).toBeGreaterThan(1);
  });
});
