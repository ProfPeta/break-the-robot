/**
 * Shift, the endless mode. No DOM. Robots come one after another (later in pairs and threes) and must not cross a line on the
 * floor. All force comes from one reserve; a robot that falls gives some of it back. After every second round the player picks
 * one of three changes. Three robots may pass. The score is the number of robots that fell.
 *
 * Everything follows from the seed and the choices: the same seed brings the same robots and the same offers.
 */
import { config } from '../config';
import { DEFAULT_SCENARIO } from '../sim/sim';
import { Rng } from '../sim/rng';
import { ITEM_LABEL, ITEM_ORDER, type ItemId } from './items';
import type { RoundRules } from './round';

/** Level id of a Shift round: no level of the campaign, never recorded or linked as one. */
export const SHIFT_LEVEL = -1;

export const SHIFT = {
  reserve: 150,
  /** Force that comes back for a robot that fell, and a little more when one intervention was enough for the round. */
  refund: 16,
  clean: 6,
  /** A round never starts with less than this: there is always something to do. */
  least: 24,
  passes: 3,
  line: 7.5,
  /** A change is offered after every so many rounds. */
  offerEvery: 2,
  tools: ['push', 'wind', 'banana', 'ball'] as readonly ItemId[],
} as const;

export interface ShiftState {
  seed: number;
  /** Round being played, from 1. */
  round: number;
  left: number;
  passes: number;
  /** Robots that fell. */
  stopped: number;
  refund: number;
  line: number;
  friction: number;
  tools: ItemId[];
  price: Partial<Record<ItemId, number>>;
  /** Changes taken so far, in order. */
  taken: string[];
}

export interface Wave {
  robots: number;
  speed: number;
  mass: number;
  friction: number;
  /** What is different about it, in a word or two ('' = nothing). */
  label: string;
}

export interface Change {
  id: string;
  title: string;
  text: string;
}

const FLOOR: readonly ItemId[] = ['banana', 'ice', 'crate', 'bar', 'jack'];
const THROWS: readonly ItemId[] = ['ball', 'cake', 'fish', 'pan', 'bowl'];

export function newShift(seed: number): ShiftState {
  return {
    seed: seed >>> 0, round: 1, left: SHIFT.reserve, passes: SHIFT.passes, stopped: 0, refund: SHIFT.refund, line: SHIFT.line, friction: 1,
    tools: [...SHIFT.tools], price: {}, taken: [],
  };
}

/** The seed of the day, the same for everybody (UTC). */
export const dailySeed = (now: Date): number => now.getUTCFullYear() * 10000 + (now.getUTCMonth() + 1) * 100 + now.getUTCDate();

const rngFor = (seed: number, n: number, salt: number) => new Rng((Math.imul(seed ^ salt, 2654435761) + Math.imul(n, 1597334677)) >>> 0);
const tenth = (x: number) => Math.round(x * 10) / 10;

/** The robots of round `n`. It gets harder: more of them, then faster, heavier and with better soles, at last all of it. */
export function waveOf(seed: number, n: number): Wave {
  const rng = rngFor(seed, n, 0x51f7);
  const w: Wave = { robots: 1, speed: 0.6, mass: 1 + Math.min(0.4, Math.max(0, n - 6) * 0.02), friction: 1, label: '' };
  if (n <= 2) return w;
  const names: string[] = [];
  const roll = rng.next();
  if (n >= 10 && roll < 0.25) w.robots = 3;
  else if (n >= 4 && roll < 0.5) w.robots = 2;
  if (w.robots > 1) names.push(w.robots === 2 ? 'Two in a row' : 'Three in a row');
  const traits = ['fast', 'heavy', 'grip'];
  const count = n >= 12 ? 2 : w.robots > 1 && n < 8 ? 0 : 1;
  for (let i = 0; i < count; i++) {
    const t = traits.splice(Math.floor(rng.next() * traits.length), 1)[0];
    if (t === 'fast') [w.speed] = [0.9, names.push('Fast')];
    if (t === 'heavy') [w.mass] = [Math.min(1.6, w.mass + 0.3), names.push('Heavy')];
    if (t === 'grip') [w.friction] = [1.5, names.push('Rubber soles')];
  }
  w.mass = tenth(w.mass);
  w.label = names.map((x, i) => (i ? x.toLowerCase() : x)).join(', ');
  return w;
}

