/**
 * The simulation: MuJoCo (WASM) + the walking policy (ONNX Runtime Web, one thread).
 * No DOM, no rendering, no timers. The game, the replay, the tests and the trailer all use this.
 *
 * Observation (98) = base_ang_vel(3) | projected_gravity(3) | command(3) | phase(2)
 *                  | joint_pos - default(29) | joint_vel(29) | last_action(29)
 * ctrl = default + action_scale * action. Taken from unitree_rl_mjlab; see DECISIONS.md.
 *
 * Items live in the model from the start (a pool of 3 slots per type, parked 50 m up with gravity
 * compensation) and are moved in by writing their pose and velocity. The model is never recompiled.
 */
import type { MainModule, MjData, MjModel } from 'mujoco';
import type * as Ort from 'onnxruntime-web/wasm';
import { config } from '../config';
import { PHASE_TABLE } from './phaseTable';
import { Rng } from './rng';
import { POOL, ROBOT_PARK, ROBOT_PREFIX, SWING, buildWorld } from './world';

export const JOINT_NAMES = [
  'left_hip_pitch', 'left_hip_roll', 'left_hip_yaw', 'left_knee', 'left_ankle_pitch', 'left_ankle_roll',
  'right_hip_pitch', 'right_hip_roll', 'right_hip_yaw', 'right_knee', 'right_ankle_pitch', 'right_ankle_roll',
  'waist_yaw', 'waist_roll', 'waist_pitch',
  'left_shoulder_pitch', 'left_shoulder_roll', 'left_shoulder_yaw', 'left_elbow', 'left_wrist_roll', 'left_wrist_pitch', 'left_wrist_yaw',
  'right_shoulder_pitch', 'right_shoulder_roll', 'right_shoulder_yaw', 'right_elbow', 'right_wrist_roll', 'right_wrist_pitch', 'right_wrist_yaw',
].map((n) => `robot/${n}_joint`);

/** Rest pose; also the offset of the action. From the policy's ONNX metadata. */
export const DEFAULT_POS: readonly number[] = [
  -0.1, 0, 0, 0.3, -0.2, 0, -0.1, 0, 0, 0.3, -0.2, 0, 0, 0, 0,
  0.35, 0.18, 0, 0.87, 0, 0, 0, 0.35, -0.18, 0, 0.87, 0, 0, 0,
];
const N = 29;
const STEPS_PER_PERIOD = 30; // 0.6 s gait clock at 50 Hz
/** cos(70 degrees): the pelvis is "down" once its up axis has a z component below this. */
const COS_FALL = 0.3420201433256688;

/** 1: the game up to version 0.2.0, kept bit for bit so that old challenge links replay. 2: see world.ts and `Sim.substep2`. */
export type Physics = 1 | 2;
export const FREE_ITEMS = ['ball', 'cake', 'fish', 'pan', 'vacuum', 'bowl', 'crate', 'swing'] as const;
export const PLACED_ITEMS = ['banana', 'ice', 'bar', 'jack'] as const;
export type FreeItem = (typeof FREE_ITEMS)[number];
export type PlacedItem = (typeof PLACED_ITEMS)[number];
export type ThrownItem = 'ball' | 'cake' | 'fish' | 'pan';
const SLOTS = 3;
const FREE_1: readonly FreeItem[] = ['ball', 'cake', 'fish', 'pan', 'vacuum'];
const PLACED_1: readonly PlacedItem[] = ['banana', 'ice'];

/** Bodies the wind gust pushes, with the share of the force each one takes (the shares sum to 1). */
const WIND_BODIES: readonly (readonly [string, number])[] = [
  ['robot/torso_link', 0.6],
  ['robot/pelvis', 0.15],
  ['robot/left_elbow_link', 0.075],
  ['robot/right_elbow_link', 0.075],
  ['robot/left_knee_link', 0.05],
  ['robot/right_knee_link', 0.05],
];

/**
 * A scenario: the knobs a level turns before the round starts. Applied by `reset(seed, { scenario })`, so a reset
 * always puts everything back (a reset without a scenario means the default one, i.e. free play).
 * It is part of the state: `snapshot()`/`restore()` carry it and `hash()` covers it.
 */
export interface Scenario {
  /** Walking command given to the policy: forward m/s, sideways m/s, turning rad/s. */
  command: readonly [number, number, number];
  /**
   * Multiplier on the sliding friction between the feet and the floor (1 = the model's 0.6). The feet's contact
   * parameters win over the floor's (higher geom priority), so they are what is scaled; the floor is scaled too.
   */
  friction: number;
  /** Physics 2 only. How many robots walk, one behind the other (1..3, default 1), and how far apart (metres, default 0.95). */
  robots?: number;
  spacing?: number;
  /** Physics 2 only. Multiplier on the mass of the robots (default 1). */
  mass?: number;
}

/** Distance between two robots in a line, metres. */
export const SPACING = 0.95;

export const DEFAULT_SCENARIO: Scenario = { command: config.sim.command, friction: 1 };

/** Ranges the policy was trained on (command) and the model stays sane in (friction); the level validator uses them. */
export const SCENARIO_LIMITS = {
  command: { vx: [-0.5, 1.0], vy: [-0.5, 0.5], wz: [-1.0, 1.0] },
  friction: [0.1, 3],
} as const;

export interface SimAssets {
  mujoco: MainModule;
  ort: typeof Ort;
  /** Contents of public/model/g1_sim.xml. */
  modelXml: string;
  /** Contents of public/model/policy.onnx. */
  policy: Uint8Array;
  /** Default 2. */
  physics?: Physics;
}

type V3 = readonly [number, number, number];
type Q4 = readonly [number, number, number, number];

