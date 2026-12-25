// Measures how faithfully a drag on screen becomes an intervention in the sim, against the live game (?hook).
// For every gesture and 16 screen directions it drags with the real mouse and compares the direction of the arrow
// on screen with the direction the applied world vector has on screen at the point it acts on (what you see vs
// what happens). Also: strength curve, throw aim error (where the item will arrive vs where you pressed).
// usage: node scripts/aim-measure.mjs [--touch] [--json out.json]
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';

const BASE = process.env.BTR_URL ?? 'http://127.0.0.1:5173';
const touchMode = process.argv.includes('--touch');
const jsonOut = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
const G = 9.81;
const SPEED = { ball: 11, cake: 8, fish: 9, pan: 10 };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
let page = await ctx.newPage();
async function open() {
  await page.close().catch(() => {});
  page = await ctx.newPage();
  await page.goto(`${BASE}/?hook=1&seed=7&speed=0.1`, { waitUntil: 'commit', timeout: 120000 });
  await page.waitForFunction(() => window.btr?.ready, null, { timeout: 120000 });
  await page.waitForTimeout(800);
}
await page.close();
await open();

const angDiff = (a, b) => {
  let d = ((a - b + 540) % 360) - 180;
  return d;
};
const inputs = () => page.evaluate(() => JSON.parse(JSON.stringify(window.btr.round.inputs)));
async function fresh() {
  await page.keyboard.press('r');
  await page.waitForTimeout(150);
}
const pick = (n) => page.keyboard.press(String(n));
const ITEMS = { push: 1, wind: 2, banana: 3, ice: 4, vacuum: 5, ball: 6, cake: 7, fish: 8, pan: 9 };

async function drag(from, v, steps = 8) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let k = 1; k <= steps; k++) await page.mouse.move(from.x + (v.x * k) / steps, from.y + (v.y * k) / steps);
  await page.mouse.up();
}
const body = (n) => page.evaluate((n) => ({ s: window.btr.bodyScreen(n), w: window.btr.bodyWorld(n) }), n);
const wscr = (p) => page.evaluate((p) => window.btr.worldScreen(p[0], p[1], p[2]), p);

const rows = [];
const nulls = [];
async function trial(item, label, startOf, phiDeg, L) {
  // the dev server reloads the page when another engineer saves a file: reopen and retry
  for (let attempt = 0; ; attempt++) {
    try {
      return await trialOnce(item, label, startOf, phiDeg, L);
    } catch (e) {
      if (attempt >= 3) throw e;
      await open();
    }
  }
}
async function trialOnce(item, label, startOf, phiDeg, L) {
  await fresh();
  await pick(ITEMS[item]);
  const from = await startOf();
  const phi = (phiDeg * Math.PI) / 180;
  const v = { x: Math.cos(phi) * L, y: Math.sin(phi) * L };
  await drag(from, v);
  const list = await inputs();
  if (list.length !== 1) {
    nulls.push({ item, label, phiDeg, L });
    return null;
  }
  const i = list[0];
  let d, A, target = null;
  if (i.kind === 'push') {
    d = [i.force[0], i.force[1]];
    A = (await body(i.body)).w;
  } else if (i.kind === 'wind') {
    d = i.dir;
    A = (await body('robot/torso_link')).w;
  } else if (i.kind === 'vacuum') {
    d = i.heading;
    A = [i.x, i.y, 0];
  } else {
    d = [i.vel[0], i.vel[1]];
    const T = Math.hypot(i.vel[0], i.vel[1]) ? 2.5 / SPEED[i.item] : 0;
    target = [i.pos[0] + i.vel[0] * T, i.pos[1] + i.vel[1] * T, i.pos[2] + i.vel[2] * T - 0.5 * G * T * T];
    A = target;
  }
  const n = Math.hypot(d[0], d[1]);
  const a = await wscr(A);
  const b = await wscr([A[0] + (0.3 * d[0]) / n, A[1] + (0.3 * d[1]) / n, A[2]]);
  const seen = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  const err = Math.abs(angDiff(seen, phiDeg));
  const row = { item, label, phiDeg, L, err, force: i.kind === 'push' ? Math.hypot(...i.force) : null };
  if (target) {
    const press = from;
    const at = await wscr(target);
    row.missPx = Math.hypot(at.x - press.x, at.y - press.y);
    // distance to the point that was pressed (the robot part under the pointer); only where there is one
    const ref = await pressWorld(label);
    if (ref) row.missM = Math.hypot(target[0] - ref[0], target[1] - ref[1], target[2] - ref[2]);
  }
  rows.push(row);
  console.error(`${item}/${label} ${phiDeg} err=${err.toFixed(1)}${row.missM !== undefined ? ' miss=' + row.missM.toFixed(2) + 'm' : ''}`);
  return row;
}