/** The seed of the simulation in the current round. */
export const roundSeed = (s: ShiftState): number => (Math.imul(s.seed, 31) + s.round * 7919) >>> 0;

export function shiftRules(s: ShiftState): RoundRules {
  const w = waveOf(s.seed, s.round);
  return {
    level: SHIFT_LEVEL,
    scenario: {
      ...DEFAULT_SCENARIO,
      command: [w.speed, 0, 0],
      friction: tenth(w.friction * s.friction),
      ...(w.mass !== 1 ? { mass: w.mass } : {}),
      ...(w.robots > 1 ? { robots: w.robots } : {}),
    },
    items: s.tools,
    maxActions: 9,
    seconds: Math.ceil(s.line / w.speed) + 6,
    budget: s.left,
    price: s.price,
    line: s.line,
  };
}

export interface RoundEnd {
  /** Robots in the round, and how many of them fell. */
  robots: number;
  down: number;
  /** Force spent, N·s, in how many interventions. */
  spent: number;
  used: number;
}

/** Settle a finished round. `back` is the force that was given back, `passed` the robots that got through. */
export function settle(s: ShiftState, r: RoundEnd): { state: ShiftState; back: number; passed: number; over: boolean } {
  const passed = r.robots - r.down;
  const back = r.down === 0 ? 0 : r.down * s.refund + (passed === 0 && r.used === 1 ? SHIFT.clean : 0);
  const passes = Math.max(0, s.passes - passed);
  const state = { ...s, left: Math.max(SHIFT.least, tenth(Math.max(0, s.left - r.spent) + back)), stopped: s.stopped + r.down, passes, round: s.round + 1 };
  return { state, back, passed, over: passes === 0 };
}

/** True when a change is offered before the round that comes now. */
export const offerDue = (s: ShiftState): boolean => s.round > 1 && (s.round - 1) % SHIFT.offerEvery === 0 && s.taken.length < (s.round - 1) / SHIFT.offerEvery;

const CHANGES: readonly (Change & { apply: (s: ShiftState) => Partial<ShiftState>; when?: (s: ShiftState) => boolean })[] = [
  { id: 'reserve', title: 'Reserve', text: '60 N·s more, now.', apply: (s) => ({ left: tenth(s.left + 60) }) },
  { id: 'refund', title: 'Recovery', text: 'Each fall gives back 4 N·s more.', apply: (s) => ({ refund: s.refund + 4 }), when: (s) => s.refund < 28 },
  { id: 'floor', title: 'Floor plan', text: 'Things on the floor cost a quarter less.', apply: (s) => ({ price: cheaper(s, FLOOR) }), when: (s) => (s.price.banana ?? 1) > 0.5 },
  { id: 'throws', title: 'Good arm', text: 'Thrown and rolled things cost a quarter less.', apply: (s) => ({ price: cheaper(s, THROWS) }), when: (s) => (s.price.ball ?? 1) > 0.5 },
  { id: 'push', title: 'Firm hand', text: 'Pushes cost a quarter less.', apply: (s) => ({ price: cheaper(s, ['push']) }), when: (s) => (s.price.push ?? 1) > 0.5 },
  { id: 'pass', title: 'Blind eye', text: 'One more robot may pass.', apply: (s) => ({ passes: s.passes + 1 }), when: (s) => s.passes < SHIFT.passes },
  { id: 'line', title: 'Longer hall', text: 'The line moves back 1.5 m.', apply: (s) => ({ line: s.line + 1.5 }), when: (s) => s.line < 12 },
  { id: 'wax', title: 'Waxed floor', text: 'The floor is more slippery.', apply: (s) => ({ friction: tenth(s.friction - 0.2) }), when: (s) => s.friction > 0.65 },
];
function cheaper(s: ShiftState, items: readonly ItemId[]): ShiftState['price'] {
  const price = { ...s.price };
  for (const i of items) price[i] = Math.round((price[i] ?? 1) * 0.75 * 100) / 100;
  return price;
}

