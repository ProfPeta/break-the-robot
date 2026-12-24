/** Draws the simulation. Reads state only; never writes to the sim. */
import * as THREE from 'three';
import type { Sim } from '../sim/sim';

const MJ_PLANE = 0;
const MJ_SPHERE = 2;
const MJ_CAPSULE = 3;
const MJ_BOX = 6;

export class Viewer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(45, 1, 0.05, 200);
  private readonly bodies: THREE.Object3D[] = [];
  private prev: Float64Array;
  private curr: Float64Array;
  private target = new THREE.Vector3(0, 0, 0.8);
  private readonly pelvisIdx: number;

  constructor(private readonly host: HTMLElement, sim: Sim) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    host.appendChild(this.renderer.domElement);
    this.scene.background = new THREE.Color('#ffffff');
    this.camera.up.set(0, 0, 1);
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#c8c8c8', 1.6));
    const sun = new THREE.DirectionalLight('#ffffff', 1.4);
    sun.position.set(3, -4, 6);
    this.scene.add(sun);
    const grid = new THREE.GridHelper(400, 400, '#b5b5b5', '#dcdcdc');
    grid.rotation.x = Math.PI / 2;
    this.scene.add(grid);

    this.pelvisIdx = sim.pelvisBody;
    for (let b = 0; b < sim.bodyCount; b++) {
      const o = new THREE.Object3D();
      this.bodies.push(o);
      this.scene.add(o);
    }
    const mat = new THREE.MeshStandardMaterial({ color: '#d9d9d9', roughness: 0.6 });
    const accent = new THREE.MeshStandardMaterial({ color: '#FFD100', roughness: 0.5 });
    for (const g of sim.geoms()) {
      if (g.type === MJ_PLANE) continue;
      let geo: THREE.BufferGeometry | null = null;
      if (g.type === MJ_CAPSULE) {
        geo = new THREE.CapsuleGeometry(g.size[0], g.size[1] * 2, 4, 10);
        geo.rotateX(Math.PI / 2); // MuJoCo capsules run along local z
      } else if (g.type === MJ_SPHERE) geo = new THREE.SphereGeometry(g.size[0], 16, 12);
      else if (g.type === MJ_BOX) geo = new THREE.BoxGeometry(g.size[0] * 2, g.size[1] * 2, g.size[2] * 2);
      if (!geo) continue;
      const mesh = new THREE.Mesh(geo, g.body === this.pelvisIdx ? accent : mat);
      mesh.position.set(...g.pos);
      mesh.quaternion.set(g.quat[1], g.quat[2], g.quat[3], g.quat[0]);
      this.bodies[g.body]!.add(mesh);
    }
    this.prev = new Float64Array(7 * sim.bodyCount);
    this.curr = new Float64Array(7 * sim.bodyCount);
    sim.bodyPoses(this.prev);
    sim.bodyPoses(this.curr);
    addEventListener('resize', () => this.resize());
    this.resize();
  }

  resize(): void {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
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
    }
    // follow the pelvis from the side
    const pelvis = this.bodies[this.pelvisIdx]!.position;
    this.target.lerp(new THREE.Vector3(pelvis.x, 0, 0.8), 0.08);
    this.camera.position.set(this.target.x + 1.2, -4.2, 1.5);
    this.camera.lookAt(this.target);
    this.renderer.render(this.scene, this.camera);
  }
}
