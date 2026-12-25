/**
 * Look at single frames of a trailer film (to check shots, cameras, text and safe areas by eye).
 *   node scripts/trailer-preview.mjs <film> <WxH> <frames: 120,300 | 0-1440/30> <outDir> [plain]
 * Writes <outDir>/<film>-<frame>.png and prints the text boxes found per frame.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openTrailerPage } from './trailer-browser.mjs';

const [film, size, spec, outDir = 'trailer/work/preview', plain] = process.argv.slice(2);
const [W, H] = size.split('x').map(Number);
const frames = [];
for (const part of spec.split(',')) {
  const m = part.match(/^(\d+)-(\d+)\/(\d+)$/);
  if (m) for (let f = Number(m[1]); f <= Number(m[2]); f += Number(m[3])) frames.push(f);
  else frames.push(Number(part));
}
mkdirSync(outDir, { recursive: true });
const t = await openTrailerPage({ width: 800, height: 600 });
await t.page.evaluate((f) => window.trailer.prepareFilm(f), film);
for (const f of frames) {
  const r = await t.page.evaluate((a) => window.trailer.renderFrame(a), { film, W, H, frame: f, plain: Boolean(plain) });
  writeFileSync(resolve(outDir, `${film}-${size}-${String(f).padStart(5, '0')}.png`), Buffer.from(r.png, 'base64'));
  console.log(f, r.segment, r.simTime?.toFixed(2), r.boxes.map((b) => `${b.what}@${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.w)}x${Math.round(b.h)}`).join(' | '));
}
console.log(t.logs.slice(0, 8));
await t.close();
