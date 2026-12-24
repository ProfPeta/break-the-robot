// In-game close checks of every item model at rest: throws / places each item, waits for it to settle and saves a crop around it plus the full frame.
// usage: node scripts/shot-items3d.mjs <width> <height> <out-prefix> [items,comma] [json: {spin:true, z:0.8, wait:ms}]
import { chromium } from 'playwright';
const [w, h, prefix, list = 'ball,cake,fish,pan,vacuum,banana,ice'] = [+process.argv[2], +process.argv[3], process.argv[4], process.argv[5] || undefined];
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: w, height: h }, hasTouch: w < 600 });
const logs = [];
p.on('console', (m) => m.type() === 'error' && logs.push(m.text()));
await p.goto('http://127.0.0.1:5173/?hook=1&seed=11&speed=0.25');
await p.waitForFunction(() => window.btr?.ready, null, { timeout: 120000 });
const ARG = JSON.parse(process.argv[6] ?? '{}');
for (const name of list.split(',')) {
  await p.keyboard.press('r');
  await p.waitForTimeout(700);
  const [px] = await p.evaluate(() => window.btr.bodyWorld('robot/pelvis'));
  const spec = { name, x: px + (ARG.dx ?? 0.8), y: ARG.y ?? -0.5, spin: ARG.spin ? [3, 5, 2] : [0, 0, 0], z: ARG.z ?? 0.25 };
  await p.evaluate((o) => {
    const sim = window.btr.round.sim;
    if (o.name === 'banana' || o.name === 'ice') sim.applyInput({ kind: 'place', item: o.name, x: o.x, y: o.y, quat: [Math.cos(0.35), 0, 0, Math.sin(0.35)] });
    else if (o.name === 'vacuum') sim.applyInput({ kind: 'vacuum', x: o.x, y: o.y, heading: [-1, 0.1], speed: 0.0, ticks: 1 });
    else sim.applyInput({ kind: 'throw', item: o.name, pos: [o.x, o.y, o.z], vel: [0, 0, 0], spin: o.spin });
  }, spec);
  await p.waitForTimeout(ARG.wait ?? 2500);
  const it = await p.evaluate(() => window.btr.itemsInPlay());
  const mine = it.find((i) => i.name.startsWith(`item_${name}_`));
  if (!mine) { console.log('no item', name, it); continue; }
  const sc = await p.evaluate((i) => window.btr.worldScreen(i.x, i.y, i.z), mine);
  const cw = Math.min(w, 420), ch = Math.min(h, 300);
  await p.screenshot({ path: `${prefix}-${name}-crop.png`, clip: { x: Math.max(0, Math.min(w - cw, sc.x - cw / 2)), y: Math.max(0, Math.min(h - ch, sc.y - ch / 2)), width: cw, height: ch } });
  await p.screenshot({ path: `${prefix}-${name}-full.png` });
  console.log(name, JSON.stringify(mine));
}
console.log('errors', logs);
await b.close();
