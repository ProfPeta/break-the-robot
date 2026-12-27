/**
 * Real-time shadows: one directional key light whose shadow box rides along with the robot, soft PCF filtering, and the
 * quality tiers the frame-time governor steps through. Nothing here is a file: it is all procedural.
 */
import * as THREE from 'three';

/** Taps of the soft filter. Each tap is already a 2x2 hardware comparison. */
const SOFT_TAPS = 6;
const LITE_TAPS = 3;
let patched = false;

/**
 * three's PCF samples 5 taps with the radius set by `shadow.radius`; at a wide radius that shows as grain. Swap the
 * fixed 5-tap block for a SOFT_TAPS loop over the same Vogel disk (rotated per pixel by interleaved gradient noise).
 * Pinned three version: if the expected text is not there the stock filter stays, which is only a little grainier.
 */
export function installSoftShadowFilter(): void {
  if (patched) return;
  patched = true;
  const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  const block = /shadow = \(\s*texture\( shadowMap, vec3\( shadowCoord\.xy \+ vogelDiskSample\( 0, 5, phi \)[\s\S]*?\) \* 0\.2;/;
  if (!block.test(chunk)) {
    console.warn('soft shadow filter: shader chunk changed, keeping the stock filter');
    return;
  }
  const taps = (n: number) => `for ( int i = 0; i < ${n}; i ++ ) {
					shadow += texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( i, ${n}, phi ) * radius, shadowCoord.z ) );
				}
				shadow *= ${(1 / n).toFixed(6)};`;
  const loop = `shadow = 0.0;
				#ifdef LITE
				${taps(LITE_TAPS)}
				#else
				${taps(SOFT_TAPS)}
				#endif`;
  THREE.ShaderChunk.shadowmap_pars_fragment = chunk.replace(block, loop);
}

/** What a quality tier means for the shadow. `size` 0 = no shadow map at all (the contact blobs carry the grounding). */
export interface ShadowTier {
  size: number;
  /** Largest device pixel ratio the renderer may use at this tier. */
  pixelRatio: number;
  /** Size of the picture the floor mirrors, as a share of the screen. 0: only the lamps are mirrored. */
  mirror: number;
  /** Cheaper shaders: fewer samples of the shadow and of the reflection, no relief on the floor. */
  lite: boolean;
}

/** From best to cheapest. The governor moves between them, resolution first (quality.ts). */
export const SHADOW_TIERS: readonly ShadowTier[] = [
  { size: 2048, pixelRatio: 2, mirror: 0.4, lite: false },
  { size: 1024, pixelRatio: 2, mirror: 0.3, lite: true },
  { size: 0, pixelRatio: 2, mirror: 0, lite: true },
];

/** Half-width of the square shadow box (m) across the light. It covers the robot and what is thrown at it. */
const HALF = 2.8;
/** Where the key light stands relative to the robot (z up): to the side it comes from, so it draws the shape of the metal. */
const SUN_DIR = new THREE.Vector3(-4.2, -3.4, 5.2).normalize();
const SUN_DISTANCE = 8.5;
/** Width of the soft edge on the floor (m, radius of the filter). */
const PENUMBRA = 0.022;

/** The key light with its shadow box. `follow` keeps the box on the robot, snapped to whole texels so resting shadows never crawl. */
export class SunShadow {
  readonly light = new THREE.DirectionalLight('#fbf8f2', 3.4);
  private readonly right = new THREE.Vector3();
  private readonly upv = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private size = 0;
  private texel = 1;

  constructor(tier: ShadowTier) {
    installSoftShadowFilter();
    const s = this.light.shadow;
    const cam = s.camera;
    cam.up.set(0, 0, 1);
    cam.left = cam.bottom = -HALF;
    cam.right = cam.top = HALF;
    cam.near = SUN_DISTANCE - 5.5;
    cam.far = SUN_DISTANCE + 3.5;
    cam.updateProjectionMatrix();
    // bias is in depth units over the 9 m box (about 3 mm); the normal offset removes acne on the curved shell
    s.bias = -0.0003;
    s.normalBias = 0.012;
    // the light's own axes, to snap the box to the texel grid
    this.right.crossVectors(cam.up, SUN_DIR).normalize();
    this.upv.crossVectors(SUN_DIR, this.right).normalize();
    this.setTier(tier);
  }

  /** Resize the map (or switch the shadow off with size 0). Switching off or on recompiles the lit materials once. */
  setTier(tier: ShadowTier): void {
    const s = this.light.shadow;
    const on = tier.size > 0;
    if (on && tier.size !== this.size) {
      s.mapSize.set(tier.size, tier.size);
      s.map?.dispose();
      s.map = null;
      this.texel = (2 * HALF) / tier.size;
      s.radius = PENUMBRA / this.texel;
    }
    this.size = tier.size;
    this.light.castShadow = on;
  }

  get enabled(): boolean {
    return this.size > 0;
  }

  /** Put the light and its box on `target` (the robot). */
  follow(target: THREE.Vector3): void {
    const t = this.tmp.copy(target);
    // snap the box centre to the texel grid in the light's own plane (depth along the light is free to move)
    const a = Math.round(t.dot(this.right) / this.texel) * this.texel;
    const b = Math.round(t.dot(this.upv) / this.texel) * this.texel;
    const d = t.dot(SUN_DIR);
    t.copy(this.right).multiplyScalar(a).addScaledVector(this.upv, b).addScaledVector(SUN_DIR, d);
    this.light.target.position.copy(t);
    this.light.position.copy(t).addScaledVector(SUN_DIR, SUN_DISTANCE);
    this.light.target.updateMatrixWorld();
  }

  dispose(): void {
    this.light.shadow.map?.dispose();
    this.light.shadow.dispose();
  }
}
