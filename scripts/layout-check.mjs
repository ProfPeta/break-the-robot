// Layout audit in real Chrome: for each viewport and game state, list overlaps between the HUD, sound buttons,
// challenge banner, item dock and result panel, text clipping, small touch targets, and where the robot and the
// floor ahead sit in the free part of the screen. Saves a screenshot per state.
// usage: node scripts/layout-check.mjs [out-dir] [viewport filter, e.g. 390x844]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const out = process.argv[2] ?? '/private/tmp/claude-501/s/325640124344/scratchpad/layout';
const only = process.argv[3];
mkdirSync(out, { recursive: true });
const BASE = process.env.BTR_URL ?? 'http://127.0.0.1:5173';
const HASH = process.env.BTR_CHALLENGE ?? '#c=AQUwLjEuMAMBAEgA2c1dj-obAAYSjg';
const SIZES = [[390, 844], [360, 640], [844, 390], [1024, 768], [1440, 900]];
const LONG = [
  'Trial 37. Subject encountered a frying pan.',
  'Pan contacted the subject. Subject then contacted the floor.',
  'Repeated trials continue. Conclusions remain preliminary.',
  'Hypothesis supported. Subject is on the floor.',
  'Challenge not beaten. 123.4 N·s over.',
];

const rect = (r) => r && { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
const overlap = (a, b) => a && b && a.w > 0 && b.w > 0 && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

async function touchDrag(cdp, pts) {
  const [first, ...rest] = pts;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: first.x, y: first.y, id: 1 }] });
  for (const p of rest) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: p.x, y: p.y, id: 1 }] });
  return {
    end: (p) => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }),
  };
}

