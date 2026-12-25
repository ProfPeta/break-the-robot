// Frame-rate probe with items active, under CPU throttling, in real Chrome (no counter in the page: rAF timestamps via CDP/init script).
// Scenario: walk 1.5 s, then apply a thrown fish, the vacuum and a wind gust 0.4 s apart, then measure for 10 s.
// Also reports how fast the simulation clock ran against the wall clock (50 ticks/s = real time; lower = slow motion, never a spiral).
// usage: node scripts/perf-items.mjs <width> <height> <dpr> <throttle> [walk|items] [seconds]
import { chromium } from 'playwright';
const [w, h, dpr, throttle, mode = 'items', secs = '10'] = process.argv.slice(2);
const touch = +w < 600;
const b = await chromium.launch({ channel: 'chrome' });
const ctx = await b.newContext({ viewport: { width: +w, height: +h }, deviceScaleFactor: +dpr, hasTouch: touch, isMobile: touch });
const p = await ctx.newPage();
await p.addInitScript(() => {
  const stats = { t: [] };
  window.__perf = stats;
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => raf((ts) => { stats.t.push(ts); cb(ts); });
});
const cdp = await ctx.newCDPSession(p);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: +throttle });
await p.goto(`http://127.0.0.1:5173/?hook=1&seed=3${process.env.QUERY ? '&' + process.env.QUERY : ''}`);
await p.waitForFunction(() => window.btr?.ready, null, { timeout: 240000 });
await p.waitForTimeout(1500);
if (mode === 'items') {
  for (const key of ['6', '5', '2']) {
    await p.keyboard.press(key);
    await p.keyboard.press('ArrowLeft');
    await p.keyboard.press('Enter');
    await p.waitForTimeout(400);
  }
}
const info = () => p.evaluate(() => ({ tick: window.btr.round.tick, status: window.btr.round.status, inputs: window.btr.round.inputs.length, finished: window.btr.round.finished }));
const before = await info();
await p.evaluate(() => { window.__perf.t.length = 0; });
const t0 = Date.now();
await p.waitForTimeout(+secs * 1000);
const wall = (Date.now() - t0) / 1000;
const r = await p.evaluate(() => window.__perf);
const after = await info();
const dts = r.t.slice(1).map((t, i) => t - r.t[i]);
const sorted = [...dts].sort((a, c) => a - c);
const q = (f) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * f))];
const fps = (r.t.length - 1) / ((r.t.at(-1) - r.t[0]) / 1000);
console.log(JSON.stringify({
  size: `${w}x${h}@${dpr}`, throttle: +throttle, mode, seconds: +wall.toFixed(1), inputs: after.inputs,
  fps: +fps.toFixed(1), frameMs: { median: +q(0.5).toFixed(1), p95: +q(0.95).toFixed(1), max: +sorted.at(-1).toFixed(1) }, framesOver100ms: dts.filter((d) => d > 100).length,
  simTicksPerSec: +((after.tick - before.tick) / wall).toFixed(1), roundStart: before.status, roundEnd: after.status, finishedDuringWindow: !before.finished && after.finished,
}));
await b.close();
