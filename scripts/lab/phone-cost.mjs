// What one picture costs in the state a phone starts in (software GL: only the ratio between two builds means something).
// node scripts/lab/phone-cost.mjs <url> [level]
import { chromium, devices } from 'playwright';
const [url = 'http://127.0.0.1:5173/', level = '0'] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: process.env.CHROMIUM, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await (await b.newContext({ ...devices['Pixel 7'] })).newPage();
p.on('pageerror', (e) => console.log('error', e.message));
p.on('console', (m) => /shader|ERROR/i.test(m.text()) && console.log(m.text().slice(0, 600)));
await p.goto(`${url}?hook=1#l=${level}`);
await p.waitForFunction(() => window.btr?.ready, null, { timeout: 60000 });
await p.evaluate(() => document.getElementById('begin').click());
await p.waitForFunction(() => btr.viewer.robots.length > 0, null, { timeout: 30000 });
const STEPS = [[0, 1], [0, 0.8], [1, 0.8], [1, 0.62], [2, 0.6], [2, 0.45]];
const r = await p.evaluate((steps) => {
  const v = btr.viewer, gl = v.renderer.getContext(), px = new Uint8Array(4), q = v.governor;
  const cost = (n) => {
    const a = [];
    for (let i = 0; i < n; i++) {
      const t = performance.now();
      v.draw(0.5);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      a.push(performance.now() - t);
    }
    return Math.round(Math.min(...a));
  };
  v.governor = null; // no steps while measuring
  const out = { step: q.step, size: [gl.drawingBufferWidth, gl.drawingBufferHeight], start: cost(9) };
  steps.forEach(([tier, scale], i) => { v.setQuality({ tier, scale }); cost(2); out[`step${i}`] = cost(5); });
  return out;
}, STEPS);
console.log(url, JSON.stringify(r));
await b.close();
