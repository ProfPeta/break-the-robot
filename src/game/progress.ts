/**
 * Campaign progress: best impulse and stars per level, unlocks, totals. Pure functions on a plain `Progress`
 * object, plus a thin storage layer (`btr.progress` in localStorage) that never throws.
 *
 * API FOR THE UI
 *   const store = createProgressStore();             // reads localStorage once; works in memory if storage is missing
 *   store.recordResult(level, round.status, round.impulse, round.used)
 *        -> { stars, isBest, improvedStars, previousBest, previousStars, newlyUnlocked: number[], newChapters: number[] }
 *   store.isUnlocked(level)  store.stars(level)  store.best(level)  store.totalStars()  store.totalScore()
 *   store.unlocked()         level ids that are open (always includes 1; level 0 is always open and not listed)
 *   store.reset()            forget everything
 *   Level 0 (free play) is never recorded and gives no stars.
 *
 * RULES  stars: see `starsFor` in levels.ts (1 = fell within the rules, 2 = at or below par.two, 3 = at or below
 *        par.three, impulses compared on the 0.1 N·s grid the screen shows). Best = the lowest impulse of a counted
 *        fall; stars never go down. Unlock: level n opens when level n-1 has >= 1 star, and the first level of a chapter
 *        also needs the chapter's total stars (see `Level.unlock`).
 *        Total score = the sum of the best impulses of all levels that have a star (lower is better; only comparable
 *        between players who have finished the same levels, so show it together with `completed`).
 */
import { CHAPTERS, LEVELS, levelById, starsFor, type Level } from './levels';
import type { Status } from './round';

export const STORAGE_KEY = 'btr.progress';
const FORMAT = 1;

export interface LevelProgress {
  /** Lowest impulse (N·s) of a counted fall, or null while the level has no star. */
  best: number | null;
  /** Most stars earned, 0..3. */
  stars: number;
}

export interface Progress {
  v: typeof FORMAT;
  /** By level id (1..12). A level missing here has no result yet. */
  levels: Record<number, LevelProgress>;
}

export interface ResultSummary {
  /** Stars this attempt earned (0 if the robot stayed up or the player did not act). */
  stars: number;
  /** True when this attempt beat the previous best impulse (or is the first counted fall). */
  isBest: boolean;
  /** True when this attempt raised the level's star count. */
  improvedStars: boolean;
  previousBest: number | null;
  previousStars: number;
  /** Levels that were locked before this result and are open now. */
  newlyUnlocked: number[];
  /** Chapters whose first level opened because of this result. */
  newChapters: number[];
}

/** The part of the Web Storage interface we use. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const emptyProgress = (): Progress => ({ v: FORMAT, levels: {} });

/** The score the screen shows (one decimal) is the score that counts for the stars. */
const tenth = (x: number): number => Math.round(x * 10) / 10;

// ------------------------------------------------------------------ queries

export const starsOf = (p: Progress, id: number): number => p.levels[id]?.stars ?? 0;
export const bestOf = (p: Progress, id: number): number | null => p.levels[id]?.best ?? null;

export function totalStars(p: Progress): number {
  let t = 0;
  for (const l of LEVELS) t += starsOf(p, l.id);
  return t;
}

/** Number of levels with at least one star. */
export function completed(p: Progress): number {
  return LEVELS.filter((l) => starsOf(p, l.id) >= 1).length;
}

/** Sum of the best impulses over the completed levels, in N·s (0 if none). */
export function totalScore(p: Progress): number {
  let t = 0;
  for (const l of LEVELS) {
    const b = bestOf(p, l.id);
    if (b !== null && starsOf(p, l.id) >= 1) t += b;
  }
  return t;
}

export function isUnlocked(p: Progress, level: Level): boolean {
  if (level.id === 0) return true;
  const { after, minStars } = level.unlock;
  if (after !== null && starsOf(p, after) < 1) return false;
  return totalStars(p) >= minStars;
}

export function isChapterUnlocked(p: Progress, chapter: number): boolean {
  const c = CHAPTERS.find((x) => x.id === chapter);
  if (!c) return false;
  const first = levelById(c.levels[0]!);
  return first !== null && isUnlocked(p, first);
}

/** Ids of the open levels, in order. */
export function unlockedLevels(p: Progress): number[] {
  return LEVELS.filter((l) => isUnlocked(p, l)).map((l) => l.id);
}

/** Stars still missing before a locked level can open because of the total (0 if the total is not what holds it back). */
export function starsNeeded(p: Progress, level: Level): number {
  return Math.max(0, level.unlock.minStars - totalStars(p));
}

// ------------------------------------------------------------------ results

/**
 * Apply one finished round to a progress object. Returns the new progress (the input is not changed) and a summary.
 * A round that earns no star (robot stayed up, no action, level 0) changes nothing.
 */
