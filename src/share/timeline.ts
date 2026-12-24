/**
 * Pacing of the exported video: which simulation moment is shown at which video second. Pure maths, no DOM.
 *
 * The clip is: a real-time lead-in, a slow-motion window around the fall (eased in and out, so the speed
 * never jumps), the rest of the fall at normal speed, then a held final frame carrying the score.
 * Everything is measured in control steps ("ticks") of the replay, 1 tick = 1 / policyHz seconds.
 */
import { config } from '../config';

export interface PacingOptions {
  /** Playback speed inside the slow-motion window, as a fraction of real time. Default 0.25. */
  slowdown?: number;
  /** Real-time seconds shown before the slow-motion window. Default 2. */
  leadSec?: number;
  /** The lead-in never reaches back further than this before the window, however early the last input was. Default 5. */
  maxLeadSec?: number;
  /** Full-slow-motion window, in simulation seconds before / after the focus moment (the fall). Defaults 0.4 / 0.9. */
  slowBeforeSec?: number;
  slowAfterSec?: number;
  /** Simulation seconds over which the speed eases between normal and slow. Default 0.3. */
  rampSec?: number;
  /** Real-time simulation seconds shown after the slow-motion window, then the clip ends on the held frame. Default 1.5. */
  tailSec?: number;
  /** Seconds the final frame (with the score) stays on screen. Default 2.5. */
  holdSec?: number;
}

export interface TimelineInput {
  /** Control step of the fall, or null if the robot survived. */
  fallTick: number | null;
  /** Control steps at which interventions were applied. */
  inputTicks: readonly number[];
  /** The last control step of the replay (the last pose available). */
  endTick: number;
}

export interface Timeline {
  /** First and last control step drawn. */
  tickStart: number;
  tickEnd: number;
  /** The moment the slow motion is centred on (the fall; for a survived round shortly after the last input). */
  focusTick: number;
  /** Seconds of moving picture, then the held final frame. `totalSec = playSec + holdSec`. */
  playSec: number;
  holdSec: number;
  totalSec: number;
  /** Video seconds the slow-motion window is at full effect (for the caption chip). */
  slowFromSec: number;
  slowToSec: number;
  /** Fractional control step to draw at a video second (clamped to the clip). */
  tickAt(videoSec: number): number;
  /** Playback speed (1 = real time) at a video second. */
  speedAt(videoSec: number): number;
}

const smooth = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

export function buildTimeline(input: TimelineInput, pacing: PacingOptions = {}): Timeline {
  const dt = 1 / config.sim.policyHz;
  const slowdown = Math.min(1, Math.max(0.05, pacing.slowdown ?? 0.25));
  const leadSec = pacing.leadSec ?? 2;
  const maxLeadSec = pacing.maxLeadSec ?? 5;
  const before = pacing.slowBeforeSec ?? 0.4;
  const after = pacing.slowAfterSec ?? 0.9;
  const ramp = Math.max(1e-3, pacing.rampSec ?? 0.3);
  const holdSec = pacing.holdSec ?? 2.5;
  const tailSec = pacing.tailSec ?? 1.5;

  const lastInput = input.inputTicks.length ? Math.max(...input.inputTicks) : 0;
  const focusTick = input.fallTick ?? Math.min(input.endTick, lastInput + Math.round(0.5 / dt));
  const focus = focusTick * dt;
  const a = focus - before; // full slow motion from a to b
  const b = focus + after;
  const slowStart = a - ramp; // the ease-in begins here

  // Start of the clip: the lead-in before the ease-in, reaching back to the last input that preceded the fall.
  const lastBefore = Math.max(0, ...input.inputTicks.filter((t) => t <= focusTick));
  const wanted = Math.min(slowStart - leadSec, lastBefore * dt - 0.5);
  // a whole tick; tick 0 is the pre-step pose, which is not recorded
  const tau0 = Math.max(1, Math.ceil(Math.max(slowStart - maxLeadSec, wanted) / dt - 1e-9)) * dt;
  const tau1 = Math.max(tau0 + dt, Math.min(input.endTick, Math.round((b + tailSec) / dt)) * dt);

  // Video seconds per simulation second: 1 outside the window, 1/slowdown inside, smoothly in between.
  const rate = (tau: number): number => {
    const w = smooth((tau - slowStart) / ramp) * (1 - smooth((tau - b) / ramp));
    return 1 + (1 / slowdown - 1) * w;
  };
  const h = 0.002;
  const n = Math.ceil((tau1 - tau0) / h);
  const V = new Float64Array(n + 1); // cumulative video seconds at tau0 + i * h
  for (let i = 0; i < n; i++) V[i + 1] = V[i]! + rate(tau0 + (i + 0.5) * h) * h;
  const playSec = V[n]!;

  const tickAt = (v: number): number => {
    const x = Math.min(playSec, Math.max(0, v));
    let lo = 0;
    let hi = n;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (V[mid]! <= x) lo = mid;
      else hi = mid;
    }
    const span = V[lo + 1]! - V[lo]!;
    const frac = span > 0 ? (x - V[lo]!) / span : 0;
    return (tau0 + (lo + frac) * h) / dt;
  };
  const speedAt = (v: number): number => 1 / rate(tickAt(v) * dt);
  const videoOf = (tau: number): number => V[Math.min(n, Math.max(0, Math.round((tau - tau0) / h)))]!;

  return {
    tickStart: Math.round(tau0 / dt),
    tickEnd: Math.round(tau1 / dt),
    focusTick,
    playSec,
    holdSec,
    totalSec: playSec + holdSec,
    slowFromSec: videoOf(a),
    slowToSec: videoOf(b),
    tickAt,
    speedAt,
  };
}
