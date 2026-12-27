/** The force light on the GPU: the falloff of `pressure.ts` around each contact point, painted onto the metal it lands on. */
import * as THREE from 'three';
import { METAL_GLSL, metalTexture } from './surfaces';
import { FALLOFF, MAX_LIGHTS, coverOf, reachOf } from './pressure';

/** Longest reach of the light, metres: a force at the limit covers the whole robot. */
export const REACH_M = 1.6;

export interface ForceUniforms {
  /** xyz: contact point in the world; w: how far the light reaches (0 = no light). */
  uForce: { value: THREE.Vector4[] };
  /** x: how strongly it covers the metal; y: how much indigo is left beyond its edge; z: 1 for the ground. */
  uForceK: { value: THREE.Vector3[] };
  /** 0 while no light is on: every pixel skips the loop. */
  uForceOn: { value: number };
  [k: string]: { value: unknown };
}

export function makeForceUniforms(): ForceUniforms {
  return {
    uForce: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4(0, 0, 0, 0)) },
    uForceK: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3()) },
    uForceOn: { value: 0 },
  };
}

export function setForceLight(u: ForceUniforms, i: number, pos: THREE.Vector3 | null, p: number, ground: boolean): void {
  if (!pos || p <= 0.002) {
    u.uForce.value[i]!.w = 0;
    u.uForceOn.value = u.uForce.value.some((f) => f.w > 0) ? 1 : 0;
    return;
  }
  u.uForce.value[i]!.set(pos.x, pos.y, pos.z, REACH_M * reachOf(p));
  u.uForceOn.value = 1;
  u.uForceK.value[i]!.set(coverOf(p), Math.max(0, (p - 0.93) / 0.07), ground ? 1 : 0);
}

const vec = (hex: string) => `vec3(${[1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(5)).join(', ')})`;
const ramp = FALLOFF.slice(1)
  .map(([u, hex], i) => `  if (u <= ${u.toFixed(3)}) return mix(${vec(FALLOFF[i]![1])}, ${vec(hex)}, (u - ${FALLOFF[i]![0].toFixed(3)}) / ${(u - FALLOFF[i]![0]).toFixed(3)});`)
  .join('\n');

/** Colours are in sRGB, as in config.ts: apply after the colour-space conversion. */
export const FORCE_GLSL = `
uniform vec4 uForce[${MAX_LIGHTS}];
uniform vec3 uForceK[${MAX_LIGHTS}];
uniform float uForceOn;
vec3 forceRamp(float u) {
${ramp}
  return ${vec(FALLOFF.at(-1)![1])};
}
// the metal under every light: weaker lights first, so the strongest hit stays readable
vec3 forceTint(vec3 base, vec3 wp) {
  if (uForceOn < 0.5) return base;
  float lum = dot(base, vec3(0.299, 0.587, 0.114));
  float form = 0.74 + 0.5 * smoothstep(0.05, 0.75, lum); // the shape of the metal stays visible inside the light
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    vec4 f = uForce[i];
    if (f.w <= 0.0) continue;
    float u = distance(wp, f.xyz) / f.w;
    float k = uForceK[i].x * (u < 0.8 ? 1.0 : mix(1.0, uForceK[i].y, min(1.0, (u - 0.8) / 0.2)));
    if (k > 0.0) base = mix(base, min(vec3(1.0), forceRamp(u) * form), k);
  }
  return base;
}
// what reaches the floor: only the player's force, weaker, and none where the floor turns away from it
vec3 forceSpill(vec3 wp) {
  vec3 sum = vec3(0.0);
  if (uForceOn < 0.5) return sum;
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    vec4 f = uForce[i];
    if (f.w <= 0.0 || uForceK[i].z > 0.5) continue;
    vec3 d = f.xyz - wp;
    float l = length(d);
    float u = l / f.w;
    if (u < 1.0) sum += forceRamp(u) * uForceK[i].x * (1.0 - smoothstep(0.35, 1.0, u)) * max(0.0, d.z / l) * 0.6;
  }
  return sum;
}`;

