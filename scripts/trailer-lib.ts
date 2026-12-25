/**
 * Trailer tools, Node side: play one round with the real Round rules while keeping a per-tick trace, and rate the fall.
 * Used by scripts/trailer-search.ts to pick the shots of the trailer from many real simulated rounds.
 * The rating is only a pre-filter: the final choice is made by looking at contact sheets (see trailer/README.md).
 */
import { extractContactEvents, createContactState, type ContactEvent } from '../src/audio/contacts';
import { recordOf, type RoundRecord } from '../src/game/record';
import { Round, type NewIntervention } from '../src/game/round';
import type { Sim } from '../src/sim/sim';

export interface Trace {
  /** Per control step (index = tick after the step): pelvis xyz, torso quaternion (w x y z), lowest-foot and highest-foot height. */
  pelvis: Float32Array;
  torsoQ: Float32Array;
  footLo: Float32Array;
  footHi: Float32Array;
  /** Position of the first slot of the item used (xyz), if any. */
  item: Float32Array;
  events: ContactEvent[];
  ticks: number;
}

export interface Metrics {
  fell: boolean;
  fallTick: number | null;
  /** Control step of the first contact of the item with the robot (or the input tick for a push / wind). */
  hitTick: number | null;
  /** Seconds from the hit to the fall. */
  delay: number;
  /** Total rotation of the torso between the hit and a second after the fall, in rad. */
  tumble: number;
  /** Seconds with both feet off the floor between the hit and the fall. */
  air: number;
  /** Metres the pelvis travels between the hit and a second after the fall, along x (screen plane) and y (towards the camera). */
  dx: number;
  dy: number;
  /** Peak pelvis height after the hit, and the lowest uprightness reached (survivors). */
  peakZ: number;
  minUp: number;
  /** Hard robot-floor / robot-robot impacts after the hit. */
  crashes: number;
  /** Distance item-pelvis at the hit (a clear, visible contact is near 0.3 to 0.6 m). */
  itemDist: number;
  score: number;
  rating: number;
}

const BODY = (sim: Sim, name: string): number => sim.model.body(name).id;

export interface RunOptions {
  seed: number;
  /** Control step at which the intervention is made (0 = none). */
  tick: number;
  /** Builds the intervention from the pose of the robot at `tick` (so the aim fits the walking robot). */
  make?: (sim: Sim) => NewIntervention | null;
  /** Item kind whose first slot is traced ('ball', 'banana', ...). */
  item?: string;
  /** Stop early once the round has finished (default true). */
  maxTicks?: number;
}

/** Plays one free-play round and returns the record, the per-tick trace and the metrics. */
export async function playTraced(sim: Sim, o: RunOptions): Promise<{ record: RoundRecord; trace: Trace; m: Metrics }> {
  const round = new Round(sim);
  round.start(o.seed);
  const pel = sim.pelvisBody;
  const torso = BODY(sim, 'robot/torso_link');
  const lf = BODY(sim, 'robot/left_ankle_roll_link');
  const rf = BODY(sim, 'robot/right_ankle_roll_link');
  let itemId = -1;
  if (o.item && o.item !== 'wind' && o.item !== 'push') itemId = BODY(sim, `item_${o.item}_0`);
  const cap = o.maxTicks ?? 1500;
  const pelvisA = new Float32Array(3 * cap);
  const torsoQ = new Float32Array(4 * cap);
  const footLo = new Float32Array(cap);
  const footHi = new Float32Array(cap);
  const itemA = new Float32Array(3 * cap);
  const events: ContactEvent[] = [];
  const cs = createContactState();
  const poses = new Float64Array(7 * sim.bodyCount);
  let hitTick: number | null = null;
  let did = o.tick === 0;
  let minUp = 1;
  let n = 0;
  while (!round.finished && n < cap) {
    if (!did && round.tick >= o.tick) {
      did = true;
      const iv = o.make?.(sim);
      if (iv) round.schedule(iv);
    }
    await round.step();
    sim.bodyPoses(poses);
    const k = round.tick - 1;
    if (k >= cap) break;
    for (let a = 0; a < 3; a++) pelvisA[3 * k + a] = poses[7 * pel + a]!;
    for (let a = 0; a < 4; a++) torsoQ[4 * k + a] = poses[7 * torso + 3 + a]!;
    const z1 = poses[7 * lf + 2]!;
    const z2 = poses[7 * rf + 2]!;
    footLo[k] = Math.min(z1, z2);
    footHi[k] = Math.max(z1, z2);
    if (itemId >= 0) for (let a = 0; a < 3; a++) itemA[3 * k + a] = poses[7 * itemId + a]!;
    const f = extractContactEvents(sim, cs);
    for (const e of f.events) {
      events.push(e);
      if (hitTick === null && e.pair.startsWith('robot-item:') && (!o.item || o.item === 'wind' || o.item === 'push' || e.item === o.item)) hitTick = e.tick;
    }
    if (sim.getState().uprightness < minUp) minUp = sim.getState().uprightness;
    n = round.tick;
  }
  const record = recordOf(round, sim);
  const input = record.inputs[0];
  if (hitTick === null && input && (input.kind === 'push' || input.kind === 'wind')) hitTick = input.tick + 2;
  const trace: Trace = { pelvis: pelvisA, torsoQ, footLo, footHi, item: itemA, events, ticks: n };
  return { record, trace, m: rate(record, trace, hitTick, minUp) };
}

