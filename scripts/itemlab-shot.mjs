// usage: node scripts/itemlab-shot.mjs <outdir> [items,comma] [extra query]
import { chromium } from 'playwright';
const [out, items = 'ball,cake,fish,pan,vacuum,banana,ice', extra = ''] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1000, height: 700 } });
const logs = [];
p.on('console', (m) => ['error', 'warning'].includes(m.type()) && logs.push(m.text()));
p.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
for (const it of items.split(',')) {
  await p.goto(`http://127.0.0.1:5173/scripts/itemlab.html?item=${it}&${extra}`);
  await p.waitForFunction(() => window.labDone, null, { timeout: 60000 }).catch(() => {});
  const stats = await p.evaluate(() => window.labDone);
  console.log(JSON.stringify(stats));
  await p.screenshot({ path: `${out}/${it}${extra ? '-' + extra.replace(/[^a-z0-9]+/gi, '_') : ''}.png` });
}
if (logs.length) console.log('LOGS', logs.slice(0, 8));
await b.close();