async function pressWorld(label) {
  if (label === 'torso') return (await body('robot/torso_link')).w;
  if (label === 'pelvis') return (await body('robot/pelvis')).w;
  if (label === 'knee') return (await body('robot/left_knee_link')).w;
  if (label === 'head') { const t = (await body('robot/torso_link')).w; return [t[0], t[1], t[2] + 0.45]; }
  return null;
}
const torsoStart = async () => (await body('robot/torso_link')).s;
const pelvisStart = async () => (await body('robot/pelvis')).s;
const kneeStart = async () => (await body('robot/left_knee_link')).s;
const headStart = async () => {
  const t = (await body('robot/torso_link')).w;
  return wscr([t[0], t[1], t[2] + 0.45]); // roughly the head
};
const offStart = async () => {
  const s = (await body('robot/torso_link')).s;
  return { x: s.x + 70, y: s.y - 20 }; // 70 px off, beside the robot
};
const starts = { torso: torsoStart, pelvis: pelvisStart, knee: kneeStart, head: headStart, off: offStart };

const phis = Array.from({ length: 16 }, (_, k) => k * 22.5);
const L = 110;
for (const item of ['push', 'wind', 'ball', 'pan', 'vacuum']) {
  const which = item === 'wind' ? ['torso'] : item === 'vacuum' ? ['torso'] : Object.keys(starts);
  for (const label of which) for (const phi of label === 'torso' ? phis : phis.filter((_, k) => k % 2 === 0)) await trial(item, label, starts[label], phi, L);
}
// strength curve: push at 0 degrees from the torso
const curve = [];
for (const px of [4, 8, 12, 14, 16, 20, 30, 45, 60, 90, 130, 180, 230, 280, 340, 420]) {
  await fresh();
  await pick(1);
  const from = await torsoStart();
  await drag(from, { x: -px, y: 0 }, 4);
  const list = await inputs();
  curve.push({ px, force: list.length ? Math.hypot(...list[0].force) : 0 });
}
const stats = (xs) => ({ n: xs.length, mean: xs.reduce((a, b) => a + b, 0) / (xs.length || 1), max: Math.max(...xs, 0) });
const summary = {};
for (const item of ['push', 'wind', 'ball', 'pan', 'vacuum']) {
  const r = rows.filter((x) => x.item === item);
  summary[item] = { ...stats(r.map((x) => x.err)), none: nulls.filter((x) => x.item === item).length };
  if (r.some((x) => x.missPx !== undefined)) {
    const mm = r.filter((x) => x.missM !== undefined).map((x) => x.missM);
    summary[item].aimMissMeanM = stats(mm).mean;
    summary[item].aimMissMaxM = stats(mm).max;
    summary[item].aimMissMeanPx = stats(r.map((x) => x.missPx)).mean;
  }
}
const byStart = {};
for (const r of rows.filter((x) => x.item === 'push' || x.item === 'ball')) {
  const k = `${r.item}/${r.label}`;
  (byStart[k] ??= []).push(r.err);
}
for (const k of Object.keys(byStart)) byStart[k] = stats(byStart[k]);
console.log(JSON.stringify({ summary, byStart, nulls: nulls.length, curve }, null, 1));
if (nulls.length) console.log('no intervention for', nulls.slice(0, 12));
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ rows, nulls, curve }, null, 1));
await browser.close();
