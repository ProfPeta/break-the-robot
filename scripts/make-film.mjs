/**
 * The short film, 9:16: six recorded rounds, each won with less force than the one before, so each has less light in it.
 * The pictures are the game's own renderer and the sounds its own synthesizer; the falls are replays of recorded rounds.
 * Every frame depends on its time alone, so frames can be drawn in any order and by several processes.
 *
 *   npm run dev                                                 (in another terminal)
 *   node scripts/make-film.mjs sheet out.jpg                    a contact sheet, small and fast
 *   node scripts/make-film.mjs frames <dir> [--part 1/3]        the frames (sub-frames give motion blur and depth of field)
 *   node scripts/make-film.mjs sound <file.wav>
 *   node scripts/make-film.mjs join <dir> <file.wav> <out.mp4>
 * Options: --n sub-frames (8), --size width (1080), --from / --to seconds. CHROME=/path/to/chrome if Google Chrome is not installed.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [cmd, ...rest] = process.argv.slice(2);
const opt = (n, d) => (rest.includes(`--${n}`) ? rest[rest.indexOf(`--${n}`) + 1] : d);
const args = rest.filter((a, i) => !a.startsWith('--') && !(rest[i - 1] ?? '').startsWith('--'));
const FPS = 30;
const { FILM, ROUNDS } = JSON.parse(readFileSync(join(root, 'scripts/film.json'), 'utf8'));
const TOTAL = FILM.total;

if (cmd === 'join') {
  const [dir, wav, out] = args;
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', String(FPS), '-i', join(dir, '%04d.jpg'), '-i', wav,
    '-vf', 'noise=alls=3:allf=t,format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-c:a', 'aac', '-b:a', '192k',
    '-af', 'acompressor=threshold=-20dB:ratio=3:attack=4:release=140:makeup=2,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000', '-movflags', '+faststart', '-t', String(TOTAL), out], { stdio: 'inherit' });
  process.exit(0);
}

const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' }), args: ['--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
page.on('pageerror', (e) => console.error(e.message));
page.on('console', (m) => /shader error|film:/i.test(m.text()) && console.log(m.text()));
await page.route('**/__film.html', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><body>' }));
await page.goto(`${process.env.URL ?? 'http://127.0.0.1:5173/'}__film.html`);

