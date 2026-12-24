/**
 * Drag-to-aim push: press on the robot, drag the way you want to push, release.
 * Mouse and touch through Pointer Events. Emits a push intervention; the game decides whether it is allowed.
 */
import { config } from '../config';
import type { Viewer } from '../render/viewer';
import type { Sim } from '../sim/sim';
import type { Intervention } from './round';

/** Bodies the player can hit, picked by whichever is nearest the pointer on screen. */
const TARGETS = ['torso_link', 'pelvis', 'head_link', 'left_knee_link', 'right_knee_link', 'left_ankle_roll_link', 'right_ankle_roll_link'];
const PICK_RADIUS_PX = 90;
const SVG = 'http://www.w3.org/2000/svg';

export class Aim {
  private readonly svg: SVGSVGElement;
  private readonly line: SVGLineElement;
  private readonly lineBack: SVGLineElement;
  private readonly dot: SVGCircleElement;
  private readonly bodies: { name: string; index: number }[] = [];
  private start: { x: number; y: number; body: string; id: number } | null = null;
  enabled = true;

  constructor(
    private readonly host: HTMLElement,
    private readonly viewer: Viewer,
    sim: Sim,
    private readonly onPush: (p: Omit<Extract<Intervention, { kind: 'push' }>, 'tick'>) => void,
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
    this.lineBack = document.createElementNS(SVG, 'line');
    this.line = document.createElementNS(SVG, 'line');
    this.dot = document.createElementNS(SVG, 'circle');
    this.lineBack.setAttribute('class', 'aim-back');
    this.line.setAttribute('class', 'aim-line');
    this.dot.setAttribute('class', 'aim-dot');
    this.dot.setAttribute('r', '7');
    this.svg.append(this.lineBack, this.line, this.dot);
    host.appendChild(this.svg);
    this.svg.style.display = 'none';

    const el = viewer.renderer.domElement;
    el.style.touchAction = 'none';
    el.addEventListener('pointerdown', (e) => this.down(e));
    addEventListener('pointermove', (e) => this.move(e));
    addEventListener('pointerup', (e) => this.up(e));
    addEventListener('pointercancel', (e) => this.cancel(e));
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
    if (!this.enabled || this.start) return;
    this.start = { x: e.clientX, y: e.clientY, body: this.nearest(e.clientX, e.clientY), id: e.pointerId };
    this.svg.style.display = 'block';
    this.draw(e.clientX, e.clientY);
  }

  private move(e: PointerEvent): void {
    if (this.start && e.pointerId === this.start.id) this.draw(e.clientX, e.clientY);
  }

  private cancel(e: PointerEvent): void {
    if (this.start && e.pointerId === this.start.id) this.hide();
  }

  private hide(): void {
    this.start = null;
    this.svg.style.display = 'none';
  }

  /** 0..1 for a drag of this many pixels. */
  strength(px: number): number {
    const full = Math.min(innerWidth, innerHeight) * config.push.fullDragFraction;
    return Math.min(1, px / full);
  }

  private draw(x: number, y: number): void {
    const s = this.start!;
    const len = Math.hypot(x - s.x, y - s.y);
    const full = Math.min(innerWidth, innerHeight) * config.push.fullDragFraction;
    const k = Math.min(1, len / full);
    // the arrow is capped at full strength so the player can see when it is maxed
    const ex = s.x + (len > 0 ? ((x - s.x) / len) * Math.min(len, full) : 0);
    const ey = s.y + (len > 0 ? ((y - s.y) / len) * Math.min(len, full) : 0);
    for (const l of [this.lineBack, this.line]) {
      l.setAttribute('x1', String(s.x));
      l.setAttribute('y1', String(s.y));
      l.setAttribute('x2', String(ex));
      l.setAttribute('y2', String(ey));
    }
    this.dot.setAttribute('cx', String(s.x));
    this.dot.setAttribute('cy', String(s.y));
    this.svg.classList.toggle('weak', len < config.push.minDragPx);
    this.svg.style.setProperty('--k', String(k));
  }

  private up(e: PointerEvent): void {
    const s = this.start;
    if (!s || e.pointerId !== s.id) return;
    this.hide();
    const len = Math.hypot(e.clientX - s.x, e.clientY - s.y);
    if (len < config.push.minDragPx) return;
    // The drag is mapped onto the floor, so "drag toward the camera" pushes toward the camera.
    const a = this.viewer.screenToGround(s.x, s.y, 1.0);
    const b = this.viewer.screenToGround(e.clientX, e.clientY, 1.0);
    if (!a || !b) return;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const n = Math.hypot(dx, dy);
    if (n < 1e-6) return;
    const F = this.strength(len) * config.push.maxForce;
    this.onPush({ kind: 'push', body: s.body, force: [(dx / n) * F, (dy / n) * F, 0], ticks: config.push.ticks });
  }
}
