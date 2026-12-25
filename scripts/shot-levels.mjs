// Level UI screenshots in real Chrome: new player, level select (new / mid campaign), a restricted level, results.
// usage: node scripts/shot-levels.mjs [WxH] [out-dir]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
const [w, h] = (process.argv[2] ?? '1440x900').split('x').map(Number);
const out = process.argv[3] ?? '/private/tmp/claude-501/s/325640124344/scratchpad/ui';
mkdirSync(out, { recursive: true });
const touch = Math.min(w, h) < 500 || w < 700;
const browser = await chromium.launch({ channel: 'chrome' });
const tag = `${w}x${h}`;
const MID = JSON.stringify({ v: 1, levels: { 1: { best: 15, stars: 3 }, 2: { best: 30, stars: 2 }, 3: { best: 55, stars: 1 }, 4: { best: 38, stars: 2 }, 5: { best: 70, stars: 1 } } });

async function session(name, progress, fn, query = '') {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch, deviceScaleFactor: 2 });
  if (progress) await ctx.addInitScript((p) => { if (!localStorage.getItem('btr.progress')) localStorage.setItem('btr.progress', p); }, progress);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  page.on('console', (m) => m.type() === 'error' && console.log('CONSOLE', m.text()));
  await page.goto(`http://127.0.0.1:5173/?hook=1&speed=0.5${query}`);
  await page.waitForFunction(() => window.btr?.ready, null, { timeout: 120000 });
  await page.waitForTimeout(1200);
  const shot = (n) => page.screenshot({ path: `${out}/${tag}-L-${name}-${n}.png` });
  await fn(page, shot);
  await ctx.close();
}
async function pushFall(page, dx = 300) {
  const t = await page.evaluate(() => window.btr.bodyScreen('robot/torso_link'));
  if (touch) {
    await page.evaluate(({ x, y, dx }) => {
      const c = document.querySelector('#app canvas');
      const mk = (type, px, py) => new PointerEvent(type, { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: px, clientY: py, bubbles: true, cancelable: true });
      c.dispatchEvent(mk('pointerdown', x, y)); window.dispatchEvent(mk('pointermove', x - dx / 2, y)); window.dispatchEvent(mk('pointermove', x - dx, y)); window.dispatchEvent(mk('pointerup', x - dx, y));
    }, { ...t, dx });
  } else {
    await page.mouse.move(t.x, t.y); await page.mouse.down();
    await page.mouse.move(t.x - dx / 2, t.y, { steps: 6 }); await page.mouse.move(t.x - dx, t.y, { steps: 6 });
    await page.mouse.up();
  }
}
// 1. a new player: level 1, then the level select
await session('new', null, async (page, shot) => {
  await shot('1-start');
  await page.locator('#levels-open').click();
  await page.waitForTimeout(400);
  await shot('2-select');
  await page.keyboard.press('Escape');
});
// 2. mid campaign: the select (chapter 3 locked by stars), then the restricted level 2
await session('mid', MID, async (page, shot) => {
  await shot('3-start-resume');
  await page.locator('#levels-open').click();
  await page.waitForTimeout(400);
  await shot('4-select');
  await page.locator('#levels-panel .tile[data-level="2"]').click();
  await page.waitForTimeout(600);
  await shot('5-level2');
});
// 3. a level result with stars and a next level
await session('res', MID, async (page, shot) => {
  await page.locator('#levels-open').click();
  await page.locator('#levels-panel .tile[data-level="6"]').click();
  await page.waitForTimeout(800);
  await shot('6-level6-start');
  await pushFall(page, 0); // not allowed (push is off on level 6): nothing happens
  await page.keyboard.press('2');
  const t = await page.evaluate(() => window.btr.bodyScreen('robot/torso_link'));
  await page.mouse.move(t.x + 200, t.y);
  await page.mouse.down(); await page.mouse.move(t.x + 20, t.y, { steps: 6 }); await page.mouse.up();
  await page.waitForSelector('#result:not([hidden])', { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await shot('7-result');
});
// 4. level 1: fall (unlocks level 2)
await session('l1', null, async (page, shot) => {
  await page.waitForTimeout(800);
  await pushFall(page);
  await page.waitForSelector('#result:not([hidden])', { timeout: 60000 });
  await page.waitForTimeout(1500);
  await shot('8-l1-result');
});
// 5. the robot stays upright: no star, Retry is primary
await session('up', null, async (page, shot) => {
  await page.waitForTimeout(600);
  const t = await page.evaluate(() => window.btr.bodyScreen('robot/torso_link'));
  await page.mouse.move(t.x, t.y); await page.mouse.down(); await page.mouse.move(t.x - 12, t.y, { steps: 3 }); await page.mouse.up();
  await page.waitForSelector('#result:not([hidden])', { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await shot('9-survived');
});
// 6. a link to a level the player has not unlocked: practice only
const LINK = process.env.BTR_LEVEL_LINK ?? '';
if (LINK) await session('link', null, async (page, shot) => {
  await shot('10-link-start');
  await pushFall(page);
  await page.waitForSelector('#result:not([hidden])', { timeout: 60000 });
  await page.waitForTimeout(1500);
  await shot('11-link-result');
}, LINK);
// 7. the whole protocol done
const ALL = JSON.stringify({ v: 1, levels: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, { best: i < 6 ? 14 : 30, stars: i < 6 ? 3 : 2 }])) });
await session('all', ALL, async (page, shot) => {
  await page.locator('#levels-open').click();
  await page.waitForTimeout(400);
  await shot('12-select-all');
});
// 8. storage refused: the note, and the game still plays
const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch, deviceScaleFactor: 2 });
await ctx.addInitScript(() => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('denied'); } }); });
const pg = await ctx.newPage();
await pg.goto('http://127.0.0.1:5173/?hook=1&speed=0.5');
await pg.waitForFunction(() => window.btr?.ready, null, { timeout: 120000 });
await pg.waitForTimeout(1000);
await pg.locator('#levels-open').click();
await pg.waitForTimeout(400);
await pg.screenshot({ path: `${out}/${tag}-L-nostorage-13-select.png` });
await ctx.close();
await browser.close();
console.log('done', tag);
