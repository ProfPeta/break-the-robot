/** The white test laboratory around the robot: grid floor, hazard tape in the distance, a start line, wind streaks. Purely visual. */
import * as THREE from 'three';

export const ACCENT = '#FFD100';
const INK = '#0a0a0a';

const envCache = new WeakMap<THREE.WebGLRenderer, THREE.Texture>();

/**
 * A small bright studio for reflections (no file, nothing to download): a light-grey room, a pale floor and a few
 * emissive soft boxes, prefiltered once into a PMREM cube. Shiny parts of the robot reflect it, so metal and glossy plastic
 * look believable on the white lab floor. z is up; the key box sits where the sun is (front, left of the camera, high).
 */
export function studioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const hit = envCache.get(renderer);
  if (hit) return hit;
  const scene = new THREE.Scene();
  const unlit = (level: number, side: THREE.Side = THREE.FrontSide) =>
    new THREE.MeshBasicMaterial({ color: new THREE.Color(level, level, level), side, fog: false });
  const room = new THREE.Mesh(new THREE.BoxGeometry(18, 18, 9), unlit(0.78, THREE.BackSide));
  room.position.z = 3.5;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(18, 18), unlit(0.92));
  floor.position.z = -1;
  scene.add(room, floor);
  const panel = (w: number, h: number, pos: [number, number, number], look: [number, number, number], level: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), unlit(level, THREE.DoubleSide));
    m.position.set(...pos);
    m.lookAt(...look);
    scene.add(m);
  };
  panel(7, 3, [0, 0, 4.4], [0, 0, 0], 5); // ceiling bank
  panel(4, 4, [3.5, -5, 4.2], [0, 0, 1], 11); // key
  panel(2.2, 5, [-6, 1, 2.6], [0, 0, 1], 4.5); // rim from behind-left
  panel(3, 3, [6, 3, 3], [0, 0, 1], 3.2); // fill
  const pmrem = new THREE.PMREMGenerator(renderer);
  const tex = pmrem.fromScene(scene, 0.03).texture;
  pmrem.dispose();
  scene.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  });
  envCache.set(renderer, tex);
  return tex;
}

/** Size of the floor and tape planes. They follow the robot in whole-metre steps, so patterns must repeat every metre or finer. */
const SPAN = 200;
/** Where the hazard tape runs, behind the robot as seen from the camera (the camera looks along +y). */
const TAPE_Y = 10;
const TAPE_W = 0.5;

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function repeating(c: HTMLCanvasElement, rx: number, ry: number, maxAniso: number): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(rx, ry);
  tex.anisotropy = maxAniso;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Near-white floor, like polished vinyl: a light grey 1 m grid (a little stronger) and a finer 0.25 m one, with a small
 * cross at every 1 m crossing. Fog fades it into the white background. The texture repeats every metre.
 */
export function makeFloor(maxAniso: number): THREE.Mesh {
  const N = 1024;
  const [c, g] = canvas(N, N);
  g.fillStyle = '#f7f7f6';
  g.fillRect(0, 0, N, N);
  // minor lines every 0.25 m
  g.strokeStyle = '#ebebea';
  g.lineWidth = 2;
  g.beginPath();
  for (let i = 1; i < 4; i++) {
    g.moveTo(i * N / 4, 0);
    g.lineTo(i * N / 4, N);
    g.moveTo(0, i * N / 4);
    g.lineTo(N, i * N / 4);
  }
  g.stroke();
  // major lines on the tile edge (half the stroke lies on each side of the repeat, so the line is seamless)
  g.strokeStyle = '#d3d3d2';
  g.lineWidth = 5;
  g.strokeRect(0, 0, N, N);
  // a small cross at the crossing, in the darker grey
  g.strokeStyle = '#b9b9b8';
  g.lineWidth = 5;
  g.beginPath();
  for (const [cx, cy] of [[0, 0], [N, 0], [0, N], [N, N]] as const) {
    g.moveTo(cx - 18, cy);
    g.lineTo(cx + 18, cy);
    g.moveTo(cx, cy - 18);
    g.lineTo(cx, cy + 18);
  }
  g.stroke();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(SPAN, SPAN), new THREE.MeshBasicMaterial({ map: repeating(c, SPAN, SPAN, maxAniso) }));
  floor.position.z = -0.001;
  floor.name = 'floor';
  return floor;
}

