/**
 * What things are made of: tiling concrete and worn metal (public/textures, made by tools/make_textures.py), and the shader code
 * that lays them on meshes without texture coordinates (from three sides, in the space of the part itself).
 */
import * as THREE from 'three';

function load(name: string, neutral: string): THREE.Texture {
  // one neutral pixel until the file is here, so the first frames are plain instead of black
  const c = document.createElement('canvas');
  c.width = c.height = 1;
  const g = c.getContext('2d')!;
  g.fillStyle = neutral;
  g.fillRect(0, 0, 1, 1);
  const t = new THREE.Texture<HTMLCanvasElement | HTMLImageElement>(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = matchMedia('(pointer: coarse)').matches ? 2 : 4;
  t.colorSpace = THREE.NoColorSpace; // data: normals, tone, roughness
  t.needsUpdate = true;
  const done = new THREE.ImageLoader().loadAsync(`${import.meta.env.BASE_URL}textures/${name}`).then(
    (img) => {
      t.dispose(); // another size: the storage on the GPU has to be made again
      t.image = img;
      t.needsUpdate = true;
    },
    () => console.warn(`texture ${name} unavailable, the surface stays plain`),
  );
  pending.push(done);
  return t;
}

/** Resolves when the textures asked for so far are here (or have failed): for stills. */
export const texturesReady = (): Promise<unknown> => Promise.all(pending);
const pending: Promise<void>[] = [];

let concrete: THREE.Texture | null = null;
let metalTex: THREE.Texture | null = null;
export const concreteTexture = (): THREE.Texture => (concrete ??= load('concrete.webp', 'rgb(128,128,143)'));
export const metalTexture = (): THREE.Texture => (metalTex ??= load('metal.webp', 'rgb(128,128,0)'));

/** x: brushed lines, y: smudges and wear, both around 0; z: scratches, 0..1. `p` is a position on the part, metres. */
export const METAL_GLSL = `
uniform sampler2D uMetal;
vec3 metalDetail(vec3 p, vec3 n) {
  vec3 w = pow(abs(n), vec3(4.0));
  w /= w.x + w.y + w.z;
  vec3 q = p * 3.2;
  #ifdef LITE
  // from the side it faces most, instead of from all three
  vec3 s = texture2D(uMetal, w.x > w.y && w.x > w.z ? q.yz : w.y > w.z ? q.xz + 0.37 : q.xy + 0.71).rgb;
  return vec3(s.xy - 0.5, s.z);
  #endif
  vec3 t = texture2D(uMetal, q.yz).rgb * w.x + texture2D(uMetal, q.xz + 0.37).rgb * w.y + texture2D(uMetal, q.xy + 0.71).rgb * w.z;
  return vec3(t.xy - 0.5, t.z);
}`;

/** Concrete at a point of a flat surface. xy: slope, z: tone around 0. Two scales, so the tile does not show. */
export const CONCRETE_GLSL = `
uniform sampler2D uConcrete;
vec3 concreteAt(vec2 p) {
  vec3 a = texture2D(uConcrete, p / 2.3).rgb;
  vec3 b = texture2D(uConcrete, vec2(p.y, -p.x) / 9.1 + 0.31).rgb;
  return vec3((a.xy - 0.5) * 2.0 + (b.xy - 0.5) * 0.7, (a.z - 0.56) + (b.z - 0.56) * 1.3);
}`;