await page.evaluate(async ([FILM, ROUNDS]) => {
  const imp = new Function('p', 'return import(p)');
  const [{ loadSim }, { replay }, { ForceTracker }, { createContactState, extractContactEvents }, { config }] = await Promise.all(
    ['/src/loadSim.ts', '/src/game/record.ts', '/src/render/force.ts', '/src/audio/contacts.ts', '/src/config.ts'].map((m) => imp(m)));
  const HZ = config.sim.policyHz;
  const sim = await loadSim();
  const F = (window.F = { sim, config, shots: [], imp });
  const pel = 7 * sim.pelvisBody;
  const smooth = (x) => { const t = Math.min(1, Math.max(0, x)); return t * t * t * (t * (6 * t - 15) + 10); };
  F.smooth = smooth;
  for (const s of FILM.shots) {
    const poses = [], forces = [], events = [], slides = [], motors = [];
    const tracker = new ForceTracker(sim), contacts = createContactState();
    const rep = await replay(sim, ROUNDS[s.round], {
      onTick: (r) => {
        const c = extractContactEvents(sim, contacts);
        forces[r.tick] = tracker.step(r, c);
        events[r.tick] = c.events.map((e) => ({ ...e }));
        slides[r.tick] = { ...c.slide };
        let sum = 0;
        for (let i = 0; i < sim.model.nu; i++) sum += Math.abs(sim.data.qvel[6 + i]);
        motors[r.tick] = rep_down(r) ? 0 : Math.min(1, sum / sim.model.nu / 2.5);
        poses[r.tick] = sim.bodyPoses(new Float64Array(7 * sim.bodyCount));
      },
    });
    if (!rep.matches) throw new Error(`${s.round}: the replay differs from the recorded round`);
    poses[0] ??= poses[1];
    // film time -> simulation tick: the speed is eased between the keys, and integrated once
    const N = Math.ceil(s.dur * 240);
    const speed = (t) => {
      const k = s.speed;
      let j = 0;
      while (j < k.length - 1 && t >= k[j + 1][0]) j++;
      if (j === k.length - 1) return k[j][1];
      return k[j][1] + (k[j + 1][1] - k[j][1]) * smooth((t - k[j][0]) / (k[j + 1][0] - k[j][0]));
    };
    const map = [s.tick];
    for (let i = 1; i <= N + 24; i++) map[i] = map[i - 1] + (speed((i - 0.5) / 240) * HZ) / 240;
    const tickAt = (t) => { const x = Math.max(0, t) * 240, i = Math.min(map.length - 2, Math.floor(x)); return Math.min(poses.length - 1.001, map[i] + (map[i + 1] - map[i]) * Math.min(1, x - i)); };
    // where the camera looks: the path of the pelvis, smoothed over time
    const sig = s.sigma ?? 14;
    const focus = (x) => {
      let w = 0, a = 0, b = 0, c = 0;
      for (let d = -3 * sig; d <= 3 * sig; d += 2) {
        const i = Math.min(poses.length - 1, Math.max(1, Math.round(x) + d)), g = Math.exp(-((i - x) ** 2) / (2 * sig * sig)) + 1e-9;
        w += g; a += g * poses[i][pel]; b += g * poses[i][pel + 1]; c += g * poses[i][pel + 2];
      }
      return [a / w, b / w, c / w];
    };
    F.shots.push({ ...s, poses, forces, events, slides, motors, tickAt, focus, input: rep.round.inputs[0].tick, fall: rep.round.fallTick });
    console.log(`film: ${s.round} ${s.at}-${s.at + s.dur} s, ticks ${s.tick}-${tickAt(s.dur).toFixed(0)}, force at ${rep.round.inputs[0].tick}, down at ${rep.round.fallTick}`);
  }
  function rep_down(r) { return r.fallTick !== null; }
}, [FILM, ROUNDS]);

