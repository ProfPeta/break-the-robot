/**
 * Turns MuJoCo contacts into a short list of discrete impact events and a continuous slide level,
 * for the sound effects. Pure: no DOM, no Web Audio, no randomness, and it only READS `sim.data`
 * (call it once after every control step, `Round.step()` or `Sim.step()`).
 *
 * What the @ttktjmt/mujoco binding gives us (checked in node_modules/mujoco and by experiment):
 *  - `data.ncon` and `data.contact.get(i)` (a COPY of the mjContact struct: geom1, geom2, dist, dim,
 *    efc_address, exclude, pos, frame; call `.delete()` on it). `contact.frame` row 0 is the normal,
 *    pointing from geom1 to geom2.
 *  - `mj_contactForce` exists but does not work from JS: it takes the result vector by value, so the
 *    force never comes back (it returns zeros). So the normal force is rebuilt from `data.efc_force`
 *    exactly as MuJoCo does it: with the pyramidal cone (the default here) the normal force of a contact
 *    is the SUM of its 2*(dim-1) pyramid rows; with the elliptic cone it is the first row.
 *  - Body velocities: `data.cvel` (6 per body, angular then linear, referenced at the subtree COM of
 *    the body's kinematic root `body_rootid`) and `data.subtree_com`. Enough to get the velocity of any
 *    contact point, hence approach speed and slip speed, without `mj_objectVelocity`.
 * Limits: contacts are those of the LAST physics substep of the control step (that is what `mj_forward`
 * leaves in `data`), so a very short impact that starts and ends inside the first three substeps of
 * a 20 ms control step can be missed. The approach speed compensates: it is taken from the velocities
 * at the end of the previous step, so it is the PRE-impact speed.
 *
 * Geoms are mapped to bodies by name (`terrain`, `robot/...`, `item_<kind>_<k>`), never by index.
 */
import type { Sim } from '../sim/sim';
import { robotOf } from '../sim/world';

export type ItemKind = 'ball' | 'cake' | 'fish' | 'pan' | 'vacuum' | 'banana' | 'ice' | 'bowl' | 'crate' | 'bar' | 'jack' | 'swing';
export type ContactPair =
  | 'foot-floor'
  | 'robot-floor'
  | 'robot-robot'
  | `robot-item:${ItemKind}`
  | `item-floor:${ItemKind}`;

export interface ContactEvent {
  pair: ContactPair;
  /** Item involved, for the two item classes. */
  item?: ItemKind;
  /** Which foot, for 'foot-floor' (and for a foot on an item). */
  side?: 'left' | 'right';
  /** Total normal force of the contacts that triggered the event, in newtons. */
  normalForce: number;
  /** Closing speed along the contact normal just before the hit, in m/s (0 for a force jump that is not a new hit). */
  relativeSpeed: number;
  /** Rough impulse of the control step, normalForce x control dt, in N·s. */
  impulse: number;
  /** World position of the strongest contact point. */
  pos: [number, number, number];
  /** Control step the event belongs to (`sim.tick`). */
  tick: number;
}

/** Continuous sliding-friction levels, each 0..1. Smooth them in the audio layer. */
export interface SlideLevels {
  /** Robot body or foot scraping along the bare floor (after a fall, or a foot sliding). */
  drag: number;
  /** Robot on the ice patch. */
  ice: number;
  /** Robot on the banana peel. */
  banana: number;
  /** A thrown item (cake, fish, pan, ball) sliding along the floor. */
  scrape: number;
  /** The robot vacuum driving on the floor (motor hum). */
  vacuum: number;
}

/** One loaded contact between the robot and the floor or an item, as it is this control step (for the force light). */
export interface RobotContact {
  /** Index of the robot's body. */
  body: number;
  foot: boolean;
  /** The item touched, or null for the floor. */
  item: ItemKind | null;
  slot: number;
  /** Normal force, in newtons. */
  force: number;
  /** World position. */
  pos: [number, number, number];
}

export interface ContactFrame {
  events: ContactEvent[];
  slide: SlideLevels;
  /** Every loaded robot contact of this step, not merged and not filtered. */
  touching: RobotContact[];
}

export const NO_SLIDE: Readonly<SlideLevels> = { drag: 0, ice: 0, banana: 0, scrape: 0, vacuum: 0 };

/** Hard cap on events returned for one control step, after merging. */
export const MAX_EVENTS_PER_TICK = 4;

