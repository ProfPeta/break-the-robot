// Frame-rate probe: walk for 10 s in real Chrome, report fps, JS time per animation frame and draw calls per frame.
// usage: node scripts/perf-look.mjs <width> <height> <throttle> [dpr] [url]
import { chromium } from 'playwright';
const [w, h, throttle, dpr = '1', url = 'http://127.0.0.1:5173/?hook=1&seed=3'] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chrome' });
const ctx = await b.newContext({ viewport: { width: +w, height: +h }, deviceScaleFactor: +dpr });
const p = await ctx.newPage();
await p.addInitScript(() => {
  const stats = { t: [], cb: [], draws: [], cur: 0 };
  window.__perf = stats;
  for (const C of [WebGL2RenderingContext, WebGLRenderingContext]) {
    for (const fn of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
      const o = C.prototype[fn];
      C.prototype[fn] = function (...a) { stats.cur++; return o.apply(this, a); };
    }
  }
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => raf((ts) => {
    const t0 = performance.now();
    stats.draws.push(stats.cur); stats.cur = 0;
    cb(ts);
    stats.cb.push(performance.now() - t0);
    stats.t.push(ts);
  });
});
const cdp = await ctx.newCDPSession(p);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: +throttle });
await p.goto(url);
await p.waitForFunction(() => window.btr?.ready, null, { timeout: 180000 });
await p.waitForTimeout(1500);
await p.evaluate(() => { const s = window.__perf; s.t.length = s.cb.length = s.draws.length = 0; });
await p.waitForTimeout(10000);
const r = await p.evaluate(() => window.__perf);
const dts = r.t.slice(1).map((t, i) => t - r.t[i]).sort((a, b) => a - b);
const q = (a, f) => a[Math.min(a.length - 1, Math.floor(a.length * f))];
const cb = [...r.cb].sort((a, b) => a - b);
const drawsSorted = [...r.draws].sort((a, b) => a - b);
const fps = (r.t.length - 1) / ((r.t.at(-1) - r.t[0]) / 1000);
console.log(JSON.stringify({ size: `${w}x${h}@${dpr}`, throttle: +throttle, frames: r.t.length, fps: +fps.toFixed(1), frameMs: { median: +q(dts, 0.5).toFixed(1), p95: +q(dts, 0.95).toFixed(1), max: +dts.at(-1).toFixed(1) }, jsPerFrameMs: { median: +q(cb, 0.5).toFixed(2), p95: +q(cb, 0.95).toFixed(2) }, drawsPerFrame: q(drawsSorted, 0.5) }));
await b.close();
