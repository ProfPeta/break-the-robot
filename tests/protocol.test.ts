import { describe, expect, it } from 'vitest';
import {
  EVENT_TEMPLATES,
  STATUS_LINES,
  enumerateEventLines,
  introLine,
  resultLines,
  scoreLine,
  trialLine,
  verdictLine,
  type ItemKind,
  type RoundSummary,
  type Side,
} from '../src/game/protocol';
import { Rng } from '../src/sim/rng';

const KINDS: ItemKind[] = ['push', 'wind', 'banana', 'ice', 'vacuum', 'ball', 'cake', 'fish', 'pan'];
const SIDES: Side[] = ['front', 'back', 'left', 'right'];
const EMOJI = /\p{Extended_Pictographic}/u;
const BANNED = [/unitree/i, /!/, /\?/, /\bmeme/i, /\blol\b/i];
const words = (s: string) => s.trim().split(/\s+/).length;

const summary = (over: Partial<RoundSummary> & { kind?: ItemKind } = {}): RoundSummary => {
  const kind = over.kind ?? 'fish';
  return {
    trial: 14,
    won: true,
    score: 41.3,
    seconds: 8.4,
    items: [{ kind, tick: 120, impulse: 12.6, direction: 'back', force: kind === 'push' ? 273 : undefined }],
    fellTo: 'front',
    lastItem: kind,
    interventionsUsed: 1,
    ...over,
  };
};

const SEEDS = Array.from({ length: 120 }, (_, i) => i);
/** Everything resultLines can say for a summary over many seeds. */
const lineSet = (s: RoundSummary) => new Set(SEEDS.flatMap((seed) => resultLines(s, new Rng(seed))));
/** Only the event lines (not the trial line, not the verdict). */
const eventSet = (s: RoundSummary) =>
  new Set(SEEDS.flatMap((seed) => resultLines(s, new Rng(seed)).slice(1, -1)));

describe('protocol: the pool of lines', () => {
  const all = enumerateEventLines();

  it('has at least 40 distinct event lines, each with a unique id and text', () => {
    expect(EVENT_TEMPLATES.length).toBeGreaterThanOrEqual(40);
    expect(new Set(EVENT_TEMPLATES.map((t) => t.id)).size).toBe(EVENT_TEMPLATES.length);
    expect(new Set(EVENT_TEMPLATES.map((t) => t.text)).size).toBe(EVENT_TEMPLATES.length);
    expect(new Set(all).size).toBeGreaterThanOrEqual(40);
  });

  it('every possible line is under 12 words and clean', () => {
    const everything = [
      ...all,
      ...KINDS.flatMap((k) => [true, false].map((w) => trialLine(summary({ kind: k, won: w })))),
      trialLine(summary({ items: [], lastItem: undefined, won: false })),
      ...Array.from({ length: 12 }, (_, i) => introLine(i * 31 + 1)),
      ...Object.values(STATUS_LINES),
      ...[true, false].flatMap((w) => SEEDS.map((s) => verdictLine(w, new Rng(s)))),
    ];
    for (const line of everything) {
      expect(words(line), line).toBeLessThan(12);
      expect(line.length, line).toBeGreaterThan(0);
      expect(EMOJI.test(line), line).toBe(false);
      for (const b of BANNED) expect(b.test(line), `${b} in "${line}"`).toBe(false);
      expect(line, line).toMatch(/[.)\d]$/);
      expect(line.startsWith(' ') || line.endsWith(' '), line).toBe(false);
    }
  });

  it('no unfilled placeholders anywhere in generated reports', () => {
    for (const k of KINDS) for (const won of [true, false]) {
      for (const line of lineSet(summary({ kind: k, won }))) expect(line, line).not.toMatch(/[{}]/);
    }
  });
});