const CONTROL_DT = 0.02;

type Side = 'left' | 'right';
type Geo =
  | { kind: 'floor' }
  | { kind: 'robot'; robot: number; foot: boolean; side?: Side }
  | { kind: 'item'; item: ItemKind; slot: number }
  | { kind: 'other' };

const ITEM_BODY = /^item_([a-z]+)_(\d+)$/;
const ITEM_KINDS: readonly string[] = ['ball', 'cake', 'fish', 'pan', 'vacuum', 'banana', 'ice', 'bowl', 'crate', 'bar', 'jack', 'swing'];

interface Params {
  /** Smallest total normal force that counts as a contact event, in N. */
  minForce: number;
  /** Minimum control steps between two events of the same source (unless the new one is much harder). */
  cooldown: number;
  /** A force jump counts as a new impact if it grows by this factor and by at least this many newtons. */
  jumpRatio: number;
  jumpMin: number;
}

const PARAMS: Record<'foot' | 'robot-floor' | 'robot-robot' | 'robot-item' | 'item-floor', Params> = {
  foot: { minForce: 15, cooldown: 8, jumpRatio: 2.5, jumpMin: 200 },
  'robot-floor': { minForce: 40, cooldown: 5, jumpRatio: 2, jumpMin: 150 },
  'robot-robot': { minForce: 80, cooldown: 6, jumpRatio: 2.5, jumpMin: 150 },
  'robot-item': { minForce: 8, cooldown: 4, jumpRatio: 2, jumpMin: 60 },
  'item-floor': { minForce: 10, cooldown: 4, jumpRatio: 2.5, jumpMin: 60 },
};

/** Force below which a contact counts as released, in N; a contact must be released this many steps before it can fire again. */
const RELEASE_FORCE = 1.5;
const MIN_RELEASED_TICKS = 2;
/**
 * A new onset or a force jump must come with a real closing speed (m/s), otherwise it is a resting
 * contact flickering (a wobbling fish, a cake lying on a foot, a body lying on the floor). A foot
 * that really was in the air for this long (control steps, 0.5 s) may fire without it.
 */
const MIN_CLOSING_SPEED = 0.12;
const LONG_RELEASE_TICKS = 25;
/** The first control steps after a (re)start are the robot settling onto the floor: silent. */
const WARMUP_TICKS = 6;

interface Group {
  force: number;
  /** Consecutive steps with (almost) no force. Starts high so a first contact is an onset. */
  released: number;
}
interface Cool {
  tick: number;
  force: number;
}

/** Persistent state between calls. Create one with `createContactState()`; it resets itself when the sim restarts. */
export interface ContactState {
  tick: number;
  ready: boolean;
  model: object | null;
  geo: Geo[];
  groups: Map<number, Group>;
  cooldown: Map<string, Cool>;
  /** Body velocities (cvel, 6 per body) and the subtree COM of each body at the end of the previous step. */
  cvel: Float64Array;
  com: Float64Array;
  haveVel: boolean;
  geomBody: Int32Array;
  rootId: Int32Array;
}

export function createContactState(): ContactState {
  return {
    tick: -1, ready: false, model: null, geo: [], groups: new Map(), cooldown: new Map(),
    cvel: new Float64Array(0), com: new Float64Array(0), haveVel: false,
    geomBody: new Int32Array(0), rootId: new Int32Array(0),
  };
}

function classify(sim: Sim, st: ContactState): void {
  const m = sim.model;
  const geo: Geo[] = [];
  const names: string[] = [];
  for (let b = 0; b < m.nbody; b++) names.push(m.body(b).name);
  for (let g = 0; g < m.ngeom; g++) {
    const b = (m.geom_bodyid as Int32Array)[g]!;
    const n = names[b]!;
    const item = ITEM_BODY.exec(n);
    if (n === 'terrain' || m.geom_type[g] === 0) geo.push({ kind: 'floor' });
    else if (robotOf(n) >= 0) {
      const foot = n.endsWith('_ankle_roll_link');
      geo.push({ kind: 'robot', robot: robotOf(n), foot, side: foot ? (n.includes('/left_') ? 'left' : 'right') : undefined });
    } else if (item && ITEM_KINDS.includes(item[1]!)) {
      geo.push({ kind: 'item', item: item[1] as ItemKind, slot: Number(item[2]) });
    } else geo.push({ kind: 'other' });
  }
  st.geo = geo;
  st.model = m;
  st.cvel = new Float64Array(m.nbody * 6);
  st.com = new Float64Array(m.nbody * 3);
  st.haveVel = false;
  st.geomBody = (m.geom_bodyid as Int32Array).slice();
  st.rootId = (m.body_rootid as Int32Array).slice();
}