const browser = await chromium.launch({ channel: 'chrome' });
const report = [];
for (const [w, h] of SIZES) {
  if (only && only !== `${w}x${h}`) continue;
  const touch = w <= 844 && Math.min(w, h) < 500;
  const dpr = touch ? 3 : 1;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch, deviceScaleFactor: dpr });
  let page;
  let cdp;
  const errors = [];
  const tag = `${w}x${h}`;

  const measure = async (state) => {
    const m = await page.evaluate(() => {
      const q = (s) => {
        const e = document.querySelector(s);
        if (!e || !e.checkVisibility()) return null;
        const r = e.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height, sw: e.scrollWidth, cw: e.clientWidth, sh: e.scrollHeight, ch: e.clientHeight };
      };
      const all = (s) => [...document.querySelectorAll(s)].filter((e) => e.checkVisibility()).map((e) => {
        const r = e.getBoundingClientRect();
        return { id: e.id || e.textContent.trim().slice(0, 12), x: r.x, y: r.y, width: r.width, height: r.height, sw: e.scrollWidth, cw: e.clientWidth };
      });
      const b = window.btr;
      const [px, py] = b.bodyWorld('robot/pelvis');
      const feet = b.worldScreen(px, py, 0);
      const head = b.worldScreen(px, py, 1.32);
      const ahead1 = b.worldScreen(px + 1, py, 0);
      const ahead2 = b.worldScreen(px + 2, py, 0);
      return {
        hud: q('#hud'), challenge: q('#challenge'), sound: all('#sound button, #about'), dock: q('#dock'), hint: q('#hint'), kb: q('#kb'),
        items: q('#items'), itemBtns: all('#items button'), result: q('#result'), resultBtns: all('#result button'), status: q('#share-status'), link: q('#share-link'),
        robot: { feet, head, ahead1, ahead2 }, vw: innerWidth, vh: innerHeight, scrollW: document.documentElement.scrollWidth, scrollH: document.documentElement.scrollHeight,
      };
    });
    const R = {
      hud: rect(m.hud), challenge: rect(m.challenge), dock: rect(m.dock), hint: rect(m.hint), kb: rect(m.kb), items: rect(m.items),
      result: rect(m.result), status: rect(m.status), link: rect(m.link),
    };
    m.sound.forEach((s, i) => (R[`sound${i}`] = rect({ x: s.x, y: s.y, width: s.width, height: s.height })));
    const names = Object.keys(R).filter((k) => R[k]);
    const issues = [];
    const notes = [];
    // hint/kb/items sit inside the dock on purpose
    const nested = new Set(['dock-hint', 'dock-kb', 'dock-items', 'hint-dock', 'kb-dock', 'items-dock', 'result-status', 'result-link', 'status-result', 'link-result']);
    for (let i = 0; i < names.length; i++)
      for (let j = i + 1; j < names.length; j++) {
        if (nested.has(`${names[i]}-${names[j]}`)) continue;
        if (overlap(R[names[i]], R[names[j]])) issues.push(`OVERLAP ${names[i]} x ${names[j]}`);
      }
    for (const k of names) {
      if (m.result && m.result.sh > m.result.ch + 1 && (k === 'status' || k === 'link')) continue;
      const r = R[k];
      if (r.x < -1 || r.y < -1 || r.x + r.w > m.vw + 1 || r.y + r.h > m.vh + 1) issues.push(`OFFSCREEN ${k} ${JSON.stringify(r)}`);
    }
    // the result panel scrolls by design when its content is longer than the screen allows (report it as a note)
    if (m.result && m.result.sh > m.result.ch + 1) notes.push(`result scrolls (${Math.round(m.result.sh)} > ${Math.round(m.result.ch)})`);
    for (const [k, v] of Object.entries({ hud: m.hud, challenge: m.challenge, hint: m.hint, kb: m.kb })) {
      if (v && (v.sw > v.cw + 1 || v.sh > v.ch + 1)) issues.push(`CLIPPED ${k}`);
    }
    for (const b of [...m.sound, ...m.resultBtns]) if (b.width < 44 || b.height < 44) issues.push(`SMALL TARGET ${b.id} ${Math.round(b.width)}x${Math.round(b.height)}`);
    for (const b of m.itemBtns) if (b.width < 44 || b.height < 48) issues.push(`SMALL ITEM ${b.id} ${Math.round(b.width)}x${Math.round(b.height)}`);
    for (const b of [...m.sound, ...m.itemBtns, ...m.resultBtns]) if (b.sw > b.cw + 1) issues.push(`CLIPPED TEXT ${b.id} ${b.sw}>${b.cw}`);
    // free band for the picture: below the HUD/banner (not needed when beside it), above the dock or result
    const top = 0;
    const bottom = Math.min(R.dock ? R.dock.y : m.vh, R.result ? R.result.y : m.vh);
    const rb = m.robot;
    const robotH = rb.feet.y - rb.head.y;
    const info = {
      robotPx: Math.round(robotH), robotFracOfFree: +(robotH / (bottom - top)).toFixed(2), robotFracOfVh: +(robotH / m.vh).toFixed(2),
      feetY: Math.round(rb.feet.y), headY: Math.round(rb.head.y), freeBottom: bottom,
      ahead1Y: Math.round(rb.ahead1.y), ahead1X: Math.round(rb.ahead1.x), ahead2Y: Math.round(rb.ahead2.y), ahead2X: Math.round(rb.ahead2.x),
    };
    if (/start|aim/.test(state) && rb.feet.y > bottom - 4) issues.push('ROBOT FEET UNDER UI');
    // the floor ahead matters while the robot walks (start, aim), not after it has fallen
    if (/start|aim/.test(state) && rb.ahead1.y > bottom - 4) issues.push('FLOOR 1 m AHEAD UNDER UI');
    if (/start|aim/.test(state) && rb.ahead1.x > m.vw - 4) issues.push('FLOOR 1 m AHEAD OFF SCREEN');
    if (m.scrollW > m.vw || m.scrollH > m.vh) issues.push(`PAGE SCROLLS ${m.scrollW}x${m.scrollH}`);
    // is the robot under the HUD / banner?
    const robotBox = { x: rb.feet.x - 60, y: rb.head.y, w: 120, h: robotH };
    for (const k of ['hud', 'challenge', 'sound0', 'sound1', 'sound2']) if (R[k] && overlap(R[k], robotBox)) issues.push(`ROBOT UNDER ${k}`);
    await page.screenshot({ path: `${out}/${tag}-${state}.png` });
    report.push({ viewport: tag, state, issues, info, notes });
    console.log(`${tag} ${state}: ${issues.length ? issues.join(' | ') : 'ok'}${notes.length ? ' [' + notes.join('; ') + ']' : ''}  ${JSON.stringify(info)}`);
  };

  async function run(url, withChallenge) {
    if (page) await page.close();
    page = await ctx.newPage();
    cdp = await ctx.newCDPSession(page);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${BASE}/?hook=1&seed=3&speed=0.5${withChallenge ? HASH : ''}`);
    await page.waitForFunction(() => window.btr?.ready, null, { timeout: 120000 });
    await page.waitForTimeout(1800);
    const pre = withChallenge ? 'ch-' : '';
    await measure(`${pre}1-start`);
    const t = await page.evaluate(() => window.btr.bodyScreen('robot/torso_link'));
    // aim in progress
    const dx = Math.min(160, w * 0.35);
    if (touch) {
      const g = await touchDrag(cdp, [t, { x: t.x + dx / 2, y: t.y }, { x: t.x + dx, y: t.y }]);
      await measure(`${pre}2-aim`);
      await g.end();
    } else {
      await page.mouse.move(t.x, t.y);
      await page.mouse.down();
      await page.mouse.move(t.x + dx, t.y, { steps: 6 });
      await measure(`${pre}2-aim`);
      await page.mouse.up();
    }
    await page.waitForTimeout(700);
    await measure(`${pre}3-fall`);
    // if the first push did not topple it, keep pushing from behind until the round ends
    for (let i = 0; i < 6 && (await page.locator('#result').isHidden()); i++) {
      await page.waitForTimeout(2500);
      if (await page.locator('#result').isVisible()) break;
      if (await page.evaluate(() => window.btr.round.canAct)) {
        const q = await page.evaluate(() => window.btr.bodyScreen('robot/torso_link'));
        await page.keyboard.press('1');
        if (touch) { const g = await touchDrag(cdp, [q, { x: q.x - 200, y: q.y }, { x: q.x - 380, y: q.y }]); await g.end(); }
        else { await page.mouse.move(q.x, q.y); await page.mouse.down(); await page.mouse.move(q.x - 300, q.y, { steps: 4 }); await page.mouse.up(); }
      }
    }
    await page.waitForSelector('#result:not([hidden])', { timeout: 60000 });
    await page.waitForTimeout(350); // the entrance transition (scale 0.95 to 1, 200 ms) must be over before measuring
    await page.waitForTimeout(900);
    await measure(`${pre}4-result`);
    // the long report, the share status and the link field: the worst case for the panel
    await page.evaluate((lines) => {
      document.querySelector('#r-line').replaceChildren(...lines.map((l) => {
        const li = document.createElement('li');
        li.append(Object.assign(document.createElement('span'), { className: 't', textContent: l }));
        return li;
      }));
    }, LONG);
    // the share status and the link field, as when the clipboard is refused (what a phone without share does)
    await page.evaluate(() => {
      document.querySelector('#share-status').textContent = 'Copy the link below.';
      const box = document.querySelector('#share-link');
      box.hidden = false;
      box.value = location.origin + '/#c=AQUwLjEuMAMBAEgA2c1dj-obAAYSjg';
    });
    await page.waitForTimeout(900);
    await measure(`${pre}5-result-long`);
  }
  await run(BASE, false);
  await run(BASE, true);
  if (errors.length) console.log(tag, 'PAGE ERRORS', errors);
  await ctx.close();
}
await browser.close();
const bad = report.filter((r) => r.issues.length);
console.log(`\n${report.length} states, ${bad.length} with issues`);
