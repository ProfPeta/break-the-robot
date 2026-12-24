import { expect, test, type Page } from '@playwright/test';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { line, pitch, PIECES, type Piece } from '../src/audio/music-scores';
import { mtof } from '../src/audio/music-synth';

/**
 * Music verification. Every piece and the lab ambience are rendered offline in Chromium (OfflineAudioContext),
 * checked for level, NaN, clicks and loop seams in the page, written as WAV files, and then analysed from
 * the WAV bytes in Node: spectrum, pitch of the first melody notes and note onsets against the notation.
 */
const OUT = process.env.MUSIC_OUT ?? '/private/tmp/claude-501/s/325640124344/scratchpad/music';
const SR = 44100;

test.describe.configure({ mode: 'serial' });
test.skip(({ browserName }) => browserName !== 'chromium', 'music verification runs in Chromium only');

interface Stats { peak: number; rms: number; nan: number; lastSampleJump: number; boundaryRatio: number; loopSeconds: number; wrapRatio: number; wavBase64: string }

async function openBlank(page: Page): Promise<void> {
  // A bare page on the dev-server origin: no game, no WebGL, just the audio modules.
  await page.route('**/__music__', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>music</title><body></body>' }));
  await page.goto('/__music__');
  await page.addScriptTag({
    type: 'module',
    content: `import * as music from '/src/audio/music.ts'; import * as prefs from '/src/audio/prefs.ts'; import * as ctx from '/src/audio/context.ts';
      window.__music = music; window.__prefs = prefs; window.__ctx = ctx; window.__ready = true;`,
  });
  await page.waitForFunction(() => (window as any).__ready === true, null, { timeout: 60_000 });
}

/** Render in the page, analyse the floats there, return the numbers and a 16-bit stereo WAV. */
function renderInPage(page: Page, id: string, seconds: number, loopLen: number): Promise<Stats> {
  return page.evaluate(async ({ id, seconds, loopLen }) => {
    const m = (window as any).__music;
    const buf: AudioBuffer = await m.renderOffline(id, seconds);
    const l = buf.getChannelData(0);
    const r = buf.getChannelData(1);
    const n = buf.length;
    let nan = 0, peak = 0, sq = 0;
    const mono = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = l[i]!, b = r[i]!;
      if (!Number.isFinite(a) || !Number.isFinite(b)) { nan++; continue; }
      peak = Math.max(peak, Math.abs(a), Math.abs(b));
      sq += (a * a + b * b) / 2;
      mono[i] = (a + b) / 2;
    }
    const rms = Math.sqrt(sq / n);
    // click check at the loop boundary: the largest sample-to-sample step within +-2 ms of the boundary,
    // against the 99.9th percentile of all steps in the render
    const steps = new Float32Array(n - 1);
    for (let i = 1; i < n; i++) steps[i - 1] = Math.abs(mono[i]! - mono[i - 1]!);
    const sorted = Float32Array.from(steps).sort();
    const p999 = sorted[Math.floor(sorted.length * 0.999)]!;
    let boundaryMax = 0;
    const b0 = Math.round(loopLen * buf.sampleRate);
    const w = Math.round(0.002 * buf.sampleRate);
    if (b0 + w < n) for (let i = b0 - w; i <= b0 + w; i++) boundaryMax = Math.max(boundaryMax, steps[i - 1]!);
    // wrap check: jump from the last sample back to the first one (a file played as a loop)
    const lastSampleJump = Math.abs(mono[n - 1]! - mono[0]!);
    // 16-bit stereo WAV
    const bytes = new Uint8Array(44 + n * 4);
    const dv = new DataView(bytes.buffer);
    const wr = (o: number, s: string) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    wr(0, 'RIFF'); dv.setUint32(4, 36 + n * 4, true); wr(8, 'WAVEfmt '); dv.setUint32(16, 16, true);
    dv.setUint16(20, 1, true); dv.setUint16(22, 2, true); dv.setUint32(24, buf.sampleRate, true);
    dv.setUint32(28, buf.sampleRate * 4, true); dv.setUint16(32, 4, true); dv.setUint16(34, 16, true);
    wr(36, 'data'); dv.setUint32(40, n * 4, true);
    for (let i = 0; i < n; i++) {
      dv.setInt16(44 + i * 4, Math.max(-1, Math.min(1, l[i]!)) * 32767, true);
      dv.setInt16(46 + i * 4, Math.max(-1, Math.min(1, r[i]!)) * 32767, true);
    }
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return {
      peak, rms, nan, lastSampleJump, loopSeconds: loopLen, wrapRatio: lastSampleJump / p999,
      boundaryRatio: boundaryMax / p999, wavBase64: btoa(bin),
    };
  }, { id, seconds, loopLen });
}

