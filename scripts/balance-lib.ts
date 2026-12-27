/** Shared pieces of the balance tools: scenarios, random and greedy item choices, trial evaluation. */
import { config } from '../src/config';
import { costOf, type NewIntervention } from '../src/game/round';
import { pushOf, windOf, placeOf, vacuumOf, throwOf, type ItemId, type ThrownId } from '../src/game/items';
import { Rng } from '../src/sim/rng';
import type { Sim, SimInput, SimSnapshot } from '../src/sim/sim';

export const PUSH_BODIES = ['robot/torso_link', 'robot/pelvis', 'robot/left_knee_link', 'robot/right_knee_link', 'robot/left_ankle_roll_link', 'robot/right_ankle_roll_link'];
export const ITEMS: ItemId[] = ['push', 'wind', 'banana', 'ice', 'vacuum', 'ball', 'cake', 'fish', 'pan'];

export interface Robot { x: number; y: number; z: number; vx: number }

export function robotPose(sim: Sim): Robot {
  const p = sim.bodyPoses(new Float64Array(7 * sim.bodyCount));
  const i = 7 * sim.pelvisBody;
  return { x: p[i]!, y: p[i + 1]!, z: p[i + 2]!, vx: config.sim.command[0] };
}

/** Run the sim to `tick` with no intervention and return a snapshot of that moment. */
export async function advanceTo(sim: Sim, seed: number, tick: number): Promise<SimSnapshot> {
  sim.reset(seed);
  for (let i = 0; i < tick; i++) await sim.step();
  return sim.snapshot();
}

export interface Outcome { fell: boolean; fellAt: number | null; minUp: number; down: number }

/** From a snapshot: apply the intervention, run `ticks` control steps, report whether the robot fell. */
export async function trial(sim: Sim, snap: SimSnapshot, iv: NewIntervention | null, ticks = 200): Promise<Outcome> {
  sim.restore(snap);
  if (iv) sim.applyInput(iv as SimInput);
  let minUp = 1;
  for (let i = 0; i < ticks; i++) {
    await sim.step();
    const s = sim.getState();
    minUp = Math.min(minUp, s.uprightness);
    if (s.fallen) return { fell: true, fellAt: i + 1, minUp, down: 1 };
  }
  let down = 0;
  for (let i = 0; i < sim.robotCount; i++) if (sim.robot(i).fallen) down += 1 / sim.robotCount;
  return { fell: false, fellAt: null, minUp, down };
}

const TAU = 6.283185307179586;
const dirOf = (a: number): [number, number] => [Math.cos(a), Math.sin(a)];

/** A random but sensible use of an item against a robot at pose `r`, as a casual player might aim it. */
export function randomUse(item: ItemId, r: Robot, rng: Rng): NewIntervention {
  switch (item) {
    case 'push':
      return pushOf(PUSH_BODIES[Math.floor(rng.next() * PUSH_BODIES.length)]!, dirOf(rng.range(0, TAU)), rng.range(0.15, 1));
    case 'wind':
      return windOf(dirOf(rng.range(0, TAU)));
    case 'banana':
    case 'ice': {
      const ahead = rng.range(0.25, 1.4); // where it lies, in front of the walking robot
      return placeOf(item, r.x + ahead, r.y + rng.range(-0.25, 0.25), rng.range(0, 3.14));
    }
    case 'vacuum': {
      // starts 1.2-2.5 m away on a random side and drives roughly at the robot
      const a = rng.range(0, TAU);
      const d = rng.range(1.2, 2.5);
      const sx = r.x + Math.cos(a) * d;
      const sy = r.y + Math.sin(a) * d;
      const aim = rng.range(-0.35, 0.35);
      const [hx, hy] = dirOf(Math.atan2(r.y - sy, r.x + 0.3 - sx) + aim);
      return vacuumOf(sx, sy, [hx, hy]);
    }
    default: {
      const lead = rng.range(-0.1, 0.35);
      const target: [number, number, number] = [r.x + lead, r.y + rng.range(-0.08, 0.08), rng.range(0.25, 1.0)];
      return throwOf(item as ThrownId, target, dirOf(rng.range(0, TAU)));
    }
  }
}

export const cost = (iv: NewIntervention) => costOf(iv as SimInput);

export function pct(n: number, d: number): string {
  return d ? `${((100 * n) / d).toFixed(0)}%` : '-';
}
