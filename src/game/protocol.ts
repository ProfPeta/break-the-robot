/**
 * The one sentence under the score, in the voice of a calm investigator. Pure functions, no DOM.
 * Every line is tied to something that happened in the round, and has a condition that must hold. A line may name a cause
 * only when the simulation supports it: one intervention, and the item really touched the robot. Otherwise it says less,
 * or that we don't know. Given the same summary and an `Rng` in the same state, the text is identical.
 */
import type { Rng } from '../sim/rng';

export type ItemKind = 'push' | 'wind' | 'banana' | 'ice' | 'vacuum' | 'ball' | 'cake' | 'fish' | 'pan' | 'bowl' | 'crate' | 'bar' | 'jack' | 'swing';
export type Side = 'front' | 'back' | 'left' | 'right';

export interface RoundSummary {
  /** The player made the robot fall. */
  won: boolean;
  /** Impulse used, in N·s. */
  score: number;
  /** Time of the fall, or the round length when the robot stayed up, in seconds. */
  seconds: number;
  /** Seconds from the last intervention to the fall. */
  delay?: number;
  items: {
    kind: ItemKind;
    impulse: number;
    /** It delivered force to the robot (measured, see render/force.ts). */
    touched: boolean;
    /** Side of the robot it came from, relative to its walking direction. */
    direction?: Side;
    /** Newtons, for a push. */
    force?: number;
  }[];
  fellTo?: Side;
  /** Interventions the round allowed. */
  maxActions: number;
  /** Robots in the round (default 1), and how many of them fell. */
  robots?: number;
  down?: number;
}

const NOUN: Record<ItemKind, string> = {
  push: 'push', wind: 'wind', banana: 'banana', ice: 'ice', vacuum: 'vacuum', ball: 'ball', cake: 'cake', fish: 'fish', pan: 'pan', bowl: 'bowling ball', crate: 'crate', bar: 'bar', jack: 'jack', swing: 'weight',
};
const FROM: Record<Side, string> = { front: 'the front', back: 'behind', left: 'the left', right: 'the right' };
const TO: Record<Side, string> = { front: 'forward', back: 'backward', left: 'to the left', right: 'to the right' };

export interface Template {
  id: string;
  text: string;
  when: (s: RoundSummary) => boolean;
}

/** The only intervention of the round, or null. */
const only = (s: RoundSummary) => (s.items.length === 1 ? s.items[0]! : null);
/** One intervention, it touched the robot, and the robot fell: the cause can be named. */
const fellBy = (k: ItemKind) => (s: RoundSummary) => s.won && only(s)?.kind === k && only(s)!.touched;
/** It touched the robot, and the robot stayed up. */
const stoodBy = (k: ItemKind) => (s: RoundSummary) => !s.won && only(s)?.kind === k && only(s)!.touched;
const missed = (k: ItemKind) => (s: RoundSummary) => !s.won && only(s)?.kind === k && !only(s)!.touched;
const both = (...f: ((s: RoundSummary) => boolean)[]) => (s: RoundSummary) => f.every((g) => g(s));
const quick = (s: RoundSummary) => (s.delay ?? 9) < 1;
const late = (s: RoundSummary) => (s.delay ?? 0) >= 2;
const force = (s: RoundSummary) => only(s)?.force ?? 0;
const many = (s: RoundSummary) => s.items.length > 1;
const touchedAll = (s: RoundSummary) => s.items.every((i) => i.touched);
const has = (s: RoundSummary, k: ItemKind) => s.items.some((i) => i.kind === k && i.touched);

