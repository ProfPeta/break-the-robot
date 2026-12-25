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

export const FREE_ITEMS = ['ball', 'cake', 'fish', 'pan', 'vacuum'] as const;
export const PLACED_ITEMS = ['banana', 'ice'] as const;
export type FreeItem = (typeof FREE_ITEMS)[number];
export type PlacedItem = (typeof PLACED_ITEMS)[number];
export type ThrownItem = 'ball' | 'cake' | 'fish' | 'pan';
const SLOTS = 3;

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
}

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
}

type V3 = readonly [number, number, number];
type Q4 = readonly [number, number, number, number];

/** A push on one body, held for a number of control steps. */
export interface PushInput { kind: 'push'; body: string; force: V3; ticks: number }
/** A wind gust: a trapezoid (30% ramp up, 40% hold, 30% ramp down) of horizontal force spread over the upper body. */
export interface WindInput { kind: 'wind'; dir: readonly [number, number]; peak: number; ticks: number }
/** A banana peel or an ice patch lying on the floor; `quat` is (w, x, y, z), a rotation about the vertical. */
export interface PlaceInput { kind: 'place'; item: PlacedItem; x: number; y: number; quat: Q4 }
/** A robot vacuum that starts at (x, y) and drives along `heading` (a unit vector) at `speed` for `ticks` steps. */
export interface VacuumInput { kind: 'vacuum'; x: number; y: number; heading: readonly [number, number]; speed: number; ticks: number }
/** A thrown object: starting position, linear velocity and angular velocity. */
export interface ThrowInput { kind: 'throw'; item: ThrownItem; pos: V3; vel: V3; spin: V3 }
export type SimInput = PushInput | WindInput | PlaceInput | VacuumInput | ThrowInput;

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
}

export class Sim {
  readonly model: MjModel;
  readonly data: MjData;
  private readonly mj: MainModule;
  private readonly ort: typeof Ort;
  private readonly session: Ort.InferenceSession;
  private readonly qadr = new Int32Array(N);
  private readonly vadr = new Int32Array(N);
  private readonly act = new Int32Array(N);
  /** 0.25 * effort_limit / stiffness per joint, exactly as upstream computes it from the actuators. */
  readonly actionScale = new Float64Array(N);
  private readonly pelvis: number;
  private readonly gyroAdr: number;
  private readonly obs = new Float32Array(98);
  private lastAction = new Float32Array(N);
  /** Position-servo stiffness of each joint as the model has it, and whether the motors are currently off. */
  private readonly kp = new Float64Array(N);
  private limpOn = false;
  private pushes: ActivePush[] = [];
  private winds: ActiveWind[] = [];
  private vacuums: ActiveVacuum[] = [];
  private tickCount = 0;
  private seedValue = 0;
  private readonly free = new Map<FreeItem, Slot[]>();
  private readonly mocapSlots = new Map<PlacedItem, number[]>();
  private nextSlot: Record<string, number> = {};
  private scenario: Scenario = DEFAULT_SCENARIO;
  /** Floor and foot geoms whose sliding friction the scenario scales, with the model's own value. */
  private readonly frictionGeoms: { geom: number; base: number }[] = [];
  private readonly windBodies: { body: number; share: number }[];

