/**
 * Synthesized instruments, the shared effects chain and the quiet room. Everything is generated
 * from oscillators and seeded noise, so there is no sample, no recording and no licence to carry. The same
 * code runs on the live AudioContext and on an OfflineAudioContext (tests, trailer), and with seeded noise
 * an offline render is deterministic.
 */

export const mtof = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** Small seeded PRNG (mulberry32). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------------------------------------
// Effects chain: reverb (generated impulse response), band limit, soft limiter.
// ---------------------------------------------------------------------------------------------------------

export interface Chain {
  /** Instruments connect here: dry signal plus reverb send. */
  readonly input: AudioNode;
  /** Sounds that need no reverb connect here (they still get the low-pass and the limiter). */
  readonly direct: AudioNode;
  readonly output: AudioNode;
}

/** Exponentially decaying, progressively darker stereo noise: a small warm room, about 2 s of tail. */
function makeImpulse(ctx: BaseAudioContext, seconds: number, seed: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(2, n, sr);
  const rand = mulberry32(seed);
  const pre = Math.floor(0.012 * sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = pre; i < n; i++) {
      const t = (i - pre) / sr;
      const x = (rand() * 2 - 1) * Math.exp(-t / 0.36);
      lp += (x - lp) * (0.12 + 0.7 * Math.exp(-t / 0.2));
      d[i] = lp * Math.min(1, t / 0.02); // short fade-in avoids a click at the start of the tail
    }
  }
  return buf;
}

/** tanh(2u) over u in -1..1; with the 0.5 gain in front it is tanh(x) for x in -2..2 (slope 1 near zero). */
function softClipCurve() {
  const n = 2049;
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = Math.tanh(2 * ((i / (n - 1)) * 2 - 1));
  return c;
}

export function createChain(ctx: BaseAudioContext, dest: AudioNode, reverb = true): Chain {
  const input = ctx.createGain();
  const mix = ctx.createGain();
  const dry = ctx.createGain();
  dry.gain.value = 0.85;
  input.connect(dry).connect(mix);
  if (reverb) {
    const conv = ctx.createConvolver();
    conv.buffer = makeImpulse(ctx, 2.2, 0x5eed);
    const wet = ctx.createGain();
    wet.gain.value = 0.5;
    input.connect(conv).connect(wet).connect(mix);
  }
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 45;
  hp.Q.value = 0.5;
  const lp = ctx.createBiquadFilter(); // keeps the music out of the way of the sound effects
  lp.type = 'lowpass';
  lp.frequency.value = 4600;
  lp.Q.value = 0.5;
  const shaper = ctx.createWaveShaper(); // tanh: linear when quiet, can never exceed 1.0
  shaper.curve = softClipCurve();
  const pre = ctx.createGain();
  pre.gain.value = 0.5;
  const direct = ctx.createGain();
  mix.connect(hp).connect(lp);
  direct.connect(lp);
  lp.connect(pre).connect(shaper);
  const out = ctx.createGain();
  shaper.connect(out).connect(dest);
  return { input, direct, output: out };
}

// ---------------------------------------------------------------------------------------------------------
// Instruments
// ---------------------------------------------------------------------------------------------------------

export class Synth {
  private readonly pianoWave: PeriodicWave;

  constructor(private readonly ctx: BaseAudioContext, private readonly out: AudioNode) {
    // Piano-ish spectrum: strong fundamental, harmonics falling off, a slightly weak 5th.
    const amps = [0, 1, 0.55, 0.32, 0.2, 0.08, 0.1, 0.05, 0.04, 0.025, 0.015, 0.01];
    this.pianoWave = ctx.createPeriodicWave(new Float32Array(amps.length), new Float32Array(amps));
  }

