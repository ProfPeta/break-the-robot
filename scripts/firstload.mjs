// Measures the built site the way a visitor on a non-compressing static host sees it.
//
//   node scripts/firstload.mjs <distDir> [--browser chrome|chromium|firefox|webkit] [--query "?rawwasm"]
//        [--runs 3] [--mbps 0] [--base /btr/] [--gzip-host] [--no-ds] [--walk N]
//
// Serves <distDir> from a tiny node server under a sub-path (default /btr/) with NO Content-Encoding
// (--gzip-host adds gzip for text/js/wasm like a compressing host, for comparison), loads the game, and
//  - sums encodedDataLength of every response (CDP Network.loadingFinished; chrome/chromium only),
//  - records the time until the LOADING overlay is removed (cold context each run),
//  - checks that the simulation runs (needs ?hook in --query), the item bar exists and nothing but the favicon logged an error.
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { chromium, firefox, webkit } from 'playwright';

const args = process.argv.slice(2);
const dist = resolve(args[0] ?? 'dist');
const opt = (name, def) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : def);
const browserName = opt('browser', 'chrome');
const query = opt('query', '');
const runs = Number(opt('runs', '1'));
const mbps = Number(opt('mbps', '0'));
const base = opt('base', '/btr/');
const gzipHost = args.includes('--gzip-host');
const walkSeeds = Number(opt('walk', '0')); // also print the final sim hash of N 10 s walks (needs ?hook in --query)
const noDs = args.includes('--no-ds'); // pretend the browser has no DecompressionStream

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.gz': 'application/gzip', '.json': 'application/json', '.xml': 'application/xml', '.bin': 'application/octet-stream', '.onnx': 'application/octet-stream' };
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (!url.pathname.startsWith(base)) { res.writeHead(404).end(); return; }
  let rel = decodeURIComponent(url.pathname.slice(base.length)) || 'index.html';
  if (rel.endsWith('/')) rel += 'index.html';
  const file = normalize(join(dist, rel));
  if (!file.startsWith(dist) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end('not found'); return; }
  const ext = extname(file);
  const headers = { 'Content-Type': MIME[ext] ?? 'application/octet-stream' };
  if (gzipHost && ['.html', '.js', '.css', '.wasm', '.json', '.xml'].includes(ext)) {
    const body = gzipSync(readFileSync(file), { level: 6 });
    res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', 'Content-Length': body.length }).end(body);
    return;
  }
  headers['Content-Length'] = statSync(file).size;
  res.writeHead(200, headers);
  createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

const launcher = { chrome: () => chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' }), chromium: () => chromium.launch(), firefox: () => firefox.launch(), webkit: () => webkit.launch() }[browserName];
const browser = await launcher();
let failed = false;
const results = [];
for (let i = 0; i < runs; i++) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const problems = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon/i.test(m.text() + (m.location().url ?? ''))) problems.push(`console.error: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('requestfailed', (r) => { if (!/favicon/i.test(r.url())) problems.push(`requestfailed: ${r.url()}`); });
  page.on('response', (r) => { if (r.status() >= 400 && !/favicon/i.test(r.url())) problems.push(`HTTP ${r.status()}: ${r.url()}`); });
  if (noDs) await page.addInitScript(() => { delete window.DecompressionStream; });
  await page.addInitScript(() => {
    new MutationObserver((_, obs) => {
      if (!document.getElementById('loading') && document.getElementById('items')) { window.__ttiMs = performance.now(); obs.disconnect(); }
    }).observe(document, { childList: true, subtree: true });
  });
  let cdp = null;
  const files = [];
  if (browserName === 'chrome' || browserName === 'chromium') {
    cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    if (mbps > 0) await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 20, downloadThroughput: (mbps * 1e6) / 8, uploadThroughput: (mbps * 1e6) / 8 });
    const urls = new Map();
    cdp.on('Network.responseReceived', (e) => urls.set(e.requestId, e.response.url));
    cdp.on('Network.loadingFinished', (e) => files.push({ url: urls.get(e.requestId) ?? '?', bytes: e.encodedDataLength }));
  }
  await page.goto(`${origin}${base}${query}`);
  await page.waitForFunction(() => window.__ttiMs !== undefined, null, { timeout: 180_000 });
  const tti = await page.evaluate(() => window.__ttiMs);
  const t0 = await page.evaluate(() => window.btr?.round.tick ?? NaN);
  await page.waitForTimeout(1500);
  const t1 = await page.evaluate(() => window.btr?.round.tick ?? NaN);
  const items = await page.locator('#items button').count();
  if (query.includes('hook') && !(t1 > t0)) problems.push(`round timer did not advance (${t0} -> ${t1})`);
  if (items < 1) problems.push('item bar empty');
  if (walkSeeds > 0) {
    const hashes = [];
    for (let seed = 0; seed < walkSeeds; seed++) hashes.push((await page.evaluate((sd) => window.btr.headlessWalk(sd, 10), seed)).hash);
    console.log(`walk hashes (10 s, seeds 0..${walkSeeds - 1}): ${hashes.join(' ')}`);
  }
  const total = files.reduce((s, f) => s + f.bytes, 0);
  results.push({ tti, total, files, problems, t0, t1, items });
  if (problems.length) failed = true;
  await ctx.close();
}
await browser.close();
server.close();

const mb = (n) => (n / 1e6).toFixed(2);
console.log(`browser=${browserName} dist=${dist} query=${JSON.stringify(query)} gzipHost=${gzipHost} mbps=${mbps || 'unthrottled'}`);
results.forEach((r, i) => console.log(`run ${i + 1}: tti=${r.tti.toFixed(0)} ms, timer ${r.t0} -> ${r.t1}, items=${r.items}, transferred=${r.files.length ? mb(r.total) + ' MB in ' + r.files.length + ' responses' : 'n/a'}, problems=${r.problems.length ? r.problems.join(' | ') : 'none'}`));
const med = [...results.map((r) => r.tti)].sort((a, b) => a - b)[Math.floor(results.length / 2)];
console.log(`median tti: ${med.toFixed(0)} ms`);
if (results[0].files.length) {
  for (const f of [...results[0].files].sort((a, b) => b.bytes - a.bytes)) console.log(`  ${mb(f.bytes).padStart(7)} MB  ${f.url.replace(origin, '')}`);
}
process.exit(failed ? 1 : 0);