// ------------------------------------------------------------------------------------------------ analysis

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j]!, re[i]!]; [im[i], im[j]] = [im[j]!, im[i]!]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = i + k + len / 2;
        const tr = re[b]! * cr - im[b]! * ci, ti = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - tr; im[b] = im[a]! - ti; re[a] = re[a]! + tr; im[a] = im[a]! + ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

/** Read a 16-bit PCM WAV into a mono Float64Array. */
function readWav(bytes: Buffer): { mono: Float64Array; sr: number; channels: number } {
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
  const channels = bytes.readUInt16LE(22);
  const sr = bytes.readUInt32LE(24);
  const n = (bytes.length - 44) / (2 * channels);
  const mono = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let c = 0; c < channels; c++) s += bytes.readInt16LE(44 + (i * channels + c) * 2) / 32768;
    mono[i] = s / channels;
  }
  return { mono, sr, channels };
}

/** Magnitude spectrum of a Hann-windowed, zero-padded segment starting at `start` seconds. */
function spectrum(x: Float64Array, sr: number, start: number, len: number, pad = 32768): { mag: Float64Array; binHz: number } {
  const re = new Float64Array(pad), im = new Float64Array(pad);
  const i0 = Math.round(start * sr), n = Math.round(len * sr);
  for (let i = 0; i < n && i0 + i < x.length; i++) re[i] = x[i0 + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  fft(re, im);
  const mag = new Float64Array(pad / 2);
  for (let k = 0; k < mag.length; k++) mag[k] = Math.hypot(re[k]!, im[k]!);
  return { mag, binHz: sr / pad };
}

/** Welch-style average power spectrum, returns band energies relative to the total. */
function bandShares(x: Float64Array, sr: number): { lt40: number; lt300: number; gt6k: number; gt10k: number; centroid: number } {
  const N = 4096;
  const acc = new Float64Array(N / 2);
  let frames = 0;
  for (let s = 0; s + N <= x.length; s += N / 2) {
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N; i++) re[i] = x[s + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));
    fft(re, im);
    for (let k = 0; k < N / 2; k++) acc[k]! += re[k]! ** 2 + im[k]! ** 2;
    frames++;
  }
  const hz = (k: number) => (k * sr) / N;
  let total = 0, lt40 = 0, lt300 = 0, gt6k = 0, gt10k = 0, cen = 0;
  for (let k = 1; k < N / 2; k++) {
    const p = acc[k]!;
    total += p; cen += p * hz(k);
    if (hz(k) < 40) lt40 += p;
    if (hz(k) < 300) lt300 += p;
    if (hz(k) > 6000) gt6k += p;
    if (hz(k) > 10000) gt10k += p;
  }
  return { lt40: lt40 / total, lt300: lt300 / total, gt6k: gt6k / total, gt10k: gt10k / total, centroid: cen / total };
}

/** Spectral-flux onset detector. Returns onset times in seconds. */
function detectOnsets(x: Float64Array, sr: number, maxSeconds: number): number[] {
  const N = 1024, hop = 256;
  const prev = new Float64Array(N / 2);
  const flux: number[] = [];
  const kLo = Math.round((200 * N) / sr), kHi = Math.round((5000 * N) / sr);
  for (let s = 0; s + N <= Math.min(x.length, maxSeconds * sr); s += hop) {
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N; i++) re[i] = x[s + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));
    fft(re, im);
    let f = 0;
    for (let k = kLo; k < kHi; k++) {
      const m = Math.log1p(1000 * Math.hypot(re[k]!, im[k]!));
      f += Math.max(0, m - prev[k]!);
      prev[k] = m;
    }
    flux.push(f);
  }
  const mean = flux.reduce((a, b) => a + b, 0) / flux.length;
  const sd = Math.sqrt(flux.reduce((a, b) => a + (b - mean) ** 2, 0) / flux.length);
  const thr = mean + 0.8 * sd;
  const out: number[] = [];
  for (let i = 0; i < flux.length; i++) {
    const v = flux[i]!;
    if (v < thr) continue;
    let isMax = true;
    for (let j = -3; j <= 3; j++) if ((flux[i + j] ?? 0) > v) isMax = false;
    if (isMax && (out.length === 0 || (i * hop + N / 2) / sr - out[out.length - 1]! > 0.05)) out.push((i * hop + N / 2) / sr);
  }
  return out;
}

