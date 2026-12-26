/**
 * Makes every picture that leaves the game, from recorded rounds (tests/fixtures/replay_rounds.json) replayed through the game's
 * own simulation and renderer, one frame at a time:
 *   docs/media/social-preview.png (1200x630), docs/media/demo.gif, public/favicon-32.png, public/apple-touch-icon.png
 *   and a sample of the saved video in the directory MEDIA_OUT, if it is set.
 *   docs/media/start.jpg, play.jpg and result.jpg are screenshots of the real page at phone size.
 *
 *   npm run dev                                  (in another terminal)
 *   node scripts/make-media.mjs [icons|social|gif|shots|video]...    (default: everything but the video)
 * Needs ffmpeg on the PATH (.tools/bin) and a Chromium: CHROME=/path/to/chrome, else the installed Google Chrome.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = process.env.URL ?? 'http://127.0.0.1:5173/';
const want = process.argv.slice(2);
const wants = (w) => (want.length ? want.includes(w) : w !== 'video');
const media = (f) => join(root, 'docs/media', f);
const rounds = JSON.parse(readFileSync(join(root, 'tests/fixtures/replay_rounds.json'), 'utf8')).rounds.map((r) => r.record);
/** Rounds that look good: a plain push, a slip, a gust of wind. */
const PUSH = rounds[7], SLIP = rounds[37], WIND = rounds[41];

const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });

/** A blank page of the dev server with `film(record, W, H, moments)`: draws the round at the given ticks and calls `saveFrame`. */
async function studio(save) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error(e.message));
  await page.exposeFunction('saveFrame', (i, data) => save(i, Buffer.from(data, 'base64')));
  await page.route('**/__media.html', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><body>' }));
  await page.goto(`${base}__media.html`);
  await page.evaluate(async () => {
    const imp = new Function('p', 'return import(p)');
    const [{ loadSim }, { Viewer }, { replay }, { ForceTracker }, { createContactState, extractContactEvents }, { texturesReady }, { loadRobotVisual }, frame, { buildTimeline }, { config }] = await Promise.all(
      ['/src/loadSim.ts', '/src/render/viewer.ts', '/src/game/record.ts', '/src/render/force.ts', '/src/audio/contacts.ts', '/src/render/surfaces.ts', '/src/render/robotVisual.ts', '/src/share/frame.ts', '/src/share/timeline.ts', '/src/config.ts'].map((m) => imp(m)),
    );
    for (const w of [400, 500]) {
      const f = new FontFace('Hanken Grotesk', `url(/fonts/hanken-grotesk-latin-${w}.woff2)`, { weight: String(w) });
      document.fonts.add(await f.load());
    }
    const sim = await loadSim();
    await loadRobotVisual();
    window.film = async (record, W, H, plan) => {
      const poses = [], forces = [];
      const tracker = new ForceTracker(sim), contacts = createContactState();
      const rep = await replay(sim, record, { onTick: (r) => { forces[r.tick] = tracker.step(r, extractContactEvents(sim, contacts)); poses[r.tick] = sim.bodyPoses(new Float64Array(7 * sim.bodyCount)); } });
      if (!rep.matches) throw new Error('the replay differs from the recorded round');
      const host = document.body.appendChild(document.createElement('div'));
      host.style.cssText = `width:${W}px;height:${H}px`;
      const v = new Viewer(host, sim, { fixedSize: { width: W, height: H }, cameraScale: plan.scale ?? 1, followY: true });
      v.setLookAhead(false);
      if (plan.insets) v.setInsets(plan.insets);
      await texturesReady();
      while (v.capsules.length) await new Promise((r) => setTimeout(r, 100)); // the real meshes
      v.draw(0);
      await new Promise((r) => setTimeout(r, 1500));
      const out = Object.assign(document.createElement('canvas'), { width: W, height: H });
      const g = out.getContext('2d', { alpha: false });
      const tl = plan.video ? buildTimeline({ fallTick: rep.round.fallTick, inputTicks: record.inputs.map((i) => i.tick), endTick: rep.round.tick }, { holdSec: 5 }) : null;
      const ticks = tl ? Array.from({ length: Math.ceil(tl.totalSec * plan.fps) }, (_, i) => tl.tickAt(Math.min(tl.playSec, i / plan.fps))) : plan.ticks;
      const ease = (t) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;
      let first = true;
      for (const [n, x] of ticks.entries()) {
        const i = Math.min(poses.length - 2, Math.max(1, Math.floor(x)));
        v.setPoseFrame(poses[i], poses[i + 1]);
        v.setForce(forces[i + 1]);
        if (first) { v.snapCamera(); for (let k = 0; k < 40; k++) v.draw(0); first = false; } // settle the framing
        v.draw(x - i);
        const l = forces[i + 1].lights.at(-1);
        const lit = l && !l.ground && l.p > 0.02;
        const p = lit ? v.lightPosition(l) : null;
        const at = p ? v.worldScreen(p.x, p.y, p.z) : null;
        const tag = at ? { text: `${l.impulse.toFixed(1)} N·s`, x: at.x + (plan.tag ?? W * 0.17), y: at.y } : null;
        if (tl) {
          const held = n / plan.fps - tl.playSec;
          frame.drawFrame(g, W, H, v.renderer.domElement, { caption: plan.caption, clockSec: n / plan.fps, score: held >= 0 ? ease(held / 0.4) : 0, card: held >= 0 ? ease((held - tl.holdSec / 2) / 0.5) : 0, force: held >= 0 ? null : tag });
        } else {
          g.drawImage(v.renderer.domElement, 0, 0, W, H);
          g.fillStyle = config.colors.white;
          g.font = `500 ${plan.font ?? 22}px ${frame.FONT}`;
          if (tag) g.fillText(tag.text, tag.x, tag.y);
          g.font = `400 ${Math.round((plan.font ?? 22) * 0.8)}px ${frame.FONT}`;
          g.textAlign = 'right';
          g.fillText('Simulation', W - (plan.font ?? 22), H - (plan.font ?? 22));
          g.textAlign = 'left';
          if (plan.title) {
            g.font = `500 ${plan.title}px ${frame.FONT}`;
            g.letterSpacing = `${-0.035 * plan.title}px`;
            config.title.split(/ (?=\S+$)/).forEach((line, k) => g.fillText(line, 60, 60 + plan.title * (0.78 + k * 1.03)));
            g.letterSpacing = '0px';
          }
        }
        await window.saveFrame(n, out.toDataURL('image/png').split(',')[1]);
      }
      v.dispose();
      host.remove();
      return { fall: rep.round.fallTick, score: record.score };
    };
  });
  return page;
}
const span = (from, to, step) => Array.from({ length: Math.floor((to - from) / step) }, (_, i) => from + i * step);

