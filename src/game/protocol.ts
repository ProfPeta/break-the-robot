/**
 * The deadpan scientific-protocol voice of the game. Pure functions, no DOM.
 * Every event line is tied to something that really happened in the round (item, force, time, direction,
 * unused interventions, score). Given the same summary and an `Rng` in the same state, the text is identical.
 * Numbers in a line come only from the summary (or from `config.round.interventions` minus what was used).
 */
import { config } from '../config';
import type { Rng } from '../sim/rng';

export type ItemKind = 'push' | 'wind' | 'banana' | 'ice' | 'vacuum' | 'ball' | 'cake' | 'fish' | 'pan';
export type Side = 'front' | 'back' | 'left' | 'right';

export interface RoundSummary {
  trial: number;
  /** The player knocked the robot over. */
  won: boolean;
  /** Impulse used, in N·s. */
  score: number;
  /** Time of the fall, or the round length when the robot stayed up, in seconds. */
  seconds: number;
  items: {
    kind: ItemKind;
    tick: number;
    impulse: number;
    /** Side of the robot the item came from, relative to its walking direction. */
    direction?: Side;
    /** Newtons, for a push. */
    force?: number;
  }[];
  fellTo?: Side;
  lastItem?: ItemKind;
  interventionsUsed: number;
  /** Interventions the round allowed (a level may allow 1 or 2). Defaults to the free-play three. */
  maxActions?: number;
}

// ---------------------------------------------------------------------------------------------------
// Small labels for the UI

export const RESULT_HEADING = 'Result';
export const AGAIN_LABEL = 'Again';
export const LOWER_IS_BETTER = 'Lower is better.';
export const trialHeading = (trial: number): string => `Trial ${trial}`;
export const scoreLine = (score: number): string => `${score.toFixed(1)} N·s`;

/** Short live states for the HUD. */
export const STATUS_LINES = {
  walking: 'Subject is walking.',
  aiming: 'Intervention is being prepared.',
  applied: 'Intervention applied. Observing.',
  waiting: 'Awaiting the outcome.',
  fell: 'Subject is no longer upright.',
  survived: 'Subject remained upright.',
} as const;

const INTRO_LINES = [
  'Trial {trial}. Subject is walking unassisted.',
  'Trial {trial}. Subject has no knowledge of the plan.',
  'Trial {trial}. Subject appears confident.',
  'Trial {trial}. Interventions are available.',
  'Trial {trial}. Subject is operating within normal parameters.',
  'Trial {trial}. Conditions are favourable to the subject.',
];

export const introLine = (trial: number): string =>
  fill(INTRO_LINES[Math.abs(Math.trunc(trial)) % INTRO_LINES.length] ?? INTRO_LINES[0]!, { trial: String(trial) });

const WON_VERDICTS = [
  'Subject is no longer upright.',
  'Subject is now horizontal.',
  'Subject has left the vertical.',
  'Hypothesis supported. Subject is on the floor.',
];
const SURVIVED_VERDICTS = [
  'Subject remained upright.',
  'Hypothesis not supported.',
  'Subject walked on.',
  'Result: the subject was not moved.',
];
export const verdictLine = (won: boolean, rng: Rng): string => pick(won ? WON_VERDICTS : SURVIVED_VERDICTS, rng);

// ---------------------------------------------------------------------------------------------------
// Templates

const ITEM_BARE: Record<ItemKind, string> = {
  push: 'push', wind: 'wind gust', banana: 'banana peel', ice: 'ice patch', vacuum: 'robot vacuum',
  ball: 'ball', cake: 'cake', fish: 'fish', pan: 'frying pan',
};
const ITEM_PHRASE: Record<ItemKind, string> = {
  push: 'a push', wind: 'a gust of wind', banana: 'a banana peel', ice: 'an ice patch', vacuum: 'a robot vacuum',
  ball: 'a ball', cake: 'a cake', fish: 'a fish', pan: 'a frying pan',
};
/** What happened to the subject in the trial line, so a push is not "encountered". */
const TRIAL_VERB: Record<ItemKind, string> = {
  push: 'Subject was pushed.',
  wind: 'Subject encountered a gust of wind.',
  banana: 'Subject encountered a banana peel.',
  ice: 'Subject encountered an ice patch.',
  vacuum: 'Subject encountered a robot vacuum.',
  ball: 'Subject encountered a ball.',
  cake: 'Subject encountered a cake.',
  fish: 'Subject encountered a fish.',
  pan: 'Subject encountered a frying pan.',
};
const FROM_PHRASE: Record<Side, string> = { front: 'the front', back: 'behind', left: 'the left', right: 'the right' };
const FALL_PHRASE: Record<Side, string> = { front: 'forward', back: 'backward', left: 'to the left', right: 'to the right' };
const KINDS = Object.keys(ITEM_BARE) as ItemKind[];
const SIDES: Side[] = ['front', 'back', 'left', 'right'];

