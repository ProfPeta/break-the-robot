/**
 * `npm run trailer`: rebuilds every trailer deliverable in trailer/out/ from the recorded rounds in trailer/rounds/.
 *
 *   node scripts/trailer-render.mjs [main|teaser|thumb ...] [--force] [--no-video] [--no-audio]
 *
 * One Vite dev server for trailer/index.html, one real Chrome. The page replays each round through the real Sim,
 * draws every frame at an exact time with the real Viewer (nothing runs in real time) and renders the sound from the
 * same contact events with OfflineAudioContext. Frames are cached per segment (trailer/work/frames), the audio per film
 * (trailer/work/audio); a change to a round, a shot definition or the renderer code invalidates exactly what it touches.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openTrailerPage } from './trailer-browser.mjs';
import { writeWav } from './trailer-wav.mjs';

const root = resolve(import.meta.dirname, '..');
const work = resolve(root, 'trailer/work');
const out = resolve(root, 'trailer/out');
const args = process.argv.slice(2);
const force = args.includes('--force');
const wantVideo = !args.includes('--no-video');
const wantAudio = !args.includes('--no-audio');
const only = args.filter((a) => !a.startsWith('--'));
const ffmpeg = process.env.FFMPEG ?? 'ffmpeg';

/** Films, and the deliverables made from each. */
const JOBS = [
  { film: 'main', variants: [{ name: '16x9', W: 1920, H: 1080, file: 'trailer-16x9.mp4' }, { name: '9x16', W: 1080, H: 1920, file: 'trailer-9x16.mp4' }] },
  { film: 'teaser', variants: [{ name: '1x1', W: 1080, H: 1080, file: 'teaser-5s.mp4' }] },
];

const sha = (...parts) => createHash('sha1').update(parts.join('\u0000')).digest('hex').slice(0, 10);
const fileHash = (p) => sha(readFileSync(p));
const listFiles = (dir, ext) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(ext)).sort().map((f) => resolve(dir, f)) : []);
/** Hash of the code that decides what a frame looks like or sounds like. */
const renderRev = sha(
  ...[...listFiles(resolve(root, 'trailer'), '.ts'), ...listFiles(resolve(root, 'src/render'), '.ts'), ...listFiles(resolve(root, 'src/audio'), '.ts'),
    resolve(root, 'src/sim/sim.ts'), resolve(root, 'src/config.ts'), resolve(root, 'public/model/g1_sim.xml')].filter(existsSync).map(fileHash),
);
const log = (...a) => console.log(new Date().toTimeString().slice(0, 8), ...a);

