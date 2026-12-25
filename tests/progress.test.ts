import { describe, expect, it } from 'vitest';
import { CHAPTERS, LEVELS, levelById } from '../src/game/levels';
import {
  STORAGE_KEY, applyResult, bestOf, completed, createProgressStore, emptyProgress, isChapterUnlocked, isUnlocked, loadProgress, parseProgress,
  saveProgress, serializeProgress, starsNeeded, starsOf, totalScore, totalStars, unlockedLevels, type Progress, type StorageLike,
} from '../src/game/progress';

const L = (id: number) => levelById(id)!;
const memory = (init: Record<string, string> = {}): StorageLike & { data: Record<string, string> } => {
  const data = { ...init };
  return {
    data,
    getItem: (k) => (k in data ? data[k]! : null),
    setItem: (k, v) => { data[k] = v; },
    removeItem: (k) => { delete data[k]; },
  };
};
const throwing = (): StorageLike => ({
  getItem: () => { throw new Error('blocked'); },
  setItem: () => { throw new Error('quota'); },
  removeItem: () => { throw new Error('blocked'); },
});
/** An impulse that earns exactly `stars` on a level. */
const scoreFor = (id: number, stars: 1 | 2 | 3) => (stars === 3 ? L(id).par.three : stars === 2 ? L(id).par.two : L(id).par.two + 25);
const win = (p: Progress, id: number, stars: 1 | 2 | 3, used = 1) => applyResult(p, L(id), 'fell', scoreFor(id, stars), used);
/** Give every level in `ids` the given stars. */
const withStars = (ids: number[], stars: 1 | 2 | 3): Progress => ids.reduce((p, id) => win(p, id, stars).progress, emptyProgress());

