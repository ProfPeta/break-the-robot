/**
 * `npm run trailer:check`: objective checks of the finished files in trailer/out/ (ffprobe, faststart, loudness, true peak,
 * silences, black frames, text boxes against the mobile safe areas) and frame sheets to look at.
 * Writes trailer/work/check/*.png and prints a report; exits 1 if a hard requirement fails.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, closeSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const out = resolve(root, 'trailer/out');
const check = resolve(root, 'trailer/work/check');
mkdirSync(check, { recursive: true });
const sh = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28 });
let failed = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!cond) failed++;
};

const SPEC = {
  'trailer-16x9.mp4': { w: 1920, h: 1080, dur: [20, 25.5], film: 'main', variant: '16x9' },
  'trailer-9x16.mp4': { w: 1080, h: 1920, dur: [20, 25.5], film: 'main', variant: '9x16' },
  'teaser-5s.mp4': { w: 1080, h: 1080, dur: [4.5, 5.5], film: 'teaser', variant: '1x1' },
};

/** Top-level atoms of an MP4 in file order: ['ftyp', 'moov', 'mdat'] means faststart. */
function atoms(file) {
  const fd = openSync(file, 'r');
  const size = statSync(file).size;
  const names = [];
  let pos = 0;
  const head = Buffer.alloc(16);
  while (pos < size && names.length < 12) {
    readSync(fd, head, 0, 16, pos);
    let len = head.readUInt32BE(0);
    const type = head.toString('latin1', 4, 8);
    if (len === 1) len = Number(head.readBigUInt64BE(8));
    names.push(type);
    if (len < 8) break;
    pos += len;
  }
  closeSync(fd);
  return names;
}

for (const [name, spec] of Object.entries(SPEC)) {
  const file = resolve(out, name);
  if (!existsSync(file)) {
    console.log(`skip  ${name} (not built)`);
    continue;
  }
  console.log(`\n== ${name} ==`);
  const pr = JSON.parse(sh('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]).stdout);
  const v = pr.streams.find((s) => s.codec_type === 'video');
  const a = pr.streams.find((s) => s.codec_type === 'audio');
  const dur = Number(pr.format.duration);
  ok(v.width === spec.w && v.height === spec.h, `resolution ${v.width}x${v.height}`);
  ok(v.r_frame_rate === '60/1' && v.avg_frame_rate === '60/1', `frame rate ${v.r_frame_rate} (avg ${v.avg_frame_rate})`);
  ok(v.codec_name === 'h264' && v.profile === 'High', `codec ${v.codec_name} ${v.profile}`);
  ok(v.pix_fmt === 'yuv420p', `pixel format ${v.pix_fmt}`);
  ok(a && a.codec_name === 'aac', `audio ${a?.codec_name} ${a?.sample_rate} Hz ${a?.channels} ch`);
  ok(dur >= spec.dur[0] && dur <= spec.dur[1], `duration ${dur.toFixed(3)} s (video ${Number(v.duration).toFixed(3)}, audio ${Number(a?.duration).toFixed(3)})`);
  const at = atoms(file);
  ok(at.indexOf('moov') >= 0 && at.indexOf('moov') < at.indexOf('mdat'), `faststart: atoms ${at.join(' ')}`);
  console.log(`      frames ${v.nb_frames}, bitrate ${(Number(pr.format.bit_rate) / 1e6).toFixed(1)} Mbit/s, size ${(statSync(file).size / 1e6).toFixed(1)} MB`);

  // loudness and true peak
  const eb = sh('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-']).stderr;
  const sum = eb.slice(eb.lastIndexOf('Summary:'));
  const lufs = Number(/I:\s+(-?[\d.]+) LUFS/.exec(sum)?.[1]);
  const tp = Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(sum)?.[1]);
  const lra = Number(/LRA:\s+(-?[\d.]+) LU/.exec(sum)?.[1]);
  ok(Math.abs(lufs + 14) <= 1, `integrated loudness ${lufs} LUFS (target -14), LRA ${lra} LU`);
  ok(tp <= -1.0, `true peak ${tp} dBTP (limit -1.0)`);
  const vol = sh('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'volumedetect', '-f', 'null', '-']).stderr;
  console.log(`      sample peak ${/max_volume: (-?[\d.]+) dB/.exec(vol)?.[1]} dB, mean ${/mean_volume: (-?[\d.]+) dB/.exec(vol)?.[1]} dB`);

  // silences and black frames
  const sil = sh('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'silencedetect=n=-55dB:d=0.25', '-f', 'null', '-']).stderr;
  const segs = [...sil.matchAll(/silence_start: ([\d.]+)|silence_end: ([\d.]+) \| silence_duration: ([\d.]+)/g)].map((m) => (m[1] ? `start ${Number(m[1]).toFixed(2)}` : `end ${Number(m[2]).toFixed(2)} (${Number(m[3]).toFixed(2)} s)`));
  console.log(`      silences (< -55 dB for 0.25 s): ${segs.join(', ') || 'none'}`);
  const bl = sh('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-vf', 'blackdetect=d=0.0166:pix_th=0.12', '-an', '-f', 'null', '-']).stderr;
  const blacks = [...bl.matchAll(/black_start:([\d.]+) black_end:([\d.]+)/g)];
  ok(blacks.length === 0, `no black frames${blacks.length ? ': ' + blacks.map((b) => `${b[1]}-${b[2]}`).join(', ') : ''}`);

  // frame sheets: every 0.5 s
  const tag = name.replace('.mp4', '');
  sh('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-i', file, '-vf', `fps=2,scale=${spec.w > spec.h ? 480 : 270}:-1,tile=${spec.w > spec.h ? '4x6' : '8x4'}`, '-an', resolve(check, `${tag}-%02d.png`)]);

  // text boxes against the safe areas, from the frame caches of the last render
  const dir = resolve(root, 'trailer/work/frames', `${spec.film}-${spec.variant}`);
  if (existsSync(dir)) {
    let worst = null;
    let nBoxes = 0;
    const best = new Map();
    for (const d of readdirSync(dir)) {
      const idx = d.split('-')[0];
      const prev = best.get(idx);
      if (!prev || statSync(resolve(dir, d)).mtimeMs > statSync(resolve(dir, prev)).mtimeMs) best.set(idx, d);
    }
    for (const d of best.values()) {
      const f = resolve(dir, d, 'boxes.json');
      if (!existsSync(f)) continue;
      for (const fr of JSON.parse(readFileSync(f, 'utf8'))) {
        for (const b of fr.boxes) {
          nBoxes++;
          const mx = spec.w * 0.05;
          const top = spec.w < spec.h ? 250 * (spec.h / 1920) : spec.h * 0.05;
          const bottom = spec.w < spec.h ? spec.h - 340 * (spec.h / 1920) : spec.h * 0.95;
          const over = Math.max(mx - b.x, b.x + b.w - (spec.w - mx), top - b.y, b.y + b.h - bottom);
          if (!worst || over > worst.over) worst = { over, frame: fr.frame, what: b.what };
        }
      }
    }
    if (worst) ok(worst.over <= 1.5, `text inside the safe area (${nBoxes} boxes; worst overshoot ${worst.over.toFixed(1)} px: "${worst.what}" at frame ${worst.frame})`);
  }
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
process.exit(failed ? 1 : 0);