  /** Soft piano-like tone: two slightly detuned oscillators, a closing low-pass and a two-stage decay. */
  piano(t: number, midi: number, dur: number, vel: number, level = 1, release = 0.25): void {
    const { ctx } = this;
    const f = mtof(midi);
    const v = clamp(vel, 0.05, 1);
    const amp = level * 0.42 * v ** 1.5;

    const o1 = ctx.createOscillator();
    o1.setPeriodicWave(this.pianoWave);
    o1.frequency.value = f;
    const o2 = ctx.createOscillator();
    o2.setPeriodicWave(this.pianoWave);
    o2.frequency.value = f;
    o2.detune.value = 4.5;
    const o2g = ctx.createGain();
    o2g.gain.value = 0.5;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 0.3;
    lp.frequency.setValueAtTime(Math.min(f * (2.5 + 7 * v), 9000), t);
    lp.frequency.setTargetAtTime(Math.max(f * 1.8, 500), t + 0.01, 0.3);

    const tau = clamp(3.2 * 2 ** (-(midi - 36) / 22), 0.35, 4);
    const fast = ctx.createGain();
    const slow = ctx.createGain();
    const end = t + Math.max(dur, 0.05);
    for (const [g, a, k] of [[fast, 0.55, 0.12], [slow, 0.5, 1]] as const) {
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(amp * a, t + 0.004);
      g.gain.setTargetAtTime(0, t + 0.004, tau * k);
      g.gain.setTargetAtTime(0, end, release); // key lifted: damp
    }

    o1.connect(lp);
    o2.connect(o2g).connect(lp);
    lp.connect(fast).connect(this.out);
    lp.connect(slow).connect(this.out);
    const stop = end + release * 9 + 0.05;
    o1.start(t);
    o2.start(t);
    o1.stop(stop);
    o2.stop(stop);
  }

  /** Slow string pad: two detuned saws through a low-pass, slow attack and release. */
  strings(t: number, midi: number, dur: number, vel: number, level = 1): void {
    const { ctx } = this;
    const f = mtof(midi);
    const amp = level * 0.07 * clamp(vel, 0.05, 1);
    const attack = Math.min(0.45, dur * 0.5);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 0.4;
    lp.frequency.value = clamp(f * 3, 500, 1500);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(amp, t + attack);
    g.gain.setValueAtTime(amp, t + dur);
    g.gain.setTargetAtTime(0, t + dur, 0.35);
    const stop = t + dur + 3;
    for (const detune of [-7, 7]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = detune;
      o.connect(lp);
      o.start(t);
      o.stop(stop);
    }
    lp.connect(g).connect(this.out);
  }
}

// ---------------------------------------------------------------------------------------------------------
// The quiet room
// ---------------------------------------------------------------------------------------------------------

function makeNoise(ctx: BaseAudioContext, seconds: number, seed: number): AudioBuffer {
  const n = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  const rand = mulberry32(seed);
  for (let i = 0; i < n; i++) d[i] = rand() * 2 - 1;
  return buf;
}

export interface RoomTone { stop(at: number): void }

/**
 * A dark, still room: low room tone and a little air that slowly moves. No events, nothing electronic.
 * Everything is band-limited noise; `level` scales the whole bed.
 */
export function startRoomTone(ctx: BaseAudioContext, dest: AudioNode, t0: number, level = 1): RoomTone {
  const noise = makeNoise(ctx, 8, 0x1ab);
  const sources: AudioScheduledSourceNode[] = [];
  const bed = ctx.createGain();
  bed.gain.value = level;
  bed.connect(dest);

  const layer = (offset: number, type: BiquadFilterType, freq: number, q: number, gain: number, lfoHz = 0, lfoDepth = 0) => {
    const s = ctx.createBufferSource();
    s.buffer = noise;
    s.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = gain;
    s.connect(f).connect(g).connect(bed);
    if (lfoHz > 0) {
      const lfo = ctx.createOscillator();
      lfo.frequency.value = lfoHz;
      const depth = ctx.createGain();
      depth.gain.value = gain * lfoDepth;
      lfo.connect(depth).connect(g.gain);
      lfo.start(t0);
      sources.push(lfo);
    }
    s.start(t0, offset);
    sources.push(s);
  };

  layer(0.0, 'lowpass', 150, 0.6, 0.6); // room tone
  layer(2.7, 'bandpass', 380, 0.6, 0.12, 0.05, 0.35); // air, slowly moving
  layer(5.1, 'bandpass', 1500, 0.5, 0.012, 0.031, 0.5); // a trace of hiss
  return {
    stop(at: number) {
      for (const s of sources) s.stop(at);
    },
  };
}