type Vars = Record<string, string>;

/** Replace {name} placeholders. A missing variable is a bug, so it throws. */
export function fill(template: string, vars: Vars): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = vars[k];
    if (v === undefined) throw new Error(`protocol: missing variable {${k}} in "${template}"`);
    return v;
  });
}

function pick<T>(list: readonly T[], rng: Rng): T {
  return list[Math.min(list.length - 1, Math.floor(rng.next() * list.length))] as T;
}

interface Ctx {
  s: RoundSummary;
  items: RoundSummary['items'];
  lk?: ItemKind;
  fk?: ItemKind;
  rec?: RoundSummary['items'][number];
  /** Fraction of the maximum push force of the last item, when it was a push with a known force. */
  frac?: number;
  used: number;
  unused: number;
  allSame: boolean;
}

type Cat = 'item' | 'survive' | 'push' | 'time' | 'dir' | 'meta';

interface EventTemplate {
  id: string;
  cat: Cat;
  text: string;
  when: (c: Ctx) => boolean;
}

const lastIs = (k: ItemKind, won: boolean) => (c: Ctx) => c.s.won === won && c.lk === k;
const T = (id: string, cat: Cat, text: string, when: (c: Ctx) => boolean): EventTemplate => ({ id, cat, text, when });

const lowF = 0.15;
const midF = 0.4;
const highF = 0.75;
const LOW_SCORE = 10;
const HIGH_SCORE = 60;