function rate(record: RoundRecord, t: Trace, hitTick: number | null, minUp: number): Metrics {
  const fell = record.result === 'fell';
  const m: Metrics = {
    fell, fallTick: record.fallTick, hitTick, delay: 0, tumble: 0, air: 0, dx: 0, dy: 0, peakZ: 0, minUp,
    crashes: 0, itemDist: 9, score: record.score, rating: 0,
  };
  if (hitTick === null) return m;
  const end = Math.min(t.ticks - 1, (record.fallTick ?? hitTick + 100) + 50);
  m.delay = fell ? (record.fallTick! - hitTick) / 50 : 0;
  let prev = [t.torsoQ[4 * hitTick]!, t.torsoQ[4 * hitTick + 1]!, t.torsoQ[4 * hitTick + 2]!, t.torsoQ[4 * hitTick + 3]!];
  for (let k = hitTick + 1; k <= end; k++) {
    const q = [t.torsoQ[4 * k]!, t.torsoQ[4 * k + 1]!, t.torsoQ[4 * k + 2]!, t.torsoQ[4 * k + 3]!];
    const dot = Math.min(1, Math.abs(prev[0]! * q[0]! + prev[1]! * q[1]! + prev[2]! * q[2]! + prev[3]! * q[3]!));
    m.tumble += 2 * Math.acos(dot);
    prev = q;
    if (t.footLo[k]! > 0.13) m.air += 0.02;
    m.peakZ = Math.max(m.peakZ, t.pelvis[3 * k + 2]!);
  }
  m.dx = t.pelvis[3 * end]! - t.pelvis[3 * hitTick]!;
  m.dy = t.pelvis[3 * end + 1]! - t.pelvis[3 * hitTick + 1]!;
  m.crashes = t.events.filter((e) => e.tick > hitTick && (e.pair === 'robot-floor' || e.pair === 'robot-robot') && e.normalForce > 400).length;
  const ix = t.item[3 * hitTick]!, iy = t.item[3 * hitTick + 1]!, iz = t.item[3 * hitTick + 2]!;
  m.itemDist = Math.hypot(ix - t.pelvis[3 * hitTick]!, iy - t.pelvis[3 * hitTick + 1]!, iz - t.pelvis[3 * hitTick + 2]!);
  if (fell) {
    const inPlane = Math.abs(m.dx) / (Math.abs(m.dx) + Math.abs(m.dy) + 1e-6);
    const causal = m.delay >= 0.25 && m.delay <= 1.8 ? 1 : 0.2;
    m.rating = causal * (1 + m.tumble / Math.PI + 3 * m.air + 0.6 * Math.abs(m.dx) + 0.5 * Math.min(m.crashes, 4) + 0.8 * inPlane);
  }
  return m;
}
