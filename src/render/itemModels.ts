/**
 * Detailed models for the interactive items (ball, cake, fish, pan, vacuum, banana peel, ice patch).
 *
 * They look like objects from an evidence room: the shape of the thing, in matte steel and grey, never in its own colors.
 * None of them glows; an edge light keeps them readable in the dark.
 *
 * Every model is built in the frame of its physics body, so it lines up with the collision geoms of `tools/make_sim_model.py`
 * (those stay the physics truth; details may stand a little proud of them). Each model is a few merged meshes with vertex
 * colours (at most two material layers): 1 to 2 draw calls and under 6k triangles.
 * Geometry and materials are built once per kind and shared by all pool slots and all viewers.
 */
import * as THREE from 'three';
import { config } from '../config';
import { SWING } from '../sim/world';
import { metal } from './forceShader';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  Part, TAU, circleRing, clamp01, hash2, lathe, lerp, mixc, rgb, rrRing, rng, shade, smooth, spline,
  type RGB, type V3,
} from './itemGeom';

export type ItemKind = 'ball' | 'cake' | 'fish' | 'pan' | 'vacuum' | 'banana' | 'ice' | 'bowl' | 'crate' | 'bar' | 'jack' | 'swing';
export const ITEM_KINDS: readonly ItemKind[] = ['ball', 'cake', 'fish', 'pan', 'vacuum', 'banana', 'ice', 'bowl', 'crate', 'bar', 'jack', 'swing'];

interface Layer {
  part: Part;
  material: THREE.Material;
}
interface Built {
  layers: Layer[];
}
interface Cached {
  meshes: { geometry: THREE.BufferGeometry; material: THREE.Material }[];
  triangles: number;
}

const matte = metal(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.7 }), { rim: 0.3, wear: 0.65 });
const gloss = metal(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.85 }), { rim: 0.3, wear: 0.55 });
/** Ice: almost black, polished; it shows by what it reflects. */
const polished = metal(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.16, metalness: 0.92, envMapIntensity: 1.3 }), { rim: 0.25, wear: 0.25 });

const M = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, s = 1): THREE.Matrix4 =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ')), new THREE.Vector3(s, s, s));

class Builder {
  readonly layers = new Map<THREE.Material, Part>();
  add(material: THREE.Material, part: Part): void {
    let p = this.layers.get(material);
    if (!p) this.layers.set(material, (p = new Part()));
    p.append(part);
  }
  done(): Built {
    return { layers: [...this.layers].map(([material, part]) => ({ part, material })) };
  }
}

/** A tube along a path (round or lobed cross-section, radius per point), capped at both ends. */
function tube(path: readonly V3[], radii: readonly number[], seg: number, color: RGB | ((t: number, a: number) => RGB), lobes?: (a: number, t: number) => number, capEnds = true): Part {
  const rings: V3[][] = [];
  const frames: { c: V3; a: V3; b: V3 }[] = [];
  const n = path.length;
  for (let i = 0; i < n; i++) {
    const p = path[i]!;
    const q0 = path[Math.max(0, i - 1)]!;
    const q1 = path[Math.min(n - 1, i + 1)]!;
    const t = new THREE.Vector3(q1[0] - q0[0], q1[1] - q0[1], q1[2] - q0[2]).normalize();
    const helper = Math.abs(t.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
    const a = new THREE.Vector3().crossVectors(t, helper).normalize();
    const b = new THREE.Vector3().crossVectors(t, a).normalize();
    frames.push({ c: p, a: [a.x, a.y, a.z], b: [b.x, b.y, b.z] });
    const ring: V3[] = [];
    for (let j = 0; j < seg; j++) {
      const ang = (TAU * j) / seg;
      const r = radii[i]! * (lobes ? lobes(ang, i / (n - 1)) : 1);
      ring.push([p[0] + r * (Math.cos(ang) * a.x + Math.sin(ang) * b.x), p[1] + r * (Math.cos(ang) * a.y + Math.sin(ang) * b.y), p[2] + r * (Math.cos(ang) * a.z + Math.sin(ang) * b.z)]);
    }
    rings.push(ring);
  }
  const part = new Part().loft(rings, (_p, _n, i, j) => (typeof color === 'function' ? color(i / (n - 1), (TAU * j) / seg) : color));
  if (capEnds) {
    const t0 = new THREE.Vector3(path[0]![0] - path[1]![0], path[0]![1] - path[1]![1], path[0]![2] - path[1]![2]).normalize();
    const t1 = new THREE.Vector3(path[n - 1]![0] - path[n - 2]![0], path[n - 1]![1] - path[n - 2]![1], path[n - 1]![2] - path[n - 2]![2]).normalize();
    const c0 = typeof color === 'function' ? color(0, 0) : color;
    const c1 = typeof color === 'function' ? color(1, 0) : color;
    part.cap(rings[0]!, [t0.x, t0.y, t0.z], c0);
    part.cap(rings[n - 1]!, [t1.x, t1.y, t1.z], c1);
  }
  return part;
}

/** A sphere (or spheroid) as a part. */
function sphere(rx: number, ry: number, rz: number, color: RGB | ((p: V3, n: V3) => RGB), seg = 14, rings = 9): Part {
  const rs: V3[][] = [];
  for (let i = 0; i < rings; i++) {
    const lat = -Math.PI / 2 + (Math.PI * i) / (rings - 1);
    const ring = circleRing(seg, Math.cos(lat), Math.sin(lat));
    rs.push(ring.map(([x, y, z]) => [x * rx, y * ry, z * rz] as V3));
  }
  return new Part().loft(rs, typeof color === 'function' ? (p, n) => color(p, n) : color);
}

/** Import a three.js geometry (an extrusion, say) as a smooth-shaded part. */
function fromGeometry(geo: THREE.BufferGeometry, color: RGB): Part {
  geo.deleteAttribute('normal');
  geo.deleteAttribute('uv');
  const g = mergeVertices(geo.index ? geo.toNonIndexed() : geo, 1e-5);
  g.computeVertexNormals();
  const part = new Part();
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  for (let i = 0; i < pos.count; i++) {
    part.pos.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    part.nor.push(nor.getX(i), nor.getY(i), nor.getZ(i));
    part.col.push(color[0], color[1], color[2]);
    part.uv.push(0, 0);
  }
  const ix = g.index!;
  for (let i = 0; i < ix.count; i++) part.idx.push(ix.getX(i));
  return part;
}

// ------------------------------------------------------------------------------------------------------------------
// Ball: matte black with a fine grain, like skin. It is read by its edge light and never glows.
// ------------------------------------------------------------------------------------------------------------------

/** Height map of small irregular cells with soft grooves between them. */
function grainTexture(): THREE.CanvasTexture {
  const W = 512, H = 256;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(W, H);
  const CELL = 8;
  const nx = W / CELL, ny = H / CELL;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
      let d1 = 99, d2 = 99;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const gx = cx + i, gy = cy + j;
        const wx = (gx + nx) % nx, wy = (gy + ny) % ny;
        const d = Math.hypot((gx + 0.15 + 0.7 * hash2(wx, wy)) * CELL - x, (gy + 0.15 + 0.7 * hash2(wx + 71, wy + 13)) * CELL - y);
        if (d < d1) [d1, d2] = [d, d1];
        else if (d < d2) d2 = d;
      }
      const v = 255 * smooth(0, 0.42, (d2 - d1) / CELL);
      const o = (y * W + x) * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = v;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.anisotropy = 4;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  return tex;
}