/** Lines about one thing that happened. A round uses one of these if any fits. */
export const TEMPLATES: readonly Template[] = [
  // push
  { id: 'push-quick', text: 'One push, {score}. It had no time to step.', when: both(fellBy('push'), quick) },
  { id: 'push-late', text: 'It fought the push for {delay} seconds. Then it fell.', when: both(fellBy('push'), late) },
  { id: 'push-force', text: '{force} from {from}. That was enough.', when: both(fellBy('push'), (s) => !!only(s)!.direction) },
  { id: 'push-weak', text: 'You barely touched it. It fell anyway.', when: both(fellBy('push'), (s) => s.score <= 25) },
  { id: 'push-hard', text: 'That was a lot of force for one robot.', when: both(fellBy('push'), (s) => s.score >= 75) },
  { id: 'push-to', text: 'Pushed from {from}. It fell {to}.', when: both(fellBy('push'), (s) => !!only(s)!.direction && !!s.fellTo) },
  { id: 'push-stood', text: 'You pushed. It took a step and carried on.', when: stoodBy('push') },
  { id: 'push-stood-force', text: '{force}, and it kept its balance. We checked twice.', when: stoodBy('push') },
  { id: 'push-stood-hard', text: '{score} in one push. It is still standing.', when: both(stoodBy('push'), (s) => force(s) >= 400) },
  // wind
  { id: 'wind-fell', text: 'It was only wind. It was enough.', when: fellBy('wind') },
  { id: 'wind-late', text: 'It leaned into the wind. The wind stopped first.', when: both(fellBy('wind'), (s) => (s.delay ?? 0) > 1) },
  { id: 'wind-none', text: 'Nothing visible touched it. It fell in {delay} seconds.', when: fellBy('wind') },
  { id: 'wind-stood', text: 'The wind passed. The robot did not mind.', when: stoodBy('wind') },
  { id: 'wind-stood-2', text: 'A gust from {from}. It leaned, then walked on.', when: both(stoodBy('wind'), (s) => !!only(s)!.direction) },
  // banana
  { id: 'banana-fell', text: 'It stepped on the banana. The oldest cause we have.', when: fellBy('banana') },
  { id: 'banana-fell-2', text: 'One banana, one step. We have seen this film.', when: fellBy('banana') },
  { id: 'banana-stood', text: 'It stepped on the banana and kept walking. Impressive.', when: stoodBy('banana') },
  { id: 'banana-missed', text: 'It never touched the banana. The banana can wait.', when: missed('banana') },
  // ice
  { id: 'ice-fell', text: 'Its foot found the ice. The rest followed.', when: fellBy('ice') },
  { id: 'ice-fell-2', text: 'It walked onto the ice. It did not walk off.', when: fellBy('ice') },
  { id: 'ice-stood', text: 'It crossed the ice. Most of us would not.', when: stoodBy('ice') },
  { id: 'ice-missed', text: 'It walked past the ice. The ice is still there.', when: missed('ice') },
  // vacuum
  { id: 'vacuum-fell', text: 'Two robots met. The lower one is still upright.', when: fellBy('vacuum') },
  { id: 'vacuum-fell-2', text: 'The vacuum got underfoot. It was only cleaning.', when: fellBy('vacuum') },
  { id: 'vacuum-stood', text: 'It met the vacuum. Both continued with their day.', when: stoodBy('vacuum') },
  { id: 'vacuum-missed', text: 'The vacuum never reached it. The floor is clean.', when: missed('vacuum') },
  // ball
  { id: 'ball-fell', text: 'The ball hit it. {delay} seconds later it was down.', when: fellBy('ball') },
  { id: 'ball-fell-2', text: 'It did not catch the ball.', when: fellBy('ball') },
  { id: 'ball-stood', text: 'The ball hit it. The ball gave up first.', when: stoodBy('ball') },
  { id: 'ball-missed', text: 'The ball missed. The robot did not notice.', when: missed('ball') },
  // cake
  { id: 'cake-fell', text: 'A steel cake. It had not ordered one.', when: fellBy('cake') },
  { id: 'cake-fell-2', text: 'The cake arrived from {from}. It fell {to}.', when: both(fellBy('cake'), (s) => !!only(s)!.direction && !!s.fellTo) },
  { id: 'cake-stood', text: 'It took a cake and kept walking. Good manners.', when: stoodBy('cake') },
  { id: 'cake-missed', text: 'The cake missed. Nobody gets cake.', when: missed('cake') },
  // fish
  { id: 'fish-fell', text: 'The robot met a fish. The fish is fine.', when: fellBy('fish') },
  { id: 'fish-fell-2', text: 'Cause of the fall: fish. We checked.', when: fellBy('fish') },
  { id: 'fish-stood', text: 'A fish hit it. It has decided not to react.', when: stoodBy('fish') },
  { id: 'fish-missed', text: 'The fish missed. It was never trained for this.', when: missed('fish') },
  // pan
  { id: 'pan-fell', text: 'It was the pan. You probably heard it.', when: fellBy('pan') },
  { id: 'pan-fell-2', text: '{score} of kitchenware. It fell {to}.', when: both(fellBy('pan'), (s) => !!s.fellTo) },
  { id: 'pan-stood', text: 'The pan rang. The robot did not answer.', when: stoodBy('pan') },
  { id: 'pan-missed', text: 'The pan missed. The kitchen will want it back.', when: missed('pan') },
  // bowling ball
  { id: 'bowl-fell', text: 'The bowling ball took its feet. One pin down.', when: fellBy('bowl') },
  { id: 'bowl-fell-2', text: 'It did not step over the ball. It could not.', when: fellBy('bowl') },
  { id: 'bowl-stood', text: 'The ball hit its feet. They were in no hurry.', when: stoodBy('bowl') },
  { id: 'bowl-missed', text: 'The ball rolled past. A gutter ball.', when: missed('bowl') },
  // crate
  { id: 'crate-fell', text: 'It walked into the crate. The crate did not move.', when: fellBy('crate') },
  { id: 'crate-fell-2', text: 'It has no word for crate. It found one anyway.', when: fellBy('crate') },
  { id: 'crate-stood', text: 'It met the crate and waited. So did the crate.', when: stoodBy('crate') },
  { id: 'crate-missed', text: 'It walked around the crate, or so it looked.', when: missed('crate') },
  // bar
  { id: 'bar-fell', text: 'A bar at shin height. It looks straight ahead.', when: fellBy('bar') },
  { id: 'bar-fell-2', text: 'Its foot met the bar. The rest kept going.', when: fellBy('bar') },
  { id: 'bar-stood', text: 'It touched the bar and stayed up. Good reflexes.', when: stoodBy('bar') },
  { id: 'bar-missed', text: 'It never reached the bar. The bar is patient.', when: missed('bar') },
  // jack
  { id: 'jack-fell', text: 'The floor pushed back. It was not ready for that.', when: fellBy('jack') },
  { id: 'jack-fell-2', text: 'One plate, one step. The floor did the rest.', when: fellBy('jack') },
  { id: 'jack-stood', text: 'The floor kicked its foot. It took it well.', when: stoodBy('jack') },
  { id: 'jack-missed', text: 'It stepped beside the plate. The plate is still set.', when: missed('jack') },
  // swinging weight
  { id: 'swing-fell', text: 'A steel weight on a cable. It did not look up.', when: fellBy('swing') },
  { id: 'swing-fell-2', text: 'Twenty-two kilograms came from {from}.', when: both(fellBy('swing'), (s) => !!only(s)!.direction) },
  { id: 'swing-stood', text: 'The weight hit it. It gave way and walked on.', when: stoodBy('swing') },
  { id: 'swing-missed', text: 'The weight swung past. It will be back.', when: missed('swing') },
  // robots in a row
  { id: 'row-fell', text: 'They walked in a row. They fell in a row.', when: (s) => s.won && (s.robots ?? 1) > 1 },
  { id: 'row-one', text: 'One try, {robots} robots down.', when: (s) => s.won && (s.robots ?? 1) > 1 && s.items.length === 1 },
  { id: 'row-some', text: '{down} of {robots} fell. The last one did not look back.', when: (s) => !s.won && (s.down ?? 0) > 0 },
  // several interventions: a sequence, never one cause
  { id: 'two-fell', text: 'First the {first}, then the {last}. Then the floor.', when: (s) => s.won && s.items.length === 2 && touchedAll(s) && s.items[0]!.kind !== s.items[1]!.kind },
  { id: 'many-fell', text: 'It took {n} tries and {score}. Which one did it?', when: (s) => s.won && many(s) },
  { id: 'many-late', text: 'It recovered, then it fell. Watch the replay.', when: (s) => s.won && many(s) && late(s) },
  { id: 'many-stood', text: '{n} tries, {score}. It is still walking.', when: (s) => !s.won && many(s) },
  { id: 'many-stood-fish', text: 'It has now met a fish. It walked on.', when: (s) => !s.won && many(s) && has(s, 'fish') },
  { id: 'all-stood', text: 'You used everything you had. It used its feet.', when: (s) => !s.won && s.items.length === s.maxActions && many(s) && touchedAll(s) },
  // it fell and nothing we know of touched it
  { id: 'unknown', text: "It fell. We don't know why yet. Watch the replay.", when: (s) => s.won && !s.items.some((i) => i.touched) },
  { id: 'unknown-2', text: 'It fell without our help. That is worth a check.', when: (s) => s.won && !s.items.length },
  // nothing was done
  { id: 'none', text: 'Nobody touched it. It walked for {secs} seconds.', when: (s) => !s.won && !s.items.length },
  { id: 'none-2', text: 'You did nothing. The robot did very well.', when: (s) => !s.won && !s.items.length },
  { id: 'none-3', text: 'It is still up. You could try a fish.', when: (s) => !s.won && !s.items.length && s.maxActions === 3 },
];

