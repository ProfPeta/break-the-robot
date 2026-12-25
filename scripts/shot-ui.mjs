// UI screenshots in real Chrome: start, item selected, About, result (fell), at a given viewport.
// usage: node scripts/shot-ui.mjs [WxH] [out-dir] [challenge]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
const [w, h] = (process.argv[2] ?? '1440x900').split('x').map(Number);
const out = process.argv[3] ?? '/private/tmp/claude-501/s/325640124344/scratchpad/ui';
const challenge = process.argv[4] === 'challenge';
mkdirSync(out, { recursive: true });
const touch = Math.min(w, h) < 500 || w < 700;
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const tag = `${w}x${h}${challenge ? '-ch' : ''}`;
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
page.on('console', (m) => m.type() === 'error' && console.log('CONSOLE', m.text()));
await page.goto(`http://127.0.0.1:5173/?hook=1&seed=3&speed=0.5${challenge ? '#c=AgUwLjIuMAADAQBIANnNXY_qGwAGKeM' : ''}`);
await page.waitForFunction(() => window.btr?.ready, null, { timeout: 120000 });
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}/${tag}-1-start.png` });
await page.keyboard.press('4');
await page.waitForTimeout(300);
await page.screenshot({ path: `${out}/${tag}-2-ice.png` });
await page.locator('#about').click();
await page.waitForTimeout(300);
await page.screenshot({ path: `${out}/${tag}-3-about.png` });
await page.keyboard.press('Escape');
await page.keyboard.press('1');
const t = await page.evaluate(() => window.btr.bodyScreen('robot/torso_link'));
if (touch) {
  await page.evaluate(({ x, y }) => {
    const c = document.querySelector('#app canvas');
    const mk = (type, px, py) => new PointerEvent(type, { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: px, clientY: py, bubbles: true, cancelable: true });
    c.dispatchEvent(mk('pointerdown', x, y)); window.dispatchEvent(mk('pointermove', x - 150, y)); window.dispatchEvent(mk('pointermove', x - 300, y)); window.dispatchEvent(mk('pointerup', x - 300, y));
  }, t);
} else {
  await page.mouse.move(t.x, t.y); await page.mouse.down(); await page.mouse.move(t.x - 150, t.y, { steps: 6 }); await page.mouse.move(t.x - 280, t.y, { steps: 6 });
  await page.screenshot({ path: `${out}/${tag}-4-aim.png` });
  await page.mouse.up();
}
await page.waitForSelector('#result:not([hidden])', { timeout: 40000 }).catch(async (e) => {
  await page.screenshot({ path: `${out}/fail.png` });
  console.log(await page.evaluate(() => JSON.stringify({ open: document.querySelector('#about-panel').open, s: window.btr.round.status, n: window.btr.round.inputs.length, item: window.btr.item() })));
  throw e;
});
await page.waitForTimeout(1200);
await page.screenshot({ path: `${out}/${tag}-5-result.png` });
await browser.close();
console.log('done', tag);
