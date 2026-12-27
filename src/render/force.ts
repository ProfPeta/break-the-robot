/**
 * Where force lands on the robot, and how much. It reads the simulation after every control step and never writes to it.
 *
 * Two kinds of light come out of it, both measured in N·s on the one scale of `config.fullScale`:
 *  - the player's: a push, a gust, a thrown item, or something underfoot. It grows while the impulse is being delivered, up to
 *    the impulse the game counts for that intervention (so the light and the score agree), then fades;
 *  - the ground's: the impulse of the floor on whatever part of the robot hits it, over the last tenth of a second, so a
 *    hard landing is a short light and lying on the floor is none.
 * A light is pinned to the body it landed on, so it stays on the same spot of the metal when the robot moves.
 */
import type { ContactFrame, ItemKind } from '../audio/contacts';
import { config } from '../config';
import type { Intervention, Round } from '../game/round';
import { JACK_FORCE, type Sim } from '../sim/sim';
import { robotOf } from '../sim/world';
import { windShape } from './lab';
import { MAX_GROUND_LIGHTS, MAX_PLAYER_LIGHTS, scaleOf } from './pressure';


export interface ForceLight {
  body: number;
  /** Contact point in the frame of the body, metres. */
  local: readonly [number, number, number];
  /** Strength on the pressure scale, 0..1. */
  p: number;
  ground: boolean;
  /** Impulse of this intervention so far, N·s (the number shown beside the light). */
  impulse: number;
}

export interface ForceFrame {
  /** Ground lights first, then the player's: later ones are drawn over earlier ones. */
  lights: readonly ForceLight[];
  /** The player's force on the robot in this control step, newtons. */
  newtons: number;
}
export const NO_FORCE: ForceFrame = { lights: [], newtons: 0 };

const DT = 1 / config.sim.policyHz;
/** Once the force has ended its light falls to a third in this many seconds. */
const FADE_S = 0.32;
const KEEP = Math.exp(-DT / FADE_S);
/** The floor's light counts only the sharp part of an impact: the impulse of about the last tenth of a second. */
const GROUND_KEEP = Math.exp(-DT / 0.1);
/** Weight the floor carries when the robot merely lies on it (newtons per body): not an impact. */
const RESTING_N = 200;
/** Half-thickness of a body where a push lands, metres. */
const HALF_BODY = 0.1;
/** A thrown item this close to a body (metres) that suddenly changes its speed has hit it. */
const HIT_REACH = 0.45;
/** A foot on an item reads a few hundred newtons, about 1 kN when it stamps. Far above that the solver is only pushing apart an item that was placed under the foot. */
const SOLVER_SPIKE_N = 3000;
/** Things that hit with their momentum. */
const THROWN = new Set<ItemKind>(['ball', 'cake', 'fish', 'pan', 'bowl', 'swing']);
/** The weight's cable changes its momentum all the time; only a real knock counts, N·s in one step. */
const SWING_KNOCK = 9;
/** Mean of the gust's trapezoid. */
const WIND_MEAN = 0.7;

interface Source {
  body: number;
  local: [number, number, number];
  level: number;
  given: number;
  cap: number;
  ground: boolean;
}
interface Flyer {
  key: string;
  kind: ItemKind;
  body: number;
  mass: number;
  v: [number, number, number] | null;
}

export class ForceTracker {
  private readonly sources = new Map<string, Source>();
  private readonly flyers: Flyer[] = [];
  private readonly robot: number[] = [];
  private readonly torso: number;

  constructor(private readonly sim: Sim) {
    const m = sim.model;
    for (let b = 0; b < sim.bodyCount; b++) {
      const name = m.body(b).name;
      if (robotOf(name) >= 0) this.robot.push(b);
      const it = /^item_([a-z]+)_(\d+)$/.exec(name);
      if (it && THROWN.has(it[1] as ItemKind)) this.flyers.push({ key: `${it[1]}:${it[2]}`, kind: it[1] as ItemKind, body: b, mass: (m.body_mass as Float64Array)[b]!, v: null });
    }
    this.torso = m.body('robot/torso_link').id;
  }

