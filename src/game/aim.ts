/**
 * Gestures for every item, through Pointer Events (mouse, pen and touch).
 * The gesture comes from ITEM_GESTURE; the numbers come from the pure builders in items.ts.
 * This class only turns pointer positions into an intervention and draws the aim overlay; the game
 * decides whether the intervention is allowed.
 */
import { config } from '../config';
import type { Viewer } from '../render/viewer';
import type { Sim } from '../sim/sim';
import { ITEM_GESTURE, placeOf, pushOf, throwOf, vacuumOf, windOf, type ItemId } from './items';
import type { NewIntervention } from './round';

/** Bodies the player can hit with a push, picked by whichever is nearest the pointer on screen. */
const TARGETS = ['torso_link', 'pelvis', 'left_knee_link', 'right_knee_link', 'left_ankle_roll_link', 'right_ankle_roll_link'];
const PICK_RADIUS_PX = 90;
/** Height of the plane a thrown item is aimed at, metres: roughly the robot's torso. */
const AIM_HEIGHT = 1.0;
const SVG = 'http://www.w3.org/2000/svg';

export interface AimOptions {
  /** The item the player has selected right now. */
  item: () => ItemId;
  /** False while the round does not take input (result showing, all interventions used). */
  canAct: () => boolean;
  /** Called with a finished intervention. */
  onIntervention: (i: NewIntervention) => void;
}

interface Press {
  x: number;
  y: number;
  id: number;
  item: ItemId;
  gesture: (typeof ITEM_GESTURE)[ItemId];
  /** Body picked for a push. */
  body: string;
}

/**
 * pushOf rounds the direction and the force separately, so a full-strength push can come out a
 * fraction of a percent above config.push.maxForce. Scale it back so the cap holds exactly.
 */
