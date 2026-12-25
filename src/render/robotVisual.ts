/**
 * The robot's real visual meshes (decimated and split into materials by tools/make_visual_meshes.py, ~97k triangles, ~1.7 MB)
 * and the materials they are drawn with. Loaded once and cached; every Viewer (the game and the offscreen video one)
 * shares the parsed data. Bodies are addressed by the sim's body NAME, never by index.
 *
 * Look: a matte warm-white shell, graphite actuator housings and joints, rubber (hands, soles), satin metal pins,
 * a glossy black visor (the inside of the helmet's face opening), and one yellow accent as marking only. Every vertex carries a baked
 * ambient-occlusion value; it darkens the indirect light and, a little, the direct light.
 */
import * as THREE from 'three';
import { studioEnvironment } from './lab';

type MaterialName = 'shell' | 'graphite' | 'metal' | 'rubber' | 'accent' | 'visor';

interface Part {
  mesh: string;
  mat: MaterialName;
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
  aoOffset: number;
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
      if (manifest.version !== 2) throw new Error('unknown visual mesh version');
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

/** The materials of the robot, made once per renderer (the studio reflection map lives in that renderer's GL context). */
export interface RobotMaterials {
  shell: THREE.Material;
  graphite: THREE.Material;
  metal: THREE.Material;
  rubber: THREE.Material;
  accent: THREE.Material;
  /** The inside of the helmet, seen through its face opening. */
  visor: THREE.Material;
}

const materialCache = new WeakMap<THREE.WebGLRenderer, RobotMaterials>();

/**
 * Baked ambient occlusion rides on a per-vertex attribute. It scales the indirect light (hemisphere, studio reflections)
 * fully and the direct light a little, which is what a real crevice does at this resolution.
 */
function withVertexAo(m: THREE.MeshStandardMaterial, direct = 0.45): THREE.MeshStandardMaterial {
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aoAttr;\nvarying float vAo;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAo = aoAttr;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vAo;')
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
         reflectedLight.indirectDiffuse *= vAo;
         reflectedLight.indirectSpecular *= vAo * vAo;
         reflectedLight.directDiffuse *= mix(1.0, vAo, ${direct.toFixed(2)});
         reflectedLight.directSpecular *= mix(1.0, vAo, ${direct.toFixed(2)});`,
      );
  };
  return m;
}

export function robotMaterials(renderer: THREE.WebGLRenderer): RobotMaterials {
  const hit = materialCache.get(renderer);
  if (hit) return hit;
  const envMap = studioEnvironment(renderer);
  // `lit` materials sample the prefiltered studio map (costly per pixel: metal and the visor, which are small on screen);
  // the matte ones get their soft sheen from the sun and the hemisphere light alone
  const std = (p: THREE.MeshStandardMaterialParameters, lit = false) => withVertexAo(new THREE.MeshStandardMaterial(lit ? { envMap, ...p } : p));
  const made: RobotMaterials = {
    shell: std({ color: '#e9e7e2', roughness: 0.34, metalness: 0 }),
    graphite: std({ color: '#2b2e32', roughness: 0.42, metalness: 0.2 }),
    metal: std({ color: '#a9adb3', roughness: 0.36, metalness: 0.95, envMapIntensity: 0.5 }, true),
    // double sided: the helmet's thin face frame is a single sheet in places and must not show the white lab through it
    rubber: std({ color: '#222326', roughness: 0.78, metalness: 0, side: THREE.DoubleSide }),
    accent: std({
      color: '#FFDA1A',
      roughness: 0.42,
      metalness: 0,
      // an overlay lies on the shell's own surface: pull it towards the camera so it wins the depth test
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
    visor: std({ color: '#050506', roughness: 0.28, metalness: 0, envMapIntensity: 0.3 }, true),
  };
  materialCache.set(renderer, made);
  return made;
}

/**
 * One mesh per material for a body: its parts are merged (local transform baked in), so a body costs a few draw calls.
 */
export function buildBodyMeshes(data: RobotVisualData, bodyName: string, materials: RobotMaterials): THREE.Mesh[] {
  const parts = data.bodies[bodyName];
  if (!parts) return [];
  const groups = new Map<string, { material: THREE.Material; parts: Part[]; shadow: boolean }>();
  const add = (key: string, material: THREE.Material, shadow: boolean, p: Part) => {
    const g = groups.get(key);
    if (g) g.parts.push(p);
    else groups.set(key, { material, parts: [p], shadow });
  };
  for (const p of parts) add(p.mat, materials[p.mat], !p.overlay, p);
  const meshes: THREE.Mesh[] = [];
  const q = new THREE.Quaternion();
  const m = new THREE.Matrix4();
  const nm = new THREE.Matrix3();
  const v = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const at = new THREE.Vector3();
  for (const group of groups.values()) {
    const list = group.parts;
    const nv = list.reduce((s, p) => s + p.vertices, 0);
    const nt = list.reduce((s, p) => s + p.triangles, 0);
    const positions = new Float32Array(3 * nv);
    const normals = new Float32Array(3 * nv);
    const ao = new Uint8Array(nv);
    const indices = new Uint16Array(3 * nt);
    let vo = 0;
    let io = 0;
    for (const p of list) {
      const qpos = new Int16Array(data.buffer, p.posOffset, 3 * p.vertices);
      const qnrm = new Int8Array(data.buffer, p.normalOffset, 3 * p.vertices);
      ao.set(new Uint8Array(data.buffer, p.aoOffset, p.vertices), vo);
      const idx = new Uint16Array(data.buffer, p.indexOffset, 3 * p.triangles);
      q.set(p.quat[1], p.quat[2], p.quat[3], p.quat[0]);
      m.compose(at.set(...p.pos), q, one);
      nm.getNormalMatrix(m);
      for (let i = 0; i < p.vertices; i++) {
        for (let k = 0; k < 3; k++) v.setComponent(k, p.min[k]! + ((qpos[3 * i + k]! + 32768) / 65535) * p.size[k]!);
        v.applyMatrix4(m);
        positions[3 * (vo + i)] = v.x;
        positions[3 * (vo + i) + 1] = v.y;
        positions[3 * (vo + i) + 2] = v.z;
        v.set(qnrm[3 * i]! / 127, qnrm[3 * i + 1]! / 127, qnrm[3 * i + 2]! / 127).applyMatrix3(nm).normalize();
        normals[3 * (vo + i)] = v.x;
        normals[3 * (vo + i) + 1] = v.y;
        normals[3 * (vo + i) + 2] = v.z;
      }
      for (let i = 0; i < idx.length; i++) indices[io + i] = idx[i]! + vo;
      vo += p.vertices;
      io += idx.length;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setAttribute('aoAttr', new THREE.BufferAttribute(ao, 1, true));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, group.material);
    mesh.castShadow = group.shadow && group.material !== materials.metal;
    mesh.receiveShadow = true;
    meshes.push(mesh);
  }
  return meshes;
}
