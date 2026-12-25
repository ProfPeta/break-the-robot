/**
 * The screen-to-world math of aiming, against the camera the game really uses (the follow camera of
 * src/render/viewer.ts: 45 degrees, at target + (1.1, -3.7, 1.5) looking at (x, 0, 0.8), up = +z).
 * Pure: no browser, no sim.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { config } from '../src/config';
import {
  angleBetweenDeg,
  distToSegment,
  pickBone,
  screenDirAt,
  strength01,
  worldDirAt,
  type Bone,
  type Projector,
  type V3,
} from '../src/game/aimMath';
import { pushOf, throwOf, throwPath, THROW_RANGE } from '../src/game/items';

/** The game's camera, as the viewer sets it, for a screen of w x h pixels. */
function gameCamera(w: number, h: number, back = 1, robotX = 0): { proj: Projector; cam: THREE.PerspectiveCamera } {
  const cam = new THREE.PerspectiveCamera(45, w / h, 0.05, 200);
  cam.up.set(0, 0, 1);
  cam.position.set(robotX + 1.1 * back, -3.7 * back, 1.5 + 0.4 * (back - 1));
  cam.lookAt(robotX, 0, 0.8);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  const proj: Projector = {
    worldToScreen(x, y, z) {
      const v = new THREE.Vector3(x, y, z).project(cam);
      return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h };
    },
    screenToPlane(px, py, z) {
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2((px / w) * 2 - 1, -((py / h) * 2 - 1)), cam);
      const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -z), new THREE.Vector3());
      return hit ? { x: hit.x, y: hit.y } : null;
    },
  };
  return { proj, cam };
}

const SCREENS: [number, number, number][] = [
  [1440, 900, 1],
  [1280, 800, 1],
  [390, 844, 2.2],
  [844, 390, 1.6],
];
/** Points the effects act on: feet, knees, pelvis, torso, head height, off to the sides (the robot walks along x, wanders in y). */
const ANCHORS: V3[] = [
  [0, 0, 0.05], [0.3, 0.1, 0.35], [-0.4, -0.2, 0.75], [0, 0, 1.0], [0.2, 0.3, 1.25], [1.5, -0.4, 0.5], [-1.2, 0.5, 1.0],
];

describe('worldDirAt: the world direction of an arrow drawn at a point', () => {
  for (const [w, h, back] of SCREENS) {
    it(`any of 72 screen directions comes back to within 0.1 degrees (${w}x${h})`, () => {
      const { proj } = gameCamera(w, h, back);
      let worst = 0;
      for (const anchor of ANCHORS) {
        for (let k = 0; k < 72; k++) {
          const phi = (k * 5 * Math.PI) / 180;
          const v = { x: Math.cos(phi) * 120, y: Math.sin(phi) * 120 };
          const d = worldDirAt(proj, anchor, v);
          expect(d, `anchor ${anchor} phi ${k * 5}`).not.toBeNull();
          const s = screenDirAt(proj, anchor, d!)!;
          const seen: [number, number] = [s.x, s.y];
          worst = Math.max(worst, angleBetweenDeg(seen, [v.x / 120, v.y / 120]));
        }
      }
      // the world step used to find the screen direction is 0.3 m, so allow a hair of perspective curvature
      expect(worst).toBeLessThan(0.1);
    });
  }

  it('is a unit vector and horizontal', () => {
    const { proj } = gameCamera(1280, 800);
    const d = worldDirAt(proj, [0, 0, 1], { x: 30, y: -40 })!;
    expect(Math.hypot(d[0], d[1])).toBeCloseTo(1, 12);
  });

  it('screen right is along the camera right vector, screen up is away from the camera', () => {
    const { proj } = gameCamera(1280, 800);
    const right = worldDirAt(proj, [0, 0, 1], { x: 100, y: 0 })!;
    expect(right[0]).toBeCloseTo(3.7 / Math.hypot(1.1, 3.7), 2); // 0.958: mostly +x (the way the robot walks)
    expect(right[1]).toBeGreaterThan(0.2);
    const up = worldDirAt(proj, [0, 0, 1], { x: 0, y: -100 })!;
    expect(up[1]).toBeGreaterThan(0.9); // into the picture
    const down = worldDirAt(proj, [0, 0, 1], { x: 0, y: 100 })!;
    expect(down[1]).toBeLessThan(-0.9); // towards the camera
  });

  it('never gives up for a head-height anchor, whose floor plane lies above the horizon of a long drag', () => {
    // the plane z = 1.25 is 0.25 m under the camera: a drag that ends above its horizon has no floor point at all
    const { proj } = gameCamera(1280, 800);
    const a = proj.worldToScreen(0, 0, 1.25);
    // the naive mapping of the end point fails here (a ray above the horizon never meets the plane)...
    expect(proj.screenToPlane(a.x, a.y - 400, 1.25)).toBeNull();
    // ...the direction at the anchor does not
    const d = worldDirAt(proj, [0, 0, 1.25], { x: 0, y: -400 });
    expect(d).not.toBeNull();
    expect(d![1]).toBeGreaterThan(0.9);
  });

  it('returns null only for a zero vector', () => {
    const { proj } = gameCamera(1280, 800);
    expect(worldDirAt(proj, [0, 0, 1], { x: 0, y: 0 })).toBeNull();
  });
});

