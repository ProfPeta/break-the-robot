/**
 * Levels: 24 fixed trials in 8 chapters, plus level 0 (free play / sandbox). No DOM, no storage.
 *
 * A level is data: the robot's start seed, the walking command and floor friction (a sim `Scenario`), the items the
 * player may use, how many actions (1..3) and how many seconds he gets, the two par scores that give stars, and the
 * unlock rule. Nothing is scripted: a level only changes the knobs of the same honest physics. The seed is fixed per
 * level, so everybody plays the same robot and a score is comparable ("beat 31.2 N·s on level 7").
 *
 * API FOR THE UI
 *   LEVELS, CHAPTERS, FREE_PLAY            the data (LEVELS is ordered by id 1..24; FREE_PLAY is level 0)
 *   levelById(id)                          Level | null (0 gives FREE_PLAY; unknown or non-integer ids give null)
 *   scenarioOf(level), rulesOf(level)      the sim Scenario and the Round rules of a level
 *   round.startLevel(level)                start a level on a Round (fixed seed, scenario, item set, limits)
 *   round.start(seed)                      free play, unchanged
 *   levelFromHash('#l=7'), levelToHash(7)  deep link that opens a level (the challenge link `#c=` carries the level too)
 *   levelFacts(level)                      short rule chips for a level card: ['3 interventions', 'Wind gust only', '20 s', ...]
 *   starsFor(level, status, impulse, n)    0..3 (see progress.ts for storage, unlocks and best scores)
 *
 * STARS      1 = the robot fell within the rules (at least one action, at most `maxActions`)
 *            2 = fell and impulse <= par.two        3 = fell and impulse <= par.three   (lower impulse is better)
 * UNLOCK     level n opens when level n-1 has >= 1 star AND, for the first level of a chapter, the total star count
 *            reaches the chapter's `minStars`. Level 1 and level 0 are always open.
 * VALIDATION `scripts/balance-levels.ts` plays every level with no intervention, with a random player and with the
 *            look-ahead bot; the numbers are in LEVELS.md and BALANCE.md. The par values below come from that run.
 */
import type { Scenario } from '../sim/sim';
import { ITEM_LABEL, type ItemId } from './items';
import type { RoundRules, Status } from './round';

export interface LevelUnlock {
  /** Level that needs at least one star first, or null for the first level. */
  after: number | null;
  /** Total stars (over all levels) needed to open this level; 0 for every level except the first of a chapter. */
  minStars: number;
}

export interface Level {
  /** 1..24; 0 is free play. */
  id: number;
  /** 1..8 */
  chapter: number;
  title: string;
  /** One deadpan line, no exclamation marks. */
  brief: string;
  /** Robot start seed; fixed, so a level is the same trial for everyone. */
  seed: number;
  /** Walking command given to the policy: forward m/s, sideways m/s, turning rad/s. */
  command: readonly [number, number, number];
  /** Multiplier on the feet-floor friction (1 = normal, 0.5 = slippery). */
  friction: number;
  /** Robots walking one behind the other (default 1); all of them have to fall. `spacing` in metres. */
  robots?: number;
  spacing?: number;
  /** Multiplier on their mass (default 1). */
  mass?: number;
  /** Items the player may use. */
  items: readonly ItemId[];
  /** Interventions allowed, 1..3. */
  maxActions: number;
  /** Seconds in which the interventions must be made. */
  seconds: number;
  /** Impulse thresholds in N·s: at or below `two` earns 2 stars, at or below `three` earns 3 (three < two). */
  par: { two: number; three: number };
  unlock: LevelUnlock;
}

export interface Chapter {
  id: number;
  title: string;
  /** One calm line. */
  brief: string;
  /** Total stars needed before the first level of the chapter opens. */
  minStars: number;
  /** Level ids in this chapter. */
  levels: readonly number[];
}

/** The nine items of the first twelve levels. Links of version 0.2.0 depend on this list. */
export const ALL_ITEMS: readonly ItemId[] = ['push', 'wind', 'banana', 'ice', 'vacuum', 'ball', 'cake', 'fish', 'pan'];
/** The tools of the later levels. */
export const HEAVY: readonly ItemId[] = ['bowl', 'crate', 'bar', 'jack', 'swing'];
const EVERY: readonly ItemId[] = [...ALL_ITEMS, ...HEAVY];
const NO_PUSH: readonly ItemId[] = ['wind', 'banana', 'ice', 'vacuum', 'ball', 'cake', 'fish', 'pan'];
const NO_CHEAP: readonly ItemId[] = ['wind', 'banana', 'ice', 'ball', 'cake', 'fish'];
const THROWN: readonly ItemId[] = ['ball', 'cake', 'fish', 'pan'];

const gate = (after: number | null, minStars = 0): LevelUnlock => ({ after, minStars });