function buildBall(): Built {
  const b = new Builder();
  const R = 0.12, seg = 56, n = 29;
  const rings: V3[][] = [];
  for (let i = 0; i < n; i++) {
    const lat = -Math.PI / 2 + (Math.PI * i) / (n - 1);
    rings.push(circleRing(seg, R * Math.cos(lat), R * Math.sin(lat)));
  }
  const mat = metal(new THREE.MeshStandardMaterial({ color: '#23272a', bumpMap: grainTexture(), bumpScale: 1.4, vertexColors: true, roughness: 0.72, metalness: 0 }), { rim: 1.5 });
  b.add(mat, new Part().loft(rings, [1, 1, 1]));
  return b.done();
}

// ------------------------------------------------------------------------------------------------------------------
// Cake: three layers, frosting with drips, rosettes, sprinkles and a cherry, on a plate; all of it steel and grey
// ------------------------------------------------------------------------------------------------------------------

function buildCake(): Built {
  const b = new Builder();
  const SPONGE = rgb('#8b9298'), CRUST = rgb('#737a80'), CREAM = rgb('#c3c8cc'), PINK = rgb('#a4abb1'), PINK_L = rgb('#c8cdd1'), PLATE = rgb('#9aa1a7');
  const NC = 4, NE = 3, NF = 8;
  const z0 = -0.0612;

  // plate: a shallow dish with a raised rim; its foot sits on the floor (body bottom is z = -0.07)
  const plate = lathe([
    [0.0, -0.0695, PLATE], [0.13, -0.0695, PLATE], [0.158, -0.0685, PLATE], [0.182, -0.0605, PLATE], [0.1915, -0.0568, PLATE],
    [0.1915, -0.0538, PLATE], [0.1865, -0.0532, PLATE], [0.175, -0.0568, PLATE], [0.15, -0.0608, PLATE], [0.0, -0.0612, PLATE],
  ], 72, (c, _p, _n, i) => (i >= 6 ? shade(c, 0.97) : c), { flip: false });
  plate.paint((p, _n, c) => (Math.hypot(p[0], p[1]) > 0.158 && p[2] < -0.0575 ? shade(c, 0.9) : c));
  b.add(gloss, plate);

  /** A rounded square slab (z from lo to hi) with a fillet at both ends and an optional bulge of the side. */
  const slab = (lo: number, hi: number, hw: number, color: (p: V3, i: number, j: number) => RGB, round = 0.026): Part => {
    const e = 0.005;
    const levels: [number, number, number][] = [
      [hw - 0.008, round, lo], [hw - 0.001, round, lo + e], [hw, round, lo + 2 * e],
      [hw, round, hi - 2 * e], [hw - 0.001, round, hi - e], [hw - 0.008, round, hi],
    ];
    const rings = levels.map(([w, r, z]) => rrRing(w, w, r, z, NC, NE));
    const part = new Part().loft(rings, (p, _n, i, j) => color(p, i, j));
    part.cap(rings[0]!, [0, 0, -1], color(rings[0]![0]!, 0, 0));
    part.cap(rings[rings.length - 1]!, [0, 0, 1], (p) => color(p, 5, 0));
    return part;
  };
  const sponge = (lo: number, hi: number, seed: number) =>
    slab(lo, hi, 0.1515, (p, i) => {
      const crumb = 0.94 + 0.12 * hash2(p[0] * 190 + seed, p[1] * 170 + p[2] * 300);
      const edge = Math.min(smooth(0, 1, 5 - i), 1);
      return mixc(shade(SPONGE, crumb), CRUST, i === 0 ? 0.65 : i === 1 ? 0.35 : 0 * edge);
    });
  const cream = (lo: number, hi: number) => slab(lo, hi, 0.1595, (p) => shade(CREAM, 0.97 + 0.04 * hash2(p[0] * 90, p[1] * 90)), 0.03);
  b.add(matte, sponge(z0, -0.0312, 1));
  b.add(matte, cream(-0.0312, -0.0212));
  b.add(matte, sponge(-0.0212, 0.0088, 2));
  b.add(matte, cream(0.0088, 0.0188));
  b.add(matte, sponge(0.0188, 0.0488, 3));

  // frosting: a thick cap over the top layer that runs down the sides in rounded drips
  const topZ = 0.0568, sideZ = 0.0488;
  const N = 4 * (NC + 1) + 4 * NF;
  const drip = (j: number): number => {
    const s = j / N;
    const k = Math.max(0, Math.sin(TAU * 9 * s + 0.7));
    return 0.006 + 0.021 * Math.pow(k, 0.7) * (0.55 + 0.45 * hash2(Math.floor(s * 9 + 0.1), 3));
  };
  const frost: V3[][] = [];
  const levelsF: [number, number, (j: number) => number][] = [
    [0.1, 0.05, () => topZ], [0.138, 0.04, () => topZ], [0.1545, 0.03, () => topZ - 0.0025], [0.1585, 0.03, (j) => sideZ + 0.0015 - 0.3 * drip(j)],
    [0.1595, 0.03, (j) => sideZ - drip(j) * 0.8], [0.1585, 0.03, (j) => sideZ - drip(j)], [0.153, 0.03, (j) => sideZ - drip(j) + 0.0015],
  ];
  for (const [w, r, zf] of levelsF) {
    const ring = rrRing(w, w, r, 0, NC, NF);
    frost.push(ring.map((p, j) => [p[0], p[1], zf(j)] as V3));
  }
  const frosting = new Part().loft(frost, (p, _n, i) => {
    const gl = 0.97 + 0.05 * hash2(p[0] * 70, p[1] * 70);
    return shade(mixc(PINK, PINK_L, i >= 5 ? 0.15 : 0), gl);
  }, { flip: true });
  frosting.cap(frost[0]!, [0, 0, 1], PINK);
  b.add(matte, frosting);

  // rosettes of piped cream round the rim
  const rosette = (cx: number, cy: number): Part => {
    const prof: [number, number][] = [[0.019, 0], [0.0205, 0.005], [0.0185, 0.0105], [0.0148, 0.016], [0.0105, 0.0205], [0.006, 0.0238], [0.0, 0.0258]];
    const rings = prof.map(([r, z], i) => circleRing(12, r, z + topZ - 0.0008, cx, cy, (a) => 1 + (r > 0.002 ? 0.17 * Math.sin(7 * a + i * 1.25) : 0)));
    return new Part().loft(rings, (_p, _n, i, j) => mixc(PINK_L, shade(PINK_L, 0.88), (j % 2) * 0.5 + (i === 0 ? 0.3 : 0)));
  };
  const ro = 0.1215;
  const rosettes: [number, number][] = [[ro, ro], [-ro, ro], [ro, -ro], [-ro, -ro], [0, ro + 0.006], [0, -ro - 0.006], [ro + 0.006, 0], [-ro - 0.006, 0]];
  for (const [x, y] of rosettes) b.add(matte, rosette(x, y));

  // a cherry with a stem, in the gloss layer
  const cherry = sphere(0.0195, 0.0195, 0.018, (p) => mixc(rgb('#5c6369'), rgb('#8b9298'), clamp01((p[2] / 0.018 + 0.2) * 0.7)), 14, 9).transform(M(0, 0, topZ + 0.0135));
  b.add(gloss, cherry);
  const stemPath: V3[] = [[0, 0, topZ + 0.029], [0.0012, 0.0018, topZ + 0.039], [0.0045, 0.004, topZ + 0.0475], [0.0105, 0.0055, topZ + 0.0525]];
  b.add(matte, tube(stemPath, [0.0019, 0.0016, 0.0014, 0.0013], 6, rgb('#5c6369')));

  // sprinkles
  const rand = rng(11);
  const sprinkles = new Part();
  const palette = ['#dfe3e6', '#7f868c', '#c3c8cc', '#686f75', '#dfe3e6', '#aeb4ba'].map(rgb);
  for (let k = 0; k < 34; k++) {
    let x = 0, y = 0;
    for (let tries = 0; tries < 20; tries++) {
      x = (rand() * 2 - 1) * 0.125;
      y = (rand() * 2 - 1) * 0.125;
      const nearRosette = rosettes.some(([a, c]) => Math.hypot(x - a, y - c) < 0.028);
      if (Math.hypot(x, y) > 0.03 && !nearRosette) break;
    }
    const sp = new Part().box(0, 0, 0, 0.0062, 0.0016, 0.0016, palette[k % palette.length]!).transform(M(x, y, topZ + 0.0014, 0, 0, rand() * Math.PI));
    sprinkles.append(sp);
  }
  b.add(matte, sprinkles);
  return b.done();
}

