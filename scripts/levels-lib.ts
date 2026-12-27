/** Bots for the level validation: scenario-aware random uses, a random player and a look-ahead (greedy) player. */
import { config } from '../src/config';
import { levelById, rulesOf, type Level } from '../src/game/levels';
import { bowlOf, swingOf, SWING_TIME, pushOf, windOf, placeOf, vacuumOf, throwOf, type ItemId, type ThrownId } from '../src/game/items';
import { Round, costOf, itemOf, type NewIntervention } from '../src/game/round';
import { Rng } from '../src/sim/rng';
import type { Sim, SimInput } from '../src/sim/sim';
import { PUSH_BODIES, trial } from './balance-lib';

const TAU = 6.283185307179586;
const dirOf = (a: number): [number, number] => [Math.cos(a), Math.sin(a)];

export interface Pose { x: number; y: number; z: number; yaw: number; /** unit vector the robot travels along (its heading if it stands) */ tx: number; ty: number; /** which robot (body name prefix) and how fast it is meant to walk */ prefix: string; speed: number }

/** Pelvis position, heading and travel direction of the robot in the sim's current state. */
export function poseOf(sim: Sim, rng?: Rng): Pose {
  const p = sim.bodyPoses(new Float64Array(7 * sim.bodyCount));
  const up = Array.from({ length: sim.robotCount }, (_, k) => sim.robot(k)).filter((r) => !r.fallen);
  const who = up.length ? up[rng ? Math.floor(rng.next() * up.length) : 0]! : sim.robot(0);
  const i = 7 * who.pelvis;
  const [w, qx, qy, qz] = [p[i + 3]!, p[i + 4]!, p[i + 5]!, p[i + 6]!];
  const yaw = Math.atan2(2 * (w * qz + qx * qy), 1 - 2 * (qy * qy + qz * qz));
  const [cx, cy] = sim.currentScenario.command;
  const speed = Math.sqrt(cx * cx + cy * cy);
  const [lx, ly] = speed < 0.1 ? [1, 0] : [cx / speed, cy / speed];
  const tx = Math.cos(yaw) * lx - Math.sin(yaw) * ly;
  const ty = Math.sin(yaw) * lx + Math.cos(yaw) * ly;
  return { x: p[i]!, y: p[i + 1]!, z: p[i + 2]!, yaw, tx, ty, prefix: who.prefix, speed };
}

/** A random but sensible use of an item against the robot as it is now (relative to where it is heading). */
export function randomUseFor(item: ItemId, r: Pose, rng: Rng): NewIntervention {
  switch (item) {
    case 'push':
      return pushOf(PUSH_BODIES[Math.floor(rng.next() * PUSH_BODIES.length)]!.replace('robot/', r.prefix), dirOf(rng.range(0, TAU)), rng.range(0.15, 1));
    case 'wind':
      return windOf(dirOf(rng.range(0, TAU)));
    case 'crate':
    case 'bar':
    case 'jack':
    case 'banana':
    case 'ice': {
      const ahead = rng.range(0.25, 1.4);
      const side = rng.range(-0.25, 0.25);
      return placeOf(item, r.x + r.tx * ahead - r.ty * side, r.y + r.ty * ahead + r.tx * side, item === 'bar' ? r.yaw : rng.range(0, 3.14));
    }
    case 'swing': {
      const lead = r.speed * SWING_TIME + rng.range(-0.2, 0.2);
      return swingOf(r.x + r.tx * lead, r.y + r.ty * lead, dirOf(rng.range(0, TAU)));
    }
    case 'bowl': {
      const a = rng.range(0, TAU);
      const d = rng.range(1.2, 2.2);
      const lead = (r.speed * d) / config.items.bowl.speed + rng.range(-0.1, 0.15);
      const hx = Math.cos(a), hy = Math.sin(a);
      return bowlOf(r.x + r.tx * lead - hx * d, r.y + r.ty * lead - hy * d, [hx, hy]);
    }
    case 'vacuum': {
      const a = rng.range(0, TAU);
      const d = rng.range(1.2, 2.5);
      const sx = r.x + Math.cos(a) * d;
      const sy = r.y + Math.sin(a) * d;
      const aim = rng.range(-0.35, 0.35);
      const [hx, hy] = dirOf(Math.atan2(r.y + r.ty * 0.3 - sy, r.x + r.tx * 0.3 - sx) + aim);
      return vacuumOf(sx, sy, [hx, hy]);
    }
    default: {
      const lead = rng.range(-0.1, 0.35);
      const side = rng.range(-0.08, 0.08);
      const target: [number, number, number] = [r.x + r.tx * lead - r.ty * side, r.y + r.ty * lead + r.tx * side, rng.range(0.25, 1.0)];
      return throwOf(item as ThrownId, target, dirOf(rng.range(0, TAU)));
    }
  }
}

export interface Play { fell: boolean; score: number; used: number; items: string[]; seconds: number; fellAt: number | null }

