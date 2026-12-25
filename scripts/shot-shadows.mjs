// Shadow and lighting checks in real Chrome: standing, mid-stride, falling, lying, every item in flight and at rest.
// usage: node scripts/shot-shadows.mjs <width> <height> <out-prefix> [dpr=1] [scenes,comma] [query]
// Scenes: stand, fall, lie, flight, rest (flight and rest run for every item). Writes <prefix>-<scene>[-<item>].png, cropped around the robot/item.
import { chromium } from 'playwright';
const [w, h, prefix, dpr = '1', scenesArg = 'stand,fall,lie,flight,rest', query = 'speed=0.25'] = process.argv.slice(2);
const scenes = scenesArg.split(',');
const b = await chromium.launch({ channel: 'chrome' });
const ctx = await b.newContext({ viewport: { width: +w, height: +h }, deviceScaleFactor: +dpr, hasTouch: +w < 600, isMobile: +w < 600 });
const p = await ctx.newPage();
const errors = [];
p.on('console', (m) => ['error', 'warning'].includes(m.type()) && errors.push(`${m.type()}: ${m.text()}`));
p.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
await p.goto(`http://127.0.0.1:5173/?hook=1&seed=11&${query}`);
await p.waitForFunction(() => window.btr?.ready, null, { timeout: 180000 });
const restart = async () => { await p.keyboard.press('r'); await p.waitForTimeout(900); };
const shot = async (name, focus, size = [640, 460]) => {
  const sc = await p.evaluate((f) => window.btr.worldScreen(...f), focus);
  const cw = Math.min(+w, size[0]), ch = Math.min(+h, size[1]);
  await p.screenshot({ path: `${prefix}-${name}.png`, clip: { x: Math.max(0, Math.min(+w - cw, sc.x - cw / 2)), y: Math.max(0, Math.min(+h - ch, sc.y - ch / 2)), width: cw, height: ch } });
};
const pelvis = () => p.evaluate(() => window.btr.bodyWorld('robot/pelvis'));
const ITEMS = ['ball', 'cake', 'fish', 'pan', 'vacuum', 'banana', 'ice'];
if (scenes.includes('stand')) {
  await restart();
  await p.waitForTimeout(1200);
  const [x, y] = await pelvis();
  await shot('stand', [x, y, 0.6]);
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${prefix}-stand-full.png` });
}
if (scenes.includes('fall') || scenes.includes('lie')) {
  await restart();
  await p.waitForTimeout(800);
  await p.evaluate(() => window.btr.round.sim.applyInput({ kind: 'push', body: 'robot/torso_link', force: [-900, 150, 0], ticks: 6 }));
  const times = [600, 900, 1100, 1300, 2400, 3600];
  for (const [i, t] of times.entries()) {
    await p.waitForTimeout(i === 0 ? t : t - times[i - 1]);
    const [x, y, z] = await pelvis();
    const name = i >= 4 ? (i === 4 ? 'lie' : 'lie2') : `fall${i}`;
    if (scenes.includes(i >= 4 ? 'lie' : 'fall')) await shot(name, [x, y, Math.max(0.3, z)]);
  }
}
const throwSpec = { ball: [1.1, -0.2, 0.9], cake: [1.1, 0.1, 0.8], fish: [1.1, -0.2, 0.9], pan: [1.1, 0, 0.9] };
for (const name of ITEMS) {
  if (!scenes.includes('flight') && !scenes.includes('rest')) break;
  await restart();
  const [px, py] = await pelvis();
  await p.evaluate(([name, px, py]) => {
    const sim = window.btr.round.sim;
    if (name === 'banana' || name === 'ice') sim.applyInput({ kind: 'place', item: name, x: px + 0.9, y: py - 0.3, quat: [Math.cos(0.35), 0, 0, Math.sin(0.35)] });
    else if (name === 'vacuum') sim.applyInput({ kind: 'vacuum', x: px + 1.0, y: py - 0.5, heading: [-1, 0.2], speed: 0.4, ticks: 60 });
    else sim.applyInput({ kind: 'throw', item: name, pos: [px + 1.9, py - 0.7, 1.0], vel: [-1.5, 0.5, 1.4], spin: [2, 3, 1] });
  }, [name, px, py]);
  const flight = ['ball', 'cake', 'fish', 'pan'].includes(name);
  if (flight && scenes.includes('flight')) {
    await p.waitForTimeout(1300);
    const it = (await p.evaluate(() => window.btr.itemsInPlay())).find((i) => i.name.startsWith(`item_${name}_`));
    if (it) { await shot(`flight-${name}`, [it.x, it.y, it.z * 0.5], [900, 600]); console.log(name, 'flight z', it.z.toFixed(2)); }
  }
  if (scenes.includes('rest')) {
    await p.waitForTimeout(flight ? 4500 : 2500);
    const it = (await p.evaluate(() => window.btr.itemsInPlay())).find((i) => i.name.startsWith(`item_${name}_`));
    if (it) await shot(`rest-${name}`, [it.x, it.y, 0.2]);
    else console.log('no item at rest', name);
  }
}
console.log('errors:', errors.slice(0, 8));
await b.close();
