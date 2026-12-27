/**
 * Gestures for every item, through Pointer Events (mouse, pen and touch), and the aim overlay.
 * The gesture comes from ITEM_GESTURE; the numbers come from the pure builders in items.ts.
 * This class only turns pointer positions into an intervention and draws what that intervention will do; the game
 * decides whether the intervention is allowed.
 *
 * What you see is what happens. The preview is drawn from the very intervention that a release would make, and the
 * direction is found at the point the effect acts on (the pushed body, the robot for wind, the target of a throw), so
 * the arrow on screen is the effect on screen. The geometry is in aimMath.ts and is unit tested.
 */
import { config } from '../config';
import { pressureColor, scaleOf } from '../render/pressure';
import type { Viewer } from '../render/viewer';
import type { Sim } from '../sim/sim';
import { strength01, pickBone, screenDirAt, worldDirAt, type Bone, type Projector, type Pt, type V3 } from './aimMath';
import { ITEM_GESTURE, bowlOf, placeOf, pushOf, swingOf, throwOf, throwPath, throwTime, vacuumOf, windOf, type ItemId, type PlacedId, type ThrownId } from './items';
import { ROBOT_PREFIX } from '../sim/world';
import { keyboardIntervention } from './keyboard';
import type { NewIntervention } from './round';

const SVG = 'http://www.w3.org/2000/svg';
/** Height a throw aimed at the open floor arrives at, metres. */
const FLOOR_AIM_HEIGHT = 0.15;
/** How far above the torso origin the top of the head is, metres (the torso link's origin sits at the waist). */
const HEAD_ABOVE_TORSO = 0.45;
/** A press within this many metres of the robot's outline (and at least MIN_SNAP_PX) snaps a throw to the robot. */
const SNAP_M = 0.5;
const MIN_SNAP_PX = 44;
/** How long the "too short" note stays after the release, ms. */
const NOTE_MS = 1500;
/** The robot may lead a throw by at most this speed, m/s (a stumble must not send it far off). */
const MAX_LEAD_SPEED = 1.2;

export interface AimOptions {
  /** The item the player has selected right now. */
  item: () => ItemId;
  /** False while the round does not take input (result showing, all interventions used). */
  canAct: () => boolean;
  /** Called with a finished intervention. */
  onIntervention: (i: NewIntervention) => void;
  /** What an item costs in this round, N·s, and the most a push may still have (Shift); the config's numbers without it. */
  price?: (item: Exclude<ItemId, 'push'>) => number;
  left?: () => number;
}

interface Press {
  x: number;
  y: number;
  id: number;
  item: ItemId;
  gesture: (typeof ITEM_GESTURE)[ItemId];
  /** Body picked for a push. */
  body: string;
  /** Where a throw is aimed or a vacuum starts: a point on the robot (it follows the body) or on the floor (fixed). */
  target: { follow: string | null; offset: V3; floor: V3 } | null;
}

/** Everything the overlay shows at one moment. */
interface Frame {
  /** Line: tail on screen, vector (already capped), strength 0..1, and the impulse it will deliver on the pressure scale. */
  arrow?: { a: Pt; v: Pt; k: number; p: number; dim: boolean };
  /** Ring under a throw's arrival point, or a vacuum's start. */
  ring?: Pt;
  /** Marker for banana and ice. */
  marker?: Pt;
  /** The flight of a throw, in screen points. */
  path?: Pt[];
  label?: string;
  note?: string;
  noteAt?: Pt;
  /** What a release would do now (null: nothing, and `note` says why). */
  iv: NewIntervention | null;
}

/**
 * pushOf rounds the direction and the force separately, so a full-strength push can come out a
 * fraction of a percent above config.push.maxForce. Scale it back so the cap holds exactly.
 */