const TOOL_TEXT: Partial<Record<ItemId, string>> = {
  ice: 'A slippery patch.', vacuum: 'It drives at the feet.', cake: 'Heavy, and it is steel.', fish: 'Cold and quick.', pan: 'Light and cheap.',
  bowl: 'Rolls at the feet.', crate: 'It walks into it.', bar: 'Trips a whole row.', jack: 'Kicks one foot up.', swing: 'Heavy, on a cable.',
};

/** Three different changes to choose from: one new tool while there is one, and two others. */
export function offers(s: ShiftState): Change[] {
  const rng = rngFor(s.seed, s.round, 0x0ffe);
  const take = <T>(a: T[]): T => a.splice(Math.floor(rng.next() * a.length), 1)[0]!;
  const tools = ITEM_ORDER.filter((i) => !s.tools.includes(i));
  const rest = CHANGES.filter((c) => !c.when || c.when(s));
  const out: Change[] = [];
  if (tools.length) {
    const t = take(tools);
    out.push({ id: `tool:${t}`, title: ITEM_LABEL[t], text: `New. ${TOOL_TEXT[t] ?? ''}`.trim() });
  }
  while (out.length < 3 && rest.length) {
    const { id, title, text } = take(rest);
    out.push({ id, title, text });
  }
  return out;
}

export function takeChange(s: ShiftState, id: string): ShiftState {
  const taken = [...s.taken, id];
  if (id.startsWith('tool:')) {
    const t = id.slice(5) as ItemId;
    if (!ITEM_ORDER.includes(t) || s.tools.includes(t)) throw new RangeError(`takeChange: ${id}`);
    const tools = ITEM_ORDER.filter((i) => i === t || s.tools.includes(i));
    // a new tool costs what its group costs
    const group = [FLOOR, THROWS].find((g) => g.includes(t));
    const known = group?.find((i) => s.price[i] !== undefined);
    return { ...s, taken, tools, price: known ? { ...s.price, [t]: s.price[known]! } : s.price };
  }
  const c = CHANGES.find((x) => x.id === id);
  if (!c) throw new RangeError(`takeChange: ${id}`);
  return { ...s, ...c.apply(s), taken };
}

/** What an item costs now, N·s. */
export const priceNow = (s: ShiftState, item: Exclude<ItemId, 'push'>): number => tenth(config.items[item].cost * (s.price[item] ?? 1));

// ------------------------------------------------------------------ link and best score

/** `#s=<seed>.<stopped>`: the same robots for a friend, and the number to beat. */
export const shiftToHash = (seed: number, stopped: number): string => `#s=${seed >>> 0}.${Math.max(0, Math.min(9999, Math.floor(stopped)))}`;

export function shiftFromHash(hash: unknown): { seed: number; stopped: number } | null {
  if (typeof hash !== 'string' || hash.length > 200) return null;
  const m = /(?:^#?|&)s=(\d{1,10})\.(\d{1,4})(?:&|$)/.exec(hash);
  if (!m || Number(m[1]) > 0xffffffff) return null;
  return { seed: Number(m[1]), stopped: Number(m[2]) };
}

const BEST_KEY = 'btr.shift';
export function readShiftBest(storage: Pick<Storage, 'getItem'> | null): number {
  try {
    const v = Number(storage?.getItem(BEST_KEY));
    return Number.isInteger(v) && v > 0 && v < 1e5 ? v : 0;
  } catch {
    return 0;
  }
}
export function writeShiftBest(storage: Pick<Storage, 'setItem'> | null, v: number): void {
  try {
    storage?.setItem(BEST_KEY, String(v));
  } catch {
    /* it lasts for this visit only */
  }
}