export interface MetalOptions {
  /** Baked ambient occlusion on the vertices: how much it darkens the direct light (the indirect light takes all of it). */
  ao?: number;
  /** Strength of the soft edge light that draws the silhouette against the dark. */
  rim?: number;
  /** Worn surface: brushed lines, smudges and scratches. 1 = steel that has been used, 0 or left out = plain. */
  wear?: number;
  /** Receives the force light. Items do not: only the robot shows force. */
  force?: ForceUniforms;
}

/** Adds the edge light, the baked occlusion and the force light to a standard material. */
export function metal<T extends THREE.MeshStandardMaterial>(m: T, o: MetalOptions): T {
  m.onBeforeCompile = (shader) => {
    if (o.force) Object.assign(shader.uniforms, o.force);
    const ao = o.ao !== undefined;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWp;\nvarying vec3 vOp;\n${ao ? 'attribute float aoAttr;\nvarying float vAo;' : ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\nvWp = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvOp = position;\n${ao ? 'vAo = aoAttr;' : ''}`);
    let f = shader.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vWp;\nvarying vec3 vOp;\n${ao ? 'varying float vAo;' : ''}\n${o.force ? FORCE_GLSL : ''}`);
    if (o.wear) {
      const k = o.wear.toFixed(2);
      shader.uniforms['uMetal'] = { value: metalTexture() };
      shader.vertexShader = shader.vertexShader.replace('varying vec3 vOp;', 'varying vec3 vOp;\nvarying vec3 vOn;').replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvOn = objectNormal;');
      f = f
        .replace('varying vec3 vOp;', `varying vec3 vOp;\nvarying vec3 vOn;\n${METAL_GLSL}`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        vec3 md = metalDetail(vOp, vOn) * ${k};
        roughnessFactor = clamp(roughnessFactor + md.x * 0.45 + md.y * 0.5 - md.z * 0.1, 0.06, 1.0);
        diffuseColor.rgb *= clamp(1.0 + md.x * 0.22 + md.y * 0.34 + md.z * 0.22, 0.3, 1.5);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        #ifndef LITE
        {
          // the same lines as relief, from how they change across the screen
          vec3 dpx = dFdx(vViewPosition), dpy = dFdy(vViewPosition);
          float h = (md.x * 0.5 + md.y * 0.8 - md.z) * 0.0011;
          vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx);
          float det = dot(dpx, r1);
          float near = 1.0 - smoothstep(0.002, 0.012, length(dpx));
          normal = normalize(max(abs(det), 1e-12) * normal - near * sign(det) * (dFdx(h) * r1 + dFdy(h) * r2) * -1.0);
        }
        #endif`);
    }
    if (ao)
      f = f.replace('#include <aomap_fragment>', `#include <aomap_fragment>
        reflectedLight.indirectDiffuse *= vAo;
        reflectedLight.indirectSpecular *= vAo * vAo;
        reflectedLight.directDiffuse *= mix(1.0, vAo, ${o.ao!.toFixed(2)});
        reflectedLight.directSpecular *= mix(1.0, vAo, ${o.ao!.toFixed(2)});`);
    if (o.rim)
      f = f.replace('#include <opaque_fragment>', `outgoingLight += vec3(0.42, 0.46, 0.5) * ${o.rim.toFixed(2)} * pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 2.6);
        #include <opaque_fragment>`);
    if (o.force) f = f.replace('#include <fog_fragment>', 'gl_FragColor.rgb = forceTint(gl_FragColor.rgb, vWp);\n#include <fog_fragment>');
    shader.fragmentShader = f;
  };
  m.customProgramCacheKey = () => `metal:${o.ao ?? '-'}:${o.rim ?? '-'}:${o.wear ?? 0}:${!!o.force}`;
  return m;
}