  /** Did an intervention of this kind deliver any force to the robot in this round? */
  touched(kind: ItemKind | 'push' | 'wind'): boolean {
    return this.kinds.has(kind);
  }
  private readonly kinds = new Set<string>();

  reset(): void {
    this.sources.clear();
    this.kinds.clear();
    this.jacks = [];
    for (const f of this.flyers) f.v = null;
  }

  private toLocal(body: number, w: readonly number[]): [number, number, number] {
    const p = this.sim.data.xpos;
    const r = this.sim.data.xmat;
    const d = [w[0]! - p[3 * body]!, w[1]! - p[3 * body + 1]!, w[2]! - p[3 * body + 2]!];
    const k = 9 * body;
    return [0, 1, 2].map((c) => r[k + c]! * d[0]! + r[k + 3 + c]! * d[1]! + r[k + 6 + c]! * d[2]!) as [number, number, number];
  }

  /** Middle of a body's mass, moved against `dir` to its near side: where something pushing that way touches it. */
  private nearSide(body: number, dir: readonly number[]): [number, number, number] {
    const c = this.sim.data.xipos;
    return [0, 1, 2].map((i) => c[3 * body + i]! - (dir[i] ?? 0) * HALF_BODY) as [number, number, number];
  }

  private add(key: string, body: number, at: readonly number[], impulse: number, cap: number, ground: boolean): void {
    let s = this.sources.get(key);
    if (!s) this.sources.set(key, (s = { body, local: [0, 0, 0], level: 0, given: 0, cap, ground }));
    const more = Math.min(impulse, cap - (ground ? s.level : s.given));
    if (more <= 0) return;
    s.body = body;
    s.local = this.toLocal(body, at);
    s.given += more;
    s.level = Math.min(cap, s.level + more);
    this.fed.add(key);
    this.kinds.add(key.slice(0, key.indexOf(':')));
  }
  private readonly fed = new Set<string>();
  private jacks: { slot: number; body: number; left: number }[] = [];

