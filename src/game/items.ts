/**
 * Pure builders that turn a simple player intention (an item, a point on the floor, a direction) into
 * the full intervention the sim needs. No DOM. The UI and the balance bots both use them, and the
 * numbers they produce are what gets recorded, so a replay needs no camera and no trigonometry.
 */
import { config } from '../config';
import type { NewIntervention } from './round';

export type ItemId = 'push' | 'wind' | 'banana' | 'ice' | 'vacuum' | 'ball' | 'cake' | 'fish' | 'pan' | 'bowl' | 'crate' | 'bar' | 'jack' | 'swing';
/** The first nine are those of version 0.2.0. The order is part of the challenge format: only add at the end. */
export const ITEM_ORDER: readonly ItemId[] = ['push', 'wind', 'banana', 'ice', 'vacuum', 'ball', 'cake', 'fish', 'pan', 'bowl', 'crate', 'bar', 'jack', 'swing'];
/** What lies on the floor or is dropped there. */
export type PlacedId = 'banana' | 'ice' | 'crate' | 'bar' | 'jack';
export type ThrownId = 'ball' | 'cake' | 'fish' | 'pan';
export const isPlaced = (i: ItemId): i is PlacedId => ITEM_GESTURE[i] === 'tap-floor';
export const isThrown = (i: ItemId): i is ThrownId => ITEM_GESTURE[i] === 'drag-aim';

/** What the player has to do with each item. */
export const ITEM_GESTURE: Record<ItemId, 'drag-body' | 'drag-direction' | 'tap-floor' | 'drag-floor' | 'drag-aim'> = {
  push: 'drag-body', // press on the robot, drag the way to push; length sets the force
  wind: 'drag-direction', // drag anywhere; the direction is the wind's
  banana: 'tap-floor', // tap the floor where it should lie
  ice: 'tap-floor',
  vacuum: 'drag-floor', // press where it starts, drag the way it drives
  ball: 'drag-aim', // press on the target, drag the way it should fly
  cake: 'drag-aim',
  fish: 'drag-aim',
  pan: 'drag-aim',
  bowl: 'drag-floor', // like the vacuum: where it starts, where it rolls
  crate: 'tap-floor',
  bar: 'tap-floor',
  jack: 'tap-floor',
  swing: 'drag-floor', // press where it should pass, drag the way it should swing
};

export const ITEM_LABEL: Record<ItemId, string> = {
  push: 'Push', wind: 'Wind gust', banana: 'Banana peel', ice: 'Ice patch', vacuum: 'Robot vacuum',
  ball: 'Ball', cake: 'Cake', fish: 'Fish', pan: 'Frying pan', bowl: 'Bowling ball', crate: 'Wooden crate', bar: 'Steel bar', jack: 'Floor jack', swing: 'Swinging weight',
};

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const unit = (x: number, y: number): [number, number] => {
  const n = Math.hypot(x, y) || 1;
  return [r3(x / n), r3(y / n)];
};
/** Quaternion (w, x, y, z) for a rotation of `yaw` radians about the vertical. UI/bot side only: the sim never sees an angle. */
const yawQuat = (yaw: number): [number, number, number, number] => [r3(Math.cos(yaw / 2)), 0, 0, r3(Math.sin(yaw / 2))];

export const pushOf = (body: string, dir: readonly [number, number], strength01: number): NewIntervention => {
  const n = Math.sqrt(dir[0] * dir[0] + dir[1] * dir[1]) || 1;
  const dx = dir[0] / n; // not rounded: rounding the direction first could push the force over the cap
  const dy = dir[1] / n;
  const F = Math.min(1, Math.max(0, strength01)) * config.push.maxForce;
  // Round down, never up, so the rounded force can never exceed the cap (it would break the score limit).
  const fl = (v: number) => Math.trunc(v * 1000) / 1000;
  return { kind: 'push', body, force: [fl(dx * F), fl(dy * F), 0], ticks: config.push.ticks };
};