/** A transparent plane over the floor that only shows shadows. */
export function makeShadowCatcher(): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ color: '#101418', opacity: 0.26 }));
  m.receiveShadow = true;
  m.position.z = 0.0005;
  m.name = 'shadow-catcher';
  return m;
}

/** One soft blob under a body: radius (m) and strength at the floor, how high the body's own origin sits above its lowest point, and the height (m) at which it has faded out. */
export interface BlobSpec { radius: number; strength: number; lift: number; fade: number; fadeNoMap?: number }
/** `named` blobs belong to a body by name. `fallback` ones are only drawn when the shadow map is off (it gives them their shadow otherwise). */
export interface NamedBlob extends BlobSpec { name: string; fallback?: boolean }

/** The robot's bodies that get a contact blob. The feet, knees and pelvis ground the robot under the sun's shadow; the rest only matter without it. */
export const CONTACT_BODIES: readonly NamedBlob[] = [
  { name: 'robot/left_ankle_roll_link', radius: 0.17, strength: 0.62, lift: 0.03, fade: 0.5 },
  { name: 'robot/right_ankle_roll_link', radius: 0.17, strength: 0.62, lift: 0.03, fade: 0.5 },
  { name: 'robot/left_knee_link', radius: 0.12, strength: 0.26, lift: 0.04, fade: 0.5 },
  { name: 'robot/right_knee_link', radius: 0.12, strength: 0.26, lift: 0.04, fade: 0.5 },
  { name: 'robot/pelvis', radius: 0.2, strength: 0.3, lift: 0.1, fade: 0.5 },
  { name: 'robot/torso_link', radius: 0.24, strength: 0.3, lift: 0.1, fade: 0.5 },
  { name: 'robot/left_elbow_link', radius: 0.1, strength: 0.26, lift: 0.03, fade: 0.5, fallback: true },
  { name: 'robot/right_elbow_link', radius: 0.1, strength: 0.26, lift: 0.03, fade: 0.5, fallback: true },
  { name: 'robot/left_wrist_yaw_link', radius: 0.1, strength: 0.28, lift: 0.04, fade: 0.5, fallback: true },
  { name: 'robot/right_wrist_yaw_link', radius: 0.1, strength: 0.28, lift: 0.04, fade: 0.5, fallback: true },
];

/**
 * Blob of each item kind: a small contact darkening where it rests (the sun's shadow of a low item hides under it). Without
 * the shadow map (`fadeNoMap`) it also follows a thrown item up to 2 m, so it still marks where the item will land.
 */
export const ITEM_BLOBS: Readonly<Record<string, BlobSpec>> = {
  ball: { radius: 0.13, strength: 0.34, lift: 0.1, fade: 0.3, fadeNoMap: 2.2 },
  cake: { radius: 0.17, strength: 0.3, lift: 0.05, fade: 0.3, fadeNoMap: 2.2 },
  fish: { radius: 0.2, strength: 0.3, lift: 0.04, fade: 0.3, fadeNoMap: 2.2 },
  pan: { radius: 0.2, strength: 0.3, lift: 0.03, fade: 0.3, fadeNoMap: 2.2 },
  vacuum: { radius: 0.22, strength: 0.3, lift: 0.04, fade: 0.4 },
  banana: { radius: 0.11, strength: 0.22, lift: 0.02, fade: 0.4 },
  ice: { radius: 0.28, strength: 0.14, lift: 0.01, fade: 0.4 },
};

/**
 * Soft blob shadows right under chosen bodies, growing and fading with their height above the floor. With the shadow map on
 * they only add what it cannot (feet on the ground, a body lying down); with it off (the cheapest quality tier) they are the
 * shadow, items included. One draw call: a quad per body, vertex alpha, a radial falloff texture.
 */