describe('what the old mapping got wrong (kept as a regression guard)', () => {
  it('a drag mapped through two floor points differs from the direction at the body, by degrees', () => {
    // old: press point and release point unprojected on z = 1.0, direction = difference.
    // The press was often not on the pushed body (it snapped to the nearest of a few joints).
    const { proj } = gameCamera(1280, 800);
    const body: V3 = [0.3, 0.0, 0.75]; // pelvis
    const press = proj.worldToScreen(0.3, 0, 1.25); // the player pressed the head
    let worstOld = 0;
    let worstNew = 0;
    for (let k = 0; k < 16; k++) {
      const phi = (k * 22.5 * Math.PI) / 180;
      const v = { x: Math.cos(phi) * 120, y: Math.sin(phi) * 120 };
      const a = proj.screenToPlane(press.x, press.y, 1.0);
      const b = proj.screenToPlane(press.x + v.x, press.y + v.y, 1.0);
      if (!a || !b) continue;
      const old: [number, number] = [b.x - a.x, b.y - a.y];
      const shown = screenDirAt(proj, body, old);
      if (shown) worstOld = Math.max(worstOld, angleBetweenDeg([shown.x, shown.y], [v.x / 120, v.y / 120]));
      const d = worldDirAt(proj, body, v)!;
      const s = screenDirAt(proj, body, d)!;
      worstNew = Math.max(worstNew, angleBetweenDeg([s.x, s.y], [v.x / 120, v.y / 120]));
    }
    expect(worstNew).toBeLessThan(0.1);
    expect(worstOld).toBeGreaterThan(worstNew);
  });
});

describe('strength01', () => {
  const full = 224;
  const min = config.push.minDragPx;
  it('is zero up to the minimum, one at full length, and strictly increasing in between', () => {
    expect(strength01(0, full, min)).toBe(0);
    expect(strength01(min, full, min)).toBe(0);
    expect(strength01(full, full, min)).toBe(1);
    expect(strength01(full * 3, full, min)).toBe(1);
    let prev = 0;
    for (let px = min + 1; px < full; px += 3) {
      const s = strength01(px, full, min);
      expect(s).toBeGreaterThan(prev);
      prev = s;
    }
  });
  it('has no jump at the minimum: a drag just past it is a tiny push, not a 50 N one', () => {
    expect(strength01(min + 0.5, full, min)).toBeLessThan(0.01);
  });
});

describe('pickBone', () => {
  const bones: Bone[] = [
    { a: { x: 100, y: 100 }, b: { x: 100, y: 200 }, bodyA: 'torso', bodyB: 'pelvis' },
    { a: { x: 100, y: 200 }, b: { x: 120, y: 300 }, bodyA: 'knee', bodyB: 'ankle' },
  ];
  it('a press beside a limb picks that limb, the nearer end', () => {
    expect(pickBone(bones, { x: 130, y: 110 })!.body).toBe('torso');
    expect(pickBone(bones, { x: 130, y: 190 })!.body).toBe('pelvis');
    expect(pickBone(bones, { x: 125, y: 290 })!.body).toBe('ankle');
  });
  it('measures the distance to the outline, not to a joint', () => {
    expect(pickBone(bones, { x: 160, y: 150 })!.d).toBeCloseTo(60, 6);
  });
  it('picks something far away too (a press never silently does nothing)', () => {
    expect(pickBone(bones, { x: 900, y: -900 })).not.toBeNull();
    expect(pickBone([], { x: 0, y: 0 })).toBeNull();
  });
  it('distToSegment clamps to the ends', () => {
    expect(distToSegment({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 })).toEqual({ d: 10, t: 0 });
  });
});

describe('items: what the builders produce is what the preview shows', () => {
  it('a push never exceeds the cap, in any of 360 directions and any strength', () => {
    for (let a = 0; a < 360; a++) {
      for (const k of [0.1, 0.5, 0.999, 1]) {
        const iv = pushOf('robot/torso_link', [Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180)], k);
        if (iv.kind !== 'push') throw new Error('not a push');
        expect(Math.hypot(...iv.force)).toBeLessThanOrEqual(config.push.maxForce);
      }
    }
  });

  it('a push force points where asked, to a thousandth', () => {
    for (let a = 0; a < 360; a += 7) {
      const want: [number, number] = [Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180)];
      const iv = pushOf('robot/torso_link', want, 0.4);
      if (iv.kind !== 'push') throw new Error('not a push');
      expect(angleBetweenDeg([iv.force[0], iv.force[1]], want)).toBeLessThan(0.05);
    }
  });

  for (const item of ['ball', 'cake', 'fish', 'pan'] as const) {
    it(`${item}: the flight arrives at the target, along the aimed direction`, () => {
      for (const target of [[0, 0, 1.0], [0.4, -0.3, 0.35], [-1, 0.5, 0.2]] as V3[]) {
        for (let a = 0; a < 360; a += 30) {
          const dir: [number, number] = [Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180)];
          const iv = throwOf(item, target, dir);
          if (iv.kind !== 'throw') throw new Error('not a throw');
          const path = throwPath(iv);
          const end = path[path.length - 1]!;
          // thousandths in pos and vel: a few millimetres at the end of the flight
          expect(Math.hypot(end[0] - target[0], end[1] - target[1], end[2] - target[2])).toBeLessThan(0.02);
          expect(angleBetweenDeg([iv.vel[0], iv.vel[1]], dir)).toBeLessThan(0.1);
          // it starts THROW_RANGE behind the target
          expect(Math.hypot(iv.pos[0] - target[0], iv.pos[1] - target[1])).toBeCloseTo(THROW_RANGE, 1);
        }
      }
    });
  }

  it('a throw leads a moving target: it arrives where the robot will be', () => {
    const iv = throwOf('ball', [0, 0, 1], [1, 0], [0.5, 0.2]);
    if (iv.kind !== 'throw') throw new Error('not a throw');
    const end = throwPath(iv).at(-1)!;
    const T = THROW_RANGE / config.items.ball.speed;
    expect(end[0]).toBeCloseTo(0.5 * T, 1);
    expect(end[1]).toBeCloseTo(0.2 * T, 1);
  });
});