describe('protocol: reports', () => {
  it('has the shape: trial line, 1 or 2 event lines, verdict (3 to 4 lines)', () => {
    const lengths = new Set<number>();
    for (const seed of SEEDS) {
      const lines = resultLines(summary(), new Rng(seed));
      expect(lines.length).toBeGreaterThanOrEqual(3);
      expect(lines.length).toBeLessThanOrEqual(4);
      expect(lines[0]).toBe('Trial 14. Subject encountered a fish.');
      lengths.add(lines.length);
    }
    expect([...lengths].sort()).toEqual([3, 4]);
  });

  it('is deterministic for the same summary and seed, and varies across seeds', () => {
    const s = summary({ kind: 'banana', interventionsUsed: 2, items: [
      { kind: 'push', tick: 50, impulse: 20, force: 400, direction: 'front' },
      { kind: 'banana', tick: 200, impulse: 24, direction: 'left' },
    ] });
    for (const seed of [0, 1, 7, 99, 12345]) {
      expect(resultLines(s, new Rng(seed))).toEqual(resultLines(structuredClone(s), new Rng(seed)));
    }
    expect(lineSet(s).size).toBeGreaterThan(8);
  });

  it('does not mutate the summary', () => {
    const s = summary();
    const copy = structuredClone(s);
    resultLines(s, new Rng(3));
    expect(s).toEqual(copy);
  });

  it.each(KINDS)('item %s: a knock-over report says something real about it', (kind) => {
    const s = summary({ kind });
    const re: Record<ItemKind, RegExp> = {
      fish: /\bfish\b|ichthyolog/i,
      banana: /\bpeel\b|banana/i,
      pan: /\bpan\b|cookware/i,
      cake: /\bcake\b|dessert|frosting/i,
      ball: /\bball\b/i,
      wind: /\bgust\b|\bair\b|\bwind\b/i,
      ice: /\bice\b|friction/i,
      vacuum: /vacuum|\brobot\b/i,
      push: /\bpush|force|pushed\b/i,
    };
    const events = [...eventSet(s)];
    expect(events.filter((l) => re[kind].test(l)).length).toBeGreaterThanOrEqual(2);
    expect(resultLines(s, new Rng(1))[0]).toMatch(/^Trial 14\. /);
  });

  it.each(KINDS)('item %s: a survived report says something real about it', (kind) => {
    const s = summary({ kind, won: false, fellTo: undefined, seconds: 23, interventionsUsed: 1 });
    const re: Record<ItemKind, RegExp> = {
      fish: /\bfish\b/i,
      banana: /\bpeel\b|banana/i,
      pan: /\bpan\b/i,
      cake: /\bcake\b/i,
      ball: /\bball\b/i,
      wind: /\bgust\b|\bwind\b/i,
      ice: /\bice\b/i,
      vacuum: /vacuum/i,
      push: /\bpush\b/i,
    };
    expect([...eventSet(s)].filter((l) => re[kind].test(l)).length).toBeGreaterThanOrEqual(2);
    for (const l of lineSet(s)) expect(l).not.toMatch(/no longer upright|fell /i);
  });

  it('a robot that stayed upright with no interventions gets a survival report', () => {
    const s = summary({ won: false, items: [], lastItem: undefined, interventionsUsed: 0, score: 0, seconds: 23.2, fellTo: undefined });
    const set = lineSet(s);
    expect([...set].some((l) => /No interventions were applied|Control condition/.test(l))).toBe(true);
    expect([...set].some((l) => /23\.2/.test(l))).toBe(true);
    expect([...set].some((l) => /upright|not supported|walked on|not moved/i.test(l))).toBe(true);
    for (const seed of SEEDS) {
      const lines = resultLines(s, new Rng(seed));
      expect(lines.length).toBeGreaterThanOrEqual(3);
      expect(lines[0]).toBe('Trial 14. Subject was left to its own devices.');
    }
  });

  it('weak and strong pushes get different wording, using the real force', () => {
    const weak = summary({ kind: 'push', items: [{ kind: 'push', tick: 80, impulse: 5.8, force: 60 }], score: 5.8, interventionsUsed: 1 });
    const strong = summary({ kind: 'push', items: [{ kind: 'push', tick: 80, impulse: 90, force: 790 }], score: 90, interventionsUsed: 1 });
    const w = [...lineSet(weak)];
    const st = [...lineSet(strong)];
    expect(w.some((l) => /barely touched/i.test(l))).toBe(true);
    expect(w.some((l) => /\b60 N\b/.test(l))).toBe(true);
    expect(st.some((l) => /\b790 N\b/.test(l))).toBe(true);
    expect(st.some((l) => /barely touched/i.test(l))).toBe(false);
    expect(w.some((l) => /Subtlety|hard push/i.test(l))).toBe(false);
  });

  it('knows about timing, fall direction, contact side, unused interventions and score extremes', () => {
    const base = summary();
    expect([...lineSet({ ...base, seconds: 1.7 })].some((l) => /1\.7 s/.test(l))).toBe(true);
    for (const side of SIDES) {
      const set = [...lineSet({ ...base, fellTo: side })];
      const re = { front: /forward/, back: /backward/, left: /left/, right: /right/ }[side];
      expect(set.some((l) => re.test(l)), side).toBe(true);
    }
    const sides = { front: /the front/, back: /behind/, left: /the left/, right: /the right/ } as const;
    for (const side of SIDES) {
      const s = summary({ items: [{ kind: 'fish', tick: 100, impulse: 12, direction: side }] });
      expect([...lineSet(s)].some((l) => sides[side].test(l)), side).toBe(true);
    }
    expect([...lineSet(summary({ interventionsUsed: 1 }))].some((l) => /Unused: 2/.test(l))).toBe(true);
    // a level with two actions: one used leaves one, and with all used nothing is reported as unused
    expect([...lineSet(summary({ interventionsUsed: 1, maxActions: 2 }))].some((l) => /Unused: 1/.test(l))).toBe(true);
    expect([...lineSet(summary({ interventionsUsed: 1, maxActions: 1 }))].some((l) => /Unused: [1-9]/.test(l))).toBe(false);
    expect([...lineSet(summary({ score: 4.2, interventionsUsed: 2 }))].some((l) => /4\.2 N·s/.test(l))).toBe(true);
    expect([...lineSet(summary({ score: 88.8, interventionsUsed: 3 }))].some((l) => /88\.8 N·s/.test(l))).toBe(true);
    const two = summary({ interventionsUsed: 2, items: [
      { kind: 'ice', tick: 40, impulse: 20 },
      { kind: 'fish', tick: 90, impulse: 12 },
    ] });
    expect([...lineSet(two)].some((l) => /ice patch, then fish/.test(l))).toBe(true);
  });
});