interface Agg {
  pair: ContactPair;
  key: string; // cooldown key
  p: Params;
  item?: ItemKind;
  side?: Side;
  foot: boolean;
  force: number;
  speed: number;
  best: number; // strongest single contact force
  pos: [number, number, number];
}

function slideKind(a: Geo, b: Geo): keyof SlideLevels | null {
  const floor = a.kind === 'floor' ? b : b.kind === 'floor' ? a : null;
  const other = a.kind === 'floor' ? b : a;
  if (floor) {
    if (other.kind === 'robot') return 'drag';
    if (other.kind === 'item') return other.item === 'vacuum' ? 'vacuum' : other.item === 'ball' || other.item === 'bowl' || other.item === 'swing' ? null : 'scrape';
    return null;
  }
  const robot = a.kind === 'robot' ? a : b.kind === 'robot' ? b : null;
  const item = a.kind === 'item' ? a : b.kind === 'item' ? b : null;
  if (robot && item) return item.item === 'ice' ? 'ice' : item.item === 'banana' ? 'banana' : null;
  return null;
}

const SLIDE_REF: Record<keyof SlideLevels, { slip: number; force: number; dead: number }> = {
  drag: { slip: 2.0, force: 150, dead: 0.3 },
  ice: { slip: 1.2, force: 60, dead: 0.12 },
  banana: { slip: 1.2, force: 60, dead: 0.12 },
  scrape: { slip: 1.5, force: 30, dead: 0.15 },
  vacuum: { slip: 0.9, force: 5, dead: 0.1 },
};
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Velocity of the point p (world) on body b, written into out. `cvel` and `com` are read from the given arrays. */
function pointVelocity(rootId: Int32Array, cvel: ArrayLike<number>, com: ArrayLike<number>, b: number, p: readonly number[], out: number[]): void {
  const r = rootId[b]!;
  const dx = p[0]! - com[3 * r]!, dy = p[1]! - com[3 * r + 1]!, dz = p[2]! - com[3 * r + 2]!;
  const wx = cvel[6 * b]!, wy = cvel[6 * b + 1]!, wz = cvel[6 * b + 2]!;
  out[0] = cvel[6 * b + 3]! + wy * dz - wz * dy;
  out[1] = cvel[6 * b + 4]! + wz * dx - wx * dz;
  out[2] = cvel[6 * b + 5]! + wx * dy - wy * dx;
}

/**
 * Read the contacts of the current state of `sim` and return the impact events and slide levels of
 * this control step. `prev` is the state object from `createContactState()`; keep passing the same one.
 * The first call after creation or after a restart (the tick went backwards) only records a baseline:
 * no events, so the robot standing on the floor at the start of a round is silent.
 */