/** The notation's melody: the highest piano note at each start time (middle C or above), in seconds. */
function melody(piece: Piece): { t: number; midi: number; dur: number }[] {
  const spb = 60 / piece.bpm;
  const byStart = new Map<number, { t: number; midi: number; dur: number }>();
  for (const [midi, start, dur] of piece.parts.find((p) => p.instrument === 'piano')!.notes) {
    const key = Math.round(start * 1000);
    const cur = byStart.get(key);
    if (midi >= 60 && (!cur || midi > cur.midi)) byStart.set(key, { t: start * spb, midi, dur: dur * spb });
  }
  return [...byStart.values()].sort((a, b) => a.t - b.t);
}

const cents = (f: number, ref: number) => 1200 * Math.log2(f / ref);

// ------------------------------------------------------------------------------------------------ tests

test('notation is well-formed', () => {
  for (const piece of PIECES) {
    const piano = piece.parts.find((p) => p.instrument === 'piano')!.notes;
    for (const part of piece.parts) {
      for (const [midi, start, dur, vel] of part.notes) {
        expect(Number.isInteger(midi) && midi >= 33 && midi <= 96, `${piece.id} midi ${midi}`).toBe(true);
        expect(start).toBeGreaterThanOrEqual(0);
        expect(start, `${piece.id} note starts inside the loop`).toBeLessThan(piece.loopBeats);
        expect(dur).toBeGreaterThan(0);
        expect(vel).toBeGreaterThan(0);
        expect(vel).toBeLessThanOrEqual(1);
        expect(Math.abs(start * 4 - Math.round(start * 4)) < 1e-9, `${piece.id}: starts on the sixteenth grid`).toBe(true);
      }
    }
    // the melody (highest piano note, middle C or above) never overlaps itself
    const mel = melody(piece);
    for (let i = 1; i < mel.length; i++) {
      const prev = mel[i - 1]!;
      expect(mel[i]!.t + 1e-9, `${piece.id}: melody note ${i} starts after the previous one`).toBeGreaterThanOrEqual(prev.t);
    }
  }
  // exact structure: Ode to Joy is 16 bars of 4/4 in the melody, Ah vous dirai-je 24 bars of 2/4, Fur Elise 3 x 8 bars of 3/8 + pick-up
  const byId = (id: string) => PIECES.find((p) => p.id === id)!;
  expect(byId('ode-to-joy').loopBeats).toBe(16 * 4);
  expect(byId('ah-vous-dirai-je').loopBeats).toBe(24 * 2);
  expect(byId('fur-elise').loopBeats).toBe(0.5 + 3 * 8 * 1.5);
  // the notation parser itself: middle C is 60, A4 is 69, F-sharp 4 is 66, B-flat 3 is 58; durations add up
  expect([pitch('c4'), pitch('a4'), pitch('f#4'), pitch('bb3'), pitch('d#5')]).toEqual([60, 69, 66, 58, 75]);
  const l = line('c4/1 r/.5 e4+g4/1.5 | a3/.25', 0);
  expect(l.end).toBe(3.25);
  expect(l.notes.map((n) => [n[0], n[1], n[2]])).toEqual([[60, 0, 1], [64, 1.5, 1.5], [67, 1.5, 1.5], [57, 3, 0.25]]);
});

test.beforeAll(() => { mkdirSync(OUT, { recursive: true }); });

const report: Record<string, unknown> = {};
test.afterAll(() => {
  writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
});