export function applyResult(
  p: Progress,
  level: Level,
  status: Status,
  impulse: number,
  actionsUsed: number,
): { progress: Progress; summary: ResultSummary } {
  const prev = p.levels[level.id] ?? { best: null, stars: 0 };
  const stars = starsFor(level, status, tenth(impulse), actionsUsed);
  const summary: ResultSummary = {
    stars, isBest: false, improvedStars: false, previousBest: prev.best, previousStars: prev.stars, newlyUnlocked: [], newChapters: [],
  };
  if (stars === 0) return { progress: p, summary };
  const isBest = prev.best === null || impulse < prev.best;
  summary.isBest = isBest;
  summary.improvedStars = stars > prev.stars;
  const next: Progress = {
    v: FORMAT,
    levels: { ...p.levels, [level.id]: { best: isBest ? impulse : prev.best, stars: Math.max(prev.stars, stars) } },
  };
  const before = new Set(unlockedLevels(p));
  summary.newlyUnlocked = unlockedLevels(next).filter((id) => !before.has(id));
  summary.newChapters = CHAPTERS.filter((c) => summary.newlyUnlocked.includes(c.levels[0]!)).map((c) => c.id);
  return { progress: next, summary };
}

// ------------------------------------------------------------------ (de)serialization

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** Parse stored text into a valid `Progress`. Anything unexpected is dropped: never throws, never returns garbage. */
export function parseProgress(text: unknown): Progress {
  const out = emptyProgress();
  try {
    if (typeof text !== 'string' || text.length > 20000) return out;
    const raw: unknown = JSON.parse(text);
    if (!isObj(raw) || raw.v !== FORMAT || !isObj(raw.levels)) return out;
    for (const l of LEVELS) {
      const e = raw.levels[String(l.id)];
      if (!isObj(e)) continue;
      const best = e.best;
      const stars = e.stars;
      if (typeof best !== 'number' || !Number.isFinite(best) || best < 0 || best > 1e6) continue;
      if (typeof stars !== 'number' || !Number.isInteger(stars) || stars < 1 || stars > 3) continue;
      // the best impulse decides the stars (it is the lowest, so it earned the most), which also follows a change of the par values
      out.levels[l.id] = { best, stars: starsFor(l, 'fell', tenth(best), 1) };
    }
  } catch {
    return emptyProgress();
  }
  return out;
}

export function serializeProgress(p: Progress): string {
  return JSON.stringify({ v: FORMAT, levels: p.levels });
}

// ------------------------------------------------------------------ storage

/** localStorage if the browser lets us touch it (it can throw, e.g. blocked cookies, private modes), else null. */
export function defaultStorage(): StorageLike | null {
  try {
    const s = (globalThis as { localStorage?: StorageLike }).localStorage;
    return s ?? null;
  } catch {
    return null;
  }
}

export function loadProgress(storage: StorageLike | null = defaultStorage()): Progress {
  try {
    return parseProgress(storage?.getItem(STORAGE_KEY));
  } catch {
    return emptyProgress();
  }
}

/** True if written. Never throws (quota, blocked storage). */
export function saveProgress(p: Progress, storage: StorageLike | null = defaultStorage()): boolean {
  try {
    if (!storage) return false;
    storage.setItem(STORAGE_KEY, serializeProgress(p));
    return true;
  } catch {
    return false;
  }
}

export interface ProgressStore {
  get(): Progress;
  recordResult(level: Level, status: Status, impulse: number, actionsUsed: number): ResultSummary;
  isUnlocked(level: Level): boolean;
  isChapterUnlocked(chapter: number): boolean;
  unlocked(): number[];
  stars(level: Level): number;
  best(level: Level): number | null;
  totalStars(): number;
  totalScore(): number;
  completed(): number;
  reset(): void;
  /** False once a write has failed: progress then lasts for this page visit only. */
  readonly persistent: boolean;
}

export function createProgressStore(storage: StorageLike | null = defaultStorage()): ProgressStore {
  let progress = loadProgress(storage);
  let persistent = storage !== null;
  const write = () => {
    if (!saveProgress(progress, storage)) persistent = false;
  };
  return {
    get: () => progress,
    recordResult(level, status, impulse, actionsUsed) {
      const r = applyResult(progress, level, status, impulse, actionsUsed);
      if (r.progress !== progress) {
        progress = r.progress;
        write();
      }
      return r.summary;
    },
    isUnlocked: (level) => isUnlocked(progress, level),
    isChapterUnlocked: (c) => isChapterUnlocked(progress, c),
    unlocked: () => unlockedLevels(progress),
    stars: (level) => starsOf(progress, level.id),
    best: (level) => bestOf(progress, level.id),
    totalStars: () => totalStars(progress),
    totalScore: () => totalScore(progress),
    completed: () => completed(progress),
    reset() {
      progress = emptyProgress();
      try {
        storage?.removeItem(STORAGE_KEY);
      } catch {
        persistent = false;
      }
    },
    get persistent() {
      return persistent;
    },
  };
}