  /** Call once after every `round.step()`, with the contacts of that step. */
  step(round: Round, contacts: ContactFrame): ForceFrame {
    const now = round.tick - 1; // the step that has just been simulated
    this.fed.clear();
    let newtons = 0;
    round.inputs.forEach((i: Intervention, n) => {
      const age = now - i.tick;
      if (age < 0) return;
      if (i.kind === 'push' && age < i.ticks) {
        const f = Math.hypot(...i.force);
        const body = this.sim.model.body(i.body).id;
        this.add(`push:${n}`, body, this.nearSide(body, i.force.map((v) => v / f)), f * DT, Infinity, false);
        newtons += f;
      } else if (i.kind === 'wind' && age < i.ticks) {
        const k = windShape(age, i.ticks);
        const cap = config.items.wind.cost;
        this.add(`wind:${n}`, this.torso, this.nearSide(this.torso, i.dir), (cap * k) / (WIND_MEAN * i.ticks), cap, false);
        newtons += i.peak * k;
      }
    });
    const upright = round.fallTick === null;
    // things underfoot: the load of the foot on them
    const under = new Map<string, { force: number; best: number; body: number; pos: readonly number[]; kind: ItemKind }>();
    const floor = new Map<number, { force: number; best: number; pos: readonly number[] }>();
    for (const c of contacts.touching) {
      if (c.item === null) {
        if (c.foot) continue;
        const g = floor.get(c.body) ?? { force: 0, best: 0, pos: c.pos };
        g.force += c.force;
        if (c.force > g.best) [g.best, g.pos] = [c.force, c.pos];
        floor.set(c.body, g);
      } else if (!THROWN.has(c.item)) {
        const key = `${c.item}:${c.slot}`;
        const u = under.get(key) ?? { force: 0, best: 0, body: c.body, pos: c.pos, kind: c.item };
        u.force += c.force;
        if (c.force > u.best) [u.best, u.body, u.pos] = [c.force, c.body, c.pos];
        under.set(key, u);
      }
    }
    if (upright) {
      for (const u of this.sim.underfoot) {
        if (u.item === 'jack') this.jacks.push({ slot: u.slot, body: u.body, left: 6 });
      }
      for (const j of this.jacks) {
        if (j.left-- <= 0) continue;
        const at = this.sim.data.xpos;
        this.add(`jack:${j.slot}`, j.body, [at[3 * j.body]!, at[3 * j.body + 1]!, 0], JACK_FORCE * DT, config.items.jack.cost, false);
        newtons += JACK_FORCE;
      }
      for (const [key, u] of under) {
        if (u.force > SOLVER_SPIKE_N) continue;
        this.add(key, u.body, u.pos, u.force * DT, config.items[u.kind].cost, false);
        newtons += u.force;
      }
    }
    newtons += this.hits(contacts, upright);
    for (const [body, g] of floor) this.add(`ground:${body}`, body, g.pos, Math.max(0, g.force - RESTING_N) * DT, config.fullScale, true);

    for (const [key, s] of this.sources) if (s.ground) s.level *= GROUND_KEEP;
    else if (!this.fed.has(key)) s.level *= KEEP;
    const pick = (ground: boolean, max: number) =>
      [...this.sources.values()].filter((s) => s.ground === ground && s.level > 0.25).sort((a, b) => a.level - b.level).slice(-max);
    const lights = [...pick(true, MAX_GROUND_LIGHTS), ...pick(false, MAX_PLAYER_LIGHTS)].map((s) => ({
      body: s.body, local: s.local, p: scaleOf(s.level), ground: s.ground, impulse: s.given,
    }));
    return { lights, newtons };
  }

  /**
   * Thrown items: the impulse is the change of their momentum (a hit is shorter than a control step, so the contact force
   * sampled at its end can miss it). It counts as a hit when a part of the robot is right there.
   */
  private hits(contacts: ContactFrame, upright: boolean): number {
    const d = this.sim.data;
    let newtons = 0;
    for (const f of this.flyers) {
      const c = 6 * f.body;
      const at = [d.xipos[3 * f.body]!, d.xipos[3 * f.body + 1]!, d.xipos[3 * f.body + 2]!];
      if (at[2]! > 20) {
        f.v = null;
        continue;
      }
      const v: [number, number, number] = [d.cvel[c + 3]!, d.cvel[c + 4]!, d.cvel[c + 5]!];
      const was = f.v;
      f.v = v;
      if (!was) continue;
      const impulse = f.mass * Math.hypot(v[0] - was[0], v[1] - was[1], v[2] - was[2] + 9.81 * DT);
      if (impulse < (f.kind === 'swing' ? SWING_KNOCK : 0.4) || !upright) continue;
      const touch = contacts.touching.find((t) => t.item === f.kind && `${t.item}:${t.slot}` === f.key);
      let body = touch?.body ?? -1;
      let pos: readonly number[] = touch?.pos ?? at;
      if (body < 0) {
        let best = HIT_REACH;
        for (const b of this.robot) {
          const r = Math.hypot(d.xipos[3 * b]! - at[0]!, d.xipos[3 * b + 1]! - at[1]!, d.xipos[3 * b + 2]! - at[2]!);
          if (r < best) [best, body] = [r, b];
        }
        if (body < 0) continue;
        pos = [0, 1, 2].map((i) => (d.xipos[3 * body + i]! + at[i]!) / 2);
        if (at[2]! < 0.25 && f.kind !== 'bowl') continue; // it bounced on the floor next to a foot
      }
      this.add(f.key, body, pos, impulse, config.items[f.kind].cost, false);
      newtons += impulse / DT;
    }
    return newtons;
  }
}
