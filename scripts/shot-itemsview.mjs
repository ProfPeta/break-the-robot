// Screenshot of every item in flight / on the floor, to check how the geoms are drawn.
// usage: node scripts/shot-itemsview.mjs <width> <height> <out-prefix>
import { chromium } from 'playwright';
const [w, h, prefix] = [+process.argv[2], +process.argv[3], process.argv[4]];
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: w, height: h }, hasTouch: w < 600 });
await p.goto('http://127.0.0.1:5173/?hook=1&seed=11&speed=0.25');
await p.waitForFunction(() => window.btr?.ready, null, { timeout: 120000 });
const plan = [
  [['ball', 6, 0.0], ['cake', 7, 0.5], ['fish', 8, -0.4]],
  [['pan', 9, 0.0], ['vacuum', 5, 1.2], ['ice', 4, 0.9]],
];
let n = 0;
for (const round of plan) {
  await p.keyboard.press('r');
  await p.waitForTimeout(800);
  for (const [name, key, ahead] of round) {
    await p.keyboard.press(String(key));
    const [px] = await p.evaluate(() => window.btr.bodyWorld('robot/pelvis'));
    const g = ['ball', 'cake', 'fish', 'pan'].includes(name);
    const s = await p.evaluate(([x, z]) => window.btr.worldScreen(x, 0, z), [px + ahead, g ? 1.0 : 0]);
    await p.mouse.move(s.x, s.y); await p.mouse.down();
    if (name !== 'ice') { await p.mouse.move(s.x - 90, s.y, { steps: 5 }); }
    await p.mouse.up();
    await p.waitForTimeout(900);
    await p.screenshot({ path: `${prefix}-${++n}-${name}.png` });
  }
}
await b.close();