function capForce(i: NewIntervention): NewIntervention {
  if (i.kind !== 'push') return i;
  const n = Math.hypot(...i.force);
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

export class Aim {
  private readonly svg: SVGSVGElement;
  private readonly lineBack = el('line', 'aim-back');
  private readonly line = el('line', 'aim-line');
  private readonly headBack = el('polygon', 'aim-head-back');
  private readonly head = el('polygon', 'aim-head');
  private readonly dot = el('circle', 'aim-dot');
  private readonly mark = el('g', 'aim-mark');
  private readonly bodies: { name: string; index: number }[] = [];
  private press: Press | null = null;
  enabled = true;

  constructor(
    host: HTMLElement,
    private readonly viewer: Viewer,
    sim: Sim,
    private readonly opts: AimOptions,
  ) {
    for (const t of TARGETS) {
      try {
        this.bodies.push({ name: `robot/${t}`, index: sim.model.body(`robot/${t}`).id });
      } catch {
        /* body not in this model */
      }
    }
    this.svg = document.createElementNS(SVG, 'svg');
    this.svg.setAttribute('class', 'aim');
    this.svg.setAttribute('aria-hidden', 'true');
    this.dot.setAttribute('r', '7');
    // a marker for tap-floor items: a ring with a cross-hair, yellow with a black outline
    const ringBack = el('circle', 'mark-back');
    const ring = el('circle', 'mark-ring');
    for (const c of [ringBack, ring]) c.setAttribute('r', '18');
    const cross = el('path', 'mark-cross');
    cross.setAttribute('d', 'M -26 0 H 26 M 0 -26 V 26');
    this.mark.append(ringBack, cross, ring);
    this.svg.append(this.lineBack, this.line, this.headBack, this.head, this.dot, this.mark);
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
    addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.hide();
    });
    // a gesture that loses its pointer (the window or tab loses focus, a call comes in) must not stay half-made
    addEventListener('blur', () => this.hide());
    document.addEventListener('visibilitychange', () => document.hidden && this.hide());
  }

  /** True while a drag is in progress. */
  get active(): boolean {
    return this.press !== null;
  }

  /** Abort a gesture in progress (new round, result shown). */
  cancel(): void {
    this.hide();
  }

  private nearest(x: number, y: number): string {
    let best = 'robot/torso_link';
    let bestD = PICK_RADIUS_PX;
    for (const b of this.bodies) {
      const p = this.viewer.bodyScreen(b.index);
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bestD) {
        bestD = d;
        best = b.name;
      }
    }
    return best;
  }

  private down(e: PointerEvent): void {
    if (!this.enabled || this.press || !this.opts.canAct()) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const item = this.opts.item();
    const gesture = ITEM_GESTURE[item];
    this.press = {
      x: e.clientX,
      y: e.clientY,
      id: e.pointerId,
      item,
      gesture,
      body: gesture === 'drag-body' ? this.nearest(e.clientX, e.clientY) : '',
    };
    try {
      (e.target as Element).setPointerCapture(e.pointerId); // moves and the release keep coming even outside the canvas
    } catch {
      /* a synthetic event has no active pointer */
    }
    this.draw(e.clientX, e.clientY);
  }

  private move(e: PointerEvent): void {
    const p = this.press;
    if (!p || e.pointerId !== p.id) return;
    // a mouse button released outside the window sends no pointerup: do not keep dragging
    if (e.pointerType === 'mouse' && e.buttons === 0) {
      this.hide();
      return;
    }
    this.draw(e.clientX, e.clientY);
  }

  private onCancel(e: PointerEvent): void {
    if (this.press && e.pointerId === this.press.id) this.hide();
  }

  private hide(): void {
    this.press = null;
    this.svg.style.display = 'none';
  }

  /** Drag length on screen that counts as full strength, in CSS pixels. */
  private get fullPx(): number {
    return Math.min(innerWidth, innerHeight) * config.push.fullDragFraction;
  }

  /** 0..1 for a drag of this many pixels. */
  strength(px: number): number {
    return Math.min(1, px / this.fullPx);
  }

  private draw(x: number, y: number): void {
    const p = this.press!;
    this.svg.style.display = 'block';
    const isTap = p.gesture === 'tap-floor';
    this.mark.style.display = isTap ? 'block' : 'none';
    for (const e of [this.lineBack, this.line, this.headBack, this.head, this.dot]) e.style.display = isTap ? 'none' : '';
    if (isTap) {
      this.mark.setAttribute('transform', `translate(${x} ${y})`);
      return;
    }
    const full = this.fullPx;
    const len = Math.hypot(x - p.x, y - p.y);
    // the arrow is capped at full length so the player can see when a push is maxed
    const k = len > 0 ? Math.min(len, full) / len : 0;
    const ex = p.x + (x - p.x) * k;
    const ey = p.y + (y - p.y) * k;
    const ux = len > 0 ? (x - p.x) / len : 1;
    const uy = len > 0 ? (y - p.y) / len : 0;
    // the shaft stops inside the head, so the black outline does not poke out of the tip
    const headLen = Math.min(26, Math.min(len, full));
    const bx = ex - ux * headLen * 0.6;
    const by = ey - uy * headLen * 0.6;
    for (const l of [this.lineBack, this.line]) {
      l.setAttribute('x1', String(p.x));
      l.setAttribute('y1', String(p.y));
      l.setAttribute('x2', String(bx));
      l.setAttribute('y2', String(by));
    }
    const hw = headLen * 0.55;
    const pts = `${ex},${ey} ${ex - ux * headLen - uy * hw},${ey - uy * headLen + ux * hw} ${ex - ux * headLen + uy * hw},${ey - uy * headLen - ux * hw}`;
    this.head.setAttribute('points', pts);
    this.headBack.setAttribute('points', pts);
    this.dot.setAttribute('cx', String(p.x));
    this.dot.setAttribute('cy', String(p.y));
    this.svg.classList.toggle('weak', len < config.push.minDragPx);
    this.svg.style.setProperty('--k', String(this.strength(len)));
  }

  private up(e: PointerEvent): void {
    const p = this.press;
    if (!p || e.pointerId !== p.id) return;
    this.hide();
    if (!this.opts.canAct()) return;
    const made = this.build(p, e.clientX, e.clientY);
    if (made) this.opts.onIntervention(made);
  }

  /** Direction on the floor of a screen drag, seen on the horizontal plane z. Null if too short or off the floor. */
  private floorDir(p: Press, x: number, y: number, z: number): [number, number] | null {
    if (Math.hypot(x - p.x, y - p.y) < config.push.minDragPx) return null;
    const a = this.viewer.screenToGround(p.x, p.y, z);
    const b = this.viewer.screenToGround(x, y, z);
    if (!a || !b) return null;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    return Math.hypot(dx, dy) < 1e-6 ? null : [dx, dy];
  }

  private build(p: Press, x: number, y: number): NewIntervention | null {
    switch (p.gesture) {
      case 'drag-body': {
        // The drag is mapped onto the floor, so "drag toward the camera" pushes toward the camera.
        const d = this.floorDir(p, x, y, 1.0);
        return d ? capForce(pushOf(p.body, d, this.strength(Math.hypot(x - p.x, y - p.y)))) : null;
      }
      case 'drag-direction': {
        const d = this.floorDir(p, x, y, 1.0);
        return d ? windOf(d) : null;
      }
      case 'tap-floor': {
        // the marker follows the pointer, so the item lands where it was released
        const g = this.viewer.screenToGround(x, y, 0);
        return g ? placeOf(p.item as 'banana' | 'ice', g.x, g.y, 0) : null;
      }
      case 'drag-floor': {
        const g = this.viewer.screenToGround(p.x, p.y, 0);
        const d = this.floorDir(p, x, y, 0);
        return g && d ? vacuumOf(g.x, g.y, d) : null;
      }
      case 'drag-aim': {
        const g = this.viewer.screenToGround(p.x, p.y, AIM_HEIGHT);
        const d = this.floorDir(p, x, y, AIM_HEIGHT);
        return g && d ? throwOf(p.item as 'ball' | 'cake' | 'fish' | 'pan', [g.x, g.y, AIM_HEIGHT], d) : null;
      }
    }
  }
}
