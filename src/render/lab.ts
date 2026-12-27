/** The hall around the robot: a polished concrete floor, a concrete wall with columns, studio light, contact shadows, wind. Purely visual. */
import { ROBOT_PREFIX } from '../sim/world';
import * as THREE from 'three';
import { config } from '../config';
import { FORCE_GLSL, type ForceUniforms } from './forceShader';
import { CONCRETE_GLSL, concreteTexture } from './surfaces';

const C = config.colors;

const envCache = new WeakMap<THREE.WebGLRenderer, THREE.Texture>();

/**
 * What the metal reflects: the hall with its lamps, prefiltered once into a PMREM cube (no file, nothing
 * to download). A tall box at the side draws the silhouette, a low one far behind lies in the ice. z is up.
 */
export function studioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const hit = envCache.get(renderer);
  if (hit) return hit;
  const scene = new THREE.Scene();
  const unlit = (level: number, side: THREE.Side = THREE.FrontSide) =>
    new THREE.MeshBasicMaterial({ color: new THREE.Color(level, level, level), side, fog: false });
  const box = (w: number, d: number, h: number, pos: [number, number, number], level: number, side: THREE.Side = THREE.FrontSide) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, d, h), unlit(level, side));
    m.position.set(...pos);
    scene.add(m);
  };
  // the hall as the metal sees it: grey walls, a darker floor and ceiling, columns, and the lamps
  box(22, 18, 9, [0, 0, 3.6], 0.26, THREE.BackSide);
  box(22, 18, 0.1, [0, 0, -0.8], 0.16);
  box(22, 18, 0.1, [0, 0, 8], 0.07);
  for (const x of [-9, -3, 3, 9]) box(0.8, 0.8, 9, [x, 7, 3.6], 0.1);
  for (const x of [-7.5, -2.5, 2.5, 7.5]) box(0.8, 0.8, 9, [x, -8, 3.6], 0.06);
  const panel = (w: number, h: number, pos: [number, number, number], look: [number, number, number], level: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), unlit(level, THREE.DoubleSide));
    m.position.set(...pos);
    m.lookAt(...look);
    scene.add(m);
  };
  panel(3.2, 6, [-6, -4.5, 3], [0, 0, 1], 5.5); // key: tall, from the side the robot comes from
  panel(2, 6, [6.5, 3.5, 2.6], [0, 0, 1], 6); // edge light from behind on the other side
  panel(6, 1.6, [0, 1, 7.4], [0, 0, 0], 3); // overhead bank
  panel(12, 1.4, [0, 8.5, 2.6], [0, 0, 1], 1.5); // far and low: seen in the ice and on the tops of things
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

/** Background, fog, reflections and the two lights without a shadow. The key light with the shadow is SunShadow. */
export function addStudio(scene: THREE.Scene, renderer: THREE.WebGLRenderer): void {
  scene.background = new THREE.Color(C.room);
  scene.fog = new THREE.Fog(C.room, 11, 34);
  scene.environment = studioEnvironment(renderer);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;
  scene.add(new THREE.HemisphereLight('#f3f4f4', '#505254', 0.6));
  const edge = new THREE.DirectionalLight('#ffffff', 2.8);
  edge.position.set(5, 5.5, 4);
  scene.add(edge);
}

/** Size of the floor plane. It follows the robot; its marks are computed from the world position, so they stay put. */
const SPAN = 120;

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

/** What the floor mirrors (viewer.ts draws it); `uMirrorOn` 0 leaves the reflection of the lamps only. */
export interface MirrorUniforms {
  uMirror: { value: THREE.Texture | null };
  uMirrorM: { value: THREE.Matrix4 };
  uMirrorOn: { value: number };
  [k: string]: { value: unknown };
}
export const makeMirrorUniforms = (): MirrorUniforms => ({ uMirror: { value: null }, uMirrorM: { value: new THREE.Matrix4() }, uMirrorOn: { value: 0 } });

/** Light that falls from the lamps in pools, 6 m apart along the walk. */
const POOLS_GLSL = 'float pool(float x) { float t = 0.5 + 0.5 * cos((x - 1.0) * 1.0472); return t * t; }';

