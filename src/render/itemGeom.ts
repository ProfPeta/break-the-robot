/**
 * A tiny mesh toolkit for the item models: lofted rings (lathes, rounded boxes, fish bodies), flat caps, boxes, fin sheets.
 * A `Part` collects indexed triangles with a position, normal, colour and uv per vertex; parts are placed with a matrix, appended
 * to each other and turned into one BufferGeometry. Colours are stored linear (as three.js expects for vertex colours).
 */
import * as THREE from 'three';

export type V3 = [number, number, number];
export type RGB = [number, number, number];

export const TAU = Math.PI * 2;
export const clamp01 = (t: number): number => Math.min(1, Math.max(0, t));
export const smooth = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Hex colour (sRGB, as in a design tool) to the linear triple vertex colours use. */
export const rgb = (hex: string): RGB => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
};
export const mixc = (a: RGB, b: RGB, t: number): RGB => {
  const k = clamp01(t);
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
};
export const shade = (a: RGB, k: number): RGB => [a[0] * k, a[1] * k, a[2] * k];

/** Cheap deterministic value noise in [0, 1) for speckles; the same input always gives the same value. */
export function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/** A small seeded random generator (mulberry32). */
export function rng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Piecewise-smooth 1D curve through (t, value) knots (Catmull-Rom). */
export function spline(knots: readonly (readonly [number, number])[]): (t: number) => number {
  return (t: number) => {
    const n = knots.length;
    if (t <= knots[0]![0]) return knots[0]![1];
    if (t >= knots[n - 1]![0]) return knots[n - 1]![1];
    let i = 0;
    while (i < n - 2 && t > knots[i + 1]![0]) i++;
    const p0 = knots[Math.max(0, i - 1)]!;
    const p1 = knots[i]!;
    const p2 = knots[i + 1]!;
    const p3 = knots[Math.min(n - 1, i + 2)]!;
    const u = (t - p1[0]) / (p2[0] - p1[0]);
    const m1 = (p2[1] - p0[1]) / (p2[0] - p0[0]);
    const m2 = (p3[1] - p1[1]) / (p3[0] - p1[0]);
    const h = p2[0] - p1[0];
    const u2 = u * u;
    const u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * p1[1] + (u3 - 2 * u2 + u) * h * m1 + (-2 * u3 + 3 * u2) * p2[1] + (u3 - u2) * h * m2;
  };
}

export type ColorFn = (p: V3, n: V3, i: number, j: number) => RGB;

export class Part {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly col: number[] = [];
  readonly uv: number[] = [];
  readonly idx: number[] = [];

  get vertexCount(): number {
    return this.pos.length / 3;
  }
  get triangleCount(): number {
    return this.idx.length / 3;
  }

  private push(p: V3, n: V3, c: RGB, u: number, v: number): number {
    this.pos.push(p[0], p[1], p[2]);
    this.nor.push(n[0], n[1], n[2]);
    this.col.push(c[0], c[1], c[2]);
    this.uv.push(u, v);
    return this.pos.length / 3 - 1;
  }