export class ContactShadows {
  readonly object: THREE.Mesh;
  private readonly pos: THREE.BufferAttribute;
  private readonly col: THREE.BufferAttribute;
  private readonly count: number;
  /** Multiplies every blob's strength; 1 with the shadow map on. */
  private gain = 1;
  private fallbackOn = false;

  constructor(private readonly specs: readonly (BlobSpec & { fallback?: boolean })[]) {
    this.count = specs.length;
    const count = this.count;
    const [c, g] = canvas(128, 128);
    const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    // smooth bell: dense in the middle, no visible edge
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      grad.addColorStop(t, `rgba(255,255,255,${(Math.pow(1 - t, 1.25) * Math.min(1, (1 - t) * 6)).toFixed(3)})`);
    }
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    const geo = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(count * 4 * 3), 3);
    this.col = new THREE.BufferAttribute(new Float32Array(count * 4), 1);
    const uv = new Float32Array(count * 4 * 2);
    const index: number[] = [];
    for (let i = 0; i < count; i++) {
      uv.set([0, 0, 1, 0, 1, 1, 0, 1], i * 8);
      index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    }
    geo.setAttribute('position', this.pos);
    geo.setAttribute('alpha', this.col);
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(index);
    const mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: map } },
      vertexShader: 'attribute float alpha; varying vec2 vUv; varying float vA; void main() { vUv = uv; vA = alpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform sampler2D map; varying vec2 vUv; varying float vA; void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, texture2D(map, vUv).a * vA); }',
      transparent: true,
      depthWrite: false,
    });
    this.object = new THREE.Mesh(geo, mat);
    this.object.frustumCulled = false;
    this.object.renderOrder = 1;
    this.object.name = 'contact-shadows';
    this.object.position.z = 0.0012;
  }

  /** `shadowMap`: whether the sun's shadow map is drawing. Off, the blobs get stronger and the fallback ones switch on. */
  setShadowMap(shadowMap: boolean): void {
    this.fallbackOn = !shadowMap;
    this.gain = shadowMap ? 1 : 1.45;
  }

  /** `bodies`: world positions of the blob bodies (same order as the specs), null for one that is hidden or missing. */
  update(bodies: readonly (THREE.Vector3 | null)[]): void {
    const p = this.pos.array as Float32Array;
    const c = this.col.array as Float32Array;
    for (let i = 0; i < this.count; i++) {
      const spec = this.specs[i]!;
      const b = bodies[i];
      const h = b ? Math.max(0, b.z - spec.lift) : 99;
      // fully there at the floor, gone at `fade`; wider as the body lifts (the shadow of a lit object softens)
      const fade = this.fallbackOn && spec.fadeNoMap ? spec.fadeNoMap : spec.fade;
      const k = Math.max(0, 1 - h / fade);
      const alpha = spec.fallback && !this.fallbackOn ? 0 : Math.min(0.85, spec.strength * this.gain * k * k);
      const r = spec.radius * (1 + 0.6 * Math.min(h, fade) / fade);
      const x = b ? b.x : 0;
      const y = b ? b.y : 0;
      if (alpha < 0.004) {
        // nothing to see: collapse the quad (a rasterised empty triangle costs nothing)
        p.fill(0, i * 12, i * 12 + 12);
        c.fill(0, i * 4, i * 4 + 4);
        continue;
      }
      p.set([x - r, y - r, 0, x + r, y - r, 0, x + r, y + r, 0, x - r, y + r, 0], i * 12);
      c.set([alpha, alpha, alpha, alpha], i * 4);
    }
    this.pos.needsUpdate = true;
    this.col.needsUpdate = true;
  }
}