describe('applyResult', () => {
  it('a fall within the rules gives 1 star; par.two gives 2; par.three gives 3', () => {
    expect(win(emptyProgress(), 1, 1).summary.stars).toBe(1);
    expect(win(emptyProgress(), 1, 2).summary.stars).toBe(2);
    expect(win(emptyProgress(), 1, 3).summary.stars).toBe(3);
  });

  it('the robot staying up, no action, too many actions and free play change nothing', () => {
    const p = emptyProgress();
    for (const r of [
      applyResult(p, L(1), 'survived', 0, 3),
      applyResult(p, L(1), 'running', 5, 1),
      applyResult(p, L(1), 'fell', 5, 0),
      applyResult(p, L(10), 'fell', 5, 2),
      applyResult(p, levelById(0)!, 'fell', 5, 1),
      applyResult(p, L(1), 'fell', NaN, 1),
    ]) {
      expect(r.summary).toMatchObject({ stars: 0, isBest: false, improvedStars: false, newlyUnlocked: [], newChapters: [] });
      expect(r.progress).toBe(p);
    }
  });

  it('does not change its input; best only goes down, stars only go up', () => {
    const p0 = emptyProgress();
    const a = win(p0, 1, 2);
    expect(p0).toEqual(emptyProgress());
    expect(a.summary).toMatchObject({ isBest: true, improvedStars: true, previousBest: null, previousStars: 0 });
    const worse = applyResult(a.progress, L(1), 'fell', L(1).par.two + 10, 1);
    expect(worse.summary).toMatchObject({ stars: 1, isBest: false, improvedStars: false });
    expect(bestOf(worse.progress, 1)).toBe(L(1).par.two);
    expect(starsOf(worse.progress, 1)).toBe(2);
    const better = applyResult(worse.progress, L(1), 'fell', L(1).par.three, 1);
    expect(better.summary).toMatchObject({ stars: 3, isBest: true, improvedStars: true, previousBest: L(1).par.two, previousStars: 2 });
    expect(starsOf(better.progress, 1)).toBe(3);
    // an equal score is not a new best
    expect(applyResult(better.progress, L(1), 'fell', L(1).par.three, 1).summary.isBest).toBe(false);
    // a lower impulse with the same stars is a new best without a star gain
    const lower = applyResult(better.progress, L(1), 'fell', L(1).par.three - 1, 1);
    expect(lower.summary).toMatchObject({ isBest: true, improvedStars: false });
  });

  it('the impulse is compared as the screen shows it (one decimal)', () => {
    const par = L(1).par.three;
    expect(applyResult(emptyProgress(), L(1), 'fell', par + 0.04, 1).summary.stars).toBe(3);
    expect(applyResult(emptyProgress(), L(1), 'fell', par + 0.06, 1).summary.stars).toBe(2);
  });

  it('a star on level n unlocks level n+1 and reports it', () => {
    const r = win(emptyProgress(), 1, 1);
    expect(r.summary.newlyUnlocked).toEqual([2]);
    expect(unlockedLevels(r.progress)).toEqual([1, 2]);
    // improving a level that already opened the next one reports nothing new
    expect(win(r.progress, 1, 3).summary.newlyUnlocked).toEqual([]);
  });

  it('a chapter needs the previous level and enough total stars; the result reports the new chapter', () => {
    const c2 = CHAPTERS[1]!;
    // 3 levels with 1 star = 3 stars: level 4 stays shut, 1 short of the gate
    let p = withStars([1, 2], 1);
    const third = win(p, 3, 1);
    expect(totalStars(third.progress)).toBe(3);
    expect(third.summary.newlyUnlocked).toEqual([]);
    expect(isUnlocked(third.progress, L(4))).toBe(false);
    expect(starsNeeded(third.progress, L(4))).toBe(c2.minStars - 3);
    expect(isChapterUnlocked(third.progress, 2)).toBe(false);
    // one more star somewhere opens it
    const better = win(third.progress, 1, 2);
    expect(totalStars(better.progress)).toBe(4);
    expect(better.summary.newlyUnlocked).toEqual([4]);
    expect(better.summary.newChapters).toEqual([2]);
    expect(isChapterUnlocked(better.progress, 2)).toBe(true);
    p = better.progress;
    expect(unlockedLevels(p)).toEqual([1, 2, 3, 4]);
  });

  it('enough stars alone do not open a level whose predecessor has none', () => {
    const p: Progress = { v: 1, levels: { 1: { best: 1, stars: 3 }, 2: { best: 1, stars: 3 }, 3: { best: 1, stars: 3 }, 5: { best: 1, stars: 3 } } };
    expect(totalStars(p)).toBe(12);
    expect(isUnlocked(p, L(4))).toBe(true);
    expect(isUnlocked(p, L(6))).toBe(true); // 5 has stars
    expect(isUnlocked(p, L(7))).toBe(false); // 6 has none
    expect(isUnlocked(p, L(5))).toBe(false); // 4 has none (stars on 5 came from a hand-edited save)
  });

  it('all levels open and totals add up when everything is mastered', () => {
    const all = withStars(LEVELS.map((l) => l.id), 3);
    expect(totalStars(all)).toBe(36);
    expect(completed(all)).toBe(12);
    expect(unlockedLevels(all)).toHaveLength(12);
    expect(totalScore(all)).toBeCloseTo(LEVELS.reduce((a, l) => a + l.par.three, 0), 9);
    expect(CHAPTERS.map((c) => isChapterUnlocked(all, c.id))).toEqual([true, true, true, true]);
  });

  it('level 1 is open on a fresh profile and only level 1', () => {
    expect(unlockedLevels(emptyProgress())).toEqual([1]);
    expect(isUnlocked(emptyProgress(), levelById(0)!)).toBe(true);
    expect(totalStars(emptyProgress())).toBe(0);
    expect(totalScore(emptyProgress())).toBe(0);
  });
});