/** Plain facts that are true of any round: used now and then for variety. */
export const GENERAL: readonly Template[] = [
  { id: 'gen-to', text: 'It fell {to}, {delay} seconds after the last {last}.', when: (s) => s.won && !!s.fellTo && s.delay !== undefined && s.items.length > 0 },
  { id: 'gen-light', text: '{score}. Very little light, and it is down.', when: (s) => s.won && s.score > 0 && s.score <= 20 },
  { id: 'gen-heavy', text: 'It fell. It would have fallen for less.', when: (s) => s.won && s.score >= 60 && !many(s) },
  { id: 'gen-stood', text: 'It is still upright after {secs} seconds.', when: (s) => !s.won },
];

const WORDS = ['no', 'one', 'Two', 'Three'];

function fill(t: string, s: RoundSummary): string {
  const first = s.items[0];
  const last = s.items[s.items.length - 1];
  const v: Record<string, string | undefined> = {
    score: `${s.score.toFixed(1)} N·s`,
    force: first?.force !== undefined ? `${Math.round(first.force)} N` : undefined,
    from: first?.direction && FROM[first.direction],
    to: s.fellTo && TO[s.fellTo],
    delay: s.delay?.toFixed(1),
    secs: s.seconds.toFixed(1),
    first: first && NOUN[first.kind],
    last: last && NOUN[last.kind],
    robots: s.robots !== undefined ? WORDS[s.robots]?.toLowerCase() : undefined,
    down: s.down !== undefined ? ['None', 'One', 'Two', 'Three'][s.down] : undefined,
    n: WORDS[s.items.length] ?? String(s.items.length),
  };
  const out = t.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? '?');
  return out.replace(/took (Two|Three)/, (m) => m.toLowerCase());
}

/** Every line that is true of this round. */
export const linesFor = (s: RoundSummary): string[] => [...TEMPLATES, ...GENERAL].filter((t) => t.when(s)).map((t) => fill(t.text, s));

/** The sentence for a finished round. */
export function resultLine(s: RoundSummary, rng: Rng): string {
  const own = TEMPLATES.filter((t) => t.when(s));
  const gen = GENERAL.filter((t) => t.when(s));
  const pool = own.length && (!gen.length || rng.next() < 0.85) ? own : gen;
  return fill(pool[Math.min(pool.length - 1, Math.floor(rng.next() * pool.length))]!.text, s);
}