export function extractContactEvents(sim: Sim, prev: ContactState): ContactFrame {
  const m = sim.model;
  const d = sim.data;
  const tick = sim.tick;
  if (prev.model !== m) classify(sim, prev);
  const restarted = tick <= prev.tick;
  if (restarted) {
    prev.groups.clear();
    prev.cooldown.clear();
    prev.ready = false;
    prev.haveVel = false;
  }
  prev.tick = tick;

  const geo = prev.geo;
  // Typed arrays of the binding are views of the WASM heap; they get detached when the heap grows
  // (contact.get allocates), so copy what is needed first and never keep a view across a call.
  const geomBody = prev.geomBody;
  const rootId = prev.rootId;
  const efc = (d.efc_force as Float64Array).slice();
  const cvel = (d.cvel as Float64Array).slice();
  const subCom = (d.subtree_com as Float64Array).slice();
  const elliptic = m.opt.cone === 1;

  const aggs = new Map<number, Agg>();
  const slide: SlideLevels = { drag: 0, ice: 0, banana: 0, scrape: 0, vacuum: 0 };
  const touching: RobotContact[] = [];
  const va: number[] = [0, 0, 0];
  const vb: number[] = [0, 0, 0];

  const n = d.ncon;
  // One accessor per call, freed after the loop: every `d.contact` access allocates ~2.5 KB of WASM heap that is never
  // returned unless the accessor is deleted (per contact and tick it ran the 2 GB heap out within a few dozen rounds).
  const contactList = d.contact;
  for (let i = 0; i < n; i++) {
    const c = contactList.get(i);
    if (!c) continue;
    const g1 = c.geom1, g2 = c.geom2, dim = c.dim, addr = c.efc_address, excl = c.exclude;
    let pos: number[] | null = null;
    let normal: number[] | null = null;
    if (excl === 0 && addr >= 0) {
      pos = Array.from(c.pos as ArrayLike<number>);
      normal = Array.from(c.frame as ArrayLike<number>).slice(0, 3);
    }
    c.delete();
    if (!pos || !normal) continue;

    let force = 0;
    if (elliptic) force = efc[addr]!;
    else {
      const rows = dim === 1 ? 1 : 2 * (dim - 1);
      for (let k = 0; k < rows; k++) force += efc[addr + k]!;
    }
    if (!(force > 0)) continue;

    const ga = geo[g1]!, gb = geo[g2]!;
    const b1 = geomBody[g1]!, b2 = geomBody[g2]!;

    // Sliding: tangential relative velocity at the contact point, now.
    let sk = slideKind(ga, gb);
    if (sk === 'drag' && sim.underfoot.length) {
      const u = sim.underfoot.find((x) => x.body === b1 || x.body === b2);
      if (u && u.item !== 'jack') sk = u.item;
    }
    if (sk) {
      pointVelocity(rootId, cvel, subCom, b1, pos, va);
      pointVelocity(rootId, cvel, subCom, b2, pos, vb);
      const rx = vb[0]! - va[0]!, ry = vb[1]! - va[1]!, rz = vb[2]! - va[2]!;
      const vn = rx * normal[0]! + ry * normal[1]! + rz * normal[2]!;
      const tx = rx - vn * normal[0]!, ty = ry - vn * normal[1]!, tz = rz - vn * normal[2]!;
      const slip = Math.hypot(tx, ty, tz);
      const r = SLIDE_REF[sk];
      const lvl = clamp01((slip - r.dead) / (r.slip - r.dead)) * clamp01(Math.sqrt(force / r.force));
      if (lvl > slide[sk]) slide[sk] = lvl;
    }

    // Pair class.
    let pair: ContactPair | null = null;
    let item: ItemKind | undefined;
    let side: Side | undefined;
    let foot = false;
    let key = '';
    let pk: keyof typeof PARAMS = 'robot-floor';
    const robot = ga.kind === 'robot' ? ga : gb.kind === 'robot' ? gb : null;
    const it = ga.kind === 'item' ? ga : gb.kind === 'item' ? gb : null;
    const floor = ga.kind === 'floor' || gb.kind === 'floor';
    if (floor && robot) {
      foot = robot.foot;
      side = robot.side;
      pair = foot ? 'foot-floor' : 'robot-floor';
      key = `${pair}:${robot.robot}${side ?? ''}`;
      pk = foot ? 'foot' : 'robot-floor';
    } else if (floor && it) {
      item = it.item;
      pair = `item-floor:${it.item}`;
      key = `item-floor:${it.item}:${it.slot}`;
      pk = 'item-floor';
    } else if (robot && it) {
      item = it.item;
      foot = robot.foot;
      side = robot.side;
      pair = `robot-item:${it.item}`;
      key = `robot-item:${it.item}:${it.slot}`;
      pk = 'robot-item';
    } else if (ga.kind === 'robot' && gb.kind === 'robot') {
      pair = 'robot-robot';
      key = 'robot-robot';
      pk = 'robot-robot';
    }
    if (!pair) continue;
    const on = floor && robot?.foot ? sim.underfoot.find((x) => x.body === b1 || x.body === b2) : undefined;
    if (robot && (floor || it)) touching.push({ body: ga.kind === 'robot' ? b1 : b2, foot: robot.foot, item: it?.item ?? on?.item ?? null, slot: it?.slot ?? on?.slot ?? -1, force, pos: [pos[0]!, pos[1]!, pos[2]!] });

    // Closing speed before this step (previous end-of-step velocities at this point).
    let speed = 0;
    if (prev.haveVel) {
      pointVelocity(rootId, prev.cvel, prev.com, b1, pos, va);
      pointVelocity(rootId, prev.cvel, prev.com, b2, pos, vb);
      const closing = -((vb[0]! - va[0]!) * normal[0]! + (vb[1]! - va[1]!) * normal[1]! + (vb[2]! - va[2]!) * normal[2]!);
      if (closing > 0) speed = closing;
    }

    const gk = b1 < b2 ? b1 * 4096 + b2 : b2 * 4096 + b1;
    let a = aggs.get(gk);
    if (!a) {
      a = { pair, key, p: PARAMS[pk], item, side, foot, force: 0, speed: 0, best: 0, pos: [pos[0]!, pos[1]!, pos[2]!] };
      aggs.set(gk, a);
    }
    a.force += force;
    if (speed > a.speed) a.speed = speed;
    if (force > a.best) {
      a.best = force;
      a.pos = [pos[0]!, pos[1]!, pos[2]!];
    }
  }

  contactList.delete();

  // Remember velocities for the next step.
  prev.cvel.set(cvel);
  for (let b = 0; b < rootId.length; b++) {
    const r = rootId[b]!;
    prev.com[3 * r] = subCom[3 * r]!;
    prev.com[3 * r + 1] = subCom[3 * r + 1]!;
    prev.com[3 * r + 2] = subCom[3 * r + 2]!;
  }
  prev.haveVel = true;

  // Per body pair: onset or force jump? Then merge by source and apply the cooldown.
  const merged = new Map<string, ContactEvent & { _key: string }>();
  const seen = new Set<number>();
  for (const [gk, a] of aggs) {
    seen.add(gk);
    let g = prev.groups.get(gk);
    if (!g) {
      g = { force: 0, released: 1000 };
      prev.groups.set(gk, g);
    }
    const before = g.force;
    const fast = a.speed >= MIN_CLOSING_SPEED;
    const onset = before < RELEASE_FORCE && g.released >= MIN_RELEASED_TICKS && (fast || (a.foot && g.released >= LONG_RELEASE_TICKS));
    const jump = before >= RELEASE_FORCE && fast && a.force >= before * a.p.jumpRatio && a.force - before >= a.p.jumpMin;
    g.force = a.force;
    if (a.force < RELEASE_FORCE) g.released++;
    else g.released = 0;
    if (!prev.ready || tick <= WARMUP_TICKS) continue; // baseline and settling steps: learn, stay silent
    if (!(onset || jump) || a.force < a.p.minForce) continue;
    const cd = prev.cooldown.get(a.key);
    if (cd && tick - cd.tick < a.p.cooldown && !(a.force > cd.force * 1.6 && tick - cd.tick >= 2)) continue;
    const e = merged.get(a.key);
    if (e) {
      e.normalForce += a.force;
      if (a.speed > e.relativeSpeed) e.relativeSpeed = a.speed;
      if (a.force > e.normalForce - a.force) e.pos = a.pos; // the strongest group places the event
    } else {
      merged.set(a.key, {
        pair: a.pair, item: a.item, side: a.side, normalForce: a.force, relativeSpeed: onset ? a.speed : Math.max(a.speed, 0),
        impulse: 0, pos: a.pos, tick, _key: a.key,
      });
    }
  }
  for (const [gk, g] of prev.groups) {
    if (seen.has(gk)) continue;
    g.force = 0;
    g.released++;
  }

  const events = [...merged.values()].sort((x, y) => y.normalForce - x.normalForce).slice(0, MAX_EVENTS_PER_TICK);
  const out: ContactEvent[] = [];
  for (const e of events) {
    prev.cooldown.set(e._key, { tick, force: e.normalForce });
    const { _key: _k, ...rest } = e;
    if (rest.item === undefined) delete rest.item;
    if (rest.side === undefined) delete rest.side;
    rest.impulse = rest.normalForce * CONTROL_DT;
    out.push(rest);
  }
  // a foot has just come down on a peel or on ice: nothing collides there, so the simulation says it
  if (prev.ready && tick > WARMUP_TICKS) {
    for (const u of sim.underfoot) {
      if (!u.fresh || u.item === 'jack') continue;
      const x = d.xpos as Float64Array;
      out.push({ pair: `robot-item:${u.item}`, item: u.item, normalForce: 250, relativeSpeed: 0.8, impulse: 5, pos: [x[3 * u.body]!, x[3 * u.body + 1]!, 0], tick });
    }
  }
  prev.ready = true;
  return { events: out, slide, touching };
}
