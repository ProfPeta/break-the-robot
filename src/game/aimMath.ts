/**
 * The geometry of aiming, with no DOM and no three.js: turns a drag on screen into a direction in the world and back.
 *
 * The camera is oblique (about 10 degrees above the floor), so a screen vector and a floor vector are very different
 * things: a drag of 50 px "up" is half a metre or several metres of floor depending on where it ends. The rule used
 * everywhere is WYSIWYG at the point the effect acts on: the world direction is the one that, drawn on the screen at
 * that point, points the way the arrow points. A projective map takes straight lines to straight lines, so this is
 * exact (not an approximation) and does not depend on how long the drag is.
 */

export interface Pt {
  x: number;
  y: number;
}
export type V3 = readonly [number, number, number];

/** What the aim code needs from the camera. The viewer implements it; the unit tests implement it with a bare three.js camera. */
export interface Projector {
  /** Screen position (CSS px) of a world point. */
  worldToScreen(x: number, y: number, z: number): Pt;
  /** World point (x, y) under a screen position, on the horizontal plane z. Null if the ray never reaches that plane. */
  screenToPlane(px: number, py: number, z: number): { x: number; y: number } | null;
}

/** How far from the anchor, in pixels, the direction is probed. Any length gives the same line; a short one stays below the horizon. */
const PROBE_PX = 6;

/**
 * World direction (unit, horizontal) that appears on screen, at the world point `anchor`, as the screen vector `v`.
 * Null if `v` is zero or the anchor cannot be placed on the floor plane.
 */
export function worldDirAt(proj: Projector, anchor: V3, v: Pt): [number, number] | null {
  const n = Math.sqrt(v.x * v.x + v.y * v.y);
  if (n < 1e-6) return null;
  const a = proj.worldToScreen(anchor[0], anchor[1], anchor[2]);
  // near the horizon of the plane a long probe would miss it: halve until it lands
  for (let px = PROBE_PX; px > 0.05; px /= 2) {
    const w = proj.screenToPlane(a.x + (v.x / n) * px, a.y + (v.y / n) * px, anchor[2]);
    if (!w) continue;
    const dx = w.x - anchor[0];
    const dy = w.y - anchor[1];
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len < 1e-9) continue;
    return [dx / len, dy / len];
  }
  return null;
}

/** The unit screen vector a world direction has at `anchor` (the inverse of worldDirAt). Null if it is edge-on to the camera. */
export function screenDirAt(proj: Projector, anchor: V3, dir: readonly [number, number]): Pt | null {
  const a = proj.worldToScreen(anchor[0], anchor[1], anchor[2]);
  const b = proj.worldToScreen(anchor[0] + dir[0] * 0.3, anchor[1] + dir[1] * 0.3, anchor[2]);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const n = Math.sqrt(dx * dx + dy * dy);
  return n < 1e-9 ? null : { x: dx / n, y: dy / n };
}

/** Smallest angle between two directions, in degrees (0..180). */
export function angleBetweenDeg(a: readonly [number, number], b: readonly [number, number]): number {
  const cross = a[0] * b[1] - a[1] * b[0];
  const dot = a[0] * b[0] + a[1] * b[1];
  return (Math.abs(Math.atan2(cross, dot)) * 180) / Math.PI;
}

/**
 * Strength 0..1 of a drag of `px` pixels. It starts at 0 where the drag stops being "too short" (minPx) and reaches 1 at
 * fullPx, in a straight line: no dead zone and no jump, so a longer drag is always a stronger push.
 */
export function strength01(px: number, fullPx: number, minPx: number): number {
  if (!(px > minPx)) return 0;
  if (px >= fullPx) return 1;
  return (px - minPx) / (fullPx - minPx);
}

/** A part of the robot's outline on screen: a segment between two points, each belonging to a pushable body. */
export interface Bone {
  a: Pt;
  b: Pt;
  /** Body hit when the nearest point is the `a` end / the `b` end. */
  bodyA: string;
  bodyB: string;
  /** The same two ends in the world, when known: lets a pick report the 3-D point on the limb that was pressed. */
  wa?: V3;
  wb?: V3;
}

/** Distance from a point to a segment, and where along it (0..1) the nearest point is. */
export function distToSegment(p: Pt, a: Pt, b: Pt): { d: number; t: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 < 1e-9 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  const ex = a.x + dx * t - p.x;
  const ey = a.y + dy * t - p.y;
  return { d: Math.sqrt(ex * ex + ey * ey), t };
}

/**
 * The body nearest to a screen point: the closest bone, and on it the end the point is nearer to. `d` is the distance
 * to the outline (not to a joint), so a press anywhere along a limb counts and a press just off the silhouette snaps.
 */
export function pickBone(bones: readonly Bone[], p: Pt): { body: string; d: number; at: V3 | null } | null {
  let best: { body: string; d: number; at: V3 | null } | null = null;
  for (const bone of bones) {
    const { d, t } = distToSegment(p, bone.a, bone.b);
    if (best && d >= best.d) continue;
    const at: V3 | null =
      bone.wa && bone.wb
        ? [bone.wa[0] + (bone.wb[0] - bone.wa[0]) * t, bone.wa[1] + (bone.wb[1] - bone.wa[1]) * t, bone.wa[2] + (bone.wb[2] - bone.wa[2]) * t]
        : null;
    best = { body: t < 0.5 ? bone.bodyA : bone.bodyB, d, at };
  }
  return best;
}
