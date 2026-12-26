/**
 * The pressure scale: how an impulse becomes a color and a patch of light. One mapping for the robot, the result plate,
 * the aim line, the force chart, the video and the pictures. No DOM, no three.js.
 */
import { config } from '../config';

const C = config.colors;

/** Lights drawn on the robot at once. */
export const MAX_PLAYER_LIGHTS = 3;
export const MAX_GROUND_LIGHTS = 3;
export const MAX_LIGHTS = MAX_PLAYER_LIGHTS + MAX_GROUND_LIGHTS;

/** Falloff of the light from the point where force lands (0) to its edge (1). Hottest in the middle, no stop skipped. */
export const FALLOFF: readonly (readonly [number, string])[] = [
  [0, C.whiteHeat], [0.12, C.ember], [0.32, C.crimson], [0.56, C.violet], [0.8, C.indigo],
];
/** The scale as a ramp of a value: almost nothing (0) to the limit (1). */
export const RAMP: readonly (readonly [number, string])[] = [[0, C.indigo], [0.25, C.violet], [0.5, C.crimson], [0.75, C.ember], [1, C.whiteHeat]];

const channels = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a: string, b: string, k: number): string => {
  const A = channels(a);
  const B = channels(b);
  return `#${A.map((v, i) => Math.round(v + (B[i]! - v) * k).toString(16).padStart(2, '0')).join('')}`;
};

/** Impulse in N·s to the scale, 0..1. Past `config.fullScale` it stays at 1: beyond the limit. */
export const scaleOf = (impulse: number): number => Math.min(1, Math.max(0, impulse / config.fullScale));
/** Newtons to the same scale: the force that gives that impulse over the length of a push. */
export const scaleOfForce = (newtons: number): number => scaleOf((newtons * config.push.ticks) / config.sim.policyHz);
/** How far the light reaches (fraction of its longest reach) at a scale value, and how strongly it covers the metal. */
export const reachOf = (p: number): number => 0.08 + 0.92 * p;
export const coverOf = (p: number): number => Math.min(1, p * 6);

/** Color of a scale value. */
export function pressureColor(p: number): string {
  for (let i = 1; i < RAMP.length; i++) {
    const [b, hi] = RAMP[i]!;
    const [a, lo] = RAMP[i - 1]!;
    if (p <= b) return mix(lo, hi, Math.max(0, (p - a) / (b - a)));
  }
  return C.whiteHeat;
}

/** A square steel plate with its lower left corner at (x, y + size), lit from that corner by a force `p` on the scale. */
export function drawPlate(g: CanvasRenderingContext2D, x: number, y: number, size: number, p: number): void {
  g.fillStyle = C.steel;
  g.fillRect(x, y, size, size);
  if (p <= 0.004) return;
  const a = coverOf(p);
  const q = g.createRadialGradient(x, y + size, 0, x, y + size, size * 1.42 * reachOf(p));
  for (const [u, h] of FALLOFF) q.addColorStop(u, mix(C.steel, h, a));
  q.addColorStop(1, p > 0.93 ? mix(C.steel, C.indigo, (p - 0.93) / 0.07) : C.steel);
  g.fillStyle = q;
  g.fillRect(x, y, size, size);
}