// ------------------------------------------------------------------------------------------------------------------
// Fish: a plump trout-like fish, scales and countershading in a texture, forked tail, dorsal and pectoral fins
// ------------------------------------------------------------------------------------------------------------------

function fishTexture(): THREE.CanvasTexture {
  const W = 512, H = 512;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d')!;
  // countershading in greys: darker back, pale belly (u = angle round the body, 0 = back)
  const stops: [number, string][] = [[0, '#6d747a'], [0.26, '#868d93'], [0.42, '#a4abb1'], [0.58, '#bcc2c7'], [0.75, '#ccd1d5'], [1, '#d5dade']];
  const colorAt = (t: number): RGB => {
    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i]!, b = stops[i + 1]!;
      if (t <= b[0]) return mixc(rgb(a[1]), rgb(b[1]), (t - a[0]) / (b[0] - a[0]));
    }
    return rgb(stops[stops.length - 1]![1]);
  };
  const toCss = (c: RGB) => {
    const col = new THREE.Color(c[0], c[1], c[2]);
    return `#${col.getHexString()}`;
  };
  for (let x = 0; x < W; x++) {
    const u = (x + 0.5) / W;
    const t = (1 - Math.cos(TAU * u)) / 2; // 0 on the back, 1 on the belly
    ctx.fillStyle = toCss(colorAt(t));
    ctx.fillRect(x, 0, 1, H);
  }
  // spots on the back and upper flank
  const rand = rng(5);
  for (let k = 0; k < 90; k++) {
    const u = (rand() < 0.5 ? rand() * 0.2 : 1 - rand() * 0.2) * 1;
    const v = rand();
    ctx.fillStyle = `rgba(52,57,61,${0.25 + rand() * 0.25})`;
    ctx.beginPath();
    ctx.ellipse(u * W, v * H, 2 + rand() * 3, 2 + rand() * 3, 0, 0, TAU);
    ctx.fill();
  }
  // scales: rows of small arcs open towards the tail (canvas bottom is the tail end)
  const cw = 15, ch = 12;
  ctx.lineWidth = 1.4;
  for (let row = 0; row * ch < H * 0.8; row++) {
    for (let col = -1; col * cw < W + cw; col++) {
      const cx = col * cw + (row % 2) * cw * 0.5;
      const cy = H - row * ch - 6;
      ctx.strokeStyle = 'rgba(255,255,255,0.30)';
      ctx.beginPath();
      ctx.arc(cx, cy, cw * 0.55, 0.12 * Math.PI, 0.88 * Math.PI);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(40,45,49,0.3)';
      ctx.beginPath();
      ctx.arc(cx, cy + 1.8, cw * 0.55, 0.12 * Math.PI, 0.88 * Math.PI);
      ctx.stroke();
    }
  }
  // lateral line and gill cover on both flanks
  for (const u0 of [0.25, 0.75]) {
    ctx.strokeStyle = 'rgba(56,61,66,0.6)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(u0 * W, H * 0.2);
    ctx.lineTo(u0 * W, H * 0.2);
    for (let k = 0; k <= 30; k++) {
      const v = 0.2 + (0.62 * k) / 30;
      ctx.lineTo(u0 * W + Math.sin(v * 12) * 1.6, H * (1 - v));
    }
    ctx.stroke();
    ctx.strokeStyle = 'rgba(46,51,55,0.85)';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    for (let k = 0; k <= 24; k++) {
      const d = -1 + k / 12;
      ctx.lineTo((u0 + d * 0.125) * W, H * (1 - (0.8 + 0.05 * d * d)));
    }
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect((u0 - 0.125) * W, 0, 0.25 * W, H * (1 - 0.82));
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

/**
 * A fin as two thin, slightly corrugated sheets that meet along the edge. `base(a)` and `tip(a)` give, for a in [-1, 1] across
 * the fin, the root and the tip of each ray in the local x/z plane (y is the thickness).
 */
function fin(base: (a: number) => [number, number], tip: (a: number) => [number, number], color: (a: number, s: number, ridge: number) => RGB, opts: { na?: number; ns?: number; thick?: number; rays?: number; amp?: number } = {}): Part {
  const na = opts.na ?? 14, ns = opts.ns ?? 6, thick = opts.thick ?? 0.0045, rays = opts.rays ?? 9, amp = opts.amp ?? 0.0011;
  const part = new Part();
  const P = (a: number, s: number): [number, number] => {
    const b = base(a), t = tip(a);
    return [lerp(b[0], t[0], s), lerp(b[1], t[1], s)];
  };
  for (const side of [1, -1]) {
    const rings: V3[][] = [];
    for (let i = 0; i <= ns; i++) {
      const s = i / ns;
      const ring: V3[] = [];
      for (let j = 0; j <= na; j++) {
        const a = -1 + (2 * j) / na;
        const [x, z] = P(a, s);
        const edge = (1 - Math.pow(s, 4)) * (1 - Math.pow(Math.abs(a), 6));
        const ridge = Math.sin(rays * Math.PI * (a + 1) * 0.5 * 2) * 0.5 + 0.5;
        ring.push([x, side * (thick * 0.5 * edge * (1 - 0.55 * s) + amp * ridge * edge * Math.min(1, s * 3)), z]);
      }
      rings.push(ring);
    }
    // the winding that faces `side` along y
    const d = 0.01;
    const p00 = P(0, 0.5), pa = P(d, 0.5), ps = P(0, 0.5 + d);
    const cy = (pa[1] - p00[1]) * (ps[0] - p00[0]) - (pa[0] - p00[0]) * (ps[1] - p00[1]);
    const flip = cy * side < 0;
    part.append(new Part().loft(rings, (_p, _n, i, j) => {
      const a = -1 + (2 * j) / na;
      const ridge = Math.sin(rays * Math.PI * (a + 1)) * 0.5 + 0.5;
      return color(a, i / ns, ridge);
    }, { closed: false, flip }));
  }
  return part;
}

function buildFish(): Built {
  const b = new Builder();
  const X0 = -0.21, LEN = 0.52;
  const hz = spline([[0, 0.0145], [0.1, 0.0235], [0.26, 0.043], [0.44, 0.0585], [0.58, 0.0615], [0.74, 0.0555], [0.88, 0.0385]]);
  const body = (t: number) => (t < 0.88 ? hz(t) : hz(0.88) * Math.sqrt(Math.max(0, 1 - ((t - 0.88) / 0.12) ** 2)));
  const widthK = 0.8;
  const bend = (x: number) => 0.022 * ((x - 0.05) / 0.26) ** 2 - 0.004;
  const R = 46, S = 30;
  const rings: V3[][] = [];
  for (let i = 0; i < R; i++) {
    const t = i / (R - 1);
    const x = X0 + LEN * t;
    const h = body(t);
    const ring: V3[] = [];
    for (let j = 0; j < S; j++) {
      const phi = (TAU * j) / S;
      ring.push([x, bend(x) - widthK * h * Math.sin(phi), h * Math.cos(phi)]);
    }
    rings.push(ring);
  }
  const mat = metal(new THREE.MeshStandardMaterial({ map: fishTexture(), vertexColors: true, roughness: 0.36, metalness: 0.8 }), { rim: 0.3, wear: 0.5 });
  const bodyPart = new Part().loft(rings, [1, 1, 1]);
  bodyPart.cap(rings[0]!, [-1, 0, 0], [0.5, 0.52, 0.54]);
  b.add(mat, bodyPart);

  // tail: a forked fan rooted at the narrow end of the body
  const FIN = rgb('#8b9298'), FIN_D = rgb('#6d747a'), FIN_L = rgb('#bcc2c7');
  const finColor = (_a: number, s: number, ridge: number): RGB => mixc(mixc(FIN, FIN_D, ridge * 0.55), FIN_L, smooth(0.75, 1, s) * 0.35);
  const yTail = bend(X0 + 0.01);
  const tail = fin(
    () => [0, 0],
    (a) => {
      const ang = a * 0.66;
      const L = 0.062 + 0.044 * Math.pow(Math.abs(a), 1.4);
      return [-L * Math.cos(ang), L * Math.sin(ang)];
    },
    finColor,
    { na: 20, ns: 6, thick: 0.006, rays: 8 },
  ).transform(M(X0 + 0.012, yTail, 0, 0, 0, 0.03));
  b.add(matte, tail);

  // dorsal fin: tall at the front, raked back
  const xb = (a: number) => lerp(-0.07, 0.115, (a + 1) / 2);
  const topAt = (x: number) => body((x - X0) / LEN) - 0.006;
  const dorsal = fin(
    (a) => [xb(a), topAt(xb(a))],
    (a) => {
      const k = (a + 1) / 2;
      const H = 0.052 * (0.28 + 0.72 * Math.pow(k, 0.75));
      return [xb(a) - 0.55 * H, topAt(xb(a)) + H];
    },
    finColor,
    { na: 16, ns: 5, thick: 0.006, rays: 7 },
  ).transform(M(0, bend(0.02), 0));
  b.add(matte, dorsal);
  // small adipose / second dorsal near the tail
  const adip = fin(
    (a) => [lerp(-0.165, -0.125, (a + 1) / 2), topAt(-0.145)],
    (a) => [lerp(-0.165, -0.125, (a + 1) / 2) - 0.012, topAt(-0.145) + 0.02 * (1 - a * a * 0.4)],
    finColor,
    { na: 6, ns: 3, thick: 0.005, rays: 3 },
  ).transform(M(0, bend(-0.145), 0));
  b.add(matte, adip);

  // pectoral fins on the flanks, swept back and drooping, and a pair of pelvic fins
  const pectoral = (side: 1 | -1, x: number, z: number, len: number): Part => {
    const f = fin(
      () => [0, 0],
      (a) => {
        const ang = (0.5 + 0.5 * a) * 1.0 - 0.15;
        const L = len * (1 - 0.3 * Math.abs(a - 0.2));
        return [-L * Math.cos(ang), L * Math.sin(ang)];
      },
      (a, s, ridge) => mixc(mixc(FIN, FIN_D, ridge * 0.5), FIN_L, smooth(0.7, 1, s) * 0.3),
      { na: 10, ns: 4, thick: 0.004, rays: 5, amp: 0.0008 },
    );
    const yBody = bend(x) - side * (widthK * body((x - X0) / LEN) * 0.88);
    return f.transform(M(x, yBody, z, side * 1.8, 0, 0));
  };
  b.add(matte, pectoral(-1, 0.17, -0.012, 0.075));
  b.add(matte, pectoral(1, 0.17, -0.012, 0.075));

  // eyes: a pale iris with a dark pupil, on both sides of the head
  for (const side of [-1, 1]) {
    const t = (0.236 - X0) / LEN;
    const h = body(t);
    const phi = 1.12;
    const ex = 0.236, ey = bend(ex) - side * widthK * h * Math.sin(phi) * 1.0, ez = h * Math.cos(phi);
    const nrm = new THREE.Vector3(0, -side * widthK * Math.sin(phi) / widthK, Math.cos(phi)).normalize();
    nrm.set(0, -side * Math.sin(phi) * 0.8, Math.cos(phi)).normalize();
    const iris = sphere(0.0125, 0.0125, 0.0125, rgb('#c8cdd1'), 12, 8).transform(M(ex + 0.002, ey + nrm.y * 0.003, ez + nrm.z * 0.003));
    const pupil = sphere(0.0072, 0.0072, 0.0072, rgb('#0e1113'), 10, 7).transform(M(ex + 0.0045, ey + nrm.y * 0.0105, ez + nrm.z * 0.0105));
    b.add(matte, iris);
    b.add(matte, pupil);
  }
  // mouth: a dark lip line low on the snout
  const mouth = tube([[0.299, bend(0.3) - 0.017, -0.0065], [0.308, bend(0.3), -0.007], [0.299, bend(0.3) + 0.017, -0.0065]], [0.0016, 0.0019, 0.0016], 6, rgb('#3a3f44'));
  b.add(matte, mouth);
  return b.done();
}

// ------------------------------------------------------------------------------------------------------------------
// Frying pan: a steel pan with a bright lip, a lighter cooking circle and a riveted handle with a hanging hole
// ------------------------------------------------------------------------------------------------------------------

function buildPan(): Built {
  const b = new Builder();
  const OUT = rgb('#7f868c'), OUT_D = rgb('#666d73'), STEEL = rgb('#d0d5d9'), IN_WALL = rgb('#757c82'), IN_FLOOR = rgb('#868d93'), IN_CIRCLE = rgb('#9aa1a7'), IN_RING = rgb('#c3c8cc');
  const vessel = lathe([
    [0.0, -0.015, OUT_D], [0.112, -0.015, OUT_D], [0.124, -0.0145, OUT], [0.1335, -0.0118, OUT],
    [0.1505, 0.0125, OUT], [0.152, 0.0152, STEEL], [0.1512, 0.0172, STEEL], [0.1472, 0.0176, STEEL], [0.1448, 0.0158, STEEL],
    [0.1425, 0.0145, IN_WALL], [0.1305, -0.0042, IN_WALL], [0.124, -0.0064, IN_FLOOR], [0.104, -0.0068, IN_FLOOR],
    [0.1025, -0.0066, IN_RING], [0.0995, -0.0066, IN_RING], [0.0985, -0.0067, IN_CIRCLE], [0.0, -0.0067, IN_CIRCLE],
  ], 80, (c, p) => {
    // faint concentric machining on the cooking surface
    if (p[2] < -0.006 && Math.hypot(p[0], p[1]) < 0.098) return shade(c, 1 + 0.06 * Math.sin(Math.hypot(p[0], p[1]) * 520));
    return c;
  });
  b.add(matte, vessel);
  // handle: a flat strap with a swell, a rounded end and a hanging hole
  const shape = new THREE.Shape();
  shape.moveTo(0.146, -0.0105);
  shape.lineTo(0.17, -0.0105);
  shape.bezierCurveTo(0.2, -0.0105, 0.21, -0.0185, 0.25, -0.0185);
  shape.lineTo(0.43, -0.0185);
  shape.absarc(0.43, 0, 0.0185, -Math.PI / 2, Math.PI / 2, false);
  shape.lineTo(0.25, 0.0185);
  shape.bezierCurveTo(0.21, 0.0185, 0.2, 0.0105, 0.17, 0.0105);
  shape.lineTo(0.146, 0.0105);
  shape.closePath();
  const hole = new THREE.Path();
  hole.absarc(0.43, 0, 0.0085, 0, TAU, true);
  shape.holes.push(hole);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.011, bevelEnabled: true, bevelThickness: 0.0035, bevelSize: 0.0028, bevelSegments: 3, curveSegments: 18 });
  geo.translate(0, 0, -0.0145 + 0.0035);
  b.add(matte, fromGeometry(geo, rgb('#757c82')));
  // two rivets on top of the handle and one under it
  for (const x of [0.176, 0.212]) b.add(gloss, sphere(0.0052, 0.0052, 0.0042, rgb('#C9CDD2'), 12, 7).transform(M(x, 0, 0.0036)));
  b.add(gloss, sphere(0.0052, 0.0052, 0.0042, rgb('#C9CDD2'), 12, 7).transform(M(0.176, 0, -0.0145)));
  return b.done();
}