function run(cmd, argv, opts = {}) {
  const r = spawnSync(cmd, argv, { encoding: 'utf8', maxBuffer: 1 << 28, ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${argv.slice(0, 6).join(' ')} ... failed:\n${(r.stderr ?? '').slice(-2500)}`);
  return r;
}

const b64f32 = (s) => new Float32Array(Uint8Array.from(Buffer.from(s, 'base64')).buffer);

/** Sound: stems from the page, then the mix and loudness normalisation with ffmpeg. Returns the path of the mixed wav. */
async function buildAudio(t, film, info, roundsSig) {
  const dir = resolve(work, 'audio');
  mkdirSync(dir, { recursive: true });
  const sig = sha(renderRev, roundsSig, JSON.stringify(info.def));
  const mix = resolve(dir, `${film}-mix.wav`);
  const sigFile = resolve(dir, `${film}.sig`);
  if (!force && existsSync(mix) && existsSync(sigFile) && readFileSync(sigFile, 'utf8') === sig) {
    log(`audio ${film}: cached`);
    return mix;
  }
  log(`audio ${film}: rendering effects and music`);
  const a = await t.page.evaluate((f) => window.trailer.renderAudio(f), film);
  const sfx = a.sfx.map(b64f32);
  writeWav(resolve(dir, `${film}-sfx.wav`), sfx, a.sampleRate);
  const total = info.total;
  const filters = [];
  const inputs = ['-i', resolve(dir, `${film}-sfx.wav`)];
  if (a.music) {
    writeWav(resolve(dir, `${film}-music.wav`), a.music.map(b64f32), a.sampleRate);
    inputs.push('-i', resolve(dir, `${film}-music.wav`));
    const len = a.musicUntil - a.musicAt;
    const delay = Math.round(a.musicAt * a.sampleRate);
    // the music is cut dead on `until` (a 25 ms fade only avoids a click), sits under the effects and is ducked a little by them
    filters.push(
      `[1:a]atrim=0:${len},asetpts=PTS-STARTPTS,afade=t=out:st=${len - 0.025}:d=0.025,volume=${info.def.musicDb ?? 0}dB,adelay=${delay}S|${delay}S[m]`,
      `[0:a]volume=${info.def.sfxDb ?? 0}dB,asplit=2[s][sc]`,
      `[m][sc]sidechaincompress=threshold=0.04:ratio=3:attack=4:release=220:makeup=1[md]`,
      `[s][md]amix=inputs=2:normalize=0:duration=first,apad=whole_dur=${total}[mixed]`,
    );
  } else {
    filters.push(`[0:a]volume=${info.def.sfxDb ?? 0}dB,apad=whole_dur=${total}[mixed]`);
  }
  const pre = resolve(dir, `${film}-pre.wav`);
  run(ffmpeg, ['-y', ...inputs, '-filter_complex', filters.join(';'), '-map', '[mixed]', '-t', String(total), '-ar', String(a.sampleRate), '-c:a', 'pcm_f32le', pre]);
  // two-pass loudnorm to -14 LUFS integrated, true peak -1.5 dBTP
  const target = 'I=-14:TP=-1.5:LRA=11';
  const m = spawnSync(ffmpeg, ['-hide_banner', '-nostats', '-i', pre, '-af', `loudnorm=${target}:print_format=json`, '-f', 'null', '-'], { encoding: 'utf8' });
  const js = JSON.parse(m.stderr.slice(m.stderr.lastIndexOf('{'), m.stderr.lastIndexOf('}') + 1));
  const ln = `loudnorm=${target}:measured_I=${js.input_i}:measured_TP=${js.input_tp}:measured_LRA=${js.input_lra}:measured_thresh=${js.input_thresh}:offset=${js.target_offset}:linear=true`;
  run(ffmpeg, ['-y', '-i', pre, '-af', `${ln},alimiter=limit=0.8:level=disabled:attack=1:release=30`, '-ar', String(a.sampleRate), '-c:a', 'pcm_f32le', mix]);
  writeFileSync(sigFile, sig);
  log(`audio ${film}: ${a.events} contact events, measured ${js.input_i} LUFS before normalisation`);
  return mix;
}

/** Frames of one segment of one variant, cached on disk as PNG. Returns the directory. */
async function buildSegmentFrames(t, film, variant, segIndex, seg, frames, roundsSig) {
  const sig = sha(renderRev, roundsSig, JSON.stringify(seg), variant.W, variant.H, frames.join(','));
  const dir = resolve(work, 'frames', `${film}-${variant.name}`, `${String(segIndex).padStart(2, '0')}-${sig}`);
  const done = resolve(dir, '.done');
  if (!force && existsSync(done)) return { dir, cached: true };
  rmSync(resolve(work, 'frames', `${film}-${variant.name}`, `${String(segIndex).padStart(2, '0')}-*`), { force: true, recursive: true });
  // stale directories of this segment index with other signatures
  const parent = resolve(work, 'frames', `${film}-${variant.name}`);
  if (existsSync(parent)) for (const d of readdirSync(parent)) if (d.startsWith(`${String(segIndex).padStart(2, '0')}-`)) rmSync(resolve(parent, d), { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const boxes = [];
  for (const f of frames) {
    const r = await t.page.evaluate((a) => window.trailer.renderFrame(a), { film, W: variant.W, H: variant.H, frame: f });
    writeFileSync(resolve(dir, `${String(f).padStart(6, '0')}.png`), Buffer.from(r.png, 'base64'));
    if (r.boxes.length) boxes.push({ frame: f, boxes: r.boxes });
  }
  writeFileSync(resolve(dir, 'boxes.json'), JSON.stringify(boxes));
  writeFileSync(done, 'ok');
  return { dir, cached: false };
}

function encode(variant, framesList, audio, total, outFile) {
  const argv = [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'image2pipe', '-framerate', '60', '-c:v', 'png', '-i', '-',
    '-i', audio,
    '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p',
    '-c:v', 'libx264', '-profile:v', 'high', '-level', '4.2', '-preset', 'slow', '-crf', '15', '-g', '120', '-bf', '2',
    '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-r', '60',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-t', String(total), '-movflags', '+faststart', outFile,
  ];
  return new Promise((res, rej) => {
    const p = spawn(ffmpeg, argv, { stdio: ['pipe', 'inherit', 'inherit'] });
    p.on('close', (code) => (code === 0 ? res() : rej(new Error(`ffmpeg exited ${code}`))));
    (async () => {
      for (const f of framesList) {
        const rs = createReadStream(f);
        for await (const chunk of rs) if (!p.stdin.write(chunk)) await new Promise((r) => p.stdin.once('drain', r));
      }
      p.stdin.end();
    })().catch(rej);
  });
}

mkdirSync(out, { recursive: true });
mkdirSync(work, { recursive: true });
const t0 = Date.now();
const wanted = only.length ? only : ['main', 'teaser', 'thumb'];
const t = await openTrailerPage({ width: 800, height: 600 });
try {
  const roundFiles = listFiles(resolve(root, 'trailer/rounds'), '.json').filter((f) => !/\/_/.test(f));
  for (const job of JOBS) {
    if (!wanted.includes(job.film)) continue;
    const info = await t.page.evaluate((f) => window.trailer.filmInfo(f), job.film);
    const used = [...new Set(info.segments.filter((s) => s.round).map((s) => s.round))];
    for (const r of used) if (!existsSync(resolve(root, `trailer/rounds/${r}.json`))) throw new Error(`missing trailer/rounds/${r}.json`);
    const roundsSig = sha(...used.map((r) => fileHash(resolve(root, `trailer/rounds/${r}.json`))));
    void roundFiles;
    let audio = null;
    if (wantAudio || wantVideo) audio = await buildAudio(t, job.film, info, roundsSig);
    if (!wantVideo) continue;
    for (const variant of job.variants) {
      log(`video ${job.film} ${variant.name}: ${info.frames} frames`);
      const list = [];
      for (const [i, seg] of info.segments.entries()) {
        const a = Math.round(seg.at * 60);
        const b = Math.round((seg.at + seg.dur) * 60);
        const frames = Array.from({ length: b - a }, (_, k) => a + k);
        if (seg.round) await t.page.evaluate((a2) => window.trailer.prepareFilm(a2.f, a2.i), { f: job.film, i });
        const segDef = info.defs[i];
        const ts = Date.now();
        const { dir, cached } = await buildSegmentFrames(t, job.film, variant, i, segDef, frames, roundsSig);
        if (!cached) log(`  segment ${i} (${seg.round ?? 'card'}) ${frames.length} frames in ${((Date.now() - ts) / 1000).toFixed(1)} s`);
        for (const f of frames) list.push(resolve(dir, `${String(f).padStart(6, '0')}.png`));
      }
      const outFile = resolve(out, variant.file);
      log(`encoding ${variant.file}`);
      await encode(variant, list, audio, info.total, outFile);
      log(`wrote ${variant.file} (${(statSync(outFile).size / 1e6).toFixed(1)} MB)`);
    }
  }
  if (wanted.includes('thumb')) {
    const th = await t.page.evaluate(() => window.trailer.thumbInfo());
    const r = await t.page.evaluate((a) => window.trailer.renderFrame(a), { film: th.film, W: 1920, H: 1080, frame: Math.round(th.time * 60), plain: true });
    writeFileSync(resolve(out, 'thumbnail.png'), Buffer.from(r.png, 'base64'));
    log(`wrote thumbnail.png (frame at ${th.time} s of ${th.film})`);
  }
} finally {
  if (t.logs.length) console.log('page log:', [...new Set(t.logs)].slice(0, 10));
  await t.close();
}
log(`done in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
