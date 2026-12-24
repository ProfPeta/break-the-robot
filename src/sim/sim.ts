/**
 * The simulation: MuJoCo (WASM) + the walking policy (ONNX Runtime Web, one thread).
 * No DOM, no rendering, no timers. The game, the replay, the tests and the trailer all use this.
 *
 * Observation (98) = base_ang_vel(3) | projected_gravity(3) | command(3) | phase(2)
 *                  | joint_pos - default(29) | joint_vel(29) | last_action(29)
 * ctrl = default + action_scale * action. Taken from unitree_rl_mjlab; see DECISIONS.md.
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

export interface SimAssets {
  mujoco: MainModule;
  ort: typeof Ort;
  /** Contents of public/model/g1_sim.xml. */
  modelXml: string;
  /** Contents of public/model/policy.onnx. */
  policy: Uint8Array;
}

/** An external push on a body, held for a number of control steps. */
export interface PushInput {
  kind: 'push';
  body: string;
  /** Force in newtons, world frame. */
  force: readonly [number, number, number];
  /** Duration in control steps (50 Hz). */
  ticks: number;
}
export type SimInput = PushInput;

export interface SimState {
  tick: number;
  qpos: Float64Array;
  qvel: Float64Array;
  /** Pelvis up-axis z component (1 = upright, cos 70 deg = fallen). */
  uprightness: number;
  fallen: boolean;
}

interface ActivePush {
  body: number;
  force: readonly [number, number, number];
  left: number;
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
  private pushes: ActivePush[] = [];
  private tickCount = 0;
  private seedValue = 0;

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
      this.actionScale[j] = (0.25 * m.actuator_forcerange[2 * act + 1]!) / m.actuator_gainprm[10 * act]!;
    });
    this.pelvis = m.body('robot/pelvis').id;
    this.gyroAdr = m.sensor_adr[m.sensor('robot/imu_ang_vel').id]!;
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

  /** Back to the standing keyframe, with seeded noise on the initial joint angles. */
  reset(seed: number, opts: { jointNoise?: number } = {}): void {
    const { mj, model, data } = this;
    this.seedValue = seed >>> 0;
    mj.mj_resetDataKeyframe(model, data, 0);
    const rng = new Rng(this.seedValue);
    const qpos = data.qpos;
    const noise = opts.jointNoise ?? config.sim.resetJointNoise;
    for (let j = 0; j < N; j++) qpos[this.qadr[j]!] += rng.range(-noise, noise);
    const ctrl = data.ctrl;
    for (let j = 0; j < N; j++) ctrl[this.act[j]!] = DEFAULT_POS[j]!;
    mj.mj_forward(model, data);
    this.lastAction.fill(0);
    this.pushes = [];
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

  applyInput(input: SimInput): void {
    if (input.kind === 'push') {
      this.pushes.push({ body: this.model.body(input.body).id, force: input.force, left: input.ticks });
    }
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
    const cmd = config.sim.command;
    for (let i = 0; i < 3; i++) obs[o++] = cmd[i]!;
    const standing = Math.hypot(cmd[0], cmd[1], cmd[2]) < 0.1;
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
    const input = new this.ort.Tensor('float32', this.observe().slice(), [1, 98]);
    const out = await this.session.run({ obs: input });
    const action = out['actions']!.data as Float32Array;
    const ctrl = this.data.ctrl;
    for (let j = 0; j < N; j++) ctrl[this.act[j]!] = DEFAULT_POS[j]! + this.actionScale[j]! * action[j]!;
    this.lastAction.set(action);
    this.physics();
    this.tickCount++;
  }

  private physics(): void {
    const { mj, model, data } = this;
    const live = this.pushes.filter((p) => p.left > 0);
    for (let s = 0; s < config.sim.decimation; s++) {
      const f = data.xfrc_applied;
      f.fill(0);
      for (const p of live) {
        const b = p.body * 6;
        f[b] += p.force[0];
        f[b + 1] += p.force[1];
        f[b + 2] += p.force[2];
      }
      mj.mj_step(model, data);
    }
    data.xfrc_applied.fill(0);
    // mjlab runs one forward after the last physics step, so sensors and poses are fresh when
    // the next observation is read (after mj_step they are one physics step old).
    mj.mj_forward(model, data);
    for (const p of live) p.left--;
    this.pushes = live.filter((p) => p.left > 0);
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

  /** FNV-1a over the exact bits of qpos, qvel and the previous action, plus the tick. */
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
    feed(new Uint8Array(this.lastAction.slice().buffer));
    feed(new Uint8Array(new Uint32Array([this.tickCount]).buffer));
    return h.toString(16).padStart(8, '0');
  }

  /** Static description of every geom, for the renderer. Types follow mjtGeom (0 plane, 2 sphere, 3 capsule, 6 box). */
  geoms(): { body: number; type: number; size: [number, number, number]; pos: [number, number, number]; quat: [number, number, number, number] }[] {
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