/**
 * The floor: polished concrete with stains, pores and cut joints, and a worn painted mark every metre. It mirrors the robot and
 * the lamps where it is polished, less where it is worn. A strong force on the robot also reaches the floor under it.
 */
export function makeFloor(force?: ForceUniforms, mirror: MirrorUniforms = makeMirrorUniforms()): THREE.Mesh {
  const mat = new THREE.MeshLambertMaterial({ color: '#ffffff' }); // its gloss is made below, for a fraction of the price of a general one
  const focus = { value: new THREE.Vector2() };
  mat.userData['uFocus'] = focus;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, force ?? {}, mirror, { uConcrete: { value: concreteTexture() }, uFocus: focus, uFloor: { value: new THREE.Color(C.floor) } });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;').replace('#include <project_vertex>', '#include <project_vertex>\nvWp = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
      varying vec3 vWp;
      uniform vec2 uFocus; uniform vec3 uFloor; uniform sampler2D uMirror; uniform mat4 uMirrorM; uniform float uMirrorOn;
      ${CONCRETE_GLSL}
      ${POOLS_GLSL}
      ${force ? FORCE_GLSL : ''}
      float bar(float x, float half_) { float w = max(fwidth(x), 1e-4); return clamp((half_ - abs(x)) / w + 0.5, 0.0, 1.0) * min(1.0, 2.0 * half_ / w); }
      vec3 floorC; float floorJoint;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        floorC = concreteAt(vWp.xy);
        float fd = distance(vWp.xy, uFocus);
        // joints cut every 4 m, painted marks on lines 5 m apart
        floorJoint = max(bar(mod(vWp.x + 2.6, 4.0) - 2.0, 0.006), bar(mod(vWp.y + 0.4, 4.0) - 2.0, 0.006));
        float my = mod(vWp.y - 0.95 + 2.5, 5.0) - 2.5;
        float paint = max(bar(mod(vWp.x + 0.5, 1.0) - 0.5, 0.012) * bar(my, 0.07), bar(mod(vWp.x + 2.5, 5.0) - 2.5, 0.018) * bar(my, 0.22));
        paint *= smoothstep(-0.2, -0.02, floorC.z) * 0.7;
        vec3 fc = uFloor * clamp(1.0 + floorC.z * 1.25, 0.4, 1.6);
        fc = mix(fc, vec3(0.62), paint) * (1.0 - 0.72 * floorJoint);
        diffuseColor.rgb = fc * (0.56 + 0.16 * pool(vWp.x) + 0.34 * exp(-fd * fd * 0.1));`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        #ifdef LITE
        const float bumpNear = 0.0;
        #else
        float bumpNear = 1.0 - smoothstep(3.0, 14.0, vViewPosition.z);
        #endif
        #ifndef LITE
        normal = normalize((viewMatrix * vec4(normalize(vec3(floorC.xy * 0.5 * bumpNear, 1.0)), 0.0)).xyz);
        #endif`)
      .replace('#include <opaque_fragment>', `
        float rough = clamp(0.38 - floorC.z * 0.9 + 0.3 * floorJoint, 0.16, 0.95);
        vec3 wn = normalize(vec3(floorC.xy * 0.03 * bumpNear, 1.0));
        vec3 rd = reflect(normalize(vWp - cameraPosition), wn);
        float fres = 0.04 + 0.96 * pow(1.0 - clamp(rd.z, 0.0, 1.0), 5.0);
        // the lamps: two rows of long boxes under the ceiling, softer where the floor is worn
        vec2 lp = vWp.xy + rd.xy * (6.0 / max(rd.z, 0.05));
        vec2 lq = abs(vec2(mod(lp.x + 2.0, 6.0) - 3.0, abs(lp.y - 9.0) - 4.0)) - vec2(1.7, 0.25);
        float ls = 1.6 + 2.4 * rough;
        float lamps = (1.0 - smoothstep(-1.2, ls, lq.x)) * (1.0 - smoothstep(-0.5, ls, lq.y)) / (1.0 + 2.0 * rough);
        outgoingLight += (vec3(0.2) + 2.6 * lamps) * fres * (1.0 - 0.7 * rough);
        // only near the robot, where there is something to mirror
        if (uMirrorOn > 0.0 && fd < 4.5) {
          vec4 mp = uMirrorM * vec4(vWp, 1.0);
          vec2 muv = mp.xy / mp.w + floorC.xy * 0.012;
          // the farther from the contact, the softer: a few taps, wider below
          vec4 mc = vec4(0.0);
          float r = 0.004 + 0.02 * rough;
          #ifdef LITE
          mc = 0.5 * (texture2D(uMirror, muv + vec2(0.3, 1.0) * r) + texture2D(uMirror, muv - vec2(0.3, 1.0) * r));
          #else
          for (int i = 0; i < 4; i++) { float a = float(i) * 2.4; mc += texture2D(uMirror, muv + vec2(cos(a), sin(a) * 1.7) * r * sqrt((float(i) + 0.5) / 4.0)); }
          mc /= 4.0;
          #endif
          float mf = 0.2 + 0.8 * pow(1.0 - clamp(rd.z, 0.0, 1.0), 3.0);
          outgoingLight = mix(outgoingLight, mc.rgb / max(mc.a, 1e-3), mc.a * mf * uMirrorOn * (1.0 - smoothstep(0.2, 0.85, rough)) * 0.85);
        }
        #include <opaque_fragment>`);
    if (force) sh.fragmentShader = sh.fragmentShader.replace('#include <fog_fragment>', 'gl_FragColor.rgb += forceSpill(vWp);\n#include <fog_fragment>');
  };
  mat.customProgramCacheKey = () => `floor:${!!force}`;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(SPAN, SPAN), mat);
  floor.position.z = -0.001;
  floor.receiveShadow = true;
  floor.name = 'floor';
  floor.renderOrder = 1; // after the robot: what it covers is not shaded
  return floor;
}