/** Yellow-and-black hazard tape along the far edge of the floor. `follow` pieces move with the robot in whole metres, `fixed` ones stay. */
export function makeMarkings(maxAniso: number): { follow: THREE.Object3D[]; fixed: THREE.Object3D[] } {
  const [c, g] = canvas(128, 128);
  g.fillStyle = ACCENT;
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = INK;
  // 45 degree stripes that tile seamlessly (one period = 64 px, drawn three times to cover the wrap)
  for (const off of [-128, 0, 128]) {
    for (let k = 0; k < 2; k++) {
      const x = off + k * 64;
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x + 32, 0);
      g.lineTo(x + 32 + 128, 128);
      g.lineTo(x + 128, 128);
      g.closePath();
      g.fill();
    }
  }
  const tex = repeating(c, SPAN / TAPE_W, 1, maxAniso);
  const tape = new THREE.Mesh(new THREE.PlaneGeometry(SPAN, TAPE_W), new THREE.MeshBasicMaterial({ map: tex }));
  tape.position.set(0, TAPE_Y, 0);
  tape.name = 'tape';

  const edge = new THREE.Mesh(new THREE.PlaneGeometry(SPAN, 0.05), new THREE.MeshBasicMaterial({ color: '#c9c9c9' }));
  edge.position.set(0, TAPE_Y + TAPE_W / 2 + 0.25, 0);

  return { follow: [tape, edge], fixed: [] };
}

/** A handful of thin grey streaks blown along the wind direction while a gust lasts. One draw call. */
export class WindStreaks {
  readonly object: THREE.LineSegments;
  private readonly count = 34;
  private readonly seed: Float32Array; // per streak: lateral, height, phase, length, speed factor
  private readonly pos: THREE.BufferAttribute;
  private readonly material: THREE.LineBasicMaterial;
  private time = 0;

  constructor() {
    this.seed = new Float32Array(this.count * 5);
    // a fixed, scrambled layout (no Math.random: the picture is the same every time)
    let s = 12345;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < this.count; i++) {
      this.seed[5 * i] = (rnd() - 0.5) * 3.2;
      this.seed[5 * i + 1] = 0.12 + rnd() * 1.2;
      this.seed[5 * i + 2] = rnd();
      this.seed[5 * i + 3] = 0.35 + rnd() * 0.6;
      this.seed[5 * i + 4] = 0.8 + rnd() * 0.6;
    }
    const geo = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(this.count * 6), 3);
    geo.setAttribute('position', this.pos);
    this.material = new THREE.LineBasicMaterial({ color: '#8d8d8d', transparent: true, opacity: 0, depthWrite: false });
    this.object = new THREE.LineSegments(geo, this.material);
    this.object.frustumCulled = false;
    this.object.visible = false;
  }

  /** `strength` 0..1 (0 hides the streaks); `dir` is the horizontal wind direction; `center` is the robot. */
  update(dt: number, dir: readonly [number, number], strength: number, center: THREE.Vector3): void {
    if (strength <= 0.001) {
      this.object.visible = false;
      return;
    }
    const len = Math.sqrt(dir[0] * dir[0] + dir[1] * dir[1]) || 1;
    const ux = dir[0] / len;
    const uy = dir[1] / len;
    this.time += dt * (4 + 6 * strength);
    const reach = 5; // streaks live in a box this long along the wind
    const a = this.pos.array as Float32Array;
    for (let i = 0; i < this.count; i++) {
      const lat = this.seed[5 * i]!;
      const h = this.seed[5 * i + 1]!;
      const ph = this.seed[5 * i + 2]!;
      const l = this.seed[5 * i + 3]! * (0.6 + 0.8 * strength);
      const sp = this.seed[5 * i + 4]!;
      const t = (ph + (this.time * sp) / reach) % 1;
      const s = (t - 0.5) * reach;
      const cx = center.x + ux * s - uy * lat;
      const cy = center.y + uy * s + ux * lat;
      a[6 * i] = cx;
      a[6 * i + 1] = cy;
      a[6 * i + 2] = h;
      a[6 * i + 3] = cx + ux * l;
      a[6 * i + 4] = cy + uy * l;
      a[6 * i + 5] = h;
    }
    this.pos.needsUpdate = true;
    this.material.opacity = Math.min(0.75, strength * 0.85);
    this.object.visible = true;
  }
}

/** Force factor of a wind gust at `age` of `total` ticks: a trapezoid (30% ramp up, 40% hold, 30% ramp down), as the sim applies it. */
export function windShape(age: number, total: number): number {
  const x = age / total;
  if (x < 0.3) return x / 0.3;
  if (x < 0.7) return 1;
  return Math.max(0, (1 - x) / 0.3);
}
