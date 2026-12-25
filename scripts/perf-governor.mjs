// Does the quality governor step down under heavy load, and does it stay put when frames are fine?
// usage: node scripts/perf-governor.mjs <width> <height> <dpr> <throttle> [seconds=14]
import { chromium } from 'playwright';
const [w, h, dpr, throttle, secs = '14'] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chrome' });
const ctx = await b.newContext({ viewport: { width: +w, height: +h }, deviceScaleFactor: +dpr });
const p = await ctx.newPage();
const steps = [];
const t0 = Date.now();
p.on('console', (m) => m.text().startsWith('render quality') && steps.push(`${((Date.now() - t0) / 1000).toFixed(1)}s ${m.text()}`));
await p.addInitScript(() => {
  window.__t = [];
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => raf((ts) => { window.__t.push(ts); cb(ts); });
});
const cdp = await ctx.newCDPSession(p);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: +throttle });
await p.goto('http://127.0.0.1:5173/?hook=1&seed=3');
await p.waitForFunction(() => window.btr?.ready, null, { timeout: 240000 });
await p.evaluate(() => { window.__t.length = 0; });
await p.waitForTimeout(+secs * 1000);
const t = await p.evaluate(() => window.__t);
const half = t.slice(Math.floor(t.length / 2));
const fps = (half.length - 1) / ((half.at(-1) - half[0]) / 1000);
console.log(JSON.stringify({ size: `${w}x${h}@${dpr}`, throttle: +throttle, steps, fpsSecondHalf: +fps.toFixed(1) }));
await b.close();