if (cmd === 'sound') {
  const b64 = await page.evaluate(async (FILM) => {
    const [{ createSfx }, { renderOffline }] = await Promise.all(['/src/audio/sfx.ts', '/src/audio/music.ts'].map((m) => F.imp(m)));
    const SR = 48000;
    const ctx = new OfflineAudioContext(2, Math.ceil(FILM.total * SR), SR);
    const out = ctx.createGain();
    out.gain.value = 1;
    out.connect(ctx.destination);
    const sfx = createSfx({ ctx, out });
    const jobs = [];
    const none = { drag: 0, ice: 0, banana: 0, scrape: 0, vacuum: 0 };
    for (const s of F.shots) {
      jobs.push([s.at, () => sfx.setSlides(none)]);
      if (s.air) jobs.push([s.at + s.air[0], () => sfx.wind(s.air[1], s.air[2])]); // a push touches nothing that sounds: hear the air of it
      let last = Math.floor(s.tickAt(0));
      for (let t = 0; t < s.dur; t += 1 / 120) {
        const i = Math.floor(s.tickAt(t));
        for (; last < i; last++) {
          const ev = s.events[last + 1] ?? [];
          if (ev.length) jobs.push([s.at + t, () => sfx.onEvents(ev)]);
          const k = last + 1;
          if (k % 3 === 0) jobs.push([s.at + t, () => { sfx.setSlides(s.slides[k] ?? none); sfx.setMotors((s.motors[k] ?? 0) * 0.9); }]);
        }
      }
    }
    jobs.push([FILM.card, () => { sfx.setSlides(none); sfx.setMotors(0); }]);
    // the clock of an offline context only stops where it is told to
    const at = new Map();
    for (const [t, f] of jobs) { const w = Math.max(1, Math.round(t * 100)); at.set(w, [...(at.get(w) ?? []), f]); }
    for (const [w, fs] of at) if (w / 100 < FILM.total - 0.05) void ctx.suspend(w / 100).then(() => { fs.forEach((f) => f()); void ctx.resume(); });
    const play = async (id, from, to, gain, fadeIn, fadeOut) => {
      const src = ctx.createBufferSource();
      src.buffer = await renderOffline(id, to - from + 1, SR);
      const g = ctx.createGain();
      g.gain.setValueAtTime(fadeIn ? 0 : gain, from);
      if (fadeIn) g.gain.linearRampToValueAtTime(gain, from + fadeIn);
      g.gain.setValueAtTime(gain, to - fadeOut);
      g.gain.linearRampToValueAtTime(0, to);
      src.connect(g).connect(ctx.destination);
      src.start(from);
    };
    await play('lab', 0, FILM.total, 1.2, 0, 1);
    for (const m of FILM.music) await play(m.piece, m.from, m.to, m.gain, 0, m.fade);
    const buf = await ctx.startRendering();
    const L = buf.getChannelData(0), R = buf.getChannelData(1), i16 = new Int16Array(L.length * 2);
    let peak = 0;
    for (let i = 0; i < L.length; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
    const k = 0.9 / Math.max(peak, 1e-6);
    for (let i = 0; i < L.length; i++) { i16[2 * i] = L[i] * k * 32767; i16[2 * i + 1] = R[i] * k * 32767; }
    console.log(`film: sound, peak ${peak.toFixed(3)}, ${at.size} moments`);
    const u8 = new Uint8Array(i16.buffer);
    let str = '';
    for (let i = 0; i < u8.length; i += 0x8000) str += String.fromCharCode(...u8.subarray(i, i + 0x8000));
    return btoa(str);
  }, FILM);
  const pcm = Buffer.from(b64, 'base64');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 's16le', '-ar', '48000', '-ac', '2', '-i', '-', resolve(args[0])], { input: pcm });
  await browser.close();
  process.exit(0);
}

