/**
 * The robot's real visual meshes (decimated and split into materials by tools/make_visual_meshes.py, thinned out by
 * scripts/simplify-robot.mjs)
 * and the materials they are drawn with. Loaded once and cached; every Viewer (the game and the offscreen video one)
 * shares the parsed data. Bodies are addressed by the sim's body NAME, never by index.
 *
 * Look: worn brushed steel, graphite housings and joints, dark rubber (hands, soles) and a dark face opening. No marking, no
 * color: the only color on the robot is the force light (forceShader.ts). Every vertex carries a baked ambient-occlusion
 * value; it darkens the indirect light and, a little, the direct light.
 */
import * as THREE from 'three';
import { makeForceUniforms, metal, type ForceUniforms } from './forceShader';

type MaterialName = 'shell' | 'graphite' | 'metal' | 'rubber' | 'accent' | 'visor';

interface Part {
  mesh: string;
  mat: MaterialName;
  /** Drawn on top of the shell with a depth offset (the band round the waist): same surface, clipped out with a clean edge. */
  overlay: boolean;
  pos: [number, number, number];
  quat: [number, number, number, number]; // w x y z
  min: [number, number, number];
  size: [number, number, number];
  vertices: number;
  triangles: number;
  posOffset: number;
  normalOffset: number;
  aoOffset: number;
  indexOffset: number;
  /** A second, very coarse index list over the same vertices (scripts/simplify-robot.mjs). */
  coarseOffset: number;
  coarseTriangles: number;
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
      if (manifest.version !== 3) throw new Error('unknown visual mesh version');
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

/** The materials of the robot, made once per renderer (each has its own force light). */
export interface RobotMaterials {
  shell: THREE.Material;
  graphite: THREE.Material;
  metal: THREE.Material;
  rubber: THREE.Material;
  accent: THREE.Material;
  /** The inside of the helmet, seen through its face opening. */
  visor: THREE.Material;
  force: ForceUniforms;
}

const materialCache = new WeakMap<THREE.WebGLRenderer, RobotMaterials>();

export function robotMaterials(renderer: THREE.WebGLRenderer): RobotMaterials {
  const hit = materialCache.get(renderer);
  if (hit) return hit;
  const force = makeForceUniforms();
  const std = (p: THREE.MeshStandardMaterialParameters, rim: number, wear: number) =>
    metal(new THREE.MeshStandardMaterial(p), { ao: 0.45, rim, wear, force });
  const made: RobotMaterials = {
    shell: std({ color: '#cdd1d4', roughness: 0.32, metalness: 0.82, envMapIntensity: 1.55 }, 0.3, 0.5),
    graphite: std({ color: '#6d757b', roughness: 0.46, metalness: 0.75, envMapIntensity: 1.3 }, 0.3, 0.6),
    metal: std({ color: '#c3c8cd', roughness: 0.24, metalness: 1, envMapIntensity: 1.25 }, 0.2, 0.8),
    // double sided: the helmet's thin face frame is a single sheet in places and must not show the room through it
    rubber: std({ color: '#40464b', roughness: 0.8, metalness: 0, side: THREE.DoubleSide }, 0.3, 0.5),
    accent: std({
      color: '#626a70',
      roughness: 0.5,
      metalness: 0.5,
      // an overlay lies on the shell's own surface: pull it towards the camera so it wins the depth test
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }, 0.3, 0.6),
    visor: std({ color: '#14171a', roughness: 0.45, metalness: 0.2 }, 0.3, 0.4),
    force,
  };
  materialCache.set(renderer, made);
  return made;
}

/** Everything that is drawn of one robot. `full` is what the camera sees, `coarse` casts the shadow and shows in the floor. */
export interface RobotMeshes {
  full: THREE.SkinnedMesh[];
  coarse: THREE.SkinnedMesh;
}

interface Merged {
  full: { geometry: THREE.BufferGeometry; material: MaterialName }[];
  coarse: THREE.BufferGeometry;
}
let merged: Merged | null = null;
/** The bodies in the order of the bones, without the robot's prefix. */
let boneNames: string[] = [];

/**
 * The robot as one mesh per material, whatever number of bodies it has. Its parts stay rigid: every vertex follows exactly one
 * bone, its body, so the whole robot costs a handful of draw calls. The geometry is shared by all robots and all viewers.
 */
function merge(data: RobotVisualData): Merged {
  if (merged) return merged;
  boneNames = Object.keys(data.bodies);
  const groups = new Map<MaterialName, { p: Part; bone: number }[]>();
  boneNames.forEach((name, bone) => {
    for (const p of data.bodies[name]!) {
      const g = groups.get(p.mat);
      if (g) g.push({ p, bone });
      else groups.set(p.mat, [{ p, bone }]);
    }
  });
  const q = new THREE.Quaternion();
  const m = new THREE.Matrix4();
  const nm = new THREE.Matrix3();
  const v = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const at = new THREE.Vector3();
  const build = (list: { p: Part; bone: number }[], coarse: boolean): THREE.BufferGeometry => {
    const tris = (p: Part) => (coarse ? p.coarseTriangles : p.triangles);
    const nv = list.reduce((s, x) => s + x.p.vertices, 0);
    const positions = new Float32Array(3 * nv);
    const normals = new Int8Array(4 * nv);
    const ao = new Uint8Array(nv);
    const bones = new Uint8Array(4 * nv);
    const weights = new Uint8Array(4 * nv);
    const indices = new Uint32Array(3 * list.reduce((s, x) => s + tris(x.p), 0));
    let vo = 0;
    let io = 0;
    for (const { p, bone } of list) {
      const qpos = new Int16Array(data.buffer, p.posOffset, 3 * p.vertices);
      const qnrm = new Int8Array(data.buffer, p.normalOffset, 3 * p.vertices);
      ao.set(new Uint8Array(data.buffer, p.aoOffset, p.vertices), vo);
      const idx = new Uint16Array(data.buffer, coarse ? p.coarseOffset : p.indexOffset, 3 * tris(p));
      q.set(p.quat[1], p.quat[2], p.quat[3], p.quat[0]);
      m.compose(at.set(...p.pos), q, one);
      nm.getNormalMatrix(m);
      for (let i = 0; i < p.vertices; i++) {
        for (let k = 0; k < 3; k++) v.setComponent(k, p.min[k]! + ((qpos[3 * i + k]! + 32768) / 65535) * p.size[k]!);
        v.applyMatrix4(m).toArray(positions, 3 * (vo + i));
        v.set(qnrm[3 * i]! / 127, qnrm[3 * i + 1]! / 127, qnrm[3 * i + 2]! / 127).applyMatrix3(nm).normalize().multiplyScalar(127);
        normals.set([Math.round(v.x), Math.round(v.y), Math.round(v.z), 0], 4 * (vo + i));
        bones[4 * (vo + i)] = bone;
        weights[4 * (vo + i)] = 255;
      }
      for (let i = 0; i < idx.length; i++) indices[io + i] = idx[i]! + vo;
      vo += p.vertices;
      io += idx.length;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 4, true));
    geo.setAttribute('aoAttr', new THREE.BufferAttribute(ao, 1, true));
    geo.setAttribute('skinIndex', new THREE.BufferAttribute(bones, 4));
    geo.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4, true));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    return geo;
  };
  // the coarse one is a single mesh; thin chrome and the band round the waist would only add noise to a shadow
  const solid = [...groups].filter(([k]) => k !== 'accent' && k !== 'metal').flatMap(([, l]) => l);
  merged = { full: [...groups].map(([material, list]) => ({ material, geometry: build(list, false) })), coarse: build(solid, true) };
  return merged;
}

/** A robot whose bones are the given bodies. `boneOf` finds the body by its name without the robot's prefix. */
export function buildRobot(data: RobotVisualData, boneOf: (name: string) => THREE.Bone, materials: RobotMaterials): RobotMeshes {
  const parts = merge(data);
  const bones = boneNames.map((n) => boneOf(n.replace('robot/', '')));
  // vertices are in the frame of their body, so the bind pose is the identity
  const skeleton = new THREE.Skeleton(bones, bones.map(() => new THREE.Matrix4()));
  const make = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
    const mesh = new THREE.SkinnedMesh(geometry, material);
    mesh.bindMode = THREE.DetachedBindMode;
    mesh.bind(skeleton, new THREE.Matrix4());
    mesh.frustumCulled = false; // it is always in view, and its bounds follow the bones
    mesh.matrixAutoUpdate = false;
    return mesh;
  };
  const full = parts.full.map((g) => {
    const mesh = make(g.geometry, materials[g.material]);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    return mesh;
  });
  const coarse = make(parts.coarse, materials.graphite);
  coarse.castShadow = true;
  coarse.visible = false;
  return { full, coarse };
}
