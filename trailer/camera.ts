/**
 * Camera for the trailer: keyframes in shot time, following a smoothed (non-causal) copy of the robot's path,
 * so the framing is the same on every render and does not depend on the frame rate. Pure maths plus three.js vectors.
 */
import * as THREE from 'three';

/** One camera key. Angles in degrees; `az` 0 looks along +y from -y, positive swings the camera towards +x (in front of the walking robot). */
export interface CamKey {
  /** Seconds since the start of the shot (output time). */
  t: number;
  az: number;
  /** Elevation of the camera above the horizontal through the look-at point. */
  el: number;
  /** Distance from the camera to the look-at point, m. */
  dist: number;
  /** Height of the look-at point above the floor, m. */
  lookZ: number;
  /** Vertical field of view, degrees. */
  fov: number;
  /** The look-at point leads the robot by this much along x (m): more floor ahead of it. */
  lead?: number;
  /** Shifts the look-at point sideways along y (m). */
  side?: number;
  /** Rolls the picture by this many degrees (0 = level). */
  roll?: number;
  /** 0..1: how much the look-at height follows the robot's pelvis height (a robot that is thrown into the air stays in frame). */
  zf?: number;
}

export interface CamState extends Required<Omit<CamKey, 't'>> {}

const smooth = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

/** Interpolate the keys at shot time `t` (smooth-step between neighbours, held before the first and after the last). */
export function camAt(keys: readonly CamKey[], t: number): CamState {
  const k0 = keys[0]!;
  let a = k0;
  let b = k0;
  for (let i = 0; i < keys.length; i++) {
    if (keys[i]!.t <= t) {
      a = keys[i]!;
      b = keys[Math.min(i + 1, keys.length - 1)]!;
    }
  }
  const k = b.t > a.t ? smooth((t - a.t) / (b.t - a.t)) : 0;
  const g = (f: (c: CamKey) => number) => lerp(f(a), f(b), k);
  return {
    az: g((c) => c.az), el: g((c) => c.el), dist: g((c) => c.dist), lookZ: g((c) => c.lookZ), fov: g((c) => c.fov),
    lead: g((c) => c.lead ?? 0), side: g((c) => c.side ?? 0), roll: g((c) => c.roll ?? 0), zf: g((c) => c.zf ?? 0),
  };
}

/** Gaussian-smoothed x, y, z of a sampled path (`xyz` interleaved at `hz`), evaluated at `time` seconds. */
export function smoothedXYZ(xyz: Float32Array | Float64Array, hz: number, time: number, sigma: number): [number, number, number] {
  const n = xyz.length / 3;
  if (sigma <= 1e-4) {
    const i = Math.min(n - 1, Math.max(0, Math.round(time * hz)));
    return [xyz[3 * i]!, xyz[3 * i + 1]!, xyz[3 * i + 2]!];
  }
  const half = Math.ceil(3 * sigma * hz);
  const c = Math.round(time * hz);
  let sx = 0, sy = 0, sz = 0, sw = 0;
  for (let j = c - half; j <= c + half; j++) {
    const i = Math.min(n - 1, Math.max(0, j));
    const d = (j / hz - time) / sigma;
    const w = Math.exp(-0.5 * d * d);
    sx += xyz[3 * i]! * w;
    sy += xyz[3 * i + 1]! * w;
    sz += xyz[3 * i + 2]! * w;
    sw += w;
  }
  return [sx / sw, sy / sw, sz / sw];
}

const UP = new THREE.Vector3(0, 0, 1);

/** Put the three.js camera where `s` says, looking at `focus` (x, y of the robot's smoothed path). Also writes the focus point the floor and the shadow follow. */
export function applyCam(camera: THREE.PerspectiveCamera, focusOut: THREE.Vector3, s: CamState, fx: number, fy: number, fz = 0.75): void {
  const lx = fx + s.lead;
  const ly = fy + s.side;
  const lz = s.lookZ + s.zf * (fz - 0.75);
  const el = (s.el * Math.PI) / 180;
  const az = (s.az * Math.PI) / 180;
  const ce = Math.cos(el);
  camera.position.set(lx + s.dist * ce * Math.sin(az), ly - s.dist * ce * Math.cos(az), lz + s.dist * Math.sin(el));
  camera.up.copy(UP);
  camera.lookAt(lx, ly, lz);
  if (s.roll) camera.rotateZ((s.roll * Math.PI) / 180);
  if (camera.fov !== s.fov) {
    camera.fov = s.fov;
    camera.updateProjectionMatrix();
  }
  focusOut.set(fx, fy, 0.8);
}