const W = Number(opt('size', cmd === 'sheet' ? 270 : 1080)), H = Math.round((W * 16) / 9);
await page.evaluate(async ([W, H, FILM]) => {
  const { sim, config, smooth, imp } = F;
  const [{ Viewer }, { texturesReady }, { loadRobotVisual }] = await Promise.all(['/src/render/viewer.ts', '/src/render/surfaces.ts', '/src/render/robotVisual.ts'].map((m) => imp(m)));
  for (const w of [400, 500]) document.fonts.add(await new FontFace('Hanken Grotesk', `url(/fonts/hanken-grotesk-latin-${w}.woff2)`, { weight: String(w) }).load());
  await loadRobotVisual();
  const host = document.body.appendChild(document.createElement('div'));
  host.style.cssText = `width:${W}px;height:${H}px`;
  const v = new Viewer(host, sim, { fixedSize: { width: W, height: H }, followY: true });
  v.setInsets({ top: 0, right: 0, bottom: 0, left: 0 });
  await texturesReady();
  while (v.capsules.length) await new Promise((r) => setTimeout(r, 100)); // the real meshes
  v.draw(0);
  await new Promise((r) => setTimeout(r, 1500));
  v.drawDt = 0;
  const out = Object.assign(document.createElement('canvas'), { width: W, height: H });
  const g = out.getContext('2d', { alpha: false });
  const acc = Object.assign(document.createElement('canvas'), { width: W, height: H });
  let a = null;
  try { a = acc.getContext('2d', { alpha: false, colorType: 'float16' }); } catch { /* older browsers */ }
  a ??= acc.getContext('2d', { alpha: false });
  const hash = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  const u = W / 1080, { white, muted, room } = config.colors;
  const font = (w, px, track = 0) => { g.font = `${w} ${px * u}px 'Hanken Grotesk', Arial, sans-serif`; g.letterSpacing = `${track * px * u}px`; };
  const fade = (t, from, d = 0.3) => 1 - (1 - Math.min(1, Math.max(0, (t - from) / d))) ** 3;

  F.scene = (t, n) => {
    const s = F.shots.find((q, i) => t < q.at + q.dur || i === F.shots.length - 1);
    for (let k = 0; k < n; k++) {
      // a 180 degree shutter
      const ts = Math.min(s.dur + 3, Math.max(0, t - s.at + (n > 1 ? ((k + 0.5) / n - 0.5) * (0.5 / 30) : 0)));
      const x = s.tickAt(ts), i = Math.floor(x);
      const q = smooth(ts / s.dur);
      const [fx, fy, fz] = s.focus(x);
      const c = (key) => { // a list of [time, value] is eased from key to key; [a, b] runs over the whole shot
        const p = s.cam[key];
        if (!Array.isArray(p)) return p;
        if (!Array.isArray(p[0])) return p[0] + (p[1] - p[0]) * q;
        let j = 0;
        while (j < p.length - 2 && ts >= p[j + 1][0]) j++;
        return p[j][1] + (p[j + 1][1] - p[j][1]) * smooth((ts - p[j][0]) / (p[j + 1][0] - p[j][0]));
      };
      v.cameraRig = (_p, cam, target) => {
        const az = (c('az') * Math.PI) / 180, el = (c('el') * Math.PI) / 180, d = c('dist'), z = c('z') + (s.cam.follow ?? 0) * (fz - 0.78);
        const look = [fx + (c('dx') ?? 0), fy, z];
        target.set(fx, fy, 0.8);
        cam.fov = c('fov');
        cam.position.set(look[0] + Math.sin(az) * Math.cos(el) * d, look[1] - Math.cos(az) * Math.cos(el) * d, Math.max(0.09, look[2] + Math.sin(el) * d));
        cam.up.set(0, 0, 1);
        cam.lookAt(look[0], look[1], look[2]);
        if (n > 1) { // the eye moves over the lens; the point in focus stays where it is, the rest softens
          const r = Math.sqrt((k + 0.5) / n) * (c('lens') ?? 0.007), th = k * 2.39996;
          cam.updateMatrixWorld();
          const e = cam.matrixWorld.elements, dx = Math.cos(th) * r, dy = Math.sin(th) * r;
          cam.position.x += e[0] * dx + e[4] * dy; cam.position.y += e[1] * dx + e[5] * dy; cam.position.z += e[2] * dx + e[6] * dy;
          cam.lookAt(look[0], look[1], look[2]);
        }
        cam.updateProjectionMatrix();
      };
      const p0 = s.poses[Math.max(1, i)], p1 = s.poses[Math.min(s.poses.length - 1, Math.max(1, i) + 1)];
      const from = p0.slice(); // an item that has just been thrown in does not fly there from where it waited
      for (let b = 0; b < p0.length; b += 7) if (Math.hypot(p0[b] - p1[b], p0[b + 1] - p1[b + 1], p0[b + 2] - p1[b + 2]) > 0.8) from.set(p1.subarray(b, b + 7), b);
      v.setPoseFrame(from, p1);
      v.setForce(s.forces[Math.min(s.forces.length - 1, i + 1)]);
      v.draw(x - i);
      a.globalAlpha = 1 / (k + 1);
      a.drawImage(v.renderer.domElement, 0, 0);
    }
    a.globalAlpha = 1;
    return s;
  };

  F.frame = (t, n) => {
    g.globalAlpha = 1;
    const card = fade(t, FILM.card, 0.5);
    if (card < 1) {
      const s = F.scene(t, n);
      g.drawImage(acc, 0, 0);
      g.fillStyle = white;
      g.textAlign = 'left';
      const ts = t - s.at;
      if (s.title) {
        font(500, 132, -0.035);
        s.title.forEach((l, i) => g.fillText(l, 72 * u, (300 + i * 136) * u));
      }
      const from = s.text.from ?? 0;
      if (ts >= from) {
        g.globalAlpha = from ? fade(ts, from, 0.2) : 1;
        // the number runs up with the push itself
        const tick = s.tickAt(ts), l = s.forces[Math.min(s.forces.length - 1, Math.floor(tick) + 1)].lights.filter((q) => !q.ground).at(-1);
        const val = s.text.count && tick < s.input + 7 ? (l?.impulse ?? 0) : s.text.value;
        font(500, 250, -0.045);
        const str = val.toFixed(1), y = 1520 * u;
        g.fillText(str, 64 * u, y);
        const w = g.measureText(str).width;
        font(500, 60);
        g.fillText('N·s', 64 * u + w + 24 * u, y);
        font(500, 72, -0.025);
        let line = s.text.line;
        if (s.text.then && ts >= s.text.then[0]) { line = s.text.then[1]; g.globalAlpha = fade(ts, s.text.then[0], 0.3); }
        g.fillText(line, 72 * u, y + 104 * u);
      }
      g.globalAlpha = 1;
    }
    if (card > 0) {
      g.globalAlpha = card;
      g.fillStyle = room;
      g.fillRect(0, 0, W, H);
      const step = (d) => { g.globalAlpha = fade(t, FILM.card + d, 0.4); };
      g.textAlign = 'left';
      g.fillStyle = white;
      step(0.35);
      font(500, 208, -0.04);
      ['Break', 'the Robot'].forEach((l, i) => g.fillText(l, 64 * u, (760 + i * 212) * u));
      step(0.8);
      font(500, 60, -0.02);
      g.fillText('Play it in your browser.', 72 * u, 1110 * u);
      font(400, 46);
      g.fillStyle = muted;
      g.fillText(config.publicUrl.replace(/^https?:\/\/|\/$/g, ''), 72 * u, 1184 * u);
      step(1.6);
      g.fillText(config.hint, 72 * u, 1480 * u);
      g.globalAlpha = 1;
    }
    g.fillStyle = white;
    font(400, 38);
    g.textAlign = 'right';
    g.fillText('Simulation', W - 72 * u, 150 * u);
    return out;
  };
  F.jpeg = (t, n, q) => F.frame(t, n).toDataURL('image/jpeg', q).split(',')[1];
}, [W, H, FILM]);

