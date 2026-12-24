// Screenshots of the item bar: start, aiming a throw, aiming each other gesture, result.
// usage: node scripts/shot-items.mjs <width> <height> <out-prefix> [seed]
import { chromium } from 'playwright';
const [w, h, prefix, seed = '3'] = [+process.argv[2], +process.argv[3], process.argv[4], process.argv[5]];
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: w, height: h }, hasTouch: w < 600 });
const logs = [];
p.on('console', (m) => m.type() === 'error' && logs.push(m.text()));
p.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
await p.goto(`http://127.0.0.1:5173/?hook=1&seed=${seed}`);
await p.waitForFunction(() => window.btr?.ready, null, { timeout: 120000 });
await p.waitForTimeout(1500);
await p.screenshot({ path: `${prefix}-start.png` });

const torso = () => p.evaluate(() => window.btr.bodyScreen('robot/torso_link'));
async function aim(key, name, dx, dy, from) {
  await p.keyboard.press(key);
  const t = from ?? (await torso());
  await p.mouse.move(t.x, t.y);
  await p.mouse.down();
  await p.mouse.move(t.x + dx / 2, t.y + dy / 2, { steps: 4 });
  await p.mouse.move(t.x + dx, t.y + dy, { steps: 4 });
  await p.screenshot({ path: `${prefix}-aim-${name}.png` });
  await p.keyboard.press('Escape');
  await p.mouse.up();
}
await aim('6', 'ball', w < 600 ? -90 : -200, 0);
await aim('2', 'wind', w < 600 ? -90 : -200, 30);
const feet = await p.evaluate(() => {
  const [x, y] = window.btr.bodyWorld('robot/pelvis');
  return window.btr.worldScreen(x + 0.9, y, 0);
});
await p.keyboard.press('3');
await p.mouse.move(feet.x, feet.y);
await p.mouse.down();
await p.screenshot({ path: `${prefix}-aim-banana.png` });
await p.mouse.up();
await p.waitForTimeout(600);
await p.screenshot({ path: `${prefix}-banana-placed.png` });
// a push to finish it off, then the result
await p.keyboard.press('1');
const t = await torso();
await p.mouse.move(t.x, t.y); await p.mouse.down();
await p.mouse.move(t.x - 260, t.y + 10, { steps: 8 });
await p.mouse.up();
await p.locator('#result').waitFor({ state: 'visible', timeout: 20000 });
await p.waitForTimeout(400);
await p.screenshot({ path: `${prefix}-result.png` });
console.log('errors:', logs);
await b.close();