function capForce(i: NewIntervention): NewIntervention {
  if (i.kind !== 'push') return i;
  const n = Math.sqrt(i.force[0] ** 2 + i.force[1] ** 2 + i.force[2] ** 2);
  if (n <= config.push.maxForce) return i;
  const k = config.push.maxForce / n;
  const down = (v: number) => Math.trunc(v * k * 1000) / 1000; // truncate towards zero so the cap cannot be exceeded again
  return { ...i, force: [down(i.force[0]), down(i.force[1]), down(i.force[2])] };
}

const el = <K extends keyof SVGElementTagNameMap>(tag: K, cls: string): SVGElementTagNameMap[K] => {
  const e = document.createElementNS(SVG, tag);
  e.setAttribute('class', cls);
  return e;
};
const len = (v: Pt) => Math.sqrt(v.x * v.x + v.y * v.y);
const { black: BLACK, white: WHITE } = config.colors;
const TEXT_STYLE = `font-weight:500;font-size:20px;letter-spacing:-0.02em;font-variant-numeric:tabular-nums;font-family:inherit;fill:${WHITE};stroke:${BLACK};stroke-width:5px;paint-order:stroke;stroke-linejoin:round;text-anchor:middle;pointer-events:none`;

export class Aim {
  private readonly svg: SVGSVGElement;
  private readonly arrow = el('g', 'aim-arrow');
  private readonly lineBack = el('line', 'aim-back');
  private readonly line = el('line', 'aim-line');
  /** The force it will deliver: the pressure scale from almost nothing up to that force. */
  private readonly hue = el('line', 'aim-hue');
  private readonly ramp = el('linearGradient', 'aim-ramp');
  private readonly head = el('path', 'aim-head');
  private readonly mark = el('g', 'aim-mark');
  private readonly ring = el('g', 'aim-ring');
  private readonly pathBack = el('path', 'aim-path-back');
  private readonly pathLine = el('path', 'aim-path');
  private readonly label = el('text', 'aim-label');
  private readonly note = el('text', 'aim-note');
  private readonly ids = new Map<string, number>();
  private readonly proj: Projector;
  private press: Press | null = null;
  private pointer: Pt = { x: 0, y: 0 };
  private kb: { item: ItemId; angle: number; level: number } | null = null;
  private noteUntil = 0;
  private noteFrame: Frame | null = null;
  private raf = 0;
  enabled = true;