/** A push on one body, held for a number of control steps. */
export interface PushInput { kind: 'push'; body: string; force: V3; ticks: number }
/** A wind gust: a trapezoid (30% ramp up, 40% hold, 30% ramp down) of horizontal force spread over the upper body. */
export interface WindInput { kind: 'wind'; dir: readonly [number, number]; peak: number; ticks: number }
/** Something lying on the floor (a peel, an ice patch, a bar, a jack) or dropped onto it (a crate); `quat` is (w, x, y, z), a rotation about the vertical. */
export interface PlaceInput { kind: 'place'; item: PlacedItem | 'crate'; x: number; y: number; quat: Q4 }
/** A robot vacuum that starts at (x, y) and drives along `heading` (a unit vector) at `speed` for `ticks` steps. */
export interface VacuumInput { kind: 'vacuum'; x: number; y: number; heading: readonly [number, number]; speed: number; ticks: number }
/** A thrown object: starting position, linear velocity and angular velocity. */
export interface ThrowInput { kind: 'throw'; item: ThrownItem; pos: V3; vel: V3; spin: V3 }
/** A bowling ball rolled along the floor from (x, y). */
export interface BowlInput { kind: 'bowl'; x: number; y: number; heading: readonly [number, number]; speed: number }
/** A steel ball on a cable, let go so that it passes over (x, y) at chest height, moving along `heading`. */
export interface SwingInput { kind: 'swing'; x: number; y: number; heading: readonly [number, number] }
export type SimInput = PushInput | WindInput | PlaceInput | VacuumInput | ThrowInput | BowlInput | SwingInput;

export interface SimState {
  tick: number;
  qpos: Float64Array;
  qvel: Float64Array;
  /** Pelvis up-axis z component (1 = upright, cos 70 deg = fallen). */
  uprightness: number;
  fallen: boolean;
}

interface ActivePush { body: number; force: V3; left: number }
interface ActiveWind { dir: readonly [number, number]; peak: number; total: number; age: number }
interface ActiveVacuum { body: number; vadr: number; vdes: readonly [number, number]; left: number }

/** What the simulation knows about one robot. */
interface Robot {
  prefix: string;
  pelvis: number;
  gyroAdr: number;
  /** Root of its free joint in qpos and qvel. */
  q0: number;
  v0: number;
  qadr: Int32Array;
  vadr: Int32Array;
  act: Int32Array;
  lastAction: Float32Array;
  bodies: number[];
  /** Left and right: the body and its contact geoms. */
  feet: { body: number; geoms: number[] }[];
  /** Physics 2: control steps since it lost its balance for good, or -1. */
  down: number;
  windBodies: { body: number; share: number }[];
}
/** Physics 2: a peel under a foot. It travels with the sole until it has gone far enough. */
interface Peel { slot: number; robot: number; foot: number; left: number }
/** Physics 2: a foot that stands on something in this control step (nothing touches there, so there is no contact to read). */
export interface Underfoot { item: 'banana' | 'ice' | 'jack'; slot: number; body: number; fresh: boolean }
/** Physics 2: a jack that has been stepped on. */
interface Lift { slot: number; body: number; left: number }

interface Slot { body: number; qadr: number; vadr: number }

export interface SimSnapshot {
  tick: number;
  time: number;
  qpos: Float64Array;
  qvel: Float64Array;
  warm: Float64Array;
  ctrl: Float64Array;
  mocapPos: Float64Array;
  mocapQuat: Float64Array;
  lastAction: Float32Array;
  gravcomp: number[];
  nextSlot: Record<string, number>;
  pushes: ActivePush[];
  winds: ActiveWind[];
  vacuums: ActiveVacuum[];
  scenario: Scenario;
  /** Physics 2. */
  extra?: { actions: Float32Array[]; down: number[]; peels: Peel[]; lifts: Lift[]; spent: string[]; swing: number };
}

const BOWL_RADIUS = 0.108;
/** The ball on the cable passes its lowest point at this height, metres, and starts 50 degrees back (constants, not trigonometry). */
const SWING_Z = 0.85;
const SWING_SIN = 0.766044443118978;
const SWING_COS = 0.6427876096865394;
const SWING_SIN_HALF = 0.42261826174069944;
const SWING_COS_HALF = 0.9063077870366499;

/** Physics 2: grip left to a foot on a peel and on ice (sliding friction). */
const PEEL_GRIP = 0.02;
const ICE_GRIP = 0.03;
/** Half-sizes of the patches, metres, with a little room for the sole. */
const PEEL_HALF = [0.2, 0.12] as const;
const ICE_HALF = [0.37, 0.3] as const;
/** Height of the ankle below which a foot counts as standing, metres. */
const SOLE_Z = 0.075;
/** Control steps a peel stays under the sole that stepped on it. */
const PEEL_TICKS = 120;
/** The piston of a jack: newtons, control steps. */
const JACK_FORCE = 900;
const JACK_TICKS = 6;
const JACK_UP = 0.05;
/** Free-running speed of the motors, rad/s: they lose their torque on the way there, as real ones do. */
const motorSpeed = (joint: string): number => (/knee|hip_roll/.test(joint) ? 20 : /hip|waist_yaw/.test(joint) ? 32 : /wrist_(pitch|yaw)/.test(joint) ? 22 : 37);
/** Pose a falling robot folds into for a moment: knees and elbows bent, arms in front of it. Same order as JOINT_NAMES. */
const BRACE_POS: readonly number[] = [
  -0.7, 0.05, 0, 1.0, -0.4, 0, -0.7, -0.05, 0, 1.0, -0.4, 0, 0, 0, 0.25,
  -0.9, 0.3, 0, 0.9, 0, 0, 0, -0.9, -0.3, 0, 0.9, 0, 0, 0,
];
/** Stiffness of that pose as a share of the motors' own, and the control steps in which it is given up. */
const BRACE_GAIN = 0.35;
const BRACE_TICKS = 45;
/** Tilt from which physics 2 gives up balancing (cos 58 degrees); the fall itself is still called at 70. */
const COS_LOST = 0.53;

