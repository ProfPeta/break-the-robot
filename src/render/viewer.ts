/** Draws the simulation. Reads state only; never writes to the sim. */
import * as THREE from 'three';
import type { Sim } from '../sim/sim';

const MJ_PLANE = 0;
const MJ_SPHERE = 2;
const MJ_CAPSULE = 3;
const MJ_ELLIPSOID = 4;
const MJ_CYLINDER = 5;
const MJ_BOX = 6;
/** Unused items are parked 50 m above the world; anything higher than this is not drawn. */
const HIDE_ABOVE_Z = 20;

/** Optional settings for an offscreen viewer (video export). Without them the viewer fills its host and follows its size. */
export interface ViewerOptions {
  /** Fixed drawing-buffer size in pixels: pixel ratio 1, the aspect is width/height, no resize listener. */
  fixedSize?: { width: number; height: number };
  /** Multiplies the camera distance (default 1; below 1 moves the camera closer). */
  cameraScale?: number;
  /** Also follow the pelvis sideways (default: only along x, as the game does). Keeps a robot that falls sideways centred. */
  followY?: boolean;
}

export class Viewer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(45, 1, 0.05, 200);
  private readonly bodies: THREE.Object3D[] = [];
  private prev: Float64Array;
  private curr: Float64Array;
  private target = new THREE.Vector3(0, 0, 0.8);
  private readonly pelvisIdx: number;
  private readonly itemBody = new Set<number>();
  /** Pixels at the bottom of the screen covered by the UI. The picture is shifted up so the robot stays in the free part. */
  private insetTarget = 0;
  private inset = 0;
  private readonly fixedSize: { width: number; height: number } | null;
  private readonly cameraScale: number;
  private readonly followY: boolean;
  private readonly onResize = () => this.resize();

  constructor(private readonly host: HTMLElement, sim: Sim, opts: ViewerOptions = {}) {
    this.fixedSize = opts.fixedSize ?? null;
    this.cameraScale = opts.cameraScale ?? 1;
    this.followY = opts.followY ?? false;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(this.fixedSize ? 1 : Math.min(devicePixelRatio, 2));
    host.appendChild(this.renderer.domElement);
    this.scene.background = new THREE.Color('#ffffff');
    this.camera.up.set(0, 0, 1);
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#c8c8c8', 1.6));
    const sun = new THREE.DirectionalLight('#ffffff', 1.4);
    sun.position.set(3, -4, 6);
    this.scene.add(sun);
    this.scene.add(this.makeFloor());

    this.pelvisIdx = sim.pelvisBody;
    for (let b = 0; b < sim.bodyCount; b++) {
      const o = new THREE.Object3D();
      this.bodies.push(o);
      this.scene.add(o);
    }
    for (let b = 0; b < sim.bodyCount; b++) {
      let name = '';
      try {
        name = sim.model.body(b).name;
      } catch {
        /* unnamed body */
      }
      if (name.startsWith('item_')) this.itemBody.add(b);
    }
    const mat = new THREE.MeshStandardMaterial({ color: '#d9d9d9', roughness: 0.6 });
    const accent = new THREE.MeshStandardMaterial({ color: '#FFD100', roughness: 0.5 });
    const itemMats = new Map<string, THREE.MeshStandardMaterial>();
    const outline = new THREE.LineBasicMaterial({ color: '#0a0a0a' });
    for (const g of sim.geoms()) {
      if (g.type === MJ_PLANE) continue;
      const isItem = this.itemBody.has(g.body);
      let geo: THREE.BufferGeometry | null = null;
      const [s0, s1, s2] = g.size;
      if (g.type === MJ_CAPSULE) {
        geo = new THREE.CapsuleGeometry(s0, s1 * 2, 4, 10);
        geo.rotateX(Math.PI / 2); // MuJoCo capsules run along local z
      } else if (g.type === MJ_SPHERE) geo = new THREE.SphereGeometry(s0, 16, 12);
      else if (g.type === MJ_ELLIPSOID) {
        geo = new THREE.SphereGeometry(1, 20, 12);
        geo.scale(s0, s1, s2);
      } else if (g.type === MJ_CYLINDER) {
        geo = new THREE.CylinderGeometry(s0, s0, s1 * 2, 28);
        geo.rotateX(Math.PI / 2); // MuJoCo cylinders run along local z
      } else if (g.type === MJ_BOX) geo = new THREE.BoxGeometry(s0 * 2, s1 * 2, s2 * 2);
      if (!geo) continue;
      let material: THREE.Material = g.body === this.pelvisIdx ? accent : mat;
      if (isItem) {
        const key = g.rgba.join(',');
        let m = itemMats.get(key);
        if (!m) {
          m = new THREE.MeshStandardMaterial({ color: new THREE.Color(g.rgba[0], g.rgba[1], g.rgba[2]), roughness: 0.55 });
          itemMats.set(key, m);
        }
        material = m;
      }
      const mesh = new THREE.Mesh(geo, material);
      mesh.position.set(...g.pos);
      mesh.quaternion.set(g.quat[1], g.quat[2], g.quat[3], g.quat[0]);
      this.bodies[g.body]!.add(mesh);
      if (isItem) {
        // a thin black outline keeps pale items (ice, cake) readable on the white floor
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 25), outline);
        mesh.add(edges);
      }
    }
    this.prev = new Float64Array(7 * sim.bodyCount);
    this.curr = new Float64Array(7 * sim.bodyCount);
    sim.bodyPoses(this.prev);
    sim.bodyPoses(this.curr);
    if (!this.fixedSize) addEventListener('resize', this.onResize);
    this.resize();
  }

  /** World point under a screen position, on the horizontal plane z = planeZ. Null if the ray misses it. */
  screenToGround(clientX: number, clientY: number, planeZ: number): THREE.Vector3 | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -(((clientY - rect.top) / rect.height) * 2 - 1));
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -planeZ);
    return ray.ray.intersectPlane(plane, new THREE.Vector3());
  }

  /** Where a world point is on screen, in CSS pixels relative to the viewport. */
  worldScreen(x: number, y: number, z: number): { x: number; y: number } {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height };
  }

  /** Tell the viewer how many pixels at the bottom of the screen the UI covers. */
  setBottomInset(px: number): void {
    this.insetTarget = Math.max(0, px);
  }

  private dims(): { w: number; h: number } {
    return this.fixedSize ? { w: this.fixedSize.width, h: this.fixedSize.height } : { w: this.host.clientWidth, h: this.host.clientHeight };
  }

  private applyInset(): void {
    const { w, h } = this.dims();
    if (this.inset === 0) this.camera.clearViewOffset();
    else this.camera.setViewOffset(w, h, 0, this.inset / 2, w, h);
    this.camera.updateProjectionMatrix();
  }

  /** Where a body is on screen, in CSS pixels relative to the viewport. */
  bodyScreen(body: number): { x: number; y: number } {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const v = this.bodies[body]!.position.clone().project(this.camera);
    return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height };
  }

  private floorFollow(): void {
    const floor = this.scene.children.find((o) => o instanceof THREE.Mesh && o.geometry instanceof THREE.PlaneGeometry);
    if (floor) floor.position.set(Math.round(this.target.x), 0, -0.001);
  }

  /** A white floor with a 1 m grid (and a finer 0.25 m one), as a repeating texture. */
  private makeFloor(): THREE.Mesh {
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const g = c.getContext('2d')!;
    g.fillStyle = '#f4f4f4';
    g.fillRect(0, 0, 512, 512);
    g.strokeStyle = '#dcdcdc';
    g.lineWidth = 2;
    for (let i = 1; i < 4; i++) {
      g.beginPath();
      g.moveTo(i * 128, 0);
      g.lineTo(i * 128, 512);
      g.moveTo(0, i * 128);
      g.lineTo(512, i * 128);
      g.stroke();
    }
    g.strokeStyle = '#9c9c9c';
    g.lineWidth = 4;
    g.strokeRect(0, 0, 512, 512);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(200, 200);
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    tex.colorSpace = THREE.SRGBColorSpace;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshBasicMaterial({ map: tex }));
    floor.position.z = -0.001;
    return floor;
  }

  resize(): void {
    const { w, h } = this.dims();
    this.renderer.setSize(w, h, !this.fixedSize);
    this.camera.aspect = w / h;
    this.applyInset();
  }

  /** Snap to the sim's current pose (new round), with no interpolation from the old one. */
  reset(sim: Sim): void {
    sim.bodyPoses(this.prev);
    sim.bodyPoses(this.curr);
    this.target.set(this.curr[7 * this.pelvisIdx]!, 0, 0.8);
  }

  /**
   * Show poses taken from elsewhere (a recorded replay) instead of a live sim: `prev` and `curr` are two
   * consecutive control steps in `Sim.bodyPoses` layout; `draw(alpha)` then blends between them.
   */
  setPoseFrame(prev: Float64Array, curr: Float64Array): void {
    this.prev.set(prev);
    this.curr.set(curr);
  }

  /** Put the follow camera on the pelvis at once (first frame of a clip), with no easing. */
  snapCamera(): void {
    this.target.set(this.curr[7 * this.pelvisIdx]!, this.followY ? this.curr[7 * this.pelvisIdx + 1]! : 0, 0.8);
  }

  /** Release the GL context and the canvas (an offscreen viewer is not needed any more). */
  dispose(): void {
    removeEventListener('resize', this.onResize);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  /** Call once per physics/control step with the fresh state. */
  push(sim: Sim): void {
    [this.prev, this.curr] = [this.curr, this.prev];
    sim.bodyPoses(this.curr);
  }

  /** alpha in [0, 1): how far between the previous and the current control step to draw. */
  draw(alpha: number): void {
    const p = this.prev;
    const c = this.curr;
    const qa = new THREE.Quaternion();
    const qb = new THREE.Quaternion();
    for (let b = 0; b < this.bodies.length; b++) {
      const o = this.bodies[b]!;
      const i = 7 * b;
      o.position.set(
        p[i]! + (c[i]! - p[i]!) * alpha,
        p[i + 1]! + (c[i + 1]! - p[i + 1]!) * alpha,
        p[i + 2]! + (c[i + 2]! - p[i + 2]!) * alpha,
      );
      qa.set(p[i + 4]!, p[i + 5]!, p[i + 6]!, p[i + 3]!);
      qb.set(c[i + 4]!, c[i + 5]!, c[i + 6]!, c[i + 3]!);
      o.quaternion.copy(qa.slerp(qb, alpha));
      o.visible = o.position.z < HIDE_ABOVE_Z;
    }
    if (Math.abs(this.insetTarget - this.inset) > 0.5) {
      this.inset += (this.insetTarget - this.inset) * 0.2;
      this.applyInset();
    } else if (this.inset !== this.insetTarget) {
      this.inset = this.insetTarget;
      this.applyInset();
    }
    // follow the pelvis from the side
    const pelvis = this.bodies[this.pelvisIdx]!.position;
    this.target.lerp(new THREE.Vector3(pelvis.x, this.followY ? pelvis.y : 0, 0.8), 0.08);
    // a tall narrow screen sees little of the floor ahead, so pull the camera back
    const back = Math.min(1.6, Math.max(1, 1.2 / this.camera.aspect));
    const k = this.cameraScale;
    this.camera.position.set(this.target.x + 1.2 * back * k, this.target.y - 4.2 * back * k, 1.5 + 0.4 * (back - 1));
    this.camera.lookAt(this.target);
    this.floorFollow();
    this.renderer.render(this.scene, this.camera);
  }
}