const N = Math.round(TOTAL * FPS);
const n = Number(opt('n', cmd === 'sheet' ? 1 : 8));
const from = Math.round(Number(opt('from', 0)) * FPS), to = Math.min(N, Math.round(Number(opt('to', TOTAL)) * FPS));
if (cmd === 'sheet') {
  const dir = mkdtempSync(join(tmpdir(), 'btr-film-'));
  const cols = 10, rows = Number(opt('rows', 4)), count = cols * rows;
  for (let i = 0; i < count; i++) {
    const t = (from + ((to - from) * (i + 0.5)) / count) / FPS;
    writeFileSync(join(dir, `${String(i).padStart(3, '0')}.jpg`), Buffer.from(await page.evaluate(([t, n]) => F.jpeg(t, n, 0.9), [t, n]), 'base64'));
  }
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', join(dir, '%03d.jpg'), '-vf', `scale=200:-1,tile=${cols}x${rows}:padding=4`, '-frames:v', '1', resolve(args[0])]);
} else {
  const dir = resolve(args[0]);
  mkdirSync(dir, { recursive: true });
  const [part, parts] = opt('part', '1/1').split('/').map(Number);
  const t0 = Date.now();
  let done = 0;
  for (let i = from; i < to; i++) {
    const file = join(dir, `${String(i).padStart(4, '0')}.jpg`);
    if (i % parts !== part - 1 || existsSync(file)) continue;
    writeFileSync(file, Buffer.from(await page.evaluate(([t, n]) => F.jpeg(t, n, 0.96), [i / FPS, n]), 'base64'));
    if (++done % 20 === 0 || done === 2) console.log(`part ${part}: ${done} frames, ${((Date.now() - t0) / done / 1000).toFixed(2)} s each`);
  }
}
await browser.close();