export const EVENT_TEMPLATES: readonly EventTemplate[] = [
  // --- the last item, robot knocked over -------------------------------------------------------
  T('fish-w1', 'item', 'Fish contact confirmed. The fish was not consulted.', lastIs('fish', true)),
  T('fish-w2', 'item', 'Fish mass: modest. Effect on the subject: considerable.', lastIs('fish', true)),
  T('fish-w3', 'item', "Ichthyological factors were not in the subject's model.", lastIs('fish', true)),
  T('banana-w1', 'item', 'Peel friction was lower than the subject assumed.', lastIs('banana', true)),
  T('banana-w2', 'item', 'Peel was stepped on, exactly as the literature predicts.', lastIs('banana', true)),
  T('banana-w3', 'item', 'The banana performed within published parameters.', lastIs('banana', true)),
  T('pan-w1', 'item', 'Cookware was not designed for this application.', lastIs('pan', true)),
  T('pan-w2', 'item', 'Pan contacted the subject. Subject then contacted the floor.', lastIs('pan', true)),
  T('cake-w1', 'item', 'Cake was delivered at speed. Frosting is not a stabiliser.', lastIs('cake', true)),
  T('cake-w2', 'item', 'Cake struck the torso. Dessert-related instability followed.', lastIs('cake', true)),
  T('ball-w1', 'item', 'Ball arrived at speed. The ball is not at fault.', lastIs('ball', true)),
  T('ball-w2', 'item', 'Momentum of the ball was transferred to the subject.', lastIs('ball', true)),
  T('wind-w1', 'item', 'Air alone was sufficient. Subject is not weatherproof.', lastIs('wind', true)),
  T('wind-w2', 'item', 'Gust applied. No object was required.', lastIs('wind', true)),
  T('ice-w1', 'item', 'Ice reduced friction. Subject reduced altitude.', lastIs('ice', true)),
  T('ice-w2', 'item', 'Static friction was unavailable at the ice patch.', lastIs('ice', true)),
  T('vacuum-w1', 'item', 'A small robot collided with a larger robot.', lastIs('vacuum', true)),
  T('vacuum-w2', 'item', 'Vacuum and subject occupied the same corridor.', lastIs('vacuum', true)),
  T('push-w1', 'item', 'Push applied. Method: traditional.', lastIs('push', true)),
  T('push-w2', 'item', 'The subject did not agree. Briefly.', lastIs('push', true)),

  // --- the last item, robot stayed upright -----------------------------------------------------
  T('fish-s1', 'survive', 'Fish deployed. Subject continued walking, unaffected.', lastIs('fish', false)),
  T('fish-s2', 'survive', 'Fish deployed without measurable effect.', lastIs('fish', false)),
  T('banana-s1', 'survive', 'Peel deployed. Subject kept its footing regardless.', lastIs('banana', false)),
  T('banana-s2', 'survive', 'Banana peel deployed. Literature should be revised.', lastIs('banana', false)),
  T('pan-s1', 'survive', 'Pan contact registered. Subject continued, undisturbed.', lastIs('pan', false)),
  T('pan-s2', 'survive', 'The pan produced a noise and nothing else.', lastIs('pan', false)),
  T('cake-s1', 'survive', 'Cake absorbed. Balance was not affected.', lastIs('cake', false)),
  T('cake-s2', 'survive', 'Cake delivered. Subject remained a stable platform.', lastIs('cake', false)),
  T('ball-s1', 'survive', 'Ball bounced off. Subject registered no interest.', lastIs('ball', false)),
  T('ball-s2', 'survive', "Ball impact was within the subject's tolerance.", lastIs('ball', false)),
  T('wind-s1', 'survive', 'Gust registered. Subject leaned in and remained upright.', lastIs('wind', false)),
  T('wind-s2', 'survive', 'Wind was measurable. Its effect was not.', lastIs('wind', false)),
  T('ice-s1', 'survive', 'Subject crossed the ice patch without comment.', lastIs('ice', false)),
  T('ice-s2', 'survive', 'Ice patch was present. Subject kept moving.', lastIs('ice', false)),
  T('vacuum-s1', 'survive', 'Robot vacuum completed its route. Subject was unaffected.', lastIs('vacuum', false)),
  T('vacuum-s2', 'survive', 'Subject and vacuum passed without incident.', lastIs('vacuum', false)),
  T('push-s1', 'survive', 'Push of {force} N was absorbed. Subject resumed walking.', (c) => !c.s.won && c.lk === 'push' && c.rec?.force !== undefined),
  T('push-s2', 'survive', 'Push of {force} N was acknowledged but not obeyed.', (c) => !c.s.won && c.lk === 'push' && c.rec?.force !== undefined),
  T('push-s3', 'survive', 'Push was insufficient. Subject remained upright.', (c) => !c.s.won && c.lk === 'push' && c.rec?.force === undefined),

  // --- push force level (robot knocked over) ---------------------------------------------------
  T('pforce-barely1', 'push', 'Only {force} N was needed. Subject was barely touched.', (c) => c.s.won && c.frac !== undefined && c.frac < lowF),
  T('pforce-barely2', 'push', 'Subject was barely touched and fell anyway.', (c) => c.s.won && c.frac !== undefined && c.frac < lowF),
  T('pforce-light1', 'push', 'Light push of {force} N. Subject fell with conviction.', (c) => c.s.won && c.frac !== undefined && c.frac >= lowF && c.frac < midF),
  T('pforce-firm1', 'push', 'Firm push of {force} N. Resistance was minimal.', (c) => c.s.won && c.frac !== undefined && c.frac >= midF && c.frac < highF),
  T('pforce-hard1', 'push', 'Push of {force} N. Subtlety was not attempted.', (c) => c.s.won && c.frac !== undefined && c.frac >= highF),
  T('pforce-hard2', 'push', 'A hard push of {force} N settled the matter.', (c) => c.s.won && c.frac !== undefined && c.frac >= highF),
  T('impulse1', 'push', 'Final item delivered {impulse} N·s.', (c) => c.s.won && c.rec !== undefined && c.rec.impulse > 0),

  // --- time of the fall / length of the round --------------------------------------------------
  T('time-w-a1', 'time', 'Subject fell at {t} s. Warm-up was skipped.', (c) => c.s.won && c.s.seconds < 3),
  T('time-w-a2', 'time', 'Fall recorded after only {t} s.', (c) => c.s.won && c.s.seconds < 3),
  T('time-w-b1', 'time', 'Subject lasted {t} s. Observation was brief.', (c) => c.s.won && c.s.seconds >= 3 && c.s.seconds < 7),
  T('time-w-b2', 'time', 'Fall at {t} s. Gait had barely stabilised.', (c) => c.s.won && c.s.seconds >= 3 && c.s.seconds < 7),
  T('time-w-c1', 'time', 'Subject held formation for {t} s.', (c) => c.s.won && c.s.seconds >= 7 && c.s.seconds < 12),
  T('time-w-c2', 'time', 'Fall recorded at {t} s. Nothing unusual before that.', (c) => c.s.won && c.s.seconds >= 7 && c.s.seconds < 12),
  T('time-w-d1', 'time', 'Subject walked {t} s before the incident.', (c) => c.s.won && c.s.seconds >= 12),
  T('time-w-d2', 'time', 'Patience of {t} s was rewarded.', (c) => c.s.won && c.s.seconds >= 12),
  T('time-s1', 'time', 'Observation lasted {t} s. No incident occurred.', (c) => !c.s.won),
  T('time-s2', 'time', 'Round closed at {t} s with the subject upright.', (c) => !c.s.won),

  // --- direction -------------------------------------------------------------------------------
  T('fall-front1', 'dir', 'Subject fell forward, the way it was heading.', (c) => c.s.won && c.s.fellTo === 'front'),
  T('fall-front2', 'dir', 'Fall direction: forward. Momentum was in agreement.', (c) => c.s.won && c.s.fellTo === 'front'),
  T('fall-back1', 'dir', 'Subject fell backward, against its direction of travel.', (c) => c.s.won && c.s.fellTo === 'back'),
  T('fall-back2', 'dir', 'Fall direction: backward. Momentum objected.', (c) => c.s.won && c.s.fellTo === 'back'),
  T('fall-left1', 'dir', 'Subject fell to the left of its route.', (c) => c.s.won && c.s.fellTo === 'left'),
  T('fall-left2', 'dir', 'Fall direction: left, perpendicular to travel.', (c) => c.s.won && c.s.fellTo === 'left'),
  T('fall-right1', 'dir', 'Subject fell to the right of its route.', (c) => c.s.won && c.s.fellTo === 'right'),
  T('fall-right2', 'dir', 'Fall direction: right, perpendicular to travel.', (c) => c.s.won && c.s.fellTo === 'right'),
  T('from1', 'dir', 'Contact came from {from}. Evasion was not attempted.', (c) => c.rec?.direction !== undefined),
  T('from2', 'dir', 'Struck from {from}. The subject was facing forward.', (c) => c.rec?.direction !== undefined),

  // --- interventions, order, score, trial ------------------------------------------------------
  T('first-ko1', 'meta', 'First intervention was sufficient. Unused: {n}.', (c) => c.s.won && c.used === 1),
  T('first-ko2', 'meta', 'Single intervention. Hypothesis confirmed at first attempt.', (c) => c.s.won && c.used === 1),
  T('unused-w1', 'meta', 'Unused interventions: {n}. They have been returned.', (c) => c.s.won && c.used > 1 && c.unused > 0),
  T('used-all-w1', 'meta', 'All interventions were used. Nothing was left to chance.', (c) => c.s.won && c.used > 1 && c.unused === 0),
  T('used-all-w2', 'meta', 'Interventions used: {count}. Resources are now exhausted.', (c) => c.s.won && c.used > 1 && c.unused === 0),
  T('used-w1', 'meta', '{count} interventions were applied before the fall.', (c) => c.s.won && c.used >= 2),
  T('order1', 'meta', 'Order of events: {first}, then {last}.', (c) => c.items.length >= 2 && c.fk !== c.lk),
  T('same1', 'meta', 'Same item, repeated. Persistence is a method.', (c) => c.items.length >= 2 && c.allSame),
  T('score-low1', 'meta', 'Total impulse {score} N·s. A frugal result.', (c) => c.s.won && c.s.score < LOW_SCORE),
  T('score-low2', 'meta', 'Score of {score} N·s is difficult to improve.', (c) => c.s.won && c.s.score < LOW_SCORE),
  T('score-high1', 'meta', 'Total impulse {score} N·s. Thoroughness is noted.', (c) => c.s.won && c.s.score >= HIGH_SCORE),
  T('score-high2', 'meta', 'Score of {score} N·s suggests a stubborn subject.', (c) => c.s.won && c.s.score >= HIGH_SCORE),
  T('trial-first', 'meta', 'First trial. A baseline has been established.', (c) => c.s.trial === 1),
  T('trial-many1', 'meta', 'Repeated trials continue. Conclusions remain preliminary.', (c) => c.s.trial >= 5),
  T('trial-many2', 'meta', 'Sample size has reached {trial}. Subject has not complained.', (c) => c.s.trial >= 10),

  // --- robot stayed upright --------------------------------------------------------------------
  T('s-none1', 'survive', 'No interventions were applied. Subject is a competent walker.', (c) => !c.s.won && c.used === 0),
  T('s-none2', 'survive', 'Control condition recorded. The control condition performed well.', (c) => !c.s.won && c.used === 0),
  T('s-held1', 'survive', 'Interventions held back: {n}. Reason not recorded.', (c) => !c.s.won && c.used > 0 && c.unused > 0),
  T('s-all1', 'survive', 'All interventions were used. All were insufficient.', (c) => !c.s.won && c.used > 0 && c.unused === 0),
  T('s-all2', 'survive', 'Interventions used: {count}. Hypothesis not supported.', (c) => !c.s.won && c.used > 0 && c.unused === 0),
  T('s-score1', 'survive', 'Impulse spent: {score} N·s. Result: nothing.', (c) => !c.s.won),
  T('s-score2', 'survive', '{score} N·s was spent to no measurable effect.', (c) => !c.s.won && c.s.score >= LOW_SCORE),
];