describe('protocol: no invented numbers', () => {
  it('every number in a report comes from the summary (or is the count of unused interventions)', () => {
    const grid: RoundSummary[] = [];
    for (const kind of KINDS) for (const won of [true, false]) for (const used of [0, 1, 2, 3]) {
      const force = kind === 'push' ? 137 + used : undefined;
      grid.push({
        trial: 37,
        won,
        score: 61.3 + used,
        seconds: 8.4 + used * 4,
        items: used === 0 ? [] : ([
          { kind: 'wind', tick: 10, impulse: 16.2, direction: 'left' },
          { kind, tick: 60, impulse: 32.8, direction: SIDES[used], force },
        ] as RoundSummary['items']).slice(used === 1 ? 1 : 0),
        fellTo: won ? SIDES[used] : undefined,
        lastItem: used === 0 ? undefined : kind,
        interventionsUsed: used,
      });
    }
    for (const s of grid) {
      const allowed = new Set<string>([
        String(s.trial),
        s.seconds.toFixed(1),
        s.score.toFixed(1),
        String(s.interventionsUsed),
        String(Math.max(0, 3 - s.interventionsUsed)),
        ...s.items.flatMap((i) => [i.impulse.toFixed(1), ...(i.force !== undefined ? [String(Math.round(i.force))] : [])]),
      ]);
      for (const seed of SEEDS) {
        for (const line of resultLines(s, new Rng(seed))) {
          for (const m of line.match(/\d+(?:\.\d+)?/g) ?? []) {
            expect(allowed.has(m), `"${line}" has ${m}`).toBe(true);
          }
        }
      }
    }
  });
});

describe('protocol: UI labels', () => {
  it('formats the score like the result panel', () => {
    expect(scoreLine(96)).toBe('96.0 N·s');
    expect(scoreLine(0.04)).toBe('0.0 N·s');
  });
  it('intro line carries the trial number and is stable', () => {
    expect(introLine(14)).toMatch(/^Trial 14\./);
    expect(introLine(14)).toBe(introLine(14));
    expect(new Set([1, 2, 3, 4, 5, 6].map(introLine).map((l) => l.replace(/^Trial \d+\. /, ''))).size).toBeGreaterThan(3);
  });
});