// ------------------------------------------------------------------------------------------------------------------
// Robot vacuum: a steel disc with a lighter ring, a button with a ring, a lidar turret, a bumper and two side brushes
// ------------------------------------------------------------------------------------------------------------------

function buildVacuum(): Built {
  const b = new Builder();
  const SHELL = rgb('#868d93'), SKIRT = rgb('#4d5358'), RING = rgb('#c3c8cc'), BTN = rgb('#d0d5d9'), LED = rgb('#5c6369'), STRIPE = rgb('#5c6369'), TOPC = rgb('#7a8187');
  const shell = lathe([
    [0.0, 0.003, SKIRT], [0.15, 0.003, SKIRT], [0.172, 0.006, SKIRT], [0.1785, 0.015, SKIRT],
    [0.1795, 0.027, SKIRT], [0.1795, 0.0395, SHELL], [0.1795, 0.0455, STRIPE], [0.1795, 0.0495, STRIPE], [0.1795, 0.0495, SHELL], [0.1795, 0.062, SHELL],
    [0.1745, 0.0765, SHELL], [0.162, 0.0835, SHELL], [0.1505, 0.0852, RING], [0.1385, 0.0858, RING], [0.1375, 0.0862, TOPC], [0.1275, 0.0868, TOPC],
    [0.1265, 0.0868, RING], [0.1195, 0.0872, RING], [0.1185, 0.0872, TOPC], [0.058, 0.0889, TOPC], [0.0, 0.0894, TOPC],
  ], 80, (c, p) => {
    if (p[2] > 0.083 && Math.hypot(p[0], p[1]) < 0.12) return shade(c, 0.97 + 0.05 * hash2(Math.round(p[0] * 700), Math.round(p[1] * 700)));
    return c;
  });
  b.add(matte, shell);

  // front bumper: a black rubber arc proud of the shell, over +x
  const A0 = -1.25, A1 = 1.25, NA = 26;
  const section: [number, number][] = [[0.172, 0.019], [0.183, 0.0205], [0.1895, 0.0265], [0.1915, 0.037], [0.1895, 0.0475], [0.183, 0.0535], [0.172, 0.055]];
  const bumperRings: V3[][] = [];
  for (let i = 0; i <= NA; i++) {
    const a = lerp(A0, A1, i / NA);
    const pinch = 1 - 0.0 * Math.sin((Math.PI * i) / NA);
    bumperRings.push(section.map(([r, z]) => [r * pinch * Math.cos(a), r * pinch * Math.sin(a), z] as V3));
  }
  // rings run along the arc; sections close through the shell, so this reads as a ridge
  const bumper = new Part().loft(bumperRings, rgb('#5c6369'), { closed: false, flip: true });
  b.add(matte, bumper);
  for (const k of [0, NA]) bumper.cap(bumperRings[k]!, [0, 0, 1], rgb('#5c6369'));

  // lidar turret and a flat dust-bin lid at the back, a button with a ring in front
  const lidar = lathe([
    [0.0, 0.0888, SKIRT], [0.041, 0.0888, SKIRT], [0.043, 0.093, TOPC], [0.0405, 0.0975, RING], [0.036, 0.0992, TOPC], [0.0, 0.0995, TOPC],
  ], 40).transform(M(-0.045, 0, 0));
  b.add(matte, lidar);
  const button = lathe([
    [0.0, 0.0894, LED], [0.0455, 0.0889, LED], [0.0465, 0.0905, LED], [0.0415, 0.0912, LED], [0.0405, 0.0912, BTN], [0.0, 0.0918, BTN],
  ], 48).transform(M(0.066, 0, 0));
  b.add(gloss, button);

  // two side brushes: a hub with five bristle arms, low and just outside the disc
  for (const [side, phase] of [[1, 0.3], [-1, 1.1]] as const) {
    const brush = new Part();
    brush.append(lathe([[0.0, 0.004, SKIRT], [0.012, 0.004, SKIRT], [0.012, 0.015, SKIRT], [0.0, 0.016, SKIRT]], 14));
    for (let k = 0; k < 5; k++) {
      const arm = new Part().box(0.03, 0, 0, 0.03, 0.0035, 0.0016, LED).transform(M(0, 0, 0.0075, 0, 0, phase + (TAU * k) / 5 + 0.25));
      brush.append(arm);
    }
    b.add(matte, brush.transform(M(0.122, side * 0.138, 0)));
  }
  return b.done();
}