/** Level 0: the sandbox. Nothing is limited, nothing is scored. */
export const FREE_PLAY: Level = {
  id: 0,
  chapter: 0,
  title: 'Free play',
  brief: 'Use anything.',
  seed: 0,
  command: [0.6, 0, 0],
  friction: 1,
  items: [...ALL_ITEMS, ...HEAVY],
  maxActions: 3,
  seconds: 20,
  par: { two: Infinity, three: Infinity },
  unlock: gate(null),
};

export const CHAPTERS: readonly Chapter[] = [
  { id: 1, title: 'Walking', brief: 'It walks normally.', minStars: 0, levels: [1, 2, 3] },
  { id: 2, title: 'Ground', brief: 'We changed the ground.', minStars: 4, levels: [4, 5, 6] },
  { id: 3, title: 'Balance', brief: 'It moves differently.', minStars: 10, levels: [7, 8, 9] },
  { id: 4, title: 'One try', brief: 'Think first.', minStars: 17, levels: [10, 11, 12] },
  { id: 5, title: 'Tools', brief: 'Heavier things.', minStars: 22, levels: [13, 14, 15] },
  { id: 6, title: 'In a row', brief: 'More than one.', minStars: 28, levels: [16, 17, 18] },
  { id: 7, title: 'Built better', brief: 'They improved it.', minStars: 35, levels: [19, 20, 21] },
  { id: 8, title: 'Everything', brief: 'All of it at once.', minStars: 42, levels: [22, 23, 24] },
];

