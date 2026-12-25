// Draws one frame with the offscreen (fixed size) Viewer that "Save video" uses, with a robot that has been pushed, and saves it.
// usage: node scripts/shot-videoviewer.mjs <out.png> [width=540] [height=960]
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
const [out, w = '540', h = '960'] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 800, height: 600 } });
await p.route('**/__blank.html', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>v</title><body style="margin:0;background:#fff">' }));
const logs = [];
p.on('console', (m) => ['error', 'warning'].includes(m.type()) && logs.push(m.text()));
await p.goto('http://127.0.0.1:5173/__blank.html');
const png = await p.evaluate(async ({ w, h }) => {
  const load = new Function('p', 'return import(p)');
  const { loadSim } = await load('/src/loadSim.ts');
  const { Viewer } = await load('/src/render/viewer.ts');
  const sim = await loadSim();
  sim.reset(5);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const v = new Viewer(host, sim, { fixedSize: { width: +w, height: +h }, cameraScale: 0.58, followY: true });
  await new Promise((r) => setTimeout(r, 1500)); // let the robot meshes load
  for (let i = 0; i < 60; i++) await sim.step();
  sim.applyInput({ kind: 'push', body: 'robot/torso_link', force: [-900, 150, 0], ticks: 6 });
  v.push(sim);
  for (let i = 0; i < 28; i++) { await sim.step(); v.push(sim); }
  v.snapCamera();
  for (let k = 0; k < 40; k++) v.draw(0.5);
  v.draw(0.5);
  const url = v.renderer.domElement.toDataURL('image/png');
  v.dispose();
  return url;
}, { w, h });
writeFileSync(out, Buffer.from(png.split(',')[1], 'base64'));
console.log('saved', out, logs.slice(0, 5));
await b.close();