describe('storage layer', () => {
  it('saves under btr.progress and loads it back', () => {
    const st = memory();
    const store = createProgressStore(st);
    expect(store.recordResult(L(1), 'fell', L(1).par.three, 1).stars).toBe(3);
    expect(Object.keys(st.data)).toEqual([STORAGE_KEY]);
    expect(STORAGE_KEY).toBe('btr.progress');
    const again = createProgressStore(st);
    expect(again.stars(L(1))).toBe(3);
    expect(again.best(L(1))).toBe(L(1).par.three);
    expect(again.totalStars()).toBe(3);
    expect(again.unlocked()).toEqual([1, 2]);
    expect(again.persistent).toBe(true);
    again.reset();
    expect(st.data).toEqual({});
    expect(createProgressStore(st).totalStars()).toBe(0);
  });

  it('a round that earns nothing does not write', () => {
    const st = memory();
    const store = createProgressStore(st);
    store.recordResult(L(1), 'survived', 0, 3);
    expect(st.data).toEqual({});
  });

  it('missing, unavailable and throwing storage never throw; progress then lasts for the visit', () => {
    const none = createProgressStore(null);
    expect(none.persistent).toBe(false);
    expect(none.recordResult(L(1), "fell", 30, 1).stars).toBeGreaterThan(0);
    expect(none.totalStars()).toBeGreaterThan(0);
    const bad = createProgressStore(throwing());
    expect(bad.totalStars()).toBe(0);
    expect(() => bad.recordResult(L(1), 'fell', 1, 1)).not.toThrow();
    expect(bad.stars(L(1))).toBe(3);
    expect(bad.persistent).toBe(false);
    expect(() => bad.reset()).not.toThrow();
    expect(loadProgress(throwing())).toEqual(emptyProgress());
    expect(saveProgress(emptyProgress(), throwing())).toBe(false);
    expect(saveProgress(emptyProgress(), null)).toBe(false);
  });

  it('a global localStorage that throws on access is survived', () => {
    const g = globalThis as { localStorage?: unknown };
    const had = Object.getOwnPropertyDescriptor(g, 'localStorage');
    Object.defineProperty(g, 'localStorage', { configurable: true, get() { throw new Error('SecurityError'); } });
    try {
      expect(() => createProgressStore()).not.toThrow();
      expect(createProgressStore().totalStars()).toBe(0);
    } finally {
      if (had) Object.defineProperty(g, 'localStorage', had);
      else delete g.localStorage;
    }
  });

  it('corrupt, foreign and hostile saved data gives an empty or cleaned-up progress', () => {
    const good = serializeProgress(win(emptyProgress(), 1, 2).progress);
    expect(parseProgress(good).levels[1]).toEqual({ best: L(1).par.two, stars: 2 });
    for (const bad of [
      undefined, null, 5, {}, '', 'x', '{', '[]', 'null', '"s"', '{}', '{"v":2,"levels":{}}', '{"v":1}', '{"v":1,"levels":[]}', '{"v":1,"levels":"x"}',
      '{"v":1,"levels":{"1":null}}', '{"v":1,"levels":{"1":[]}}', '{"v":1,"levels":{"1":{"best":"3","stars":3}}}',
      '{"v":1,"levels":{"1":{"best":-1,"stars":3}}}', '{"v":1,"levels":{"1":{"best":1e99,"stars":3}}}', '{"v":1,"levels":{"1":{"best":5,"stars":4}}}',
      '{"v":1,"levels":{"1":{"best":5,"stars":0}}}', '{"v":1,"levels":{"1":{"best":5,"stars":1.5}}}', '{"v":1,"levels":{"99":{"best":5,"stars":3}}}',
      '{"v":1,"levels":{"__proto__":{"best":5,"stars":3}}}', 'x'.repeat(30000),
    ] as unknown[]) {
      const p = parseProgress(bad);
      expect(Object.keys(p.levels)).toEqual([]);
      expect(p.v).toBe(1);
    }
    // a partly good file keeps the good entries
    const mixed = parseProgress('{"v":1,"levels":{"1":{"best":12,"stars":3},"2":{"best":"x","stars":1},"77":{"best":1,"stars":3}}}');
    expect(Object.keys(mixed.levels)).toEqual(['1']);
    // the stars follow the saved best, not the saved stars (hand-edited or par changed)
    expect(parseProgress(`{"v":1,"levels":{"1":{"best":1000,"stars":3}}}`).levels[1]).toEqual({ best: 1000, stars: 1 });
    expect(({} as Record<string, unknown>).best).toBeUndefined(); // no prototype pollution
    const store = createProgressStore(memory({ [STORAGE_KEY]: '{"v":1,"levels":{"1":{"best":NaN}}}' }));
    expect(store.totalStars()).toBe(0);
  });

  it('1000 random strings never throw and never produce an invalid progress', () => {
    let seed = 12345;
    const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
    const alphabet = '{}[]":,.-0123456789abcdevlsbtrsx \n';
    for (let k = 0; k < 1000; k++) {
      let s = '';
      for (let i = Math.floor(rnd() * 120); i > 0; i--) s += alphabet[Math.floor(rnd() * alphabet.length)]!;
      const p = parseProgress(s);
      for (const [id, e] of Object.entries(p.levels)) {
        expect(levelById(Number(id))).not.toBeNull();
        expect(Number.isFinite(e.best)).toBe(true);
        expect(e.stars).toBeGreaterThanOrEqual(1);
        expect(e.stars).toBeLessThanOrEqual(3);
      }
    }
  });

  it('a stored best that is finite but huge or tiny still parses to a sane star count', () => {
    for (const best of [0, 0.0001, 1, 1e5, 1e6]) {
      const p = parseProgress(`{"v":1,"levels":{"3":{"best":${best},"stars":2}}}`);
      expect(starsOf(p, 3)).toBeGreaterThanOrEqual(1);
    }
  });
});