/** Where the wall stands, metres to the left of the walk. */
const WALL_Y = 10;
/** The wall stands still. Only a robot that has wandered this close to it (rare: a survivor walking off at an angle) moves it on. */
const WALL_MIN = 2.5;
const COLUMN_EVERY = 6;

/** The far side of the hall: a cast concrete wall in panels and a row of columns in front of it. Its parts stay put in the world along the walk. */
export class Hall {
  readonly object = new THREE.Group();
  private readonly wall: THREE.Mesh;
  private readonly columns = new THREE.Group();

  constructor() {
    const concrete = (key: string, tone: string, glsl: string) => {
      const m = new THREE.MeshLambertMaterial({ color: tone }) // no gloss: cheap, and it fills half the screen;
      m.onBeforeCompile = (sh) => {
        sh.uniforms['uConcrete'] = { value: concreteTexture() };
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;').replace('#include <project_vertex>', '#include <project_vertex>\nvWp = (modelMatrix * vec4(transformed, 1.0)).xyz;');
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', `#include <common>\nvarying vec3 vWp;\n${CONCRETE_GLSL}\n${POOLS_GLSL}
          float groove(float x, float h) { return 1.0 - smoothstep(h * 0.5, h, abs(x)); }`)
          .replace('#include <color_fragment>', `#include <color_fragment>\n${glsl}`)
          .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(normal + (viewMatrix * vec4(cc.x * 0.35, 0.0, cc.y * 0.35, 0.0)).xyz);');
      };
      m.customProgramCacheKey = () => `hall:${key}`;
      return m;
    };
    const wallMat = concrete('wall', '#6a6c6d', `
      vec3 cc = concreteAt(vWp.xz * 0.8);
      vec2 cell = floor(vec2(vWp.x / 3.0, vWp.z / 1.5));
      float shade = fract(sin(dot(cell, vec2(12.99, 78.23))) * 43758.5) - 0.5;
      vec2 in_ = vec2(mod(vWp.x, 3.0), mod(vWp.z, 1.5));
      float seam = max(groove(min(in_.x, 3.0 - in_.x), 0.022), groove(min(in_.y, 1.5 - in_.y), 0.018));
      // the four holes the casting leaves in every panel
      vec2 hole = vec2(abs(in_.x - 1.5) - 0.95, abs(in_.y - 0.75) - 0.4);
      float holes = 1.0 - smoothstep(0.018, 0.03, length(hole));
      float lamp = pool(vWp.x) * exp(-pow((vWp.z - 2.2) * 0.5, 2.0));
      diffuseColor.rgb *= clamp(1.0 + cc.z * 1.3 + shade * 0.14, 0.4, 1.6) * (1.0 - 0.6 * max(seam, holes));
      diffuseColor.rgb *= (0.5 + 0.85 * lamp) * (0.45 + 0.55 * smoothstep(0.0, 0.9, vWp.z)) * (1.0 - 0.75 * smoothstep(3.0, 7.0, vWp.z));`);
    this.wall = new THREE.Mesh(new THREE.PlaneGeometry(SPAN, 12), wallMat);
    this.wall.rotation.x = Math.PI / 2; // faces the camera, -y
    this.wall.position.z = 6;
    const colMat = concrete('column', '#5c5e5f', `
      vec3 cc = concreteAt(vec2(vWp.x + vWp.y, vWp.z) * 1.1);
      diffuseColor.rgb *= clamp(1.0 + cc.z * 1.2, 0.4, 1.6) * (0.4 + 0.6 * smoothstep(0.0, 0.7, vWp.z)) * (1.0 - 0.7 * smoothstep(2.6, 6.0, vWp.z));`);
    const geo = new THREE.BoxGeometry(0.8, 0.8, 12);
    for (let i = -4; i <= 4; i++) {
      const c = new THREE.Mesh(geo, colMat);
      c.position.set(i * COLUMN_EVERY, -1.1, 6);
      this.columns.add(c);
    }
    this.wall.renderOrder = 3; // last of the solid things
    this.columns.children.forEach((c) => (c.renderOrder = 2));
    this.object.add(this.wall, this.columns);
  }

