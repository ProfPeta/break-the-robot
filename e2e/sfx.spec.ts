/**
 * Offline check of the synthesized sound effects (src/audio/sfx.ts): every effect is rendered with an
 * OfflineAudioContext in Chromium at three force levels and checked for silence, NaN, clipping, the
 * loudness order, and a click at the start. The numbers are printed as a table.
 * Run: npx playwright test e2e/sfx.spec.ts --project=chromium
 */
import { expect, test } from '@playwright/test';

interface Row {
  name: string;
  level: string;
  rms: number;
  peak: number;
  nan: boolean;
  /** Largest |sample| in the first 4 samples after the scheduled start. */
  startAbs: number;
  /** Largest first difference in the whole render. */
  maxDiff: number;
  /** Length of the audible part, in seconds (|x| > 1e-3). */
  audible: number;
}

test.skip(({ browserName }) => browserName !== 'chromium', 'Web Audio offline rendering is checked in Chromium only');

const PAGE = '/__sfx-test.html';

async function open(page: import('@playwright/test').Page): Promise<void> {
  await page.route(`**${PAGE}`, (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto(PAGE);
}

test('every effect renders at three levels: not silent, no NaN, no clipping, louder when harder, no click', async ({ page }) => {
  await open(page);
  const rows = await page.evaluate(async (): Promise<Row[]> => {
    const mod = await import(/* @vite-ignore */ '/src/audio/sfx.ts');
    const SR = 44100;
    const START = 0.05;
    const levels = [
      { id: 'low', force: 30, speed: 0.15, wind: 30, slide: 0.2 },
      { id: 'mid', force: 300, speed: 1.5, wind: 90, slide: 0.55 },
      { id: 'high', force: 3000, speed: 6, wind: 180, slide: 1 },
    ];
    type Setup = (sfx: any, l: (typeof levels)[number]) => void;
    const ev = (pair: string, item?: string) => (sfx: any, l: (typeof levels)[number]) =>
      sfx.play({ pair, item, side: 'left', normalForce: l.force, relativeSpeed: l.speed, impulse: l.force * 0.02, pos: [0, 0, 0], tick: 1 }, START);
    const effects: { name: string; seconds: number; settle: number; setup: Setup }[] = [
      { name: 'foot-floor (stress levels)', seconds: 1, settle: 0, setup: ev('foot-floor') },
      { name: 'robot-floor (body thump + clatter)', seconds: 1.4, settle: 0, setup: ev('robot-floor') },
      { name: 'robot-robot (metal clink)', seconds: 1, settle: 0, setup: ev('robot-robot') },
      { name: 'robot-item:ball (dense thud)', seconds: 1.2, settle: 0, setup: ev('robot-item:ball', 'ball') },
      { name: 'item-floor:ball (thud)', seconds: 1.2, settle: 0, setup: ev('item-floor:ball', 'ball') },
      { name: 'robot-item:pan (clank)', seconds: 1.8, settle: 0, setup: ev('robot-item:pan', 'pan') },
      { name: 'item-floor:pan (clang)', seconds: 1.8, settle: 0, setup: ev('item-floor:pan', 'pan') },
      { name: 'robot-item:cake (steel block)', seconds: 1.2, settle: 0, setup: ev('robot-item:cake', 'cake') },
      { name: 'item-floor:cake (steel block)', seconds: 1.2, settle: 0, setup: ev('item-floor:cake', 'cake') },
      { name: 'robot-item:fish (steel ring)', seconds: 1.2, settle: 0, setup: ev('robot-item:fish', 'fish') },
      { name: 'item-floor:fish (steel ring)', seconds: 1.2, settle: 0, setup: ev('item-floor:fish', 'fish') },
      { name: 'robot-item:vacuum (steel lid)', seconds: 1.2, settle: 0, setup: ev('robot-item:vacuum', 'vacuum') },
      { name: 'robot-item:banana (thin steel)', seconds: 1.2, settle: 0, setup: ev('robot-item:banana', 'banana') },
      { name: 'robot-item:ice (tick)', seconds: 1, settle: 0, setup: ev('robot-item:ice', 'ice') },
      { name: 'wind gust (1 s)', seconds: 2.2, settle: 0, setup: (s, l) => s.wind(l.wind, 1, START) },
      { name: 'slide drag (loop)', seconds: 2, settle: 1, setup: (s, l) => s.setSlide(l.slide, 'drag') },
      { name: 'slide scrape (loop)', seconds: 2, settle: 1, setup: (s, l) => s.setSlide(l.slide, 'scrape') },
      { name: 'slide ice (loop)', seconds: 2, settle: 1, setup: (s, l) => s.setSlide(l.slide, 'ice') },
      { name: 'slide banana scrape (loop)', seconds: 2, settle: 1, setup: (s, l) => s.setSlide(l.slide, 'banana') },
      { name: 'vacuum motor hum (loop)', seconds: 2, settle: 1, setup: (s, l) => s.setSlide(l.slide, 'vacuum') },
      { name: 'robot motors (loop)', seconds: 2, settle: 1, setup: (s, l) => s.setMotors(l.slide) },
    ];
    // Realistic gait footsteps as measured in the sim (130 / 250 / 380 N at 0.3 / 0.5 / 0.6 m/s).
    const gait = [
      { id: 'low', force: 130, speed: 0.3 },
      { id: 'mid', force: 250, speed: 0.5 },
      { id: 'high', force: 380, speed: 0.6 },
    ];
    const out: Row[] = [];
    const measure = async (name: string, id: string, seconds: number, settle: number, setup: (sfx: any) => void): Promise<void> => {
      const ctx = new OfflineAudioContext(2, Math.ceil(SR * seconds), SR);
      const sfx = mod.createSfx({ ctx, out: ctx.destination, seed: 7 });
      setup(sfx);
      const buf = await ctx.startRendering();
      const a = buf.getChannelData(0);
      const b = buf.getChannelData(1);
      const from = Math.floor(SR * (settle > 0 ? settle : 0));
      let sum = 0, peak = 0, nan = false, maxDiff = 0, last = 0, lastIdx = 0;
      for (let i = 0; i < a.length; i++) {
        const x = a[i]!, y = b[i]!;
        if (!Number.isFinite(x) || !Number.isFinite(y)) nan = true;
        if (i >= from) sum += (x * x + y * y) / 2;
        peak = Math.max(peak, Math.abs(x), Math.abs(y));
        if (i > 0) maxDiff = Math.max(maxDiff, Math.abs(x - a[i - 1]!));
        if (Math.abs(x) > 1e-3) lastIdx = i;
        last = x;
      }
      void last;
      const s0 = settle > 0 ? 0 : Math.floor(START * SR);
      let startAbs = 0;
      for (let i = s0; i < s0 + 4; i++) startAbs = Math.max(startAbs, Math.abs(a[i]!), Math.abs(b[i]!));
      out.push({ name, level: id, rms: Math.sqrt(sum / (a.length - from)), peak, nan, startAbs, maxDiff, audible: lastIdx / SR - (settle > 0 ? 0 : START) });
    };
    for (const e of effects) for (const l of levels) await measure(e.name, l.id, e.seconds, e.settle, (s) => e.setup(s, l));
    for (const l of gait) {
      await measure('foot-floor (real gait forces)', l.id, 1, 0, (s) =>
        s.play({ pair: 'foot-floor', side: 'right', normalForce: l.force, relativeSpeed: l.speed, impulse: 0, pos: [0, 0, 0], tick: 1 }, START));
    }
    return out;
  });

  const names = [...new Set(rows.map((r) => r.name))];
  const lines = ['effect | level | RMS | peak | tail s | start | maxDiff'];
  for (const n of names) {
    for (const r of rows.filter((x) => x.name === n)) {
      lines.push(`${n} | ${r.level} | ${r.rms.toFixed(4)} | ${r.peak.toFixed(3)} | ${r.audible.toFixed(2)} | ${r.startAbs.toExponential(1)} | ${r.maxDiff.toFixed(3)}`);
    }
  }
  console.log('\n' + lines.join('\n'));

  for (const n of names) {
    const [low, mid, high] = ['low', 'mid', 'high'].map((id) => rows.find((r) => r.name === n && r.level === id)!);
    for (const r of [low!, mid!, high!]) {
      expect(r.nan, `${n}/${r.level} has NaN or Infinity`).toBe(false);
      expect(r.rms, `${n}/${r.level} is silent`).toBeGreaterThan(1e-4);
      expect(r.peak, `${n}/${r.level} clips`).toBeLessThanOrEqual(1.0);
      expect(r.startAbs, `${n}/${r.level} starts with a jump`).toBeLessThan(0.01);
      expect(r.maxDiff, `${n}/${r.level} has a hard step`).toBeLessThan(0.5);
    }
    expect(mid!.rms, `${n}: mid is louder than low`).toBeGreaterThan(low!.rms);
    expect(high!.rms, `${n}: high is louder than mid`).toBeGreaterThan(mid!.rms);
  }
});

test('a pile-up of 200 events stays within the voice limit, finite and below full scale', async ({ page }) => {
  await open(page);
  const r = await page.evaluate(async () => {
    const mod = await import(/* @vite-ignore */ '/src/audio/sfx.ts');
    const SR = 44100;
    const ctx = new OfflineAudioContext(2, SR * 3, SR);
    const sfx = mod.createSfx({ ctx, out: ctx.destination, seed: 3, maxVoices: 12 });
    const pairs = ['robot-floor', 'robot-item:pan', 'item-floor:ball', 'robot-item:fish', 'robot-item:cake', 'foot-floor', 'robot-robot'];
    const events = Array.from({ length: 200 }, (_, i) => ({
      pair: pairs[i % pairs.length], item: pairs[i % pairs.length]!.split(':')[1], normalForce: 200 + (i * 37) % 3000, relativeSpeed: 1 + (i % 6),
      impulse: 0, pos: [0, 0, 0], tick: i,
    }));
    sfx.onEvents(events, 0.1);
    sfx.setSlide(1, 'drag');
    sfx.setSlide(1, 'vacuum');
    const active = sfx.activeVoices;
    const buf = await ctx.startRendering();
    let peak = 0, nan = false, sum = 0;
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < d.length; i++) {
        if (!Number.isFinite(d[i]!)) nan = true;
        peak = Math.max(peak, Math.abs(d[i]!));
        sum += d[i]! * d[i]!;
      }
    }
    return { active, peak, nan, rms: Math.sqrt(sum / (2 * SR * 3)) };
  });
  console.log(`pile-up: active voices ${r.active}, peak ${r.peak.toFixed(3)}, rms ${r.rms.toFixed(4)}`);
  expect(r.active).toBeLessThanOrEqual(12);
  expect(r.nan).toBe(false);
  expect(r.peak).toBeLessThanOrEqual(1.0);
  expect(r.rms).toBeGreaterThan(0.001);
});
