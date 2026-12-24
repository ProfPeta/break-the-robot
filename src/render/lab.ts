/** The white test laboratory around the robot: grid floor, hazard tape in the distance, a start line, wind streaks. Purely visual. */
import * as THREE from 'three';

export const ACCENT = '#FFD100';
const INK = '#0a0a0a';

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

/** Near-white floor with a light grey 1 m grid and a finer 0.25 m one. Fog fades it into the white background. */
export function makeFloor(maxAniso: number): THREE.Mesh {
  const [c, g] = canvas(512, 512);
  g.fillStyle = '#f6f6f6';
  g.fillRect(0, 0, 512, 512);
  g.strokeStyle = '#e6e6e6';
  g.lineWidth = 2;
  for (let i = 1; i < 4; i++) {
    g.beginPath();
    g.moveTo(i * 128, 0);
    g.lineTo(i * 128, 512);
    g.moveTo(0, i * 128);
    g.lineTo(512, i * 128);
    g.stroke();
  }
  g.strokeStyle = '#bdbdbd';
  g.lineWidth = 4;
  g.strokeRect(0, 0, 512, 512);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(SPAN, SPAN), new THREE.MeshBasicMaterial({ map: repeating(c, SPAN, SPAN, maxAniso) }));
  floor.position.z = -0.001;
  floor.name = 'floor';
  return floor;
}

/** A transparent plane over the floor that only shows shadows. */
export function makeShadowCatcher(): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ color: '#000000', opacity: 0.22 }));
  m.receiveShadow = true;
  m.position.z = 0.0005;
  m.name = 'shadow-catcher';
  return m;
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