  follow(target: THREE.Vector3): void {
    const y = Math.max(WALL_Y, target.y + WALL_MIN);
    this.wall.position.set(target.x, y, 6);
    this.columns.position.set((Math.round((target.x - 4) / COLUMN_EVERY)) * COLUMN_EVERY + 4, y, 0);
  }
}

/** One soft blob under a body: radius (m) and strength at the floor, how high the body's own origin sits above its lowest point, and the height (m) at which it has faded out. */
export interface BlobSpec { radius: number; strength: number; lift: number; fade: number; fadeNoMap?: number }
/** `named` blobs belong to a body by name. `fallback` ones are only drawn when the shadow map is off (it gives them their shadow otherwise). */
export interface NamedBlob extends BlobSpec { name: string; fallback?: boolean }

/** The robot's bodies that get a contact blob. The feet, knees and pelvis ground the robot under the sun's shadow; the rest only matter without it. */
const ROBOT_BLOBS: readonly NamedBlob[] = [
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
export const CONTACT_BODIES: readonly NamedBlob[] = ROBOT_PREFIX.flatMap((p) => ROBOT_BLOBS.map((b) => ({ ...b, name: b.name.replace('robot/', p) })));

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
  bowl: { radius: 0.12, strength: 0.4, lift: 0.1, fade: 0.3, fadeNoMap: 2.2 },
  crate: { radius: 0.27, strength: 0.34, lift: 0.13, fade: 0.3, fadeNoMap: 2.2 },
  swing: { radius: 0.2, strength: 0.2, lift: 0.4, fade: 0.8, fadeNoMap: 2.2 },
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

/** A few thin steel-grey lines blown along the wind direction while a gust lasts. One draw call. */
export class WindStreaks {
  readonly object: THREE.LineSegments;
  private readonly count = 11;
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
    this.material = new THREE.LineBasicMaterial({ color: C.steel, transparent: true, opacity: 0, depthWrite: false });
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
    this.material.opacity = Math.min(0.55, strength * 0.6);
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