export { JACK_FORCE };

export class Sim {
  readonly model: MjModel;
  readonly data: MjData;
  readonly physics: Physics;
  private readonly mj: MainModule;
  private readonly ort: typeof Ort;
  private readonly session: Ort.InferenceSession;
  /** Every robot the model has; the first `active` of them play. */
  private readonly robots: Robot[];
  private active = 1;
  /** 0.25 * effort_limit / stiffness per joint, exactly as upstream computes it from the actuators. */
  readonly actionScale = new Float64Array(N);
  private readonly obs = new Float32Array(98);
  /** Position-servo stiffness and torque limit of each joint as the model has them. */
  private readonly kp = new Float64Array(N);
  private readonly torque = new Float64Array(N);
  private readonly speed = Float64Array.from(JOINT_NAMES, motorSpeed);
  /** Physics 1: whether the motors are currently off. */
  private limpOn = false;
  /** Physics 2: stiffness each robot's motors have now, as a share of `kp`. */
  private gains: number[] = [];
  private pushes: ActivePush[] = [];
  private winds: ActiveWind[] = [];
  private vacuums: ActiveVacuum[] = [];
  private peels: Peel[] = [];
  private lifts: Lift[] = [];
  /** Peels and jacks that have done their work, as "kind:slot". */
  private spent = new Set<string>();
  private swingOn = 0;
  /** What the feet stand on now. Read by the light and the sounds; it is worked out anew every step. */
  underfoot: Underfoot[] = [];
  private tickCount = 0;
  private seedValue = 0;
  private readonly free = new Map<FreeItem, Slot[]>();
  private readonly mocapSlots = new Map<PlacedItem, number[]>();
  private nextSlot: Record<string, number> = {};
  private scenario: Scenario = DEFAULT_SCENARIO;
  /** Floor and foot geoms whose sliding friction the scenario scales, with the model's own value. */
  private readonly frictionGeoms: { geom: number; base: number }[] = [];
  private readonly swingTop: number = -1;
  /** qpos of the first robot in its starting pose. */
  private readonly startPose: Float64Array;
  /** Mass and inertia of the robots as the model has them (physics 2 scales them). */
  private readonly baseMass: { body: number; mass: number; inertia: number[] }[] = [];
  private massScale = 1;