if (wants('icons')) {
  const page = await browser.newPage();
  const svg = readFileSync(join(root, 'public/favicon.svg'), 'utf8');
  for (const [file, size] of [['favicon-32.png', 32], ['apple-touch-icon.png', 180]]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
    await page.screenshot({ path: join(root, 'public', file) });
  }
  await page.close();
}

if (wants('social')) {
  const r = rounds[Number(process.env.ROUND ?? 49)];
  const at = r.inputs[0].tick + Number(process.env.AT ?? 9);
  const page = await studio((_, png) => writeFileSync(process.env.SOCIAL ?? media('social-preview.png'), png));
  await page.evaluate(([rec, tick]) => window.film(rec, 1200, 630, { ticks: [tick], scale: 0.62, insets: { left: 460 }, title: 128, tag: 105, font: 34 }), [r, at]);
  await page.close();
}

if (wants('gif')) {
  const dir = mkdtempSync(join(tmpdir(), 'btr-gif-'));
  let n = 0;
  const page = await studio((_, png) => writeFileSync(join(dir, `${String(n++).padStart(4, '0')}.png`), png));
  for (const r of [PUSH, SLIP, WIND]) {
    // real time up to the fall, then slower
    const ticks = [...span(Math.max(2, r.fallTick - 60), r.fallTick - 30, 50 / 12), ...span(r.fallTick - 30, r.fallTick + 24, 50 / 24)];
    await page.evaluate(([rec, t]) => window.film(rec, 400, 250, { ticks: t, scale: 0.75, tag: 42, font: 14 }), [r, ticks]);
  }
  await page.close();
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', '12', '-i', join(dir, '%04d.png'), '-vf', `hqdn3d=3:3:6:6,split[a][b];[a]palettegen=max_colors=80:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`, '-loop', '0', media('demo.gif')]);
  rmSync(dir, { recursive: true });
}

if (wants('video') && process.env.MEDIA_OUT) {
  const out = resolve(process.env.MEDIA_OUT);
  const dir = mkdtempSync(join(tmpdir(), 'btr-vid-'));
  mkdirSync(out, { recursive: true });
  const r = PUSH;
  const page = await studio((i, png) => writeFileSync(join(dir, `${String(i).padStart(4, '0')}.png`), png));
  await page.evaluate((rec) => window.film(rec, 540, 960, { video: true, fps: 15, scale: 0.72, insets: { top: 77, bottom: 260 }, caption: { name: 'sample', score: rec.score, line: 'It took one push.' } }), r);
  await page.close();
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', '15', '-i', join(dir, '%04d.png'), '-pix_fmt', 'yuv420p', '-crf', '20', join(out, 'fall.mp4')]);
  rmSync(dir, { recursive: true });
}

if (wants('shots')) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.goto(`${base}?hook=1&quality=0&seed=3&speed=0.1`);
  await page.waitForFunction(() => window.btr?.ready, null, { timeout: 60_000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: media('start.jpg'), quality: 82 });
  await page.click('#begin');
  await page.keyboard.press('1');
  for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => { const r = window.btr.round; return r.inputs.length > 0 && r.tick >= r.inputs[0].tick + 5; });
  await page.screenshot({ path: media('play.jpg'), quality: 82 });
  await page.waitForSelector('#result:not([hidden])', { timeout: 60_000 });
  await page.waitForTimeout(6000);
  await page.screenshot({ path: media('result.jpg'), quality: 82 });
  await ctx.close();
}
await browser.close();