  private constructor(a: SimAssets, session: Ort.InferenceSession) {
    this.mj = a.mujoco;
    this.ort = a.ort;
    this.session = session;
    this.model = a.mujoco.MjModel.from_xml_string(a.modelXml);
    this.data = new a.mujoco.MjData(this.model);
    const m = this.model;
    // Joints and actuators are looked up by name, never by a fixed offset.
    const actForJoint = new Map<number, number>();
    for (let i = 0; i < m.nu; i++) actForJoint.set(m.actuator_trnid[2 * i]!, i);
    JOINT_NAMES.forEach((name, j) => {
      const id = m.jnt(name).id;
      this.qadr[j] = m.jnt_qposadr[id]!;
      this.vadr[j] = m.jnt_dofadr[id]!;
      const act = actForJoint.get(id);
      if (act === undefined) throw new Error(`No actuator for ${name}`);
      this.act[j] = act;
      this.kp[j] = m.actuator_gainprm[10 * act]!;
      this.actionScale[j] = (0.25 * m.actuator_forcerange[2 * act + 1]!) / this.kp[j]!;
    });
    this.pelvis = m.body('robot/pelvis').id;
    this.gyroAdr = m.sensor_adr[m.sensor('robot/imu_ang_vel').id]!;
    for (const kind of FREE_ITEMS) {
      const slots: Slot[] = [];
      for (let k = 0; k < SLOTS; k++) {
        const jid = m.jnt(`item_${kind}_${k}_free`).id;
        slots.push({ body: m.body(`item_${kind}_${k}`).id, qadr: m.jnt_qposadr[jid]!, vadr: m.jnt_dofadr[jid]! });
      }
      this.free.set(kind, slots);
    }
    for (const kind of PLACED_ITEMS) {
      this.mocapSlots.set(kind, Array.from({ length: SLOTS }, (_, k) => m.body_mocapid[m.body(`item_${kind}_${k}`).id]!));
    }
    const floorGeoms = ['terrain'];
    for (const side of ['left', 'right']) for (let k = 1; k <= 7; k++) floorGeoms.push(`robot/${side}_foot${k}_collision`);
    for (const name of floorGeoms) {
      const geom = m.geom(name).id;
      this.frictionGeoms.push({ geom, base: m.geom_friction[3 * geom]! });
    }
    this.windBodies = WIND_BODIES.map(([n, share]) => ({ body: m.body(n).id, share }));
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

  private setScenario(s: Scenario): void {
    this.scenario = { command: [s.command[0], s.command[1], s.command[2]], friction: s.friction };
    for (const g of this.frictionGeoms) this.model.geom_friction[3 * g.geom] = g.base * s.friction;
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
    this.setLimp(false);
    mj.mj_resetDataKeyframe(model, data, 0);
    const rng = new Rng(this.seedValue);
    const qpos = data.qpos;
    const noise = opts.jointNoise ?? config.sim.resetJointNoise;
    for (let j = 0; j < N; j++) qpos[this.qadr[j]!] += rng.range(-noise, noise);
    const ctrl = data.ctrl;
    for (let j = 0; j < N; j++) ctrl[this.act[j]!] = DEFAULT_POS[j]!;
    for (const slots of this.free.values()) for (const s of slots) model.body_gravcomp[s.body] = 1;
    mj.mj_forward(model, data);
    this.lastAction.fill(0);
    this.pushes = [];
    this.winds = [];
    this.vacuums = [];
    this.nextSlot = {};
    this.tickCount = 0;
  }

  /** Test hook: put the simulation in an exact state (qpos, qvel, previous action, tick). */
  loadState(qpos: ArrayLike<number>, qvel: ArrayLike<number>, lastAction: ArrayLike<number>, tick: number): void {
    this.data.qpos.set(qpos);
    this.data.qvel.set(qvel);
    this.lastAction.set(lastAction);
    this.tickCount = tick;
    this.mj.mj_forward(this.model, this.data);
  }

  /** Test hook: the observation and the policy's action for the current state, without stepping. */
  async probe(): Promise<{ obs: Float32Array; action: Float32Array }> {
    const obs = this.observe().slice();
    const out = await this.session.run({ obs: new this.ort.Tensor('float32', obs.slice(), [1, 98]) });
    return { obs, action: (out['actions']!.data as Float32Array).slice() };
  }

  private takeSlot(kind: string): number {
    const k = (this.nextSlot[kind] ?? 0) % SLOTS;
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
        const id = this.mocapSlots.get(input.item)![this.takeSlot(input.item)]!;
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

  private observe(): Float32Array {
    const { data, obs } = this;
    const sens = data.sensordata;
    const xmat = data.xmat;
    const qpos = data.qpos;
    const qvel = data.qvel;
    let o = 0;
    for (let i = 0; i < 3; i++) obs[o++] = sens[this.gyroAdr + i]!;
    // projected gravity = R^T * (0, 0, -1): minus the third row of R (xmat is row-major)
    const r = this.pelvis * 9;
    obs[o++] = -xmat[r + 6]!;
    obs[o++] = -xmat[r + 7]!;
    obs[o++] = -xmat[r + 8]!;
    const cmd = this.scenario.command;
    for (let i = 0; i < 3; i++) obs[o++] = cmd[i]!;
    const standing = Math.sqrt(cmd[0] * cmd[0] + cmd[1] * cmd[1] + cmd[2] * cmd[2]) < 0.1;
    const ph = PHASE_TABLE[this.tickCount % STEPS_PER_PERIOD]!;
    obs[o++] = standing ? 0 : ph[0];
    obs[o++] = standing ? 0 : ph[1];
    for (let j = 0; j < N; j++) obs[o++] = qpos[this.qadr[j]!]! - DEFAULT_POS[j]!;
    for (let j = 0; j < N; j++) obs[o++] = qvel[this.vadr[j]!]!;
    for (let j = 0; j < N; j++) obs[o++] = this.lastAction[j]!;
    return obs;
  }

  /** One control step: observe, run the policy, set targets, take 4 physics steps (50 Hz). */
  async step(): Promise<void> {
    // Fall protection, as on the real robot: once the pelvis has tilted past the fall angle the motors lose their
    // position stiffness and only damp (the policy has never seen a robot on the floor and would thrash its limbs).
    // The fall itself is already decided by then, so score and result are unaffected. Recomputed from the live state
    // every step, so snapshots and replays need to carry nothing extra.
    const limp = this.data.xmat[this.pelvis * 9 + 8]! < COS_FALL;
    this.setLimp(limp);
    if (limp) {
      this.lastAction.fill(0);
    } else {
      const input = new this.ort.Tensor('float32', this.observe().slice(), [1, 98]);
      const out = await this.session.run({ obs: input });
      const action = out['actions']!.data as Float32Array;
      const ctrl = this.data.ctrl;
      for (let j = 0; j < N; j++) ctrl[this.act[j]!] = DEFAULT_POS[j]! + this.actionScale[j]! * action[j]!;
      this.lastAction.set(action);
    }
    this.physics();
    this.tickCount++;
  }

  /** Motors on (position servo) or off (damping only: zero stiffness, the model's own velocity term stays). */
  private setLimp(on: boolean): void {
    if (on === this.limpOn) return;
    const m = this.model;
    for (let j = 0; j < N; j++) {
      const a = this.act[j]!;
      m.actuator_gainprm[10 * a] = on ? 0 : this.kp[j]!;
      m.actuator_biasprm[10 * a + 1] = on ? 0 : -this.kp[j]!;
    }
    this.limpOn = on;
  }

  /** Wind force factor at a tick of the gust, 0..1: a trapezoid with linear ramps (no trigonometry). */
  private static windShape(age: number, total: number): number {
    const up = total * 0.3;
    const down = total * 0.7;
    if (age < up) return (age + 0.5) / up;
    if (age < down) return 1;
    return Math.max(0, (total - age - 0.5) / (total - down));
  }

  private physics(): void {
    const { mj, model, data } = this;
    const f = data.xfrc_applied;
    for (let s = 0; s < config.sim.decimation; s++) {
      f.fill(0);
      for (const p of this.pushes) {
        const b = p.body * 6;
        f[b] += p.force[0];
        f[b + 1] += p.force[1];
        f[b + 2] += p.force[2];
      }
      for (const w of this.winds) {
        const k = w.peak * Sim.windShape(w.age, w.total);
        for (const t of this.windBodies) {
          const b = t.body * 6;
          f[b] += w.dir[0] * k * t.share;
          f[b + 1] += w.dir[1] * k * t.share;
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
      mj.mj_step(model, data);
    }
    f.fill(0);
    // mjlab runs one forward after the last physics step, so sensors and poses are fresh when
    // the next observation is read (after mj_step they are one physics step old).
    mj.mj_forward(model, data);
    for (const p of this.pushes) p.left--;
    this.pushes = this.pushes.filter((p) => p.left > 0);
    for (const w of this.winds) w.age++;
    this.winds = this.winds.filter((w) => w.age < w.total);
    for (const v of this.vacuums) v.left--;
    this.vacuums = this.vacuums.filter((v) => v.left > 0);
  }

  getState(): SimState {
    const up = this.data.xmat[this.pelvis * 9 + 8]!;
    return {
      tick: this.tickCount,
      qpos: Float64Array.from(this.data.qpos),
      qvel: Float64Array.from(this.data.qvel),
      uprightness: up,
      fallen: up < COS_FALL,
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
      lastAction: this.lastAction.slice(),
      gravcomp,
      nextSlot: { ...this.nextSlot },
      pushes: this.pushes.map((p) => ({ ...p })),
      winds: this.winds.map((w) => ({ ...w })),
      vacuums: this.vacuums.map((v) => ({ ...v })),
      scenario: { command: [...this.scenario.command], friction: this.scenario.friction },
    };
  }

  restore(s: SimSnapshot): void {
    const { data, model } = this;
    data.qpos.set(s.qpos);
    data.qvel.set(s.qvel);
    data.qacc_warmstart.set(s.warm);
    data.ctrl.set(s.ctrl);
    data.mocap_pos.set(s.mocapPos);
    data.mocap_quat.set(s.mocapQuat);
    data.time = s.time;
    this.lastAction.set(s.lastAction);
    let i = 0;
    for (const slots of this.free.values()) for (const sl of slots) model.body_gravcomp[sl.body] = s.gravcomp[i++]!;
    this.nextSlot = { ...s.nextSlot };
    this.pushes = s.pushes.map((p) => ({ ...p }));
    this.winds = s.winds.map((w) => ({ ...w }));
    this.vacuums = s.vacuums.map((v) => ({ ...v }));
    this.setScenario(s.scenario);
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
    feed(new Uint8Array(this.lastAction.slice().buffer));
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
    return this.pelvis;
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