  private constructor(a: SimAssets, session: Ort.InferenceSession) {
    this.physics = a.physics ?? 2;
    this.mj = a.mujoco;
    this.ort = a.ort;
    this.session = session;
    this.model = a.mujoco.MjModel.from_xml_string(this.physics === 1 ? a.modelXml : buildWorld(a.modelXml));
    this.data = new a.mujoco.MjData(this.model);
    const m = this.model;
    const key = /<key name="init_state" qpos="([^"]*)"/.exec(a.modelXml);
    this.startPose = Float64Array.from((key?.[1] ?? '').split(' ').slice(0, 7 + N), Number);
    // Joints and actuators are looked up by name, never by a fixed offset.
    const actForJoint = new Map<number, number>();
    for (let i = 0; i < m.nu; i++) actForJoint.set(m.actuator_trnid[2 * i]!, i);
    this.robots = ROBOT_PREFIX.slice(0, this.physics === 1 ? 1 : undefined).map((prefix) => this.findRobot(prefix, actForJoint));
    const first = this.robots[0]!;
    for (let j = 0; j < N; j++) {
      const act = first.act[j]!;
      this.kp[j] = m.actuator_gainprm[10 * act]!;
      this.torque[j] = m.actuator_forcerange[2 * act + 1]!;
      this.actionScale[j] = (0.25 * this.torque[j]!) / this.kp[j]!;
    }
    for (const kind of this.physics === 1 ? FREE_1 : FREE_ITEMS) {
      const slots: Slot[] = [];
      for (let k = 0; k < this.poolOf(kind); k++) {
        const jid = m.jnt(`item_${kind}_${k}_free`).id;
        slots.push({ body: m.body(`item_${kind}_${k}`).id, qadr: m.jnt_qposadr[jid]!, vadr: m.jnt_dofadr[jid]! });
      }
      this.free.set(kind, slots);
    }
    for (const kind of this.physics === 1 ? PLACED_1 : PLACED_ITEMS) {
      this.mocapSlots.set(kind, Array.from({ length: this.poolOf(kind) }, (_, k) => m.body_mocapid[m.body(`item_${kind}_${k}`).id]!));
    }
    const floorGeoms = [m.geom('terrain').id, ...this.robots.flatMap((r) => r.feet.flatMap((f) => f.geoms))];
    for (const geom of floorGeoms) this.frictionGeoms.push({ geom, base: m.geom_friction[3 * geom]! });
    if (this.physics === 2) {
      this.swingTop = m.body_mocapid[m.body('swing_top').id]!;
      for (const r of this.robots) for (const b of r.bodies) this.baseMass.push({ body: b, mass: m.body_mass[b]!, inertia: [0, 1, 2].map((k) => m.body_inertia[3 * b + k]!) });
    }
    this.gains = this.robots.map(() => 1);
  }

  private poolOf(kind: string): number {
    return this.physics === 1 ? SLOTS : POOL[kind]!;
  }

  private findRobot(prefix: string, actForJoint: Map<number, number>): Robot {
    const m = this.model;
    const r: Robot = {
      prefix, pelvis: m.body(`${prefix}pelvis`).id, gyroAdr: m.sensor_adr[m.sensor(`${prefix}imu_ang_vel`).id]!, q0: 0, v0: 0,
      qadr: new Int32Array(N), vadr: new Int32Array(N), act: new Int32Array(N), lastAction: new Float32Array(N),
      bodies: [], feet: [], down: -1, windBodies: WIND_BODIES.map(([n, share]) => ({ body: m.body(n.replace('robot/', prefix)).id, share })),
    };
    const root = m.jnt(`${prefix}floating_base_joint`).id;
    r.q0 = m.jnt_qposadr[root]!;
    r.v0 = m.jnt_dofadr[root]!;
    JOINT_NAMES.forEach((name, j) => {
      const id = m.jnt(name.replace('robot/', prefix)).id;
      r.qadr[j] = m.jnt_qposadr[id]!;
      r.vadr[j] = m.jnt_dofadr[id]!;
      const act = actForJoint.get(id);
      if (act === undefined) throw new Error(`No actuator for ${name}`);
      r.act[j] = act;
    });
    for (let b = 0; b < m.nbody; b++) if (m.body(b).name.startsWith(prefix)) r.bodies.push(b);
    for (const side of ['left', 'right']) {
      r.feet.push({
        body: m.body(`${prefix}${side}_ankle_roll_link`).id,
        geoms: [1, 2, 3, 4, 5, 6, 7].map((k) => m.geom(`${prefix}${side}_foot${k}_collision`).id),
      });
    }
    return r;
  }

  static async create(a: SimAssets): Promise<Sim> {
    const session = await a.ort.InferenceSession.create(a.policy, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    });
    return new Sim(a, session);
  }

  get tick(): number {
    return this.tickCount;
  }

  /** The scenario of the current round. */
  get currentScenario(): Scenario {
    return this.scenario;
  }

  /** Robots in this round. */
  get robotCount(): number {
    return this.active;
  }

  /** One robot of the round: its name prefix, pelvis body, where its velocity stands in `qvel`, and how upright it is (1 = upright). */
  robot(i: number): { prefix: string; pelvis: number; velocity: number; uprightness: number; fallen: boolean } {
    const r = this.robots[i]!;
    const up = this.data.xmat[r.pelvis * 9 + 8]!;
    return { prefix: r.prefix, pelvis: r.pelvis, velocity: r.v0, uprightness: up, fallen: up < COS_FALL || r.down >= 0 };
  }

  /** Mean joint speed of the robots that still balance, rad/s (what the motors sound like). */
  jointSpeed(): number {
    const v = this.data.qvel;
    let sum = 0;
    for (const r of this.robots.slice(0, this.active)) if (r.down < 0) for (let j = 0; j < N; j++) sum += Math.abs(v[r.vadr[j]!]!);
    return sum / N;
  }

  /** The gust that blows now, or null. */
  get wind(): { dir: readonly [number, number]; age: number; total: number } | null {
    return this.winds[0] ?? null;
  }

  private setScenario(s: Scenario): void {
    this.scenario = { ...s, command: [s.command[0], s.command[1], s.command[2]] };
    for (const g of this.frictionGeoms) this.model.geom_friction[3 * g.geom] = g.base * s.friction;
    this.active = this.physics === 1 ? 1 : Math.max(1, Math.min(this.robots.length, Math.round(s.robots ?? 1)));
    const k = s.mass ?? 1;
    if (this.physics === 2 && k !== this.massScale) {
      const m = this.model;
      for (const b of this.baseMass) {
        m.body_mass[b.body] = b.mass * k;
        for (let i = 0; i < 3; i++) m.body_inertia[3 * b.body + i] = b.inertia[i]! * k;
      }
      // derived masses, worked out from the untouched state (the last round must leave nothing in them)
      this.mj.mj_resetData(m, this.data);
      this.mj.mj_setConst(m, this.data);
      this.massScale = k;
    }
  }

  /**
   * Back to the standing keyframe, with seeded noise on the initial joint angles. Every item is parked again.
   * The scenario (walking command, floor friction) is applied here and lasts until the next reset; without one the
   * default scenario is used.
   */
  reset(seed: number, opts: { jointNoise?: number; scenario?: Scenario } = {}): void {
    const { mj, model, data } = this;
    this.seedValue = seed >>> 0;
    this.setScenario(opts.scenario ?? DEFAULT_SCENARIO);
    const rng = new Rng(this.seedValue);
    const noise = opts.jointNoise ?? config.sim.resetJointNoise;
    if (this.physics === 1) {
      this.setLimp(false);
      mj.mj_resetDataKeyframe(model, data, 0);
    } else {
      mj.mj_resetData(model, data);
      data.eq_active[0] = 0;
      const gap = this.scenario.spacing ?? SPACING;
      const qpos = data.qpos;
      this.robots.forEach((r, i) => {
        const on = i < this.active;
        qpos.set(this.startPose, r.q0);
        if (on) qpos[r.q0] = i === 0 ? 0 : -gap * i;
        else qpos.set([ROBOT_PARK[i]!, 0, 50], r.q0);
        for (const b of r.bodies) model.body_gravcomp[b] = on ? 0 : 1;
        this.setGain(i, 1);
        // the limits follow the joint speeds of the last round: the solver's first guess below must not see them
        for (let j = 0; j < N; j++) model.actuator_forcerange.set([-this.torque[j]!, this.torque[j]!], 2 * r.act[j]!);
      });
    }
    const qpos = data.qpos;
    const ctrl = data.ctrl;
    this.robots.forEach((r, i) => {
      if (i < this.active) for (let j = 0; j < N; j++) qpos[r.qadr[j]!] += rng.range(-noise, noise);
      for (let j = 0; j < N; j++) ctrl[r.act[j]!] = DEFAULT_POS[j]!;
      r.lastAction.fill(0);
      r.down = -1;
    });
    for (const slots of this.free.values()) for (const s of slots) model.body_gravcomp[s.body] = 1;
    mj.mj_forward(model, data);
    this.pushes = [];
    this.winds = [];
    this.vacuums = [];
    this.peels = [];
    this.lifts = [];
    this.spent.clear();
    this.underfoot = [];
    this.swingOn = 0;
    this.nextSlot = {};
    this.tickCount = 0;
  }

  /** Test hook: put the simulation in an exact state (qpos, qvel, previous action, tick). */
  loadState(qpos: ArrayLike<number>, qvel: ArrayLike<number>, lastAction: ArrayLike<number>, tick: number): void {
    this.data.qpos.set(qpos);
    this.data.qvel.set(qvel);
    this.robots[0]!.lastAction.set(lastAction);
    this.tickCount = tick;
    this.mj.mj_forward(this.model, this.data);
  }

  /** Test hook: the observation and the policy's action for the current state, without stepping. */
  async probe(): Promise<{ obs: Float32Array; action: Float32Array }> {
    const obs = this.observe(this.robots[0]!, 0).slice();
    const out = await this.session.run({ obs: new this.ort.Tensor('float32', obs.slice(), [1, 98]) });
    return { obs, action: (out['actions']!.data as Float32Array).slice() };
  }

  private takeSlot(kind: string): number {
    const k = (this.nextSlot[kind] ?? 0) % this.poolOf(kind);
    this.nextSlot[kind] = k + 1;
    return k;
  }

  applyInput(input: SimInput): void {
    const { model, data } = this;
    switch (input.kind) {
      case 'push':
        this.pushes.push({ body: model.body(input.body).id, force: input.force, left: input.ticks });
        break;
      case 'wind':
        this.winds.push({ dir: input.dir, peak: input.peak, total: input.ticks, age: 0 });
        break;
      case 'place': {
        if (input.item === 'crate') {
          this.launch(this.free.get('crate')![this.takeSlot('crate')]!, [input.x, input.y, 0.5], input.quat, [0, 0, 0], [0, 0, 0]);
          break;
        }
        const slot = this.takeSlot(input.item);
        const id = this.mocapSlots.get(input.item)![slot]!;
        this.spent.delete(`${input.item}:${slot}`);
        this.peels = this.peels.filter((p) => input.item !== 'banana' || p.slot !== slot);
        data.mocap_pos.set([input.x, input.y, 0], 3 * id);
        data.mocap_quat.set(input.quat, 4 * id);
        break;
      }
      case 'vacuum': {
        const slot = this.free.get('vacuum')![this.takeSlot('vacuum')]!;
        this.launch(slot, [input.x, input.y, 0.0], [1, 0, 0, 0], [0, 0, 0], [0, 0, 0]);
        const vdes: [number, number] = [input.heading[0] * input.speed, input.heading[1] * input.speed];
        this.vacuums = this.vacuums.filter((v) => v.body !== slot.body);
        this.vacuums.push({ body: slot.body, vadr: slot.vadr, vdes, left: input.ticks });
        break;
      }
      case 'throw': {
        const slot = this.free.get(input.item)![this.takeSlot(input.item)]!;
        this.launch(slot, input.pos, [1, 0, 0, 0], input.vel, input.spin);
        break;
      }
      case 'bowl': {
        const slot = this.free.get('bowl')![this.takeSlot('bowl')]!;
        const [hx, hy] = input.heading;
        const w = input.speed / BOWL_RADIUS; // rolling from the start
        this.launch(slot, [input.x, input.y, BOWL_RADIUS], [1, 0, 0, 0], [hx * input.speed, hy * input.speed, 0], [-hy * w, hx * w, 0]);
        break;
      }
      case 'swing': {
        const slot = this.free.get('swing')![0]!;
        const [hx, hy] = input.heading;
        const top = SWING_Z + SWING.length;
        // half of the starting angle about the axis (hy, -hx, 0): the cable leans back, against the heading
        this.launch(slot, [input.x - hx * SWING_SIN * SWING.length, input.y - hy * SWING_SIN * SWING.length, top - SWING_COS * SWING.length],
          [SWING_COS_HALF, -hy * SWING_SIN_HALF, hx * SWING_SIN_HALF, 0], [0, 0, 0], [0, 0, 0]);
        data.mocap_pos.set([input.x, input.y, top], 3 * this.swingTop);
        data.eq_active[0] = 1;
        this.swingOn = 1;
        break;
      }
    }
  }

  /** Move a pooled free body to a pose with a velocity, and give it back its gravity. */
  private launch(slot: Slot, pos: V3, quat: Q4, vel: V3, spin: V3): void {
    const { data, model } = this;
    model.body_gravcomp[slot.body] = 0;
    data.qpos.set(pos, slot.qadr);
    data.qpos.set(quat, slot.qadr + 3);
    data.qvel.set(vel, slot.vadr);
    data.qvel.set(spin, slot.vadr + 3);
  }

  private observe(robot: Robot, index: number): Float32Array {
    const { data, obs } = this;
    const sens = data.sensordata;
    const xmat = data.xmat;
    const qpos = data.qpos;
    const qvel = data.qvel;
    let o = 0;
    for (let i = 0; i < 3; i++) obs[o++] = sens[robot.gyroAdr + i]!;
    // projected gravity = R^T * (0, 0, -1): minus the third row of R (xmat is row-major)
    const r = robot.pelvis * 9;
    obs[o++] = -xmat[r + 6]!;
    obs[o++] = -xmat[r + 7]!;
    obs[o++] = -xmat[r + 8]!;
    const cmd = this.scenario.command;
    for (let i = 0; i < 3; i++) obs[o++] = cmd[i]!;
    const standing = Math.sqrt(cmd[0] * cmd[0] + cmd[1] * cmd[1] + cmd[2] * cmd[2]) < 0.1;
    const ph = PHASE_TABLE[(this.tickCount + 11 * index) % STEPS_PER_PERIOD]!; // robots in a line do not walk in step
    obs[o++] = standing ? 0 : ph[0];
    obs[o++] = standing ? 0 : ph[1];
    for (let j = 0; j < N; j++) obs[o++] = qpos[robot.qadr[j]!]! - DEFAULT_POS[j]!;
    for (let j = 0; j < N; j++) obs[o++] = qvel[robot.vadr[j]!]!;
    for (let j = 0; j < N; j++) obs[o++] = robot.lastAction[j]!;
    return obs;
  }

  private async act(robot: Robot, index: number): Promise<void> {
    const input = new this.ort.Tensor('float32', this.observe(robot, index).slice(), [1, 98]);
    const out = await this.session.run({ obs: input });
    const action = out['actions']!.data as Float32Array;
    const ctrl = this.data.ctrl;
    for (let j = 0; j < N; j++) ctrl[robot.act[j]!] = DEFAULT_POS[j]! + this.actionScale[j]! * action[j]!;
    robot.lastAction.set(action);
  }

  /** One control step: observe, run the policy, set targets, take 4 physics steps (50 Hz). */
  async step(): Promise<void> {
    if (this.physics === 1) await this.control1();
    else {
      await this.control2();
      this.ground();
    }
    this.physicsStep();
    this.tickCount++;
  }

  private async control1(): Promise<void> {
    // Fall protection, as on the real robot: once the pelvis has tilted past the fall angle the motors lose their
    // position stiffness and only damp (the policy has never seen a robot on the floor and would thrash its limbs).
    // The fall itself is already decided by then, so score and result are unaffected. Recomputed from the live state
    // every step, so snapshots and replays need to carry nothing extra.
    const robot = this.robots[0]!;
    const limp = this.data.xmat[robot.pelvis * 9 + 8]! < COS_FALL;
    this.setLimp(limp);
    if (limp) robot.lastAction.fill(0);
    else await this.act(robot, 0);
  }

  /**
   * Physics 2: a robot that has lost its balance stays lost. It folds up for a moment, with a fraction of its strength that
   * fades within a second, and then its motors only damp. (In physics 1 they came back whenever it happened to point up.)
   */
  private async control2(): Promise<void> {
    for (let i = 0; i < this.active; i++) {
      const r = this.robots[i]!;
      if (r.down < 0 && this.data.xmat[r.pelvis * 9 + 8]! < COS_LOST) {
        r.down = 0;
        r.lastAction.fill(0);
        const ctrl = this.data.ctrl;
        for (let j = 0; j < N; j++) ctrl[r.act[j]!] = BRACE_POS[j]!;
      }
      if (r.down < 0) await this.act(r, i);
      else {
        this.setGain(i, BRACE_GAIN * Math.max(0, 1 - r.down / BRACE_TICKS));
        r.down++;
      }
    }
  }

  /** Physics 2: how much grip each foot has where it stands, peels that travel with a sole, and jacks. */
  private ground(): void {
    const was = new Set(this.underfoot.map((u) => `${u.item}:${u.slot}:${u.body}`));
    this.underfoot = [];
    const on = (item: Underfoot['item'], slot: number, body: number) => this.underfoot.push({ item, slot, body, fresh: !was.has(`${item}:${slot}:${body}`) });
    const { model, data } = this;
    const friction = model.geom_friction;
    const xpos = data.xpos;
    const mpos = data.mocap_pos;
    const mquat = data.mocap_quat;
    const inside = (id: number, x: number, y: number, hx: number, hy: number): boolean => {
      const dx = x - mpos[3 * id]!;
      const dy = y - mpos[3 * id + 1]!;
      const w = mquat[4 * id]!;
      const z = mquat[4 * id + 3]!;
      const c = w * w - z * z;
      const s = 2 * w * z;
      return mpos[3 * id + 2]! < 1 && Math.abs(c * dx + s * dy) < hx && Math.abs(c * dy - s * dx) < hy;
    };
    const base = this.frictionGeoms[1]!.base * this.scenario.friction;
    const bananas = this.mocapSlots.get('banana')!;
    const ices = this.mocapSlots.get('ice')!;
    const jacks = this.mocapSlots.get('jack')!;
    for (let i = 0; i < this.active; i++) {
      this.robots[i]!.feet.forEach((f, side) => {
        const x = xpos[3 * f.body]! + 0.04; // the middle of the sole is a little ahead of the ankle
        const y = xpos[3 * f.body + 1]!;
        const standing = xpos[3 * f.body + 2]! < SOLE_Z;
        let grip = base;
        const peel = this.peels.find((p) => p.robot === i && p.foot === side);
        if (peel) {
          grip = PEEL_GRIP;
          const id = bananas[peel.slot]!;
          if (standing) {
            mpos.set([x, y], 3 * id);
            on('banana', peel.slot, f.body);
          }
          if (--peel.left <= 0) this.peels = this.peels.filter((p) => p !== peel);
        } else if (standing) {
          bananas.forEach((id, slot) => {
            if (this.spent.has(`banana:${slot}`) || !inside(id, x, y, ...PEEL_HALF)) return;
            this.spent.add(`banana:${slot}`);
            this.peels.push({ slot, robot: i, foot: side, left: PEEL_TICKS });
            grip = PEEL_GRIP;
            on('banana', slot, f.body);
          });
          ices.forEach((id, slot) => {
            if (!inside(id, x, y, ...ICE_HALF)) return;
            grip = Math.min(grip, ICE_GRIP);
            on('ice', slot, f.body);
          });
          jacks.forEach((id, slot) => {
            if (this.spent.has(`jack:${slot}`) || !inside(id, x, y, 0.2, 0.2)) return;
            this.spent.add(`jack:${slot}`);
            this.lifts.push({ slot, body: f.body, left: JACK_TICKS });
            mpos[3 * id + 2] = JACK_UP; // the plate stays up, to be seen
            on('jack', slot, f.body);
          });
        }
        for (const g of f.geoms) friction[3 * g] = grip;
      });
    }
  }

  /** Physics 1: motors on (position servo) or off (damping only: zero stiffness, the model's own velocity term stays). */
  private setLimp(on: boolean): void {
    if (on === this.limpOn) return;
    this.limpOn = on;
    this.gains[0] = -1;
    this.setGain(0, on ? 0 : 1);
  }

  private setGain(robot: number, k: number): void {
    if (this.gains[robot] === k) return;
    this.gains[robot] = k;
    const m = this.model;
    const act = this.robots[robot]!.act;
    for (let j = 0; j < N; j++) {
      const a = act[j]!;
      m.actuator_gainprm[10 * a] = k === 0 ? 0 : this.kp[j]! * k;
      m.actuator_biasprm[10 * a + 1] = k === 0 ? 0 : -this.kp[j]! * k;
    }
  }

  /** Wind force factor at a tick of the gust, 0..1: a trapezoid with linear ramps (no trigonometry). */
  private static windShape(age: number, total: number): number {
    const up = total * 0.3;
    const down = total * 0.7;
    if (age < up) return (age + 0.5) / up;
    if (age < down) return 1;
    return Math.max(0, (total - age - 0.5) / (total - down));
  }

  private physicsStep(): void {
    const { mj, model, data } = this;
    const f = data.xfrc_applied;
    const range = this.physics === 2 ? model.actuator_forcerange : null;
    for (let s = 0; s < config.sim.decimation; s++) {
      f.fill(0);
      for (const p of this.pushes) {
        const b = p.body * 6;
        f[b] += p.force[0];
        f[b + 1] += p.force[1];
        f[b + 2] += p.force[2];
      }
      for (const l of this.lifts) f[l.body * 6 + 2] += JACK_FORCE;
      for (const w of this.winds) {
        const k = w.peak * Sim.windShape(w.age, w.total);
        for (let i = 0; i < this.active; i++) {
          for (const t of this.robots[i]!.windBodies) {
            const b = t.body * 6;
            f[b] += w.dir[0] * k * t.share;
            f[b + 1] += w.dir[1] * k * t.share;
          }
        }
      }
      for (const v of this.vacuums) {
        // A simple drive: a capped force that pulls the planar velocity towards the target.
        const m = model.body_mass[v.body]!;
        const ax = ((v.vdes[0] - data.qvel[v.vadr]!) * m) / 0.15;
        const ay = ((v.vdes[1] - data.qvel[v.vadr + 1]!) * m) / 0.15;
        const n = Math.sqrt(ax * ax + ay * ay); // not Math.hypot: its last bits differ between browser engines
        const k = n > 100 ? 100 / n : 1;
        f[v.body * 6] += ax * k;
        f[v.body * 6 + 1] += ay * k;
      }
      if (range) {
        // a motor has its full torque up to half of its free speed and none at that speed; it can always brake
        const qvel = data.qvel;
        for (let i = 0; i < this.active; i++) {
          const r = this.robots[i]!;
          for (let j = 0; j < N; j++) {
            const x = qvel[r.vadr[j]!]! / this.speed[j]!;
            const T = this.torque[j]!;
            const left = T * Math.max(0, Math.min(1, 2 - 2 * Math.abs(x)));
            range[2 * r.act[j]!] = x < 0 ? -left : -T;
            range[2 * r.act[j]! + 1] = x > 0 ? left : T;
          }
        }
      }
      mj.mj_step(model, data);
    }
    f.fill(0);
    // mjlab runs one forward after the last physics step, so sensors and poses are fresh when
    // the next observation is read (after mj_step they are one physics step old).
    mj.mj_forward(model, data);
    for (const p of this.pushes) p.left--;
    this.pushes = this.pushes.filter((p) => p.left > 0);
    for (const l of this.lifts) l.left--;
    this.lifts = this.lifts.filter((l) => l.left > 0);
    for (const w of this.winds) w.age++;
    this.winds = this.winds.filter((w) => w.age < w.total);
    for (const v of this.vacuums) v.left--;
    this.vacuums = this.vacuums.filter((v) => v.left > 0);
  }

  /** `fallen`: every robot of the round is down. `uprightness`: of the least steady one that is not. */
  getState(): SimState {
    let up = 1;
    let fallen = true;
    if (this.active === 1) fallen = (up = this.data.xmat[this.robots[0]!.pelvis * 9 + 8]!) < COS_FALL;
    else {
      for (let i = 0; i < this.active; i++) {
        const r = this.robot(i);
        const down = r.uprightness < COS_FALL || (r.fallen && this.robots[i]!.down > 25);
        if (down) continue;
        fallen = false;
        up = Math.min(up, r.uprightness);
      }
    }
    return {
      tick: this.tickCount,
      qpos: Float64Array.from(this.data.qpos),
      qvel: Float64Array.from(this.data.qvel),
      uprightness: up,
      fallen,
    };
  }

  /** Copy of everything that determines the future, for lookahead in the balance tools. */
  snapshot(): SimSnapshot {
    const { data, model } = this;
    const gravcomp: number[] = [];
    for (const slots of this.free.values()) for (const s of slots) gravcomp.push(model.body_gravcomp[s.body]!);
    return {
      tick: this.tickCount,
      time: data.time,
      qpos: Float64Array.from(data.qpos),
      qvel: Float64Array.from(data.qvel),
      warm: Float64Array.from(data.qacc_warmstart),
      ctrl: Float64Array.from(data.ctrl),
      mocapPos: Float64Array.from(data.mocap_pos),
      mocapQuat: Float64Array.from(data.mocap_quat),
      lastAction: this.robots[0]!.lastAction.slice(),
      gravcomp,
      nextSlot: { ...this.nextSlot },
      pushes: this.pushes.map((p) => ({ ...p })),
      winds: this.winds.map((w) => ({ ...w })),
      vacuums: this.vacuums.map((v) => ({ ...v })),
      scenario: { ...this.scenario, command: [...this.scenario.command] },
      extra: {
        actions: this.robots.map((r) => r.lastAction.slice()), down: this.robots.map((r) => r.down), peels: this.peels.map((p) => ({ ...p })),
        lifts: this.lifts.map((l) => ({ ...l })), spent: [...this.spent], swing: this.swingOn,
      },
    };
  }

  restore(s: SimSnapshot): void {
    const { data, model } = this;
    this.setScenario(s.scenario);
    data.qpos.set(s.qpos);
    data.qvel.set(s.qvel);
    data.qacc_warmstart.set(s.warm);
    data.ctrl.set(s.ctrl);
    data.mocap_pos.set(s.mocapPos);
    data.mocap_quat.set(s.mocapQuat);
    data.time = s.time;
    this.robots[0]!.lastAction.set(s.lastAction);
    let i = 0;
    for (const slots of this.free.values()) for (const slot of slots) model.body_gravcomp[slot.body] = s.gravcomp[i++]!;
    this.nextSlot = { ...s.nextSlot };
    this.pushes = s.pushes.map((p) => ({ ...p }));
    this.winds = s.winds.map((w) => ({ ...w }));
    this.vacuums = s.vacuums.map((v) => ({ ...v }));
    if (this.physics === 2 && s.extra) {
      const x = s.extra;
      this.robots.forEach((r, k) => {
        r.lastAction.set(x.actions[k]!);
        r.down = x.down[k]!;
        this.setGain(k, r.down <= 0 ? 1 : BRACE_GAIN * Math.max(0, 1 - (r.down - 1) / BRACE_TICKS));
      });
      this.peels = x.peels.map((p) => ({ ...p }));
      this.lifts = x.lifts.map((l) => ({ ...l }));
      this.spent = new Set(x.spent);
      this.swingOn = x.swing;
      this.underfoot = [];
      data.eq_active[0] = x.swing;
    }
    this.tickCount = s.tick;
    this.mj.mj_forward(model, data);
  }

  /** FNV-1a over the exact bits of qpos, qvel, the previous action and the scenario, plus the tick. */
  hash(): string {
    let h = 0x811c9dc5;
    const feed = (bytes: Uint8Array) => {
      for (let i = 0; i < bytes.length; i++) {
        h ^= bytes[i]!;
        h = Math.imul(h, 0x01000193) >>> 0;
      }
    };
    const f64 = (a: ArrayLike<number>) => feed(new Uint8Array(Float64Array.from(a).buffer));
    f64(this.data.qpos);
    f64(this.data.qvel);
    f64(this.data.mocap_pos);
    f64([...this.scenario.command, this.scenario.friction]);
    if (this.physics === 2) f64([this.active, this.scenario.mass ?? 1, this.scenario.spacing ?? SPACING]);
    for (const r of this.robots.slice(0, this.active)) feed(new Uint8Array(r.lastAction.slice().buffer));
    feed(new Uint8Array(new Uint32Array([this.tickCount]).buffer));
    return h.toString(16).padStart(8, '0');
  }

  /** Static description of every geom, for the renderer. Types follow mjtGeom (0 plane, 2 sphere, 3 capsule, 4 ellipsoid, 5 cylinder, 6 box). */
  geoms(): { body: number; type: number; size: [number, number, number]; pos: [number, number, number]; quat: [number, number, number, number]; rgba: [number, number, number, number] }[] {
    const m = this.model;
    const out = [];
    for (let g = 0; g < m.ngeom; g++) {
      const v = (a: ArrayLike<number>, n: number, i: number) => Array.from({ length: n }, (_, k) => a[n * i + k]!);
      out.push({
        body: m.geom_bodyid[g]!,
        type: m.geom_type[g]!,
        size: v(m.geom_size, 3, g) as [number, number, number],
        pos: v(m.geom_pos, 3, g) as [number, number, number],
        quat: v(m.geom_quat, 4, g) as [number, number, number, number],
        rgba: v(m.geom_rgba, 4, g) as [number, number, number, number],
      });
    }
    return out;
  }

  /** World pose of every body: x y z qw qx qy qz, 7 numbers per body. Written into `out`. */
  bodyPoses(out: Float64Array): Float64Array {
    const { xpos, xquat } = this.data;
    const n = this.model.nbody;
    for (let b = 0; b < n; b++) {
      for (let k = 0; k < 3; k++) out[7 * b + k] = xpos[3 * b + k]!;
      for (let k = 0; k < 4; k++) out[7 * b + 3 + k] = xquat[4 * b + k]!;
    }
    return out;
  }

  /** Index of the pelvis body (the robot's root). */
  get pelvisBody(): number {
    return this.robots[0]!.pelvis;
  }

  get bodyCount(): number {
    return this.model.nbody;
  }

  get seed(): number {
    return this.seedValue;
  }

  dispose(): void {
    this.data.delete();
    this.model.delete();
  }
}