  /**
   * A skin over a stack of rings (every ring has the same number of points). With `closed` each ring wraps around and the
   * seam vertices are duplicated (for uv) but share their normal. The skin faces outwards when the rings run counter-clockwise
   * as seen from where the stack ends up (ring index grows): normal = (along the ring) x (along the stack). `flip` reverses it.
   * Rings whose points all coincide (a pole) get one shared normal.
   */
  loft(rings: readonly (readonly V3[])[], color: ColorFn | RGB, opts: { closed?: boolean; flip?: boolean; uvU?: [number, number]; uvV?: [number, number] } = {}): this {
    const closed = opts.closed ?? true;
    const R = rings.length;
    const n = rings[0]!.length;
    const cols = closed ? n + 1 : n;
    const base = this.vertexCount;
    const [u0, u1] = opts.uvU ?? [0, 1];
    const [v0, v1] = opts.uvV ?? [0, 1];
    const tmpN: number[] = new Array(R * cols * 3).fill(0);
    for (let i = 0; i < R; i++) {
      for (let j = 0; j < cols; j++) {
        const p = rings[i]![j % n]!;
        const c = typeof color === 'function' ? [0, 0, 0] as RGB : color;
        this.push(p, [0, 0, 1], c, lerp(u0, u1, j / (closed ? n : n - 1)), lerp(v0, v1, R > 1 ? i / (R - 1) : 0));
      }
    }
    const flip = opts.flip ?? false;
    for (let i = 0; i < R - 1; i++) {
      for (let j = 0; j < cols - 1; j++) {
        const a = base + i * cols + j;
        const b = a + 1;
        const c = a + cols + 1;
        const d = a + cols;
        if (flip) this.idx.push(a, c, b, a, d, c);
        else this.idx.push(a, b, c, a, c, d);
      }
    }
    // area-weighted vertex normals over the faces just added
    const P = this.pos;
    for (let i = 0; i < R - 1; i++) {
      for (let j = 0; j < cols - 1; j++) {
        const a = base + i * cols + j;
        const tri: [number, number, number][] = flip
          ? [[a, a + cols + 1, a + 1], [a, a + cols, a + cols + 1]]
          : [[a, a + 1, a + cols + 1], [a, a + cols + 1, a + cols]];
        for (const [x, y, z] of tri) {
          const ax = P[3 * y]! - P[3 * x]!, ay = P[3 * y + 1]! - P[3 * x + 1]!, az = P[3 * y + 2]! - P[3 * x + 2]!;
          const bx = P[3 * z]! - P[3 * x]!, by = P[3 * z + 1]! - P[3 * x + 1]!, bz = P[3 * z + 2]! - P[3 * x + 2]!;
          const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
          for (const v of [x, y, z]) {
            const k = (v - base) * 3;
            tmpN[k]! += nx;
            tmpN[k + 1]! += ny;
            tmpN[k + 2]! += nz;
          }
        }
      }
    }
    const at = (i: number, j: number) => (i * cols + j) * 3;
    for (let i = 0; i < R; i++) {
      if (closed) {
        const a = at(i, 0), b = at(i, n);
        for (let k = 0; k < 3; k++) tmpN[a + k] = tmpN[b + k] = tmpN[a + k]! + tmpN[b + k]!;
      }
      // a pole: all points of the ring are the same place
      const p0 = rings[i]![0]!;
      let spread = 0;
      for (const p of rings[i]!) spread = Math.max(spread, Math.abs(p[0] - p0[0]) + Math.abs(p[1] - p0[1]) + Math.abs(p[2] - p0[2]));
      if (spread < 1e-9) {
        const s = [0, 0, 0];
        for (let j = 0; j < cols; j++) for (let k = 0; k < 3; k++) s[k]! += tmpN[at(i, j) + k]!;
        for (let j = 0; j < cols; j++) for (let k = 0; k < 3; k++) tmpN[at(i, j) + k] = s[k]!;
      }
    }
    for (let i = 0; i < R; i++) {
      for (let j = 0; j < cols; j++) {
        const k = at(i, j);
        const l = Math.hypot(tmpN[k]!, tmpN[k + 1]!, tmpN[k + 2]!) || 1;
        const v = base + i * cols + j;
        const nn: V3 = [tmpN[k]! / l, tmpN[k + 1]! / l, tmpN[k + 2]! / l];
        this.nor[3 * v] = nn[0];
        this.nor[3 * v + 1] = nn[1];
        this.nor[3 * v + 2] = nn[2];
        if (typeof color === 'function') {
          const c = color([P[3 * v]!, P[3 * v + 1]!, P[3 * v + 2]!], nn, i, j % n);
          this.col[3 * v] = c[0];
          this.col[3 * v + 1] = c[1];
          this.col[3 * v + 2] = c[2];
        }
      }
    }
    return this;
  }

  /** A flat fan over a ring, facing `dir` (a unit vector). */
  cap(ring: readonly V3[], dir: V3, color: RGB | ((p: V3) => RGB)): this {
    const n = ring.length;
    let cx = 0, cy = 0, cz = 0;
    for (const p of ring) {
      cx += p[0];
      cy += p[1];
      cz += p[2];
    }
    const c: V3 = [cx / n, cy / n, cz / n];
    const col = (p: V3) => (typeof color === 'function' ? color(p) : color);
    const base = this.vertexCount;
    this.push(c, dir, col(c), 0.5, 0.5);
    for (const p of ring) this.push(p, dir, col(p), 0.5, 0.5);
    for (let j = 0; j < n; j++) {
      const a = base + 1 + j;
      const b = base + 1 + ((j + 1) % n);
      // choose the winding that faces `dir`
      const ux = ring[j]![0] - c[0], uy = ring[j]![1] - c[1], uz = ring[j]![2] - c[2];
      const wx = ring[(j + 1) % n]![0] - c[0], wy = ring[(j + 1) % n]![1] - c[1], wz = ring[(j + 1) % n]![2] - c[2];
      const d = (uy * wz - uz * wy) * dir[0] + (uz * wx - ux * wz) * dir[1] + (ux * wy - uy * wx) * dir[2];
      if (d >= 0) this.idx.push(base, a, b);
      else this.idx.push(base, b, a);
    }
    return this;
  }