for (const piece of PIECES) {
  test(`classical: ${piece.id}`, async ({ page }) => {
    await openBlank(page);
    const loop = (piece.loopBeats * 60) / piece.bpm;
    expect(loop, 'loop length 30-60 s').toBeGreaterThanOrEqual(30);
    expect(loop).toBeLessThanOrEqual(60);

    const two = await renderInPage(page, piece.id, 2 * loop, loop);
    const one = await renderInPage(page, piece.id, loop, loop);
    const file = join(OUT, `${piece.id}.wav`);
    writeFileSync(file, Buffer.from(two.wavBase64, 'base64'));
    writeFileSync(join(OUT, `${piece.id}-1loop.wav`), Buffer.from(one.wavBase64, 'base64'));

    // level, NaN, headroom
    expect(two.nan).toBe(0);
    expect(two.peak, 'not silent').toBeGreaterThan(0.02);
    expect(two.peak, 'headroom').toBeLessThanOrEqual(0.9);
    expect(two.rms, 'quiet background level').toBeGreaterThan(0.015);
    expect(two.rms).toBeLessThan(0.1);
    // loop seam: no step at the boundary larger than the usual steps of the music
    expect(two.boundaryRatio, 'loop boundary step vs 99.9th percentile').toBeLessThanOrEqual(1.0);
    // wrapping the single-loop file (last sample to first sample) is not a click either
    expect(one.wrapRatio, 'single loop wrap step').toBeLessThanOrEqual(1.0);

    // ffprobe / ffmpeg agree with the in-page numbers
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file]).toString());
    const stream = probe.streams[0];
    expect(stream.codec_name).toBe('pcm_s16le');
    expect(stream.channels).toBe(2);
    expect(Number(stream.sample_rate)).toBe(SR);
    expect(Math.abs(Number(probe.format.duration) - 2 * loop)).toBeLessThan(0.01);
    const stderr = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
    const summary = stderr.slice(stderr.lastIndexOf('Summary:'));
    const lufs = Number(/I:\s+(-?[\d.]+) LUFS/.exec(summary)?.[1] ?? NaN);
    expect(lufs, 'ffmpeg measured loudness').toBeLessThan(-20);
    const tp = Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(summary)?.[1] ?? NaN);

    // spectrum from the WAV bytes
    const { mono, sr } = readWav(Buffer.from(two.wavBase64, 'base64'));
    const bands = bandShares(mono, sr);
    expect(bands.gt10k, 'almost nothing above 10 kHz').toBeLessThan(1e-4);
    expect(bands.gt6k, 'little above 6 kHz').toBeLessThan(0.002);
    expect(bands.lt40, 'no rumble below 40 Hz').toBeLessThan(1e-3);
    expect(bands.centroid).toBeGreaterThan(250);
    expect(bands.centroid).toBeLessThan(1500);

    // pitch of the first melody notes against the notation
    const mel = melody(piece).slice(0, 14);
    const pitchRows: unknown[] = [];
    let pitchOk = 0, pitchTotal = 0;
    for (const note of mel) {
      if (note.dur < 0.12) continue; // too short to resolve a pitch reliably is not in our notation, but be safe
      const t0 = note.t + 0.012, win = Math.min(0.11, note.dur - 0.02);
      const { mag, binHz } = spectrum(mono, sr, t0, win);
      // candidates: semitones around the expected one; strongest fundamental band wins
      let best = -99, bestE = -1;
      for (let d = -3; d <= 3; d++) {
        const f = mtof(note.midi + d);
        const lo = Math.floor((f * 2 ** (-30 / 1200)) / binHz), hi = Math.ceil((f * 2 ** (30 / 1200)) / binHz);
        let e = 0;
        for (let k = lo; k <= hi; k++) e = Math.max(e, mag[k]!);
        if (e > bestE) { bestE = e; best = d; }
      }
      pitchTotal++;
      if (best === 0) pitchOk++;
      pitchRows.push({ t: +note.t.toFixed(3), midi: note.midi, offBySemitones: best });
    }
    expect(pitchOk / pitchTotal, `pitch matches notation on the first ${pitchTotal} melody notes`).toBeGreaterThanOrEqual(0.9);

    // onsets: every melody onset of the first 9 s has a detected onset close to it
    const horizon = 9;
    const det = detectOnsets(mono, sr, horizon + 1);
    const expected = mel.length ? melody(piece).filter((m) => m.t < horizon) : [];
    const offsets: number[] = [];
    let hit = 0;
    const missed: number[] = [];
    for (const e of expected) {
      const near = det.filter((d) => d - e.t > -0.03 && d - e.t < 0.06);
      if (!near.length) missed.push(+e.t.toFixed(2));
      if (near.length) { hit++; offsets.push(near.reduce((a, b) => (Math.abs(b - e.t) < Math.abs(a - e.t) ? b : a)) - e.t); }
    }
    const allStarts = piece.parts.filter((p) => p.instrument === 'piano').flatMap((p) => p.notes.map((n) => (n[1] * 60) / piece.bpm));
    const spurious = det.filter((d) => d < horizon && !allStarts.some((s) => d - s > -0.03 && d - s < 0.06)).length;
    expect(hit / expected.length, 'recall of melody onsets').toBeGreaterThanOrEqual(0.9);
    expect(spurious / Math.max(1, det.filter((d) => d < horizon).length), 'detections not explained by a note').toBeLessThanOrEqual(0.15);

    report[piece.id] = {
      loopSeconds: +loop.toFixed(2), peak: +two.peak.toFixed(3), rmsDbfs: +(20 * Math.log10(two.rms)).toFixed(1), rms: +two.rms.toFixed(4),
      lufsIntegrated: lufs, ffmpegPeakDbfs: tp, nan: two.nan, boundaryRatio: +two.boundaryRatio.toFixed(3), wrapRatio: +one.wrapRatio.toFixed(3),
      spectrum: { centroidHz: Math.round(bands.centroid), shareBelow300Hz: +bands.lt300.toFixed(3), shareAbove6k: bands.gt6k, shareAbove10k: bands.gt10k },
      pitch: { ok: pitchOk, total: pitchTotal },
      onsets: { expected: expected.length, matched: hit, detected: det.filter((d) => d < horizon).length, spurious, medianOffsetMs: Math.round(1000 * (offsets.sort()[Math.floor(offsets.length / 2)] ?? 0)) },
      missedOnsetsAt: missed,
      firstNotes: pitchRows.slice(0, 6),
    };
  });
}

