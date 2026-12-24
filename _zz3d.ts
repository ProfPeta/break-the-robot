// scratch harness for robot visual checks (deleted when done)
import * as THREE from 'three';
import { loadSim } from './src/loadSim';
import { Viewer } from './src/render/viewer';
const sim = await loadSim();
const host = document.getElementById('app')!;
const viewer = new Viewer(host, sim, { fixedSize: { width: 1000, height: 700 } });
const cam = new THREE.PerspectiveCamera(35, 1000 / 700, 0.05, 100);
cam.up.set(0, 0, 1);
async function pose(kind: string, seed = 3) {
  sim.reset(seed);
  const n = kind === 'stand' ? 3 : kind === 'stride' ? 140 : 40;
  for (let i = 0; i < n; i++) await sim.step();
  if (kind.startsWith('fall')) {
    sim.applyInput({ kind: 'push', body: 'robot/torso_link', force: [-500, 120, 0], ticks: 6 });
    const extra = kind === 'fall' ? 100 : kind === 'fallmid' ? 22 : 160;
    for (let i = 0; i < extra; i++) await sim.step();
  }
  viewer.reset(sim);
}
(window as any).sheet = {
  ready: true,
  async shot(kind: string, az: number, el: number, dist: number, tz = 0.7, seed = 3) {
    await pose(kind, seed);
    viewer.draw(1);
    const p = sim.bodyPoses ? null : null;
    const px = (viewer as any).curr[7 * (viewer as any).pelvisIdx];
    const py = (viewer as any).curr[7 * (viewer as any).pelvisIdx + 1];
    const t = new THREE.Vector3(px, py, kind.startsWith('fall') ? 0.25 : tz);
    const a = (az * Math.PI) / 180, e = (el * Math.PI) / 180;
    cam.position.set(t.x + dist * Math.cos(e) * Math.sin(a), t.y - dist * Math.cos(e) * Math.cos(a), t.z + dist * Math.sin(e));
    cam.lookAt(t);
    viewer.renderer.render(viewer.scene, cam);
    return viewer.renderer.domElement.toDataURL('image/png');
  },
};