  constructor(
    host: HTMLElement,
    private readonly viewer: Viewer,
    private readonly sim: Sim,
    private readonly opts: AimOptions,
  ) {
    for (const n of [
      'pelvis', 'torso_link', 'left_knee_link', 'right_knee_link', 'left_ankle_roll_link', 'right_ankle_roll_link',
      'left_hip_roll_link', 'right_hip_roll_link', 'left_shoulder_pitch_link', 'right_shoulder_pitch_link',
      'left_elbow_link', 'right_elbow_link', 'left_wrist_yaw_link', 'right_wrist_yaw_link',
    ]) {
      for (const prefix of sim.physics === 1 ? ROBOT_PREFIX.slice(0, 1) : ROBOT_PREFIX) this.ids.set(prefix + n, sim.model.body(prefix + n).id);
    }
    this.proj = {
      worldToScreen: (x, y, z) => viewer.worldScreen(x, y, z),
      screenToPlane: (px, py, z) => {
        const g = viewer.screenToGround(px, py, z);
        return g ? { x: g.x, y: g.y } : null;
      },
    };
    this.svg = document.createElementNS(SVG, 'svg');
    this.svg.setAttribute('class', 'aim');
    this.svg.setAttribute('aria-hidden', 'true');
    // a marker for tap-floor items: a ring with a cross-hair
    this.mark.append(...this.makeRing(true));
    // the target of a throw (or the start of the vacuum): a ring without the cross-hair arms sticking out
    this.ring.append(...this.makeRing(false));
    // the flight of a throw: small dots
    for (const [p, w, c] of [[this.pathBack, 6, BLACK], [this.pathLine, 2.5, WHITE]] as const) {
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', c);
      p.setAttribute('stroke-width', String(w));
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('stroke-dasharray', '0.1 11');
    }
    this.label.setAttribute('style', TEXT_STYLE);
    this.note.setAttribute('style', TEXT_STYLE.replace('font-size:20px', 'font-size:17px'));
    // a thin white line, dark at its edges so it reads on the metal, colored inside by the force
    this.ramp.setAttribute('id', 'aim-ramp');
    this.ramp.setAttribute('gradientUnits', 'userSpaceOnUse');
    for (let i = 0; i <= 8; i++) this.ramp.append(document.createElementNS(SVG, 'stop'));
    const defs = document.createElementNS(SVG, 'defs');
    defs.append(this.ramp);
    this.head.setAttribute('fill', 'none');
    for (const [e, w, c] of [[this.lineBack, 11, BLACK], [this.hue, 8, 'url(#aim-ramp)'], [this.line, 2, WHITE], [this.head, 2, WHITE]] as const) {
      e.setAttribute('stroke', c);
      e.setAttribute('stroke-width', String(w));
      e.setAttribute('stroke-linecap', e === this.head ? 'round' : 'butt');
    }
    this.arrow.append(defs, this.lineBack, this.hue, this.line, this.head);
    this.svg.append(this.pathBack, this.pathLine, this.ring, this.mark, this.arrow, this.label, this.note);
    host.appendChild(this.svg);
    this.hide();

    const canvas = viewer.renderer.domElement;
    canvas.style.touchAction = 'none';
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    addEventListener('pointermove', (e) => this.move(e));
    addEventListener('pointerup', (e) => this.up(e));
    addEventListener('pointercancel', (e) => this.onCancel(e));
    // no long-press menu, no pinch zoom (iOS Safari reports a pinch as gesture events), no page scroll under the finger
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    for (const t of ['gesturestart', 'gesturechange', 'gestureend']) canvas.addEventListener(t, (e) => e.preventDefault());
    // Escape drops the gesture. Capture phase on the window: nothing else on the page can swallow it first.
    addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.hide();
    }, true);
    // a gesture that loses its pointer (the window or tab loses focus, a call comes in) must not stay half-made
    addEventListener('blur', () => this.hide());
    document.addEventListener('visibilitychange', () => document.hidden && this.hide());
  }

  private makeRing(cross: boolean): SVGElement[] {
    const back = el('circle', 'mark-back');
    const ring = el('circle', 'mark-ring');
    for (const [c, w, col] of [[back, 5, BLACK], [ring, 1.5, WHITE]] as const) {
      c.setAttribute('r', '18');
      c.setAttribute('fill', 'none');
      c.setAttribute('stroke', col);
      c.setAttribute('stroke-width', String(w));
    }
    const out: SVGElement[] = [back];
    if (cross) {
      const x = el('path', 'mark-cross');
      x.setAttribute('d', 'M -26 0 H -10 M 10 0 H 26 M 0 -26 V -10 M 0 10 V 26');
      x.setAttribute('stroke', WHITE);
      x.setAttribute('stroke-width', '1.5');
      out.push(x);
    }
    out.push(ring);
    return out;
  }

  /** True while a drag is in progress. */
  get active(): boolean {
    return this.press !== null;
  }

  /** Abort a gesture in progress, and drop any preview (new round, result shown). */
  cancel(): void {
    this.kb = null;
    this.noteUntil = 0;
    this.hide();
  }

  /** Keyboard play: show what Enter would do with the current item, direction and level. It follows the robot. */
  showKeyboard(item: ItemId, angle: number, level: number): void {
    this.kb = { item, angle, level };
    this.schedule();
  }

  /** Remove the keyboard preview (the intervention was applied). */
  clearKeyboard(): void {
    this.kb = null;
    if (!this.press) this.hide();
  }

  // ---- the robot in the world and on screen ---------------------------------------------------

  /** `name` with the robot's prefix, or without it for the first robot that still stands. */
  private pos(name: string): V3 | null {
    const id = this.ids.get(name.includes('/') ? name : this.first() + name);
    if (id === undefined) return null;
    const x = this.sim.data.xpos;
    return [x[3 * id]!, x[3 * id + 1]!, x[3 * id + 2]!];
  }

  /** Prefix of the robot the keyboard and the wind act on: the first one that has not fallen. */
  private first(): string {
    for (let i = 0; i < this.sim.robotCount; i++) if (!this.sim.robot(i).fallen) return this.sim.robot(i).prefix;
    return this.sim.robot(0).prefix;
  }

  private costOf(item: Exclude<ItemId, 'push'>): number {
    return this.opts.price?.(item) ?? config.items[item].cost;
  }
  /** The value at the end of the line: what this intervention will cost. */
  private costLabel(item: ItemId): string {
    return `${Number(this.costOf(item as Exclude<ItemId, 'push'>).toFixed(1))} N·s`;
  }

  /** Top of the head, from where the torso link points up (so it follows a robot that has started to fall). */
  private headTop(prefix: string): V3 | null {
    const t = this.pos(`${prefix}torso_link`);
    const id = this.ids.get(`${prefix}torso_link`);
    if (!t || id === undefined) return null;
    const m = this.sim.data.xmat;
    return [t[0] + m[9 * id + 2]! * HEAD_ABOVE_TORSO, t[1] + m[9 * id + 5]! * HEAD_ABOVE_TORSO, t[2] + m[9 * id + 8]! * HEAD_ABOVE_TORSO];
  }

  /** Walking velocity of the robot, m/s (the pelvis's free joint). Used to lead a throw. */
  private velocity(body: string): [number, number] {
    let at = 0;
    for (let i = 0; i < this.sim.robotCount; i++) if (body.startsWith(this.sim.robot(i).prefix)) at = this.sim.robot(i).velocity;
    const q = this.sim.data.qvel;
    const vx = q[at]!;
    const vy = q[at + 1]!;
    const n = len({ x: vx, y: vy });
    const k = n > MAX_LEAD_SPEED ? MAX_LEAD_SPEED / n : 1;
    return [vx * k, vy * k];
  }

  /** The outline of every robot as screen segments, each with the body a press on it hits. */
  private bones(): Bone[] {
    return Array.from({ length: this.sim.robotCount }, (_, i) => this.bonesOf(this.sim.robot(i).prefix)).flat();
  }

  private bonesOf(prefix: string): Bone[] {
    const P = (n: string) => this.pos(prefix + n);
    const head = this.headTop(prefix);
    const defs: [V3 | null, V3 | null, string, string][] = [
      [P('pelvis'), P('torso_link'), 'pelvis', 'torso_link'],
      [P('torso_link'), head, 'torso_link', 'torso_link'],
      [P('left_shoulder_pitch_link'), P('right_shoulder_pitch_link'), 'torso_link', 'torso_link'],
    ];
    for (const s of ['left', 'right']) {
      // an arm is the torso's: nobody wants to push just a forearm
      defs.push([P(`${s}_shoulder_pitch_link`), P(`${s}_elbow_link`), 'torso_link', 'torso_link']);
      defs.push([P(`${s}_elbow_link`), P(`${s}_wrist_yaw_link`), 'torso_link', 'torso_link']);
      defs.push([P(`${s}_hip_roll_link`), P(`${s}_knee_link`), 'pelvis', `${s}_knee_link`]);
      defs.push([P(`${s}_knee_link`), P(`${s}_ankle_roll_link`), `${s}_knee_link`, `${s}_ankle_roll_link`]);
    }
    const out: Bone[] = [];
    for (const [wa, wb, ba, bb] of defs) {
      if (!wa || !wb) continue;
      out.push({ a: this.screenOf(wa), b: this.screenOf(wb), bodyA: prefix + ba, bodyB: prefix + bb, wa, wb });
    }
    return out;
  }

  private screenOf(w: V3): Pt {
    return this.viewer.worldScreen(w[0], w[1], w[2]);
  }

  /** Pixels per metre of the robot on screen, upright. */
  private pxPerMetre(): number {
    const t = this.pos('torso_link') ?? [0, 0, 0.8];
    const a = this.screenOf(t);
    const b = this.screenOf([t[0], t[1], t[2] + 1]);
    return Math.max(40, len({ x: b.x - a.x, y: b.y - a.y }));
  }

  // ---- pointer handling -----------------------------------------------------------------------

  private down(e: PointerEvent): void {
    if (!this.enabled || !this.opts.canAct()) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (this.press) {
      // A second finger never takes over a gesture. But a press that is still here when the same pointer (or the mouse)
      // presses again lost its release (an up that never came): drop it rather than block every later gesture.
      if (e.pointerType !== 'mouse' && e.pointerId !== this.press.id) return;
      this.hide();
    }
    const item = this.opts.item();
    const gesture = ITEM_GESTURE[item];
    const at = { x: e.clientX, y: e.clientY };
    const press: Press = { ...at, id: e.pointerId, item, gesture, body: '', target: null };
    if (gesture === 'drag-body') {
      press.body = pickBone(this.bones(), at)?.body ?? 'robot/torso_link';
    } else if (gesture === 'drag-aim') {
      const hit = pickBone(this.bones(), at);
      const snap = Math.max(MIN_SNAP_PX, SNAP_M * this.pxPerMetre());
      const floor = this.floorPoint(at, FLOOR_AIM_HEIGHT);
      if (hit && hit.at && hit.d <= snap) {
        // a point on the robot, kept relative to the body so it follows the walk
        const base = this.pos(hit.body);
        const b = base ?? hit.at;
        press.target = { follow: hit.body, offset: [hit.at[0] - b[0], hit.at[1] - b[1], Math.max(0.1, hit.at[2]) - b[2]], floor: floor ?? hit.at };
      } else if (floor) press.target = { follow: null, offset: [0, 0, 0], floor };
    } else if (gesture === 'drag-floor') {
      const f = this.floorPoint(at, 0);
      if (f) press.target = { follow: null, offset: [0, 0, 0], floor: f };
    }
    this.press = press;
    this.kb = null; // the pointer takes over from the keyboard preview
    this.pointer = at;
    this.noteUntil = 0;
    try {
      (e.target as Element).setPointerCapture(e.pointerId); // moves and the release keep coming even outside the canvas
    } catch {
      /* a synthetic event has no active pointer */
    }
    this.schedule();
  }

  private floorPoint(p: Pt, z: number): V3 | null {
    const g = this.proj.screenToPlane(p.x, p.y, z);
    return g ? [g.x, g.y, z] : null;
  }

  private move(e: PointerEvent): void {
    const p = this.press;
    if (!p || e.pointerId !== p.id) return;
    // a mouse button released outside the window sends no pointerup: do not keep dragging
    if (e.pointerType === 'mouse' && e.buttons === 0) {
      this.hide();
      return;
    }
    this.pointer = { x: e.clientX, y: e.clientY };
    this.render();
  }

  private onCancel(e: PointerEvent): void {
    if (this.press && e.pointerId === this.press.id) this.hide();
  }

  private up(e: PointerEvent): void {
    const p = this.press;
    if (!p || e.pointerId !== p.id) return;
    const at = { x: e.clientX, y: e.clientY };
    this.pointer = at;
    this.press = null;
    if (!this.opts.canAct()) {
      this.hide();
      return;
    }
    const outside = at.x < 0 || at.y < 0 || at.x > innerWidth || at.y > innerHeight;
    const frame = this.frameOf(p, at);
    if (frame.iv && !(outside && p.gesture === 'tap-floor')) {
      this.hide();
      this.opts.onIntervention(frame.iv);
      return;
    }
    // nothing was made: say why instead of doing nothing
    const tooShort = Math.sqrt((at.x - p.x) ** 2 + (at.y - p.y) ** 2) < config.push.minDragPx && p.gesture !== 'tap-floor';
    const note = outside && frame.iv ? 'Cancelled' : tooShort ? 'Too short. Drag farther' : (frame.note ?? 'Try again');
    this.showNote({ ...frame, iv: null, note, noteAt: frame.noteAt ?? at });
  }

  private hide(): void {
    this.press = null;
    this.noteFrame = null;
    this.noteUntil = 0;
    if (this.kb) this.schedule();
    else this.svg.style.display = 'none';
  }

  // ---- what a drag means -----------------------------------------------------------------------

  /** Drag length on screen that counts as full strength, in CSS pixels. */
  private get fullPx(): number {
    return Math.min(innerWidth, innerHeight) * config.push.fullDragFraction;
  }

  /** 0..1 for a drag of this many pixels (0 up to the minimum, then a straight line to 1 at full length). */
  strength(px: number): number {
    return strength01(px, this.fullPx, config.push.minDragPx);
  }

  /** The point a drag acts on, in the world, as the robot is now. Null if there is none. */
  private anchor(p: Press): V3 | null {
    switch (p.gesture) {
      case 'drag-body':
        return this.pos(p.body);
      case 'drag-direction':
        return this.pos('torso_link');
      case 'drag-floor':
        return p.target?.floor ?? null;
      case 'drag-aim': {
        const t = p.target;
        if (!t) return null;
        if (!t.follow) return t.floor;
        const b = this.pos(t.follow);
        return b ? [b[0] + t.offset[0], b[1] + t.offset[1], b[2] + t.offset[2]] : null;
      }
      default:
        return null;
    }
  }

  /** The overlay and the intervention for a pointer at `at`. */
  private frameOf(p: Press, at: Pt): Frame {
    if (p.gesture === 'tap-floor') {
      const g = this.viewer.screenToGround(at.x, at.y, 0);
      if (!g) return { iv: null, marker: at, note: 'Tap the floor', noteAt: at };
      return { iv: placeOf(p.item as PlacedId, g.x, g.y, 0), marker: at, label: this.costLabel(p.item) };
    }
    const v: Pt = { x: at.x - p.x, y: at.y - p.y };
    const px = len(v);
    const full = this.fullPx;
    const k = this.strength(px);
    const short = px < config.push.minDragPx;
    const A = this.anchor(p);
    if (!A) return { iv: null, note: 'Press on the floor', noteAt: at };
    // a throw leads a walking robot, so it lands where the robot will be
    const lead = p.gesture === 'drag-aim' && p.target?.follow ? this.velocity(p.target.follow) : ([0, 0] as [number, number]);
    const T = p.gesture === 'drag-aim' ? throwTime(p.item as ThrownId) : 0;
    const A2: V3 = [A[0] + lead[0] * T, A[1] + lead[1] * T, A[2]];
    const tail = this.screenOf(p.gesture === 'drag-aim' ? A2 : A);
    const capped = px > full ? { x: (v.x / px) * full, y: (v.y / px) * full } : v;
    const arrow = { a: tail, v: capped, k, p: scaleOf(p.item === 'push' ? this.pushImpulse(k) : this.costOf(p.item)), dim: short };
    const base: Frame = { iv: null, arrow, ring: p.gesture === 'drag-floor' || p.gesture === 'drag-aim' ? tail : undefined };
    if (p.gesture === 'drag-body') base.label = short ? undefined : `${this.pushImpulse(k).toFixed(1)} N·s${k >= 1 ? ' max' : ''}`;
    else base.label = short ? undefined : this.costLabel(p.item);
    if (short) return { ...base, note: 'Drag farther', noteAt: { x: tail.x, y: tail.y - 34 } };
    const dir = worldDirAt(this.proj, p.gesture === 'drag-aim' ? A2 : A, v);
    if (!dir) return { ...base, note: 'Drag somewhere else', noteAt: { x: tail.x, y: tail.y - 34 } };
    switch (p.gesture) {
      case 'drag-body':
        base.iv = capForce(pushOf(p.body, dir, k));
        break;
      case 'drag-direction':
        base.iv = windOf(dir);
        break;
      case 'drag-floor':
        base.iv = (p.item === 'bowl' ? bowlOf : p.item === 'swing' ? swingOf : vacuumOf)(A[0], A[1], dir);
        break;
      case 'drag-aim': {
        base.iv = throwOf(p.item as ThrownId, A, dir, lead);
        base.path = throwPath(base.iv).map((w) => this.screenOf(w));
        break;
      }
    }
    return base;
  }

  private pushImpulse(k: number): number {
    return (k * config.push.maxForce * config.push.ticks) / config.sim.policyHz;
  }

  /** The preview of a keyboard intervention, drawn at the robot. */
  private keyboardFrame(): Frame | null {
    const kb = this.kb;
    const torso = this.pos('torso_link');
    if (!kb || !torso) return null;
    const iv = keyboardIntervention(kb.item, kb.angle, kb.level, torso);
    const full = this.fullPx;
    const arrowAt = (w: V3, dir: readonly [number, number], k: number): Frame['arrow'] => {
      const s = screenDirAt(this.proj, w, dir);
      return s ? { a: this.screenOf(w), v: { x: s.x * full * Math.max(0.25, k), y: s.y * full * Math.max(0.25, k) }, k, p: scaleOf(iv.kind === 'push' ? this.pushImpulse(k) : this.costOf(kb.item as Exclude<ItemId, 'push'>)), dim: false } : undefined;
    };
    switch (iv.kind) {
      case 'push': {
        const w = this.pos('torso_link')!;
        const F = Math.sqrt(iv.force[0] ** 2 + iv.force[1] ** 2);
        return { iv, arrow: arrowAt(w, [iv.force[0] / F, iv.force[1] / F], kb.level), label: `${this.pushImpulse(kb.level).toFixed(1)} N·s${kb.level >= 1 ? ' max' : ''}` };
      }
      case 'wind':
        return { iv, arrow: arrowAt(torso, iv.dir, 0.7), label: this.costLabel('wind') };
      case 'place':
        return { iv, marker: this.screenOf([iv.x, iv.y, 0]), label: this.costLabel(iv.item) };
      case 'vacuum':
      case 'bowl':
      case 'swing': {
        const w: V3 = [iv.x, iv.y, 0];
        return { iv, ring: this.screenOf(w), arrow: arrowAt(w, iv.heading, 0.7), label: this.costLabel(iv.kind) };
      }
      case 'throw': {
        const path = throwPath(iv).map((w) => this.screenOf(w));
        const end = throwPath(iv).at(-1)!;
        const h = Math.sqrt(iv.vel[0] ** 2 + iv.vel[1] ** 2);
        return { iv, path, ring: this.screenOf(end), arrow: arrowAt(end, [iv.vel[0] / h, iv.vel[1] / h], 0.5), label: this.costLabel(iv.item) };
      }
    }
  }

  // ---- drawing ---------------------------------------------------------------------------------

  /** Redraw every animation frame while there is something on screen: the arrow stays on the robot as it walks. */
  private schedule(): void {
    this.render();
    if (this.raf) return;
    const tick = () => {
      this.raf = 0;
      const live = this.press || this.kb || (this.noteFrame && performance.now() < this.noteUntil);
      if (!live) {
        this.noteFrame = null;
        this.svg.style.display = 'none';
        return;
      }
      this.render();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private showNote(frame: Frame): void {
    this.noteFrame = frame;
    this.noteUntil = performance.now() + NOTE_MS;
    this.schedule();
    // the animation loop does not run in a hidden tab: make sure the note goes away anyway
    setTimeout(() => {
      if (!this.press && this.noteFrame === frame && performance.now() >= this.noteUntil) this.hide();
    }, NOTE_MS + 60);
  }

  private render(): void {
    let frame: Frame | null = null;
    if (this.press) frame = this.frameOf(this.press, this.pointer);
    else if (this.noteFrame && performance.now() < this.noteUntil) frame = this.noteFrame;
    else if (this.kb) frame = this.keyboardFrame();
    if (!frame) {
      this.svg.style.display = 'none';
      return;
    }
    this.draw(frame);
  }

  private draw(f: Frame): void {
    this.svg.style.display = 'block';
    const show = (e: SVGElement, on: boolean) => (e.style.display = on ? '' : 'none');
    // banana and ice: the marker sits under the pointer
    show(this.mark, !!f.marker);
    if (f.marker) this.mark.setAttribute('transform', `translate(${f.marker.x} ${f.marker.y})`);
    show(this.ring, !!f.ring);
    if (f.ring) this.ring.setAttribute('transform', `translate(${f.ring.x} ${f.ring.y})`);
    const dots = f.path && f.path.length > 1 ? 'M ' + f.path.map((q) => `${q.x.toFixed(1)} ${q.y.toFixed(1)}`).join(' L ') : '';
    for (const p of [this.pathBack, this.pathLine]) {
      show(p, dots !== '');
      p.setAttribute('d', dots);
    }
    show(this.arrow, !!f.arrow);
    if (f.arrow) this.drawArrow(f.arrow);
    const labelAt: Pt | null = f.arrow ? { x: f.arrow.a.x + f.arrow.v.x, y: f.arrow.a.y + f.arrow.v.y } : (f.marker ?? f.ring ?? null);
    show(this.label, !!f.label && !!labelAt);
    if (f.label && labelAt) {
      this.label.textContent = f.label;
      // above the end of the line, or below it when the line points down: never on the line itself
      const down = !!f.arrow && f.arrow.v.y > Math.abs(f.arrow.v.x) * 0.5;
      this.place(this.label, { x: labelAt.x, y: labelAt.y + (down ? 34 : f.arrow ? -16 : -32) });
    }
    show(this.note, !!f.note);
    if (f.note) {
      this.note.textContent = f.note;
      const at = f.noteAt ?? labelAt ?? { x: innerWidth / 2, y: innerHeight / 2 };
      this.place(this.note, at);
    }
  }

  /** Put a text at a point, kept inside the screen. */
  private place(t: SVGTextElement, at: Pt): void {
    const x = Math.max(70, Math.min(innerWidth - 70, at.x));
    const y = Math.max(24, Math.min(innerHeight - 24, at.y));
    t.setAttribute('x', String(x));
    t.setAttribute('y', String(y));
  }

  private drawArrow(a: NonNullable<Frame['arrow']>): void {
    const l = len(a.v);
    const ux = l > 0 ? a.v.x / l : 1;
    const uy = l > 0 ? a.v.y / l : 0;
    const ex = a.a.x + a.v.x;
    const ey = a.a.y + a.v.y;
    for (const e of [this.lineBack, this.hue, this.line]) {
      e.setAttribute('x1', String(a.a.x));
      e.setAttribute('y1', String(a.a.y));
      e.setAttribute('x2', String(ex));
      e.setAttribute('y2', String(ey));
    }
    this.ramp.setAttribute('x1', String(a.a.x));
    this.ramp.setAttribute('y1', String(a.a.y));
    this.ramp.setAttribute('x2', String(ex));
    this.ramp.setAttribute('y2', String(ey));
    const stops = this.ramp.children;
    for (let i = 0; i < stops.length; i++) {
      const t = i / (stops.length - 1);
      stops[i]!.setAttribute('offset', String(t));
      stops[i]!.setAttribute('stop-color', pressureColor(a.p * t));
    }
    const h = Math.min(12, l);
    const q = (s: number) => `${ex - ux * h - uy * h * 0.6 * s} ${ey - uy * h + ux * h * 0.6 * s}`;
    this.head.setAttribute('d', `M ${q(1)} L ${ex} ${ey} L ${q(-1)}`);
    this.arrow.style.opacity = a.dim ? '0.4' : '1';
  }
}