export const windOf = (dir: readonly [number, number]): NewIntervention => ({
  kind: 'wind',
  dir: unit(dir[0], dir[1]),
  peak: config.items.wind.peakForce,
  ticks: config.items.wind.ticks,
});

export const placeOf = (item: PlacedId, x: number, y: number, yaw: number): NewIntervention => ({
  kind: 'place', item, x: r3(x), y: r3(y), quat: yawQuat(yaw),
});

export const vacuumOf = (x: number, y: number, dir: readonly [number, number]): NewIntervention => ({
  kind: 'vacuum', x: r3(x), y: r3(y), heading: unit(dir[0], dir[1]),
  speed: config.items.vacuum.speed, ticks: config.items.vacuum.ticks,
});

export const bowlOf = (x: number, y: number, dir: readonly [number, number]): NewIntervention => ({
  kind: 'bowl', x: r3(x), y: r3(y), heading: unit(dir[0], dir[1]), speed: config.items.bowl.speed,
});

export const swingOf = (x: number, y: number, dir: readonly [number, number]): NewIntervention => ({
  kind: 'swing', x: r3(x), y: r3(y), heading: unit(dir[0], dir[1]),
});
/** Seconds from letting the weight go to its lowest point (a 3.2 m cable, 50 degrees). */
export const SWING_TIME = 0.94;

const G = 9.81;
/** Distance behind the target the thrown object starts from, in metres. */
export const THROW_RANGE = 2.5;
const THROW_SPIN: Record<'ball' | 'cake' | 'fish' | 'pan', [number, number, number]> = {
  ball: [0, 4, 0], cake: [0, 1, 0], fish: [0, 0, 9], pan: [0, 0, 12],
};

/** Seconds a thrown item flies from its start to the target (the speed is fixed per item). */
export const throwTime = (item: 'ball' | 'cake' | 'fish' | 'pan'): number => THROW_RANGE / config.items[item].speed;

/**
 * A throw that reaches `target` (x, y, z) travelling along `dir` (horizontal), starting THROW_RANGE
 * metres behind it. The item has a fixed speed, so the flight takes THROW_RANGE / speed seconds and
 * gravity is compensated: it arrives at the target on time.
 * `targetVel` (m/s, horizontal) leads a target that is moving: the item is aimed at where it will be on arrival.
 * Everything is rounded to thousandths, because the numbers go into the record and the challenge link.
 */
export const throwOf = (
  item: 'ball' | 'cake' | 'fish' | 'pan',
  target: readonly [number, number, number],
  dir: readonly [number, number],
  targetVel: readonly [number, number] = [0, 0],
): NewIntervention => {
  const [dx, dy] = unit(dir[0], dir[1]);
  const speed = config.items[item].speed;
  const T = throwTime(item);
  const tx = target[0] + targetVel[0] * T;
  const ty = target[1] + targetVel[1] * T;
  const z0 = Math.max(0.9, target[2] + 0.2);
  const pos: [number, number, number] = [r3(tx - dx * THROW_RANGE), r3(ty - dy * THROW_RANGE), r3(z0)];
  const vel: [number, number, number] = [r3(dx * speed), r3(dy * speed), r3((target[2] - z0) / T + 0.5 * G * T)];
  return { kind: 'throw', item, pos, vel, spin: THROW_SPIN[item] };
};

/** The flight of a throw as world points, from its start to its arrival (no air drag, as in the sim). For the aim preview. */
export const throwPath = (iv: NewIntervention, steps = 24): [number, number, number][] => {
  if (iv.kind !== 'throw') return [];
  const horizontal = Math.sqrt(iv.vel[0] * iv.vel[0] + iv.vel[1] * iv.vel[1]) || 1;
  const T = THROW_RANGE / horizontal;
  const out: [number, number, number][] = [];
  for (let k = 0; k <= steps; k++) {
    const t = (T * k) / steps;
    out.push([iv.pos[0] + iv.vel[0] * t, iv.pos[1] + iv.vel[1] * t, iv.pos[2] + iv.vel[2] * t - 0.5 * G * t * t]);
  }
  return out;
};
