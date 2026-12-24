import { chromium } from 'playwright';
const out = '/private/tmp/claude-501/s/325640124344/scratchpad';
const browser = await chromium.launch({ channel: 'chrome' });
for (const [name, vp, touch] of [['d', { width: 1440, height: 900 }, false], ['m', { width: 390, height: 844 }, true]]) {
  const ctx = await browser.newContext({ viewport: vp, hasTouch: touch, isMobile: touch, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:5173/?hook=1&seed=3');
  await page.waitForFunction(() => window.btr?.ready, null, { timeout: 120000 });
  await page.waitForTimeout(1200);
  const t = await page.evaluate(() => window.btr.bodyScreen('robot/torso_link'));
  if (touch) {
    await page.evaluate(({ x, y }) => {
      const canvas = document.querySelector('#app canvas');
      const mk = (type, px, py) => new PointerEvent(type, { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: px, clientY: py, bubbles: true, cancelable: true });
      canvas.dispatchEvent(mk('pointerdown', x, y));
      window.dispatchEvent(mk('pointermove', x - 150, y));
      window.dispatchEvent(mk('pointermove', x - 300, y));
      window.dispatchEvent(mk('pointerup', x - 300, y));
    }, t);
  } else {
    await page.mouse.move(t.x, t.y); await page.mouse.down();
    await page.mouse.move(t.x - 120, t.y, { steps: 6 }); await page.mouse.move(t.x - 280, t.y, { steps: 6 }); await page.mouse.up();
  }
  await page.waitForSelector('#result:not([hidden])', { timeout: 20000 }).catch(async (e) => { await page.screenshot({ path: out + '/res-fail-' + name + '.png' }); console.log(name, await page.evaluate(() => JSON.stringify({ s: window.btr.round.status, inputs: window.btr.round.inputs.length, t: window.btr.round.tick }))); throw e; });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/res-${name}-1.png` });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${out}/res-${name}-2.png` });
  await ctx.close();
}
await browser.close();
