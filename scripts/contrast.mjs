// WCAG 2.1 contrast audit of every piece of text in the running game, in real Chrome, in each state and hover state.
// It reads computed colours (so it tests what style.css really produces), composites translucent backgrounds, and
// applies 4.5:1 (3:1 for large text: 24 px, or 18.66 px bold). Disabled controls are exempt by the standard.
// usage: node scripts/contrast.mjs [base-url]
import { chromium } from 'playwright';

const BASE = process.argv[2] ?? 'http://127.0.0.1:5173';
const browser = await chromium.launch({ channel: 'chrome' });

const pageFn = () => {
  const parse = (s) => {
    const m = s.match(/rgba?\(([^)]+)\)/);
    if (!m) return { r: 255, g: 255, b: 255, a: 1 };
    const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return { r, g, b, a };
  };
  const over = (top, bot) => {
    const a = top.a + bot.a * (1 - top.a);
    const mix = (t, b) => (t * top.a + b * bot.a * (1 - top.a)) / (a || 1);
    return { r: mix(top.r, bot.r), g: mix(top.g, bot.g), b: mix(top.b, bot.b), a };
  };
  const lum = ({ r, g, b }) => {
    const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const out = [];
  for (const el of document.querySelectorAll('body *')) {
    if (!el.checkVisibility?.({ checkOpacity: false, checkVisibilityCSS: true })) continue;
    const text = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).map((n) => n.textContent.trim()).join(' ');
    const isInput = el.tagName === 'INPUT' && el.value;
    const drawn = el.dataset?.l; // text drawn by ::before (the segmented music switch)
    if (!text && !isInput && !drawn) continue;
    if (el.closest('.sr-only, [hidden], #loading')) continue;
    if (el.closest('button:disabled')) continue; // exempt
    const cs = getComputedStyle(el);
    let fg = parse(cs.color);
    // effective opacity of the element and its ancestors
    let op = 1;
    for (let n = el; n; n = n.parentElement) op *= Number(getComputedStyle(n).opacity);
    // background: composite from the element upwards until opaque; fall back to the page (white) and the floor (#f2f2f2)
    const layers = [];
    for (let n = el; n; n = n.parentElement) {
      const bg = parse(getComputedStyle(n).backgroundColor);
      if (bg.a > 0) layers.push(bg);
      if (bg.a === 1) break;
    }
    const compose = (base) => layers.reduceRight((acc, l) => over(l, acc), base);
    const results = [];
    for (const base of [{ r: 255, g: 255, b: 255, a: 1 }, { r: 235, g: 235, b: 235, a: 1 }]) {
      const bg = compose(base);
      const f = over({ ...fg, a: fg.a * op }, bg);
      results.push(ratio(f, bg));
    }
    const px = parseFloat(cs.fontSize);
    const bold = Number(cs.fontWeight) >= 700;
    const large = px >= 24 || (px >= 18.66 && bold);
    out.push({ sel: (el.id ? '#' + el.id : el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : '')), text: (text || drawn || el.value).slice(0, 28), ratio: Math.min(...results), need: large ? 3 : 4.5, px });
  }
  return out;
};

const rows = new Map();
const note = (state, list) => {
  for (const r of list) {
    const key = `${r.sel}|${r.text}`;
    const prev = rows.get(key);
    if (!prev || r.ratio < prev.ratio) rows.set(key, { ...r, state });
  }
};

for (const [name, vp] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
  const ctx = await browser.newContext({ viewport: vp });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/?hook=1&seed=3&speed=0.3#c=AQUwLjEuMAMBAEgA2c1dj-obAAYSjg`);
  await page.waitForFunction(() => window.btr?.ready, null, { timeout: 120000 });
  await page.waitForTimeout(800);
  note(`${name} start`, await page.evaluate(pageFn));
  await page.keyboard.press('ArrowLeft');
  note(`${name} keyboard hint`, await page.evaluate(pageFn));
  // hover and focus on every button
  for (const b of await page.locator('button:visible:not(:disabled)').all()) {
    await b.hover();
    await page.waitForTimeout(220); // past the 120 ms colour transition
    note(`${name} hover`, await page.evaluate(pageFn));
    await b.focus();
    note(`${name} focus`, await page.evaluate(pageFn));
  }
  const t = await page.evaluate(() => window.btr.bodyScreen('robot/torso_link'));
  await page.mouse.move(t.x, t.y);
  await page.mouse.down();
  await page.mouse.move(t.x - 150, t.y, { steps: 4 });
  await page.mouse.up();
  await page.waitForSelector('#result:not([hidden])', { timeout: 60000 });
  await page.waitForTimeout(350); // let the 200 ms entrance finish: the check multiplies ancestor opacity
  await page.evaluate(() => {
    document.querySelector('#share-status').textContent = 'Copy the link below.';
    const box = document.querySelector('#share-link');
    box.hidden = false;
    box.value = location.href;
  });
  note(`${name} result`, await page.evaluate(pageFn));
  for (const b of await page.locator('#result button:not(:disabled)').all()) {
    await b.hover();
    await page.waitForTimeout(220); // past the 120 ms colour transition
    note(`${name} result hover`, await page.evaluate(pageFn));
  }
  // the second round's best-score line and the video progress status
  await page.evaluate(() => {
    document.querySelector('#share-status').textContent = 'Rendering video. 40%';
    const bar = document.querySelector('#share-progress');
    bar.hidden = false;
  });
  note(`${name} result progress`, await page.evaluate(pageFn));
  // About panel
  await page.locator('#about').click();
  await page.waitForTimeout(350);
  note(`${name} about`, await page.evaluate(pageFn));
  await page.locator('#about-close').hover();
  await page.waitForTimeout(220);
  note(`${name} about close hover`, await page.evaluate(pageFn));
  await page.keyboard.press('Escape');
  // an unusable challenge link: the quiet notice
  await page.goto(`${BASE}/?hook=1&seed=3&speed=0.3#c=notavalidlink`);
  await page.reload();
  await page.waitForFunction(() => window.btr?.ready, null, { timeout: 120000 });
  await page.waitForTimeout(500);
  note(`${name} invalid link notice`, await page.evaluate(pageFn));
  await ctx.close();
}
await browser.close();

const list = [...rows.values()].sort((a, b) => a.ratio - b.ratio);
let fails = 0;
for (const r of list) {
  const ok = r.ratio >= r.need;
  if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${r.ratio.toFixed(2).padStart(5)}:1 (need ${r.need})  ${r.px}px  ${r.sel.padEnd(16)} "${r.text}"  [${r.state}]`);
}
console.log(`\n${list.length} text elements, ${fails} below the WCAG AA ratio`);
process.exit(fails ? 1 : 0);