/** Sample values for every placeholder, used to enumerate all possible lines (the tests do). */
export const VARIABLE_DOMAINS: Record<string, string[]> = {
  trial: ['1', '14', '100'],
  t: ['0.0', '8.4', '120.5'],
  n: ['0', '1', '2', '3'],
  count: ['1', '2', '3'],
  force: ['5', '800'],
  impulse: ['0.3', '96.0'],
  score: ['0.0', '96.0', '100.0'],
  from: SIDES.map((s) => FROM_PHRASE[s]),
  first: KINDS.map((k) => ITEM_BARE[k]),
  last: KINDS.map((k) => ITEM_BARE[k]),
};

/** Every line the event templates can produce, over `VARIABLE_DOMAINS`. */
export function enumerateEventLines(): string[] {
  const out = new Set<string>();
  for (const t of EVENT_TEMPLATES) {
    const names = [...new Set([...t.text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))];
    const rec = (i: number, vars: Vars) => {
      if (i === names.length) {
        out.add(fill(t.text, vars));
        return;
      }
      const name = names[i]!;
      for (const v of VARIABLE_DOMAINS[name] ?? []) rec(i + 1, { ...vars, [name]: v });
    };
    rec(0, {});
  }
  return [...out];
}

// ---------------------------------------------------------------------------------------------------
// Building the report

