/**
 * The robot's real visual meshes (decimated by tools/make_visual_meshes.py, ~38k triangles, ~0.65 MB).
 * Loaded once and cached; every Viewer (the game and the offscreen video one) shares the parsed data.
 * Bodies are addressed by the sim's body NAME, never by index.
 */
import * as THREE from 'three';

interface Part {
  mesh: string;
  color: string;
  /** Drawn on top of the shell with a depth offset (the yellow band): same surface, clipped out with a clean edge. */
  overlay: boolean;
  pos: [number, number, number];
  quat: [number, number, number, number]; // w x y z
  min: [number, number, number];
  size: [number, number, number];
  vertices: number;
  triangles: number;
  posOffset: number;
  normalOffset: number;
  indexOffset: number;
}

export interface RobotVisualData {
  bodies: Record<string, Part[]>;
  buffer: ArrayBuffer;
  triangles: number;
}

let cached: RobotVisualData | null = null;
let pending: Promise<RobotVisualData | null> | null = null;

/** Fetch and parse the manifest and the binary. Resolves to null when anything fails (the viewer then keeps its capsules). */
export function loadRobotVisual(): Promise<RobotVisualData | null> {
  if (cached) return Promise.resolve(cached);
  pending ??= (async () => {
    try {
      const base = import.meta.env.BASE_URL;
      const [manifestRes, binRes] = await Promise.all([fetch(`${base}model/g1_visual.json`), fetch(`${base}model/g1_visual.bin`)]);
      if (!manifestRes.ok || !binRes.ok) throw new Error('visual meshes not found');
      const manifest = (await manifestRes.json()) as { version: number; triangles: number; bodies: Record<string, Part[]> };
      if (manifest.version !== 1) throw new Error('unknown visual mesh version');
      cached = { bodies: manifest.bodies, buffer: await binRes.arrayBuffer(), triangles: manifest.triangles };
      return cached;
    } catch (e) {
      console.warn('robot meshes unavailable, drawing capsules instead:', e);
      pending = null;
      return null;
    }
  })();
  return pending;
}

/** The data if it is already loaded, else null. */
export function robotVisualIfLoaded(): RobotVisualData | null {
  return cached;
}

/**
 * One mesh per colour for a body: its parts are merged (local transform baked in), so a body costs one or two draw calls.
 * The materials come from `material(color)` so they are shared by every body.
 */
export function buildBodyMeshes(data: RobotVisualData, bodyName: string, material: (color: string, overlay: boolean) => THREE.Material): THREE.Mesh[] {
  const parts = data.bodies[bodyName];
  if (!parts) return [];
  const byColor = new Map<string, Part[]>();
  for (const p of parts) {
    const key = `${p.color}|${p.overlay ? 1 : 0}`;
    const list = byColor.get(key);
    if (list) list.push(p);
    else byColor.set(key, [p]);
  }
  const meshes: THREE.Mesh[] = [];
  const q = new THREE.Quaternion();
  const m = new THREE.Matrix4();
  const nm = new THREE.Matrix3();
  const v = new THREE.Vector3();
  for (const list of byColor.values()) {
    const nv = list.reduce((s, p) => s + p.vertices, 0);
    const nt = list.reduce((s, p) => s + p.triangles, 0);
    const positions = new Float32Array(3 * nv);
    const normals = new Float32Array(3 * nv);
    const indices = new Uint16Array(3 * nt);
    let vo = 0;
    let io = 0;
    for (const p of list) {
      const qpos = new Int16Array(data.buffer, p.posOffset, 3 * p.vertices);
      const qnrm = new Int8Array(data.buffer, p.normalOffset, 3 * p.vertices);
      const idx = new Uint16Array(data.buffer, p.indexOffset, 3 * p.triangles);
      q.set(p.quat[1], p.quat[2], p.quat[3], p.quat[0]);
      m.compose(new THREE.Vector3(...p.pos), q, new THREE.Vector3(1, 1, 1));
      nm.getNormalMatrix(m);
      for (let i = 0; i < p.vertices; i++) {
        for (let k = 0; k < 3; k++) v.setComponent(k, p.min[k]! + ((qpos[3 * i + k]! + 32768) / 65535) * p.size[k]!);
        v.applyMatrix4(m);
        positions.set([v.x, v.y, v.z], 3 * (vo + i));
        v.set(qnrm[3 * i]! / 127, qnrm[3 * i + 1]! / 127, qnrm[3 * i + 2]! / 127).applyMatrix3(nm).normalize();
        normals.set([v.x, v.y, v.z], 3 * (vo + i));
      }
      for (let i = 0; i < idx.length; i++) indices[io + i] = idx[i]! + vo;
      vo += p.vertices;
      io += idx.length;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeBoundingSphere();
    const overlay = list[0]!.overlay;
    const mesh = new THREE.Mesh(geo, material(list[0]!.color, overlay));
    mesh.castShadow = !overlay;
    meshes.push(mesh);
  }
  return meshes;
}