// ------------------------------------------------------------------------------------------------------------------
// Banana peel: a stalk and three peeled-open flaps lying flat
// ------------------------------------------------------------------------------------------------------------------

interface Flap {
  start: [number, number];
  heading: number;
  curl: number;
  length: number;
  w0: number;
  lift: number;
  seed: number;
}

function buildBanana(): Built {
  const b = new Builder();
  const SKIN = rgb('#8b9298'), SKIN_D = rgb('#6d747a'), CREAM_E = rgb('#d0d5d9'), CREAM_D = rgb('#a4abb1'), BROWN = rgb('#4d5358'), SPOT = rgb('#5c6369');
  const hub: [number, number] = [-0.098, 0.0];
  const flaps: Flap[] = [
    { start: hub, heading: 0.1, curl: -0.28, length: 0.3, w0: 0.04, lift: 0.022, seed: 1 },
    { start: [hub[0] + 0.004, hub[1] + 0.012], heading: 0.78, curl: -0.85, length: 0.215, w0: 0.034, lift: 0.036, seed: 2 },
    { start: [hub[0] + 0.004, hub[1] - 0.012], heading: -0.66, curl: 0.62, length: 0.2, w0: 0.034, lift: 0.03, seed: 3 },
  ];
  const K = 16; // points across the top
  const NS = 18; // steps along the flap
  for (const f of flaps) {
    // the centre line: integrate the heading
    const pts: { x: number; y: number; h: number }[] = [];
    let x = f.start[0], y = f.start[1];
    for (let i = 0; i <= NS; i++) {
      const s = i / NS;
      const h = f.heading + f.curl * s + 0.12 * Math.sin(s * 5 + f.seed);
      pts.push({ x, y, h });
      x += (f.length / NS) * Math.cos(h);
      y += (f.length / NS) * Math.sin(h);
    }
    const rings: V3[][] = [];
    const width = (s: number) => f.w0 * (1 - 0.5 * s) * Math.sqrt(Math.max(0.0004, 1 - Math.pow(s, 5)));
    pts.forEach((p, i) => {
      const s = i / NS;
      const w = width(s);
      const lx = -Math.sin(p.h), ly = Math.cos(p.h);
      const hgt = (0.0105 * (1 - 0.25 * s) + 0.002 * s * s) * (1 - 0.7 * Math.pow(s, 4));
      const lift = f.lift * (0.35 * Math.sin(Math.PI * Math.min(1, s * 1.1)) + Math.pow(s, 2.2));
      const ring: V3[] = [];
      // an open trough, inner (cream) face up, with a rim of skin: outer wall up the left, the floor of the trough, outer wall down the right
      const prof: [number, number][] = [[-1.1, 0.0], [-1.06, 0.55], [-0.99, 1.0]];
      for (let k = 1; k < K; k++) {
        const u = -1 + (2 * k) / K;
        prof.push([u, 0.2 + 0.8 * Math.pow(Math.abs(u), 2.2)]);
      }
      prof.push([0.99, 1.0], [1.06, 0.55], [1.1, 0.0]);
      for (const [u, hk] of prof) ring.push([p.x - u * w * lx, p.y - u * w * ly, 0.0016 + hgt * hk + lift * (0.4 + 0.6 * Math.abs(u) * (hk > 0 ? 1 : 0))]);
      rings.push(ring);
    });
    // heading + 90 deg is left: u from -1 (left) to +1 (right) makes the top face +z
    const NP = rings[0]!.length;
    const part = new Part().loft(rings, (p, _n, i, j) => {
      const s = i / NS;
      const inner = j >= 3 && j <= NP - 4;
      const edge = j === 3 || j === NP - 4 ? 0.5 : 0;
      let c: RGB;
      if (inner) {
        const fibre = Math.pow(Math.abs(Math.sin((j - 3) * 2.1 + f.seed)), 12);
        c = mixc(CREAM_E, CREAM_D, 0.25 + 0.55 * fibre + 0.2 * hash2(Math.round(p[0] * 160), Math.round(p[1] * 160)));
        c = mixc(c, SKIN, smooth(0.7, 0.95, Math.abs(j - (NP - 1) / 2) / ((NP - 7) / 2)) * 0.95);
      } else {
        c = mixc(SKIN, SKIN_D, edge + (j === 2 || j === NP - 3 ? 0.35 : 0));
        const spot = hash2(Math.round(p[0] * 150) + f.seed * 17, Math.round(p[1] * 150));
        if (spot > 0.965 && s > 0.1 && s < 0.9) c = mixc(c, SPOT, 0.8);
      }
      return mixc(c, BROWN, smooth(0.86, 0.99, s));
    });
    b.add(matte, part);
  }
  // hub where the flaps meet, and the stalk
  b.add(matte, sphere(0.03, 0.026, 0.0085, (p) => mixc(CREAM_E, CREAM_D, 0.3 + 0.4 * hash2(p[0] * 300, p[1] * 300)), 20, 7).transform(M(hub[0] + 0.004, 0, 0.0005)));
  const stalk: V3[] = [[hub[0] + 0.015, 0, 0.0105], [-0.13, 0.002, 0.0098], [-0.162, 0.008, 0.0094], [-0.193, 0.0185, 0.0092]];
  const stem = tube(stalk, [0.0112, 0.0102, 0.0094, 0.0086], 10, (t) => mixc(SKIN, rgb('#6d747a'), smooth(0.25, 1, t)), (a) => 1 + 0.08 * Math.cos(5 * a));
  stem.paint((p, n, c) => (p[0] < -0.188 ? mixc(c, BROWN, 0.85) : c));
  b.add(matte, stem);
  return b.done();
}