/** The 24 levels, in play order. The first twelve are those of version 0.2.0: old links depend on everything in them but the texts and par. `par` values come from scripts/balance-levels.ts (see LEVELS.md). */
export const LEVELS: readonly Level[] = [
  {
    id: 1, chapter: 1, title: 'First steps',
    brief: 'Use anything.',
    seed: 101, command: [0.6, 0, 0], friction: 1, items: ALL_ITEMS, maxActions: 3, seconds: 20,
    par: { two: 32.0, three: 16.0 }, unlock: gate(null),
  },
  {
    id: 2, chapter: 1, title: 'Bare hands',
    brief: 'Pushes only.',
    seed: 102, command: [0.6, 0, 0], friction: 1, items: ['push'], maxActions: 3, seconds: 20,
    par: { two: 60.0, three: 30.0 }, unlock: gate(1),
  },
  {
    id: 3, chapter: 1, title: 'Weather',
    brief: 'Only the wind.',
    seed: 103, command: [0.6, 0, 0], friction: 1, items: ['wind'], maxActions: 3, seconds: 20,
    par: { two: 40.0, three: 20.0 }, unlock: gate(2),
  },
  {
    id: 4, chapter: 2, title: 'Polished floor',
    brief: 'Slippery floor.',
    seed: 104, command: [0.6, 0, 0], friction: 0.5, items: ALL_ITEMS, maxActions: 3, seconds: 20,
    par: { two: 28.0, three: 14.0 }, unlock: gate(3, 4),
  },
  {
    id: 5, chapter: 2, title: 'In a hurry',
    brief: 'It walks faster.',
    seed: 105, command: [0.9, 0, 0], friction: 1, items: ALL_ITEMS, maxActions: 3, seconds: 20,
    par: { two: 32.0, three: 16.0 }, unlock: gate(4),
  },
  {
    id: 6, chapter: 2, title: 'Hands off',
    brief: 'No pushing.',
    seed: 106, command: [0.6, 0, 0], friction: 1, items: NO_PUSH, maxActions: 3, seconds: 20,
    par: { two: 36.0, three: 18.0 }, unlock: gate(5),
  },
  {
    id: 7, chapter: 3, title: 'Sideways',
    brief: 'It walks sideways.',
    seed: 107, command: [0, 0.4, 0], friction: 1, items: ALL_ITEMS, maxActions: 2, seconds: 20,
    par: { two: 32.0, three: 16.0 }, unlock: gate(6, 10),
  },
  {
    id: 8, chapter: 3, title: 'In circles',
    brief: 'Throw things at it.',
    seed: 108, command: [0.3, 0, 0.6], friction: 1, items: THROWN, maxActions: 3, seconds: 20,
    par: { two: 32.0, three: 16.0 }, unlock: gate(7),
  },
  {
    id: 9, chapter: 3, title: 'Standing still',
    brief: 'It stands still.',
    seed: 109, command: [0, 0, 0], friction: 1, items: ALL_ITEMS, maxActions: 2, seconds: 20,
    par: { two: 40.0, three: 20.0 }, unlock: gate(8),
  },
  {
    id: 10, chapter: 4, title: 'One chance',
    brief: 'You have one try.',
    seed: 110, command: [0.6, 0, 0], friction: 1, items: ALL_ITEMS, maxActions: 1, seconds: 20,
    par: { two: 20.0, three: 14.0 }, unlock: gate(9, 17),
  },
  {
    id: 11, chapter: 4, title: 'Wet floor',
    brief: 'Slippery floor, ten seconds.',
    seed: 111, command: [0.8, 0, 0], friction: 0.5, items: NO_PUSH, maxActions: 2, seconds: 10,
    par: { two: 32.0, three: 16.0 }, unlock: gate(10),
  },
  {
    id: 12, chapter: 4, title: 'Last question',
    brief: 'One try, ten seconds.',
    seed: 112, command: [0.6, 0, 0], friction: 1, items: NO_CHEAP, maxActions: 1, seconds: 10,
    par: { two: 20.0, three: 16.0 }, unlock: gate(11),
  },
  {
    id: 13, chapter: 5, title: 'One pin',
    brief: 'Bowling ball only.',
    seed: 113, command: [0.6, 0, 0], friction: 1, items: ['bowl'], maxActions: 3, seconds: 20,
    par: { two: 40.0, three: 20.0 }, unlock: gate(12, 22),
  },
  {
    id: 14, chapter: 5, title: 'Watch your step',
    brief: 'Put something in its way.',
    seed: 114, command: [0.6, 0, 0], friction: 1, items: ['crate', 'bar', 'jack'], maxActions: 2, seconds: 20,
    par: { two: 22.0, three: 18.0 }, unlock: gate(13),
  },
  {
    id: 15, chapter: 5, title: 'Pendulum',
    brief: 'One weight, one try.',
    seed: 115, command: [0.6, 0, 0], friction: 1, items: ['swing'], maxActions: 1, seconds: 20,
    par: { two: 45.0, three: 40.0 }, unlock: gate(14),
  },
  {
    id: 16, chapter: 6, title: 'Two of them',
    brief: 'Both have to fall.',
    seed: 116, command: [0.6, 0, 0], friction: 1, robots: 2, items: EVERY, maxActions: 3, seconds: 20,
    par: { two: 44.0, three: 22.0 }, unlock: gate(15, 28),
  },
  {
    id: 17, chapter: 6, title: 'Follow the leader',
    brief: 'Two robots, one try.',
    seed: 117, command: [0.6, 0, 0], friction: 1, robots: 2, items: EVERY, maxActions: 1, seconds: 20,
    par: { two: 26.0, three: 20.0 }, unlock: gate(16),
  },
  {
    id: 18, chapter: 6, title: 'Procession',
    brief: 'Three robots, three tries.',
    seed: 118, command: [0.6, 0, 0], friction: 1, robots: 3, items: EVERY, maxActions: 3, seconds: 20,
    par: { two: 48.0, three: 24.0 }, unlock: gate(17),
  },
  {
    id: 19, chapter: 7, title: 'Heavy model',
    brief: 'It weighs half as much again.',
    seed: 119, command: [0.6, 0, 0], friction: 1, mass: 1.5, items: EVERY, maxActions: 2, seconds: 20,
    par: { two: 36.0, three: 18.0 }, unlock: gate(18, 35),
  },
  {
    id: 20, chapter: 7, title: 'Rubber soles',
    brief: 'More grip, more speed.',
    seed: 120, command: [0.9, 0, 0], friction: 1.6, items: ['push', 'wind', 'ball', 'cake', 'fish', 'pan', 'bowl'], maxActions: 2, seconds: 20,
    par: { two: 40.0, three: 30.0 }, unlock: gate(19),
  },
  {
    id: 21, chapter: 7, title: 'Crab',
    brief: 'Heavy, and it walks sideways.',
    seed: 121, command: [0, 0.4, 0], friction: 1, mass: 1.4, items: EVERY, maxActions: 1, seconds: 15,
    par: { two: 40.0, three: 20.0 }, unlock: gate(20),
  },
  {
    id: 22, chapter: 8, title: 'Two in a hurry',
    brief: 'Two fast ones, ten seconds.',
    seed: 122, command: [0.9, 0, 0], friction: 1, robots: 2, items: EVERY, maxActions: 2, seconds: 10,
    par: { two: 40.0, three: 24.0 }, unlock: gate(21, 42),
  },
  {
    id: 23, chapter: 8, title: 'Hands clean',
    brief: 'Three robots. Nothing on the floor.',
    seed: 123, command: [0.6, 0, 0], friction: 1, robots: 3, items: ['push', 'wind', 'ball', 'cake', 'fish', 'pan', 'bowl', 'vacuum', 'swing'], maxActions: 3, seconds: 20,
    par: { two: 60.0, three: 36.0 }, unlock: gate(22),
  },
  {
    id: 24, chapter: 8, title: 'End of the line',
    brief: 'Three heavy robots, one try.',
    seed: 124, command: [0.6, 0, 0], friction: 1, robots: 3, mass: 1.3, items: EVERY, maxActions: 1, seconds: 15,
    par: { two: 26.0, three: 22.0 }, unlock: gate(23),
  },
];