test('lab ambience: quiet, non-silent, a few distant electronic sounds', async ({ page }) => {
  await openBlank(page);
  const seconds = 60;
  const s = await renderInPage(page, 'lab', seconds, 9999);
  writeFileSync(join(OUT, 'lab.wav'), Buffer.from(s.wavBase64, 'base64'));
  expect(s.nan).toBe(0);
  expect(s.peak).toBeGreaterThan(0.002);
  expect(s.peak).toBeLessThanOrEqual(0.9);
  expect(s.rms, 'non-silent').toBeGreaterThan(0.002);
  expect(s.rms, 'quiet').toBeLessThan(0.02);
  const { mono, sr } = readWav(Buffer.from(s.wavBase64, 'base64'));
  const bands = bandShares(mono, sr);
  expect(bands.gt6k).toBeLessThan(0.01);

  // the quiet-classical comparison: lab is at least 10 dB below the classical pieces
  const classicalRms = Math.min(...Object.values(report).map((r: any) => r?.rms ?? 1));
  expect(20 * Math.log10(s.rms / classicalRms), 'lab is much quieter than the music').toBeLessThan(-10);

  // distant electronics: the 1-3 kHz band, in 100 ms frames, has peaks well above its own median
  const frame = Math.round(0.1 * sr), band: number[] = [];
  for (let f = 0; (f + 1) * frame <= mono.length; f++) {
    const { mag, binHz } = spectrum(mono, sr, f * 0.1, 0.1, 8192);
    let e = 0;
    for (let k = Math.round(1000 / binHz); k < Math.round(3000 / binHz); k++) e += mag[k]! ** 2;
    band.push(e);
  }
  const median = [...band].sort((a, b) => a - b)[Math.floor(band.length / 2)]!;
  const events = band.filter((e) => e > median * 4).length;
  expect(events, 'some 100 ms frames carry an electronic sound').toBeGreaterThan(2);
  expect(events, 'but they are occasional').toBeLessThan(band.length * 0.15);

  report.lab = {
    seconds, peak: +s.peak.toFixed(4), rms: +s.rms.toFixed(5), rmsDbfs: +(20 * Math.log10(s.rms)).toFixed(1),
    spectrum: { centroidHz: Math.round(bands.centroid), shareBelow300Hz: +bands.lt300.toFixed(3), shareAbove6k: bands.gt6k },
    loudFrames100ms: events, frames: band.length,
  };
});

test('rendering is deterministic (to float rounding)', async ({ page }) => {
  await openBlank(page);
  const maxDiff = await page.evaluate(async () => {
    const m = (window as any).__music;
    const diff = (x: AudioBuffer, y: AudioBuffer) => {
      let d = 0;
      for (let c = 0; c < 2; c++) {
        const a = x.getChannelData(c), b = y.getChannelData(c);
        for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i]! - b[i]!));
      }
      return d;
    };
    const out: Record<string, number> = {};
    for (const id of ['fur-elise', 'ode-to-joy', 'lab']) out[id] = diff(await m.renderOffline(id, 6), await m.renderOffline(id, 6));
    return out;
  });
  console.log('max |difference| between two renders:', maxDiff);
  // two renders differ by at most a few ulp of float32 (the convolver is FFT based), far below one 16-bit step (3e-5)
  for (const d of Object.values(maxDiff)) expect(d).toBeLessThan(1e-6);
});

