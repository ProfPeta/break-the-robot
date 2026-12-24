import { chromium, firefox, webkit } from 'playwright';
const S = '/private/tmp/claude-501/s/325640124344/scratchpad';
for (const [name, type, opts] of [['chrome', chromium, { channel: 'chrome' }]]) {
  const b = await type.launch(opts);
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  await p.goto('http://127.0.0.1:5173/?hook=1&seed=3');
  await p.waitForFunction(() => window.btr?.ready, null, { timeout: 120000 });
  await p.waitForTimeout(1500);
  const t = await p.evaluate(() => window.btr.bodyScreen('robot/torso_link'));
  await p.mouse.move(t.x, t.y); await p.mouse.down(); await p.mouse.move(t.x - 260, t.y, { steps: 8 }); await p.mouse.up();
  await p.locator('#result').waitFor({ state: 'visible', timeout: 15000 });
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${S}/ghost-${name}.png` });
  await b.close();
}