  /** An axis-aligned box with flat faces (place it with `transform`). */
  box(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, color: RGB): this {
    const faces: [V3, V3, V3][] = [
      [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
      [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
      [[0, 1, 0], [0, 0, 1], [1, 0, 0]],
      [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
      [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
      [[0, 0, -1], [0, 1, 0], [1, 0, 0]],
    ];
    const h: V3 = [hx, hy, hz];
    for (const [n, u, v] of faces) {
      const base = this.vertexCount;
      for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        const p: V3 = [0, 0, 0];
        for (let k = 0; k < 3; k++) p[k] = [cx, cy, cz][k]! + h[k]! * (n[k]! + su * u[k]! + sv * v[k]!);
        this.push(p, n, color, 0, 0);
      }
      this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    return this;
  }

  /** Place everything added so far (or just the vertices from `from` on) with a matrix. */
  transform(m: THREE.Matrix4, from = 0): this {
    const nm = new THREE.Matrix3().getNormalMatrix(m);
    const v = new THREE.Vector3();
    for (let i = from; i < this.vertexCount; i++) {
      v.set(this.pos[3 * i]!, this.pos[3 * i + 1]!, this.pos[3 * i + 2]!).applyMatrix4(m);
      this.pos[3 * i] = v.x;
      this.pos[3 * i + 1] = v.y;
      this.pos[3 * i + 2] = v.z;
      v.set(this.nor[3 * i]!, this.nor[3 * i + 1]!, this.nor[3 * i + 2]!).applyMatrix3(nm).normalize();
      this.nor[3 * i] = v.x;
      this.nor[3 * i + 1] = v.y;
      this.nor[3 * i + 2] = v.z;
    }
    return this;
  }

  /** Copy another part into this one. */
  append(o: Part): this {
    const base = this.vertexCount;
    for (const k of o.pos) this.pos.push(k);
    for (const k of o.nor) this.nor.push(k);
    for (const k of o.col) this.col.push(k);
    for (const k of o.uv) this.uv.push(k);
    for (const k of o.idx) this.idx.push(k + base);
    return this;
  }

  /** Set the colour of every vertex from `from` on through a function of position and normal. */
  paint(fn: (p: V3, n: V3, c: RGB) => RGB, from = 0): this {
    for (let i = from; i < this.vertexCount; i++) {
      const c = fn(
        [this.pos[3 * i]!, this.pos[3 * i + 1]!, this.pos[3 * i + 2]!],
        [this.nor[3 * i]!, this.nor[3 * i + 1]!, this.nor[3 * i + 2]!],
        [this.col[3 * i]!, this.col[3 * i + 1]!, this.col[3 * i + 2]!],
      );
      this.col[3 * i] = c[0];
      this.col[3 * i + 1] = c[1];
      this.col[3 * i + 2] = c[2];
    }
    return this;
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.vertexCount > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }

  /**
   * The shell for an inverted-hull outline: every vertex pushed out along the normal that is averaged over all vertices at
   * the same place, so hard edges do not open cracks. Draw it black with back faces only.
   */
  hullGeometry(thickness: number): THREE.BufferGeometry {
    const key = (i: number) => `${Math.round(this.pos[3 * i]! * 2e4)},${Math.round(this.pos[3 * i + 1]! * 2e4)},${Math.round(this.pos[3 * i + 2]! * 2e4)}`;
    const sums = new Map<string, V3>();
    for (let i = 0; i < this.vertexCount; i++) {
      const k = key(i);
      const s = sums.get(k) ?? [0, 0, 0];
      s[0] += this.nor[3 * i]!;
      s[1] += this.nor[3 * i + 1]!;
      s[2] += this.nor[3 * i + 2]!;
      sums.set(k, s);
    }
    const pos: number[] = [];
    for (let i = 0; i < this.vertexCount; i++) {
      let n: V3 = sums.get(key(i))!;
      let l = Math.hypot(n[0], n[1], n[2]);
      if (l < 0.35) {
        n = [this.nor[3 * i]!, this.nor[3 * i + 1]!, this.nor[3 * i + 2]!];
        l = 1;
      }
      pos.push(this.pos[3 * i]! + (n[0] / l) * thickness, this.pos[3 * i + 1]! + (n[1] / l) * thickness, this.pos[3 * i + 2]! + (n[2] / l) * thickness);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(this.vertexCount > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}

/** A circle of n points at height z, counter-clockwise seen from +z; `mod(angle)` scales the radius. */
export function circleRing(n: number, r: number, z: number, cx = 0, cy = 0, mod?: (a: number) => number): V3[] {
  const out: V3[] = [];
  for (let j = 0; j < n; j++) {
    const a = (TAU * j) / n;
    const k = r * (mod ? mod(a) : 1);
    out.push([cx + k * Math.cos(a), cy + k * Math.sin(a), z]);
  }
  return out;
}

/** The outline of a rounded rectangle (half sizes hw, hd, corner radius r) at height z, counter-clockwise, with a fixed point count. */
export function rrRing(hw: number, hd: number, r: number, z: number, nc: number, ne: number): V3[] {
  const rr = Math.max(1e-4, Math.min(r, hw, hd));
  const corners: [number, number, number][] = [
    [hw - rr, -(hd - rr), -Math.PI / 2],
    [hw - rr, hd - rr, 0],
    [-(hw - rr), hd - rr, Math.PI / 2],
    [-(hw - rr), -(hd - rr), Math.PI],
  ];
  const out: V3[] = [];
  const arc = (c: [number, number, number], k: number): V3 => {
    const a = c[2] + ((Math.PI / 2) * k) / nc;
    return [c[0] + rr * Math.cos(a), c[1] + rr * Math.sin(a), z];
  };
  for (let q = 0; q < 4; q++) {
    for (let k = 0; k <= nc; k++) out.push(arc(corners[q]!, k));
    const e0 = arc(corners[q]!, nc);
    const e1 = arc(corners[(q + 1) % 4]!, 0);
    for (let k = 1; k <= ne; k++) {
      const t = k / (ne + 1);
      out.push([lerp(e0[0], e1[0], t), lerp(e0[1], e1[1], t), z]);
    }
  }
  return out;
}

/** A lathe about the z axis from (radius, height, colour) points; repeat a point with another colour for a crisp colour edge. */
export function lathe(profile: readonly (readonly [number, number, RGB])[], seg: number, extra?: (c: RGB, p: V3, n: V3, i: number, j: number) => RGB, opts: { flip?: boolean } = {}): Part {
  const rings = profile.map(([r, z]) => circleRing(seg, r, z));
  return new Part().loft(rings, (p, n, i, j) => (extra ? extra(profile[i]![2], p, n, i, j) : profile[i]![2]), { flip: opts.flip });
}

/**
 * A flat black ring just outside a closed outline (points in the xy plane), lying on the floor and facing down so that the
 * back-face outline material shows it from above. This outlines flat things (ice, peel) where a shell around them would not.
 */
export function floorOutline(poly: readonly (readonly [number, number])[], width: number, z: number): Part {
  const n = poly.length;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i]!, b = poly[(i + 1) % n]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  const sgn = area >= 0 ? 1 : -1; // counter-clockwise polygon: the outward normal of an edge is its direction turned right
  const inner: V3[] = [];
  const outer: V3[] = [];
  for (let i = 0; i < n; i++) {
    const a = poly[(i + n - 1) % n]!, p = poly[i]!, b = poly[(i + 1) % n]!;
    const n1 = [(p[1] - a[1]) * sgn, -(p[0] - a[0]) * sgn];
    const n2 = [(b[1] - p[1]) * sgn, -(b[0] - p[0]) * sgn];
    const l1 = Math.hypot(n1[0]!, n1[1]!) || 1;
    const l2 = Math.hypot(n2[0]!, n2[1]!) || 1;
    let nx = n1[0]! / l1 + n2[0]! / l2;
    let ny = n1[1]! / l1 + n2[1]! / l2;
    const l = Math.hypot(nx, ny) || 1;
    nx /= l;
    ny /= l;
    // keep the ring width even around a corner
    const cosHalf = Math.max(0.5, (n1[0]! / l1) * nx + (n1[1]! / l1) * ny);
    inner.push([p[0], p[1], z]);
    outer.push([p[0] + (nx * width) / cosHalf, p[1] + (ny * width) / cosHalf, z]);
  }
  // the winding of a polygon given clockwise is the other way round
  return new Part().loft([inner, outer], [0, 0, 0], { closed: true, flip: sgn < 0 });
}