test('live controller: starts, switches mode with a crossfade, mutes, remembers the choice', async ({ page }) => {
  await openBlank(page);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  // defaults, before anything is stored
  expect(await page.evaluate(() => (window as any).__prefs.getPrefs())).toEqual({ mode: 'classical', muted: false });

  // start inside a real gesture, tap the music bus with an analyser
  await page.evaluate(() => {
    const w = window as any;
    w.music = w.__music.createMusic();
    w.__prefs.applyPrefs(w.music);
    w.addEventListener('pointerdown', async () => {
      await w.music.start();
      const b = w.__ctx.audio();
      w.an = b.ctx.createAnalyser();
      w.an.fftSize = 2048;
      b.music.connect(w.an);
      w.started = true;
    }, { once: true });
  });
  await page.mouse.click(10, 10);
  await page.waitForFunction(() => (window as any).started === true, null, { timeout: 15_000 });
  const rmsNow = () => page.evaluate(() => {
    const w = window as any, buf = new Float32Array(w.an.fftSize);
    let best = 0;
    // sample the analyser a few times and keep the largest RMS: single frames can fall between notes
    return new Promise<number>((res) => {
      let n = 0;
      const id = setInterval(() => {
        w.an.getFloatTimeDomainData(buf);
        best = Math.max(best, Math.sqrt(buf.reduce((a, v) => a + v * v, 0) / buf.length));
        if (++n >= 20) { clearInterval(id); res(best); }
      }, 50);
    });
  });
  const state = () => page.evaluate(() => ({ ctx: (window as any).__ctx.audio().ctx.state, t: (window as any).__ctx.audio().ctx.currentTime }));
  expect((await state()).ctx).toBe('running');

  const classical = await rmsNow();
  expect(classical, 'classical is audible on the music bus').toBeGreaterThan(0.005);
  expect(await page.evaluate(() => (window as any).music.nowPlaying()?.id)).toBeTruthy();

  await page.evaluate(() => (window as any).__prefs.setMusicMode('lab')); // goes through applyPrefs
  await page.waitForTimeout(2500); // crossfade is 1.4 s
  const lab = await rmsNow();
  expect(lab, 'lab ambience audible').toBeGreaterThan(0.0005);
  console.log(`live analyser on the music bus: classical peak-RMS ${classical.toFixed(4)}, lab ${lab.toFixed(4)}`);
  expect(lab, 'lab is quieter than classical').toBeLessThan(classical);
  expect(await page.evaluate(() => (window as any).music.nowPlaying())).toBeNull();

  await page.evaluate(() => (window as any).__prefs.setMutedPref(true));
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as any).__ctx.audio().master.gain.value)).toBeLessThan(0.01);
  await page.evaluate(() => (window as any).__prefs.setMutedPref(false));
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as any).__ctx.audio().master.gain.value)).toBeGreaterThan(0.99);

  // pause and resume keep the context alive and the clock running
  await page.evaluate(() => (window as any).music.pause());
  await page.waitForTimeout(500);
  await page.evaluate(() => (window as any).music.resume());
  await page.waitForTimeout(300);
  expect((await state()).ctx).toBe('running');

  // stored preferences survive a reload; an unusable localStorage does not break the getters
  expect(await page.evaluate(() => [localStorage.getItem('btr.musicMode'), localStorage.getItem('btr.muted')])).toEqual(['lab', '0']);
  await page.evaluate(() => (window as any).music.dispose());
  await page.reload();
  await page.addScriptTag({ type: 'module', content: `import * as p from '/src/audio/prefs.ts'; window.__p2 = p;` });
  await page.waitForFunction(() => !!(window as any).__p2);
  expect(await page.evaluate(() => (window as any).__p2.getPrefs())).toEqual({ mode: 'lab', muted: false });
  const broken = await page.evaluate(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('denied'); } });
    const p = (window as any).__p2;
    p.setMusicMode('classical');
    return p.getPrefs();
  });
  expect(broken).toEqual({ mode: 'classical', muted: false });
  expect(errors, 'no console errors').toEqual([]);
});
