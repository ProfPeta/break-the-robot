/**
 * Contact sheets of trailer candidates (trailer/work/cand/<item>.json) to choose shots by eye.
 *   node scripts/trailer-sheet.mjs <item> <from> <count> [offsets e.g. -1.2,-0.6,-0.2,0.2,0.6,1.2] [out.png]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openTrailerPage } from './trailer-browser.mjs';

const [item, from = '0', count = '4', offs = '-1.4,-0.8,-0.4,0,0.4,0.9', outArg] = process.argv.slice(2);
const root = resolve(import.meta.dirname, '..');
const cands = JSON.parse(readFileSync(resolve(root, `trailer/work/cand/${item}.json`), 'utf8'));
const list = cands.slice(Number(from), Number(from) + Number(count));
const t = await openTrailerPage();
const rounds = list.map((c, i) => {
  const m = c.m;
  const anchor = c.record.fallTick !== null ? c.record.fallTick / 50 : undefined;
  return { id: `${item}-${Number(from) + i}`, label: `${item} #${Number(from) + i} s${c.record.seed} r${c.rating.toFixed(1)} ${c.record.score.toFixed(0)}Ns`, record: c.record, anchor };
});
const b64 = await t.page.evaluate((a) => window.trailer.sheet(a), { rounds, offsets: offs.split(',').map(Number), cell: { w: 400, h: 225 } });
mkdirSync(resolve(root, 'trailer/work/sheets'), { recursive: true });
const out = outArg ?? resolve(root, `trailer/work/sheets/${item}-${from}.png`);
writeFileSync(out, Buffer.from(b64, 'base64'));
console.log('wrote', out, t.logs.slice(0, 5));
await t.close();