// ------------------------------------------------------------------------------------------------------------------
// Ice patch: a thin slab with a puddle outline, a darker frozen rim, cracks and glossy streaks
// ------------------------------------------------------------------------------------------------------------------

function buildIce(): Built {
  const b = new Builder();
  const N = 72;
  const raw: [number, number][] = [];
  for (let j = 0; j < N; j++) {
    const a = (TAU * j) / N;
    const r = 1 + 0.085 * Math.sin(2 * a + 0.6) + 0.07 * Math.sin(3 * a + 2.1) + 0.045 * Math.sin(5 * a + 4) + 0.025 * Math.sin(7 * a + 1) + 0.015 * Math.sin(11 * a + 2);
    raw.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  const mx = Math.max(...raw.map((p) => Math.abs(p[0]))), my = Math.max(...raw.map((p) => Math.abs(p[1])));
  const outline: [number, number][] = raw.map(([x, y]) => [(x / mx) * 0.346, (y / my) * 0.276]);
  const ring = (k: number, z: number): V3[] => outline.map(([x, y]) => [x * k, y * k, z] as V3);
  const EDGE = rgb('#6d747a'), RIM = rgb('#5c6369'), TOP = rgb('#3a4045'), TOP_D = rgb('#30363a');
  const T = 0.0066;
  const levels: [number, number, RGB][] = [
    [1.0, 0.0, EDGE], [1.0, 0.0028, EDGE], [0.994, 0.0048, EDGE], [0.978, 0.0061, RIM], [0.962, 0.0066, RIM],
    [0.962, T, TOP_D], [0.9, T, TOP], [0.5, T, TOP],
  ];
  const rings = levels.map(([k, z]) => ring(k, z));
  const slab = new Part().loft(rings, (p, _n, i, j) => {
    const c = levels[i]![2];
    return i >= 6 ? mixc(c, TOP_D, 0.35 * hash2(Math.round(p[0] * 40), Math.round(p[1] * 40))) : c;
  });
  slab.cap(rings[rings.length - 1]!, [0, 0, 1], TOP);
  slab.cap(rings[0]!, [0, 0, -1], EDGE);
  b.add(polished, slab);
  // cracks: random walks from the rim inwards, drawn as flat strips just above the top
  const rand = rng(4);
  const cracks = new Part();
  const strip = (x0: number, y0: number, x1: number, y1: number, w: number, color: RGB, dz: number) => {
    const len = Math.hypot(x1 - x0, y1 - y0);
    const ang = Math.atan2(y1 - y0, x1 - x0);
    cracks.append(new Part().box(0, 0, 0, len / 2, w / 2, 0.0003, color).transform(M((x0 + x1) / 2, (y0 + y1) / 2, T + dz, 0, 0, ang)));
  };
  const CR = rgb('#868d93');
  const inside = (x: number, y: number): boolean => {
    let c = false;
    for (let i = 0, j = N - 1; i < N; j = i++) {
      const [xi, yi] = outline[i]!, [xj, yj] = outline[j]!;
      if (yi > y / 0.92 !== yj > y / 0.92 && x / 0.92 < ((xj - xi) * (y / 0.92 - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const walk = (x: number, y: number, ang: number, steps: number, depth: number) => {
    for (let k = 0; k < steps; k++) {
      const len = 0.03 + rand() * 0.035;
      const na = ang + (rand() - 0.5) * 0.9;
      const nx = x + Math.cos(na) * len, ny = y + Math.sin(na) * len;
      if (!inside(nx, ny)) return;
      strip(x, y, nx, ny, 0.0046 * (1 - 0.45 * (k / steps)), CR, 0.0004);
      if (depth > 0 && rand() < 0.35) walk(nx, ny, na + (rand() < 0.5 ? 1 : -1) * (0.6 + rand() * 0.5), 3, depth - 1);
      x = nx;
      y = ny;
      ang = na;
    }
  };
  const starts = [[-0.3, -0.07, 0.25], [0.04, 0.22, -1.55], [0.28, -0.11, 2.9], [0.12, -0.2, 1.6]];
  for (const [sx, sy, sa] of starts) walk(sx!, sy!, sa!, 5, 1);
  // glossy streaks: pale lines across the surface
  const streak = (cx: number, cy: number, len: number, w: number, ang: number) =>
    cracks.append(new Part().box(0, 0, 0, len / 2, w / 2, 0.0003, rgb('#a4abb1')).transform(M(cx, cy, T + 0.0007, 0, 0, ang)));
  streak(-0.1, 0.08, 0.2, 0.012, 0.62);
  streak(0.06, -0.02, 0.12, 0.006, 0.62);
  streak(0.17, 0.1, 0.09, 0.009, 0.62);
  streak(-0.2, -0.12, 0.08, 0.005, 0.62);
  b.add(polished, cracks);
  return b.done();
}

// ------------------------------------------------------------------------------------------------------------------

// ------------------------------------------------------------------------------------------------------------------
// The heavy tools: a bowling ball, a crate, a trip bar, a floor jack and a weight on a cable
// ------------------------------------------------------------------------------------------------------------------

function buildBowl(): Built {
  const b = new Builder();
  const R = 0.108;
  const DARK = rgb('#3a4045');
  b.add(gloss, sphere(R, R, R, (p) => mixc(DARK, rgb('#5c6369'), 0.5 + 0.5 * Math.sin(p[0] * 38 + 5 * Math.sin(p[1] * 21) + p[2] * 27)), 48, 25));
  // three finger holes: dark discs that follow the surface
  for (const [ax, ay] of [[0.24, 0.1], [0.24, -0.1], [-0.12, 0]] as const) {
    const n = new THREE.Vector3(Math.sin(ax), Math.sin(ay), Math.cos(ax) * Math.cos(ay)).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
    const m = new THREE.Matrix4().compose(n.multiplyScalar(R - 0.0012), q, new THREE.Vector3(1, 1, 1));
    b.add(matte, lathe([[0, 0.0018, rgb('#14171a')], [0.011, 0.0018, rgb('#14171a')], [0.013, 0.0014, rgb('#8b9298')], [0.0135, 0, rgb('#5c6369')]], 18, undefined, { flip: true }).transform(m));
  }
  return b.done();
}

/** Boards with gaps, a frame round every face and bolts in the corners. */
function buildCrate(): Built {
  const b = new Builder();
  const [X, Y, Z] = [0.2, 0.2, 0.13];
  const boards = new Part();
  boards.box(0, 0, 0, X - 0.012, Y - 0.012, Z - 0.012, rgb('#4a5056'));
  const board = (k: number) => shade(rgb('#9aa1a7'), 0.86 + 0.2 * hash2(k, 7));
  let n = 0;
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const z = (i - 1) * (Z * 0.62);
      boards.box(0, s * (Y - 0.008), z, X - 0.004, 0.006, Z * 0.29, board(n++));
      boards.box(s * (X - 0.008), 0, z, 0.006, Y - 0.004, Z * 0.29, board(n++));
    }
    for (let i = 0; i < 4; i++) boards.box((i - 1.5) * (X * 0.49), 0, s * (Z - 0.007), X * 0.23, Y - 0.004, 0.005, board(n++));
  }
  b.add(matte, boards);
  const frame = new Part();
  const F = rgb('#c3c8cc');
  const w = 0.017;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) frame.box(sx * (X - w), sy * (Y - w), 0, w, w, Z, F);
  for (const sz of [-1, 1]) for (const s of [-1, 1]) {
    frame.box(0, s * (Y - w / 2), sz * (Z - w), X - 2 * w, w / 2, w, F);
    frame.box(s * (X - w / 2), 0, sz * (Z - w), w / 2, Y - 2 * w, w, F);
  }
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) frame.box(sx * (X - w), sy * Y, sz * (Z - w), 0.005, 0.0022, 0.005, rgb('#5c6369'));
  b.add(gloss, frame);
  return b.done();
}

function buildBar(): Built {
  const b = new Builder();
  const STEEL = rgb('#c3c8cc'), FOOT = rgb('#5c6369');
  b.add(gloss, tube([[0, -0.6, 0.11], [0, -0.2, 0.11], [0, 0.2, 0.11], [0, 0.6, 0.11]], [0.02, 0.02, 0.02, 0.02], 20, STEEL));
  for (const s of [-1, 1]) {
    b.add(matte, new Part().box(0, s * 0.56, 0.006, 0.09, 0.06, 0.006, FOOT));
    b.add(matte, new Part().box(0, s * 0.56, 0.055, 0.014, 0.014, 0.045, FOOT));
    b.add(gloss, tube([[0, s * 0.53, 0.11], [0, s * 0.59, 0.11]], [0.029, 0.029], 20, rgb('#868d93')));
  }
  return b.done();
}

function buildJack(): Built {
  const b = new Builder();
  const EDGE = rgb('#5c6369'), TOP = rgb('#aeb4ba');
  b.add(matte, new Part().box(0, 0, 0.003, 0.2, 0.2, 0.003, EDGE));
  b.add(gloss, new Part().box(0, 0, 0.0085, 0.178, 0.178, 0.0035, TOP));
  // a tread of short ribs
  const ribs = new Part();
  for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
    ribs.append(new Part().box(0, 0, 0, 0.013, 0.0028, 0.001, rgb('#dfe3e6')).transform(M((i - 2.5) * 0.054, (j - 2.5) * 0.054, 0.0128, 0, 0, (i + j) % 2 ? 0.785 : -0.785)));
  }
  b.add(gloss, ribs);
  return b.done();
}

/** The weight, with the cable that reaches up out of the picture. The body's own z axis runs along the cable. */
function buildSwing(): Built {
  const b = new Builder();
  const { radius: R, length: L } = SWING;
  b.add(gloss, sphere(R, R, R, (p) => shade(rgb('#868d93'), Math.abs(p[2]) < 0.012 ? 0.7 : 0.94 + 0.1 * hash2(p[0] * 60, p[1] * 60)), 48, 27));
  b.add(matte, tube([[0, 0, R - 0.012], [0, 0, R + 0.03]], [0.05, 0.034], 20, rgb('#5c6369')));
  b.add(matte, tube([[0, 0, R + 0.02], [0, 0, L * 0.5], [0, 0, L]], [0.009, 0.009, 0.009], 8, rgb('#5c6369')));
  return b.done();
}

const BUILDERS: Record<ItemKind, () => Built> = {
  ball: buildBall, cake: buildCake, fish: buildFish, pan: buildPan, vacuum: buildVacuum, banana: buildBanana, ice: buildIce,
  bowl: buildBowl, crate: buildCrate, bar: buildBar, jack: buildJack, swing: buildSwing,
};
const cache = new Map<ItemKind, Cached>();

function build(kind: ItemKind): Cached {
  let c = cache.get(kind);
  if (c) return c;
  const built = BUILDERS[kind]();
  const meshes = built.layers.map((l) => ({ geometry: l.part.geometry(), material: l.material }));
  const triangles = built.layers.reduce((n, l) => n + l.part.triangleCount, 0);
  c = { meshes, triangles };
  cache.set(kind, c);
  return c;
}

/**
 * A new group with the model of an item, in the frame of its physics body. The geometry and materials are shared with every
 * other group of the same kind. Throws if the model cannot be built (the caller keeps the primitive shapes then).
 */
export function createItemModel(kind: ItemKind): THREE.Group {
  const c = build(kind);
  const group = new THREE.Group();
  group.name = `item-model-${kind}`;
  for (const m of c.meshes) {
    const mesh = new THREE.Mesh(m.geometry, m.material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

/** Draw calls and triangles of a kind's model, for the budget checks. */
export function itemModelStats(kind: ItemKind): { drawCalls: number; triangles: number } {
  const c = build(kind);
  return { drawCalls: c.meshes.length, triangles: c.triangles };
}

/** Item kind from a body name such as `item_fish_2`, or null. */
export function itemKindOf(bodyName: string): ItemKind | null {
  const m = /^item_([a-z]+)_\d+$/.exec(bodyName);
  const k = m?.[1];
  return k && (ITEM_KINDS as readonly string[]).includes(k) ? (k as ItemKind) : null;
}

/** Upload the item textures and compile their shaders now, so the first throw of a ball or a fish does not stutter. */
export function prepareItemModels(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): void {
  for (const kind of ITEM_KINDS) {
    for (const m of build(kind).meshes) {
      const map = (m.material as THREE.MeshStandardMaterial).map;
      if (map) renderer.initTexture(map);
    }
  }
  // every item body is still visible (not yet drawn), so this compiles the item materials too
  renderer.compile(scene, camera);
}
