/**
 * Fewer triangles for the robot: reads public/model/g1_visual.{json,bin} (version 2, made by tools/make_visual_meshes.py) and writes
 * version 3 in its place. Every part gets a lighter main mesh, and a second, very coarse index list over the same vertices that is
 * only used for the shadow and the reflection in the floor. Run once after make_visual_meshes.py: node scripts/simplify-robot.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { MeshoptSimplifier as S } from 'meshoptimizer';

await S.ready;
const dir = new URL('../public/model/', import.meta.url);
const man = JSON.parse(readFileSync(new URL('g1_visual.json', dir), 'utf8'));
if (man.version !== 2) throw new Error(`expected version 2, found ${man.version}`);
const src = readFileSync(new URL('g1_visual.bin', dir));
const buf = src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength);

/** Largest error of the main mesh and of the coarse one, metres. */
const MAIN = 0.0014;
const COARSE = 0.0035;
const chunks = [];
let at = 0;
const put = (arr) => {
  const b = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength);
  const pad = (4 - (b.length % 4)) % 4;
  const off = at;
  chunks.push(b, Buffer.alloc(pad));
  at += b.length + pad;
  return off;
};
const total = { before: 0, main: 0, coarse: 0, vertices: 0 };
for (const parts of Object.values(man.bodies)) {
  for (const p of parts) {
    const q = new Uint8Array(buf, p.posOffset, 6 * p.vertices).slice();
    const qpos = new Int16Array(q.buffer);
    const nrm = new Int8Array(buf, p.normalOffset, 3 * p.vertices).slice();
    const ao = new Uint8Array(buf, p.aoOffset, p.vertices).slice();
    const idx = Uint32Array.from(new Uint16Array(buf, p.indexOffset, 3 * p.triangles));
    const pos = new Float32Array(3 * p.vertices);
    for (let i = 0; i < pos.length; i++) pos[i] = p.min[i % 3] + ((qpos[i] + 32768) / 65535) * p.size[i % 3];
    const attr = new Float32Array(4 * p.vertices);
    for (let i = 0; i < p.vertices; i++) attr.set([nrm[3 * i] / 127, nrm[3 * i + 1] / 127, nrm[3 * i + 2] / 127, ao[i] / 255], 4 * i);
    const [main] = S.simplifyWithAttributes(idx, pos, 3, attr, 4, [0.35, 0.35, 0.35, 0.15], null, Math.floor(p.triangles * 0.38) * 3, MAIN / S.getScale(pos, 3), ['LockBorder', 'Permissive']);
    let coarse = S.simplify(main, pos, 3, 0, COARSE / S.getScale(pos, 3), ['Permissive'])[0];
    if (coarse.length === 0) coarse = main.slice(0, 0);
    // drop the vertices nobody uses any more
    const map = new Map();
    const keep = [];
    const re = (list) => Uint16Array.from(list, (v) => {
      let k = map.get(v);
      if (k === undefined) { map.set(v, (k = keep.length)); keep.push(v); }
      return k;
    });
    const mi = re(main);
    const ci = re(coarse);
    total.before += p.triangles; total.main += mi.length / 3; total.coarse += ci.length / 3; total.vertices += keep.length;
    p.posOffset = put(Int16Array.from(keep.flatMap((v) => [qpos[3 * v], qpos[3 * v + 1], qpos[3 * v + 2]])));
    p.normalOffset = put(Int8Array.from(keep.flatMap((v) => [nrm[3 * v], nrm[3 * v + 1], nrm[3 * v + 2]])));
    p.aoOffset = put(Uint8Array.from(keep, (v) => ao[v]));
    p.indexOffset = put(mi);
    p.coarseOffset = put(ci);
    p.vertices = keep.length;
    p.triangles = mi.length / 3;
    p.coarseTriangles = ci.length / 3;
  }
}
man.version = 3;
man.triangles = total.main;
man.coarseTriangles = total.coarse;
writeFileSync(new URL('g1_visual.bin', dir), Buffer.concat(chunks));
writeFileSync(new URL('g1_visual.json', dir), JSON.stringify(man));
console.log(total, 'bytes', at);