/** Decision moments (control steps) for `n` actions inside the level's time. */
function decisionTicks(level: Level, n: number, rng: Rng): number[] {
  const hi = Math.max(60, level.seconds * 50 - 100);
  return Array.from({ length: n }, () => 50 + Math.floor(rng.next() * (hi - 50))).sort((a, b) => a - b);
}

export type Policy = 'none' | 'random' | 'greedy';
export interface BotOptions {
  /** Candidate uses tried per item at each decision (greedy); default: about 64 trials per decision. */
  M?: number;
  /** Moments scouted for the one action of a one-action level (greedy). */
  K?: number;
  /** Lookahead in control steps (greedy). */
  look?: number;
}

/** Play one level round with a bot. `seed` defaults to the level's own seed. */
export async function playLevel(sim: Sim, level: Level, policy: Policy, rng: Rng, seed: number = level.seed, opts: BotOptions = {}): Promise<Play> {
  const M = opts.M ?? Math.max(4, Math.ceil(64 / level.items.length)); // about 64 trials per decision whatever the item set
  const K = opts.K ?? 5;
  const look = opts.look ?? ((level.robots ?? 1) > 1 ? 230 : 150);
  const round = new Round(sim);
  const rules = rulesOf(level);
  const items = [...level.items];
  round.start(seed, rules);
  const nActions = policy === 'none' ? 0 : level.maxActions;
  let times = decisionTicks(level, nActions, rng);
  const used: string[] = [];
  let plan: { tick: number; iv: NewIntervention } | null = null;
  if (policy === 'greedy' && level.maxActions === 1) {
    plan = await scout(sim, level, seed, rng, items, M, K, look);
    round.start(seed, rules);
    times = [plan.tick];
  }
  while (!round.finished) {
    if (times.length && round.tick >= times[0]! && round.canAct) {
      times.shift();
      let iv: NewIntervention;
      if (plan) iv = plan.iv;
      else if (policy === 'random') iv = randomUseFor(items[Math.floor(rng.next() * items.length)]!, poseOf(sim, rng), rng);
      else iv = await greedyChoice(sim, items, rng, M, look);
      if (round.schedule(iv)) used.push(itemOf(iv as SimInput));
    } else if (times.length && !round.canAct) times.length = 0;
    await round.step();
  }
  return { fell: round.status === 'fell', score: round.impulse, used: round.used, items: used, seconds: round.seconds, fellAt: round.fallTick };
}

const valueOf = (o: { fell: boolean; minUp: number; down: number }, iv: NewIntervention) => (o.fell ? 1000 : 100 * (1 - o.minUp) + 400 * o.down) - costOf(iv as SimInput);

/** At the current state: try M random uses of every allowed item, return the cheapest one that topples the robot, else the most destabilising. */
async function greedyChoice(sim: Sim, items: ItemId[], rng: Rng, M: number, look: number): Promise<NewIntervention> {
  const snap = sim.snapshot();
  let best: { iv: NewIntervention; value: number } | null = null;
  for (const item of items) {
    for (let k = 0; k < M; k++) {
      sim.restore(snap);
      const iv = randomUseFor(item, poseOf(sim, rng), rng);
      const o = await trial(sim, snap, iv, look);
      const value = valueOf(o, iv);
      if (!best || value > best.value) best = { iv, value };
    }
  }
  sim.restore(snap);
  return best!.iv;
}

/** One-action levels: walk the robot with no input, and at K random moments evaluate the candidates; keep the best (moment, use). */
async function scout(sim: Sim, level: Level, seed: number, rng: Rng, items: ItemId[], M: number, K: number, look: number): Promise<{ tick: number; iv: NewIntervention }> {
  const ticks = decisionTicks(level, K, rng);
  sim.reset(seed, { scenario: rulesOf(level).scenario });
  let best: { tick: number; iv: NewIntervention; value: number } | null = null;
  for (const t of ticks) {
    while (sim.tick < t) await sim.step();
    const snap = sim.snapshot();
    for (const item of items) {
      for (let k = 0; k < M; k++) {
        sim.restore(snap);
        const iv = randomUseFor(item, poseOf(sim, rng), rng);
        const o = await trial(sim, snap, iv, look);
        const value = valueOf(o, iv);
        if (!best || value > best.value) best = { tick: t, iv, value };
      }
    }
    sim.restore(snap);
  }
  return best!;
}

/** No intervention at all: does the robot stay up for the level's whole duration (plus the settle time)? */
export async function walkAlone(sim: Sim, level: Level, seed: number): Promise<boolean> {
  const round = new Round(sim);
  round.start(seed, rulesOf(level));
  await round.run();
  return round.status === 'survived';
}

export const median = (a: number[]) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)]! : NaN; };
export const quantile = (a: number[], q: number) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.min(b.length - 1, Math.floor(q * b.length))]! : NaN; };
export { levelById, config };