function context(s: RoundSummary): Ctx {
  const items = [...s.items].sort((a, b) => a.tick - b.tick);
  const lk = s.lastItem ?? items[items.length - 1]?.kind;
  const fk = items[0]?.kind;
  const rec = lk === undefined ? undefined : [...items].reverse().find((i) => i.kind === lk);
  const frac = rec?.kind === 'push' && rec.force !== undefined ? rec.force / config.push.maxForce : undefined;
  const used = s.interventionsUsed;
  return {
    s,
    items,
    lk,
    fk,
    rec,
    frac,
    used,
    unused: Math.max(0, (s.maxActions ?? config.round.interventions) - used),
    allSame: items.length > 0 && items.every((i) => i.kind === items[0]?.kind),
  };
}

function variables(c: Ctx): Vars {
  const v: Vars = {
    trial: String(c.s.trial),
    t: c.s.seconds.toFixed(1),
    n: String(c.unused),
    count: String(c.used),
    score: c.s.score.toFixed(1),
  };
  if (c.rec?.force !== undefined) v.force = String(Math.round(c.rec.force));
  if (c.rec) v.impulse = c.rec.impulse.toFixed(1);
  if (c.rec?.direction) v.from = FROM_PHRASE[c.rec.direction];
  if (c.fk) v.first = ITEM_BARE[c.fk];
  if (c.lk) v.last = ITEM_BARE[c.lk];
  return v;
}

export function trialLine(s: RoundSummary): string {
  const lk = s.lastItem ?? [...s.items].sort((a, b) => a.tick - b.tick).pop()?.kind;
  return `Trial ${s.trial}. ${lk ? TRIAL_VERB[lk] : 'Subject was left to its own devices.'}`;
}

/**
 * The result-panel report: the trial line, one or two event lines, then the verdict.
 * Same summary and same `Rng` state give the same lines.
 */
export function resultLines(summary: RoundSummary, rng: Rng): string[] {
  const c = context(summary);
  const vars = variables(c);
  const applicable = EVENT_TEMPLATES.filter((t) => t.when(c));
  const primaryPool = applicable.filter((t) => t.cat === 'item' || t.cat === 'survive' || t.cat === 'push');
  const first = pick(primaryPool.length ? primaryPool : applicable, rng);
  const rest = applicable.filter((t) => t.cat !== first.cat);
  const wantSecond = rng.next() < 0.75;
  const second = rest.length ? pick(rest, rng) : undefined;
  const verdict = verdictLine(summary.won, rng);
  const lines = [trialLine(summary), fill(first.text, vars)];
  if (wantSecond && second) lines.push(fill(second.text, vars));
  lines.push(verdict);
  return lines;
}

/** Exposed for the tests: the plain item names and phrases. */
export const ITEM_NAMES = { bare: ITEM_BARE, phrase: ITEM_PHRASE };