/** Level by id (0 = free play). Null for anything that is not a level id: never throws. */
export function levelById(id: unknown): Level | null {
  if (typeof id !== 'number' || !Number.isInteger(id)) return null;
  if (id === 0) return FREE_PLAY;
  return LEVELS[id - 1] ?? null;
}

export function chapterOf(level: Level): Chapter | null {
  return CHAPTERS.find((c) => c.id === level.chapter) ?? null;
}

/** The sim scenario of a level. */
export function scenarioOf(level: Level): Scenario {
  return {
    command: [level.command[0], level.command[1], level.command[2]], friction: level.friction,
    ...(level.robots ? { robots: level.robots } : {}), ...(level.spacing ? { spacing: level.spacing } : {}), ...(level.mass ? { mass: level.mass } : {}),
  };
}

/** The Round rules of a level. */
export function rulesOf(level: Level): RoundRules {
  return { level: level.id, scenario: scenarioOf(level), items: level.id === 0 ? null : level.items, maxActions: level.maxActions, seconds: level.seconds };
}

/**
 * Stars for a finished round: 0 if the robot stayed up (or the player did nothing, or broke the action limit),
 * 1 for a fall within the rules, 2 at or below `par.two`, 3 at or below `par.three`. Level 0 never gives stars.
 */
export function starsFor(level: Level, status: Status, impulse: number, actionsUsed: number): 0 | 1 | 2 | 3 {
  if (level.id === 0 || status !== 'fell') return 0;
  if (!Number.isInteger(actionsUsed) || actionsUsed < 1 || actionsUsed > level.maxActions) return 0;
  if (!Number.isFinite(impulse) || impulse < 0) return 0;
  if (impulse <= level.par.three) return 3;
  if (impulse <= level.par.two) return 2;
  return 1;
}

/** The rules of a level as short phrases for a card or a briefing ("2 tries", "Thrown objects only", "10 s", "Slippery floor"). */
export function levelFacts(level: Level): string[] {
  const out: string[] = [];
  out.push(`${level.maxActions} ${level.maxActions === 1 ? 'try' : 'tries'}`);
  const names = level.items;
  const has = (...ids: ItemId[]) => ids.every((i) => names.includes(i));
  if (level.robots) out.unshift(level.robots === 2 ? 'Two robots' : 'Three robots');
  if (names.length >= ALL_ITEMS.length) out.push('All items');
  else if (names.length === 1) out.push(`${ITEM_LABEL[names[0]!]} only`);
  else if (names.length === THROWN.length && has(...THROWN)) out.push('Thrown objects only');
  else if (names.length === ALL_ITEMS.length - 1 && !names.includes('push')) out.push('No pushing');
  else if (names.length <= 4) out.push(`${names.map((n) => ITEM_LABEL[n]).join(', ')} only`);
  else {
    const missing = ALL_ITEMS.filter((i) => !names.includes(i));
    out.push(`No ${missing.map((n) => ITEM_LABEL[n].toLowerCase()).join(', ')}`);
  }
  out.push(`${level.seconds} s`);
  if (level.friction < 1) out.push('Slippery floor');
  if (level.friction > 1) out.push('Rubber soles');
  if ((level.mass ?? 1) > 1) out.push('Heavy robot');
  const [vx, vy, wz] = level.command;
  if (vx === 0 && vy === 0 && wz === 0) out.push('It stands still');
  else if (vy !== 0) out.push('It walks sideways');
  else if (wz !== 0) out.push('It walks in a circle');
  else if (vx > 0.7) out.push('Fast walker');
  return out;
}

/** The parts of every level that decide the physics and the rules of a round (not the texts or the par values): the replay fixture's fingerprint covers them. */
export function levelPhysics(): unknown[] {
  return LEVELS.map((l) => [l.id, l.seed, l.command, l.friction, l.items, l.maxActions, l.seconds, ...(l.robots || l.mass ? [l.robots ?? 1, l.spacing ?? 0, l.mass ?? 1] : [])]);
}

/** `#l=7` for a deep link that opens level 7 (level 0 is `#l=0`). */
export function levelToHash(id: number): string {
  return `#l=${id}`;
}

/** The level a hash opens (`#l=7`, also inside `a=b&l=7`), or null if it carries none or an unknown one. Never throws. */
export function levelFromHash(hash: unknown): Level | null {
  try {
    if (typeof hash !== 'string' || hash.length > 1024) return null;
    const part = hash.replace(/^#/, '').split('&').find((p) => p.startsWith('l='));
    if (part === undefined) return null;
    const v = part.slice(2);
    return /^\d{1,2}$/.test(v) ? levelById(Number(v)) : null;
  } catch {
    return null;
  }
}
