// Dev-only: draws one item model from three angles under the game's lights. Query: item, w, h, pose (rest|air), rot=x,y,z (deg), z, sheet=1.
import * as THREE from 'three';
import { addStudio, makeFloor } from '../src/render/lab';
import { createItemModel, itemModelStats, type ItemKind } from '../src/render/itemModels';
import { texturesReady } from '../src/render/surfaces';

const q = new URLSearchParams(location.search);
const kind = (q.get('item') ?? 'ball') as ItemKind;
const W = +(q.get('w') ?? 1000), H = +(q.get('h') ?? 700);
const REST: Record<ItemKind, number> = { ball: 0.12, cake: 0.07, fish: 0.06, pan: 0.015, vacuum: 0, banana: 0, ice: 0, bowl: 0.108, crate: 0.13, bar: 0, jack: 0, swing: 0.17 };
const SIZE: Record<ItemKind, number> = { ball: 0.5, cake: 0.65, fish: 0.95, pan: 1.1, vacuum: 0.6, banana: 0.7, ice: 1.2, bowl: 0.45, crate: 0.9, bar: 1.7, jack: 0.8, swing: 0.9 };

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(W, H);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
addStudio(scene, renderer);
const sun = new THREE.DirectionalLight('#f2f6f8', 2.6);
sun.position.set(-4.2, -3.4, 5.6);
sun.target.position.set(0, 0, 0.4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
const sc = sun.shadow.camera;
sc.left = sc.bottom = -1.5;
sc.right = sc.top = 1.5;
sc.near = 1;
sc.far = 16;
sun.shadow.bias = -0.0004;
sun.shadow.radius = 3;
scene.add(sun, sun.target);
scene.add(makeFloor());

const holder = new THREE.Object3D();
const rot = (q.get('rot') ?? '0,0,0').split(',').map((v) => (+v * Math.PI) / 180);
holder.position.set(0, 0, +(q.get('z') ?? REST[kind]));
holder.rotation.set(rot[0]!, rot[1]!, rot[2]!);
holder.add(createItemModel(kind));
scene.add(holder);

const cam = new THREE.PerspectiveCamera(45, 1, 0.05, 200);
cam.up.set(0, 0, 1);
const d = SIZE[kind];
const views: { x: number; y: number; w: number; h: number; az: number; el: number; dist: number }[] = q.get('view')
  ? [{ x: 0, y: 0, w: W, h: H, az: +q.get('az')!, el: +q.get('el')!, dist: +(q.get('dist') ?? d * 2.3) }]
  : [
      { x: 0, y: 0, w: Math.round(W * 0.6), h: H, az: 17, el: 20, dist: d * 1.15 },
      { x: Math.round(W * 0.6), y: Math.round(H / 2), w: W - Math.round(W * 0.6), h: Math.round(H / 2), az: 70, el: 42, dist: d * 1.3 },
      { x: Math.round(W * 0.6), y: 0, w: W - Math.round(W * 0.6), h: Math.round(H / 2), az: 215, el: 28, dist: d * 1.3 },
    ];
renderer.compile(scene, cam); // asks for the textures
await texturesReady();
renderer.setScissorTest(true);
for (const v of views) {
  const az = (v.az * Math.PI) / 180, el = (v.el * Math.PI) / 180;
  const tz = Math.max(0.03, REST[kind] * 0.8);
  cam.position.set(v.dist * Math.sin(az) * Math.cos(el), -v.dist * Math.cos(az) * Math.cos(el), tz + v.dist * Math.sin(el));
  cam.aspect = v.w / v.h;
  cam.lookAt(0, 0, tz);
  cam.updateProjectionMatrix();
  renderer.setViewport(v.x, v.y, v.w, v.h);
  renderer.setScissor(v.x, v.y, v.w, v.h);
  renderer.render(scene, cam);
}
(window as unknown as Record<string, unknown>).labDone = { kind, ...itemModelStats(kind) };
