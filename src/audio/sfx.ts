/**
 * Contact-driven sound effects, fully synthesized with Web Audio: oscillators, filtered noise and short
 * envelopes. No audio files, so no licences. Everything is scaled by the real contact force and closing
 * speed from `contacts.ts`, so a gentle touch is quiet and a hard hit is loud.
 *
 * It lives outside the simulation, so it has its own seeded generator for pitch and texture variation
 * (never the sim's RNG, and nothing here feeds back into the sim).
 *
 * Output goes to `audio().sfx` by default (the shared context from context.ts), through a small
 * compressor and a soft clipper that keeps every sample inside +-0.98 even when many voices stack.
 * A voice limit keeps mobile CPUs fine: when it is full a quieter new sound is dropped, or the
 * quietest running voice is faded out over a few ms (never cut, so no click).
 *
 * The props sound like what they are made of here: steel, and one dense black ball.
 *
 * Loop sounds (slides, the vacuum's motor, the robot's own motors) are driven by `setSlide(s)` and `setMotors`, and only exist while
 * their level is above zero.
 */
import { audio } from './context';
import type { ContactEvent, ContactPair, ItemKind, SlideLevels } from './contacts';

export type SlideKind = keyof SlideLevels;

export interface SfxOptions {
  /** Context to build nodes in. Default: the shared one from `audio()`. Tests pass an OfflineAudioContext. */
  ctx?: BaseAudioContext;
  /** Node everything is connected to. Default: `audio().sfx`. */
  out?: AudioNode;
  /** Seed of the local generator (pitch and texture variation). */
  seed?: number;
  /** Maximum simultaneous one-shot voices. */
  maxVoices?: number;
}

export interface Sfx {
  /** Play the sounds for a batch of contact events (from `extractContactEvents`). `when` is in context time. */
  onEvents(events: readonly ContactEvent[], when?: number): void;
  /** One event. */
  play(e: ContactEvent, when?: number): void;
  /** A soft rubber foot on the hard floor. `speed` is the closing speed in m/s. */
  footstep(force: number, speed?: number, side?: 'left' | 'right', when?: number): void;
  /** A wind gust: filtered noise, scaled by the peak force in N, lasting `seconds`. */
  wind(peakForce: number, seconds: number, when?: number): void;
  /** The floor jack goes off. */
  jack(when?: number): void;
  /** Set one continuous slide level (0..1). Default kind: scraping on the floor. */
  setSlide(level: number, kind?: SlideKind): void;
  /** Set all continuous levels at once, from `ContactFrame.slide`. */
  setSlides(levels: Readonly<Partial<SlideLevels>>): void;
  /** The robot's joint motors, 0..1 (how fast its joints move). 0: silent. */
  setMotors(level: number): void;
  /** Fade everything out (new round, mute). */
  stopAll(): void;
  /** Number of one-shot voices currently scheduled or sounding. */
  readonly activeVoices: number;
  dispose(): void;
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 0..1 loudness of a contact. Force on a log scale (15 N is a whisper, 3000 N a full crash) mixed with the
 * closing speed (6 m/s is a hard hit). A force jump with no closing speed leans on the force alone.
 */
export function contactLevel(force: number, speed: number): number {
  const f = clamp01(Math.log(Math.max(force, 1) / 15) / Math.log(3000 / 15));
  const s = clamp01(speed / 6);
  return speed > 0 ? clamp01(0.6 * f + 0.4 * s) : 0.8 * f;
}

/** Loudness curve: amplitude grows faster than the level, with a small floor so a real touch is still audible. */
const amp = (level: number, max: number) => max * (0.03 + 0.97 * Math.pow(level, 1.5));

interface Voice {
  end: number;
  level: number;
  gain: GainNode;
  srcs: AudioScheduledSourceNode[];
}

interface Loop {
  gain: GainNode;
  srcs: AudioScheduledSourceNode[];
  /** Update the sound parameters for a level. */
  set(level: number, now: number): void;
  zeroSince: number;
}

interface FilterSpec {
  type: BiquadFilterType;
  f: number;
  /** Optional end frequency: the filter glides there with time constant `glide`. */
  f1?: number;
  glide?: number;
  q?: number;
}

export function createSfx(opts: SfxOptions = {}): Sfx {
  const rng = mulberry32(opts.seed ?? 0x5fe0);
  const rnd = (a: number, b: number) => a + (b - a) * rng();
  const maxVoices = opts.maxVoices ?? 12;

  let ctx: BaseAudioContext | null = null;
  let bus: GainNode | null = null;
  let white: AudioBuffer | null = null;
  let pink: AudioBuffer | null = null;
  const voices: Voice[] = [];
  type LoopKind = SlideKind | 'motors';
  const loops = new Map<LoopKind, Loop>();
  const wanted: Record<LoopKind, number> = { drag: 0, ice: 0, banana: 0, scrape: 0, vacuum: 0, motors: 0 };

  function setup(): BaseAudioContext {
    if (ctx) return ctx;
    const shared = opts.ctx ? null : audio();
    const c = opts.ctx ?? shared!.ctx;
    const out = opts.out ?? shared!.sfx;
    ctx = c;
    bus = c.createGain();
    bus.gain.value = 0.9;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -9;
    comp.knee.value = 10;
    comp.ratio.value = 6;
    comp.attack.value = 0.002;
    comp.release.value = 0.12;
    const clip = c.createWaveShaper();
    const N = 2049;
    const curve = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const x = (i / (N - 1)) * 2 - 1;
      const a = Math.abs(x);
      // Linear up to 0.6, then a smooth knee that tops out at 0.97.
      const y = a < 0.6 ? a : 0.6 + 0.37 * Math.tanh((a - 0.6) / 0.37);
      curve[i] = Math.sign(x) * y;
    }
    clip.curve = curve;
    clip.oversample = '2x';
    bus.connect(comp);
    comp.connect(clip);
    clip.connect(out);
    // 2 s of white noise and pink noise (Paul Kellet's filter), shared by every voice.
    const len = Math.floor(c.sampleRate * 2);
    white = c.createBuffer(1, len, c.sampleRate);
    pink = c.createBuffer(1, len, c.sampleRate);
    const w = white.getChannelData(0);
    const p = pink.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const x = rng() * 2 - 1;
      w[i] = x;
      b0 = 0.99886 * b0 + x * 0.0555179;
      b1 = 0.99332 * b1 + x * 0.0750759;
      b2 = 0.969 * b2 + x * 0.153852;
      b3 = 0.8665 * b3 + x * 0.3104856;
      b4 = 0.55 * b4 + x * 0.5329522;
      b5 = -0.7616 * b5 - x * 0.016898;
      p[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + x * 0.5362) * 0.11;
      b6 = x * 0.115926;
    }
    return c;
  }

  /** True if sounds may be scheduled. A real context that has not been unlocked yet is ignored (iOS). */
  function live(): boolean {
    const c = setup();
    if (c.state === 'closed') return false;
    const offline = 'startRendering' in c;
    return offline || c.state === 'running';
  }

  const nowOf = (when?: number) => Math.max(ctx!.currentTime, when ?? 0) + 0.004;

  function kill(v: Voice, now: number): void {
    v.gain.gain.cancelScheduledValues(now);
    v.gain.gain.setTargetAtTime(0, now, 0.004);
    for (const s of v.srcs) {
      try { s.stop(now + 0.03); } catch { /* already stopped */ }
    }
    v.end = now + 0.03;
  }

  /** Reserve a voice slot. Returns null if the pool is full of louder sounds. */
  function alloc(t: number, dur: number, level: number, pan = 0): Voice | null {
    const c = ctx!;
    const now = c.currentTime;
    for (let i = voices.length - 1; i >= 0; i--) if (voices[i]!.end < now) voices.splice(i, 1);
    if (voices.length >= maxVoices) {
      let q = 0;
      for (let i = 1; i < voices.length; i++) if (voices[i]!.level < voices[q]!.level) q = i;
      if (voices[q]!.level >= level) return null;
      kill(voices[q]!, Math.max(now, t));
      voices.splice(q, 1);
    }
    const g = c.createGain();
    let last: AudioNode = g;
    if (pan !== 0 && typeof c.createStereoPanner === 'function') {
      const p = c.createStereoPanner();
      p.pan.value = pan;
      g.connect(p);
      last = p;
    }
    last.connect(bus!);
    const v: Voice = { end: t + dur, level, gain: g, srcs: [] };
    voices.push(v);
    return v;
  }

  function start(v: Voice, s: AudioScheduledSourceNode, t0: number, t1: number): void {
    s.start(t0);
    s.stop(t1);
    v.srcs.push(s);
    s.addEventListener('ended', () => s.disconnect());
  }

  /** Filtered noise burst with an attack/decay envelope. */
  function noise(v: Voice, t: number, o: { pink?: boolean; filters: FilterSpec[]; gain: number; attack?: number; tau: number }): void {
    const c = ctx!;
    const src = c.createBufferSource();
    src.buffer = o.pink ? pink : white;
    src.loop = true;
    let last: AudioNode = src;
    for (const f of o.filters) {
      const b = c.createBiquadFilter();
      b.type = f.type;
      b.frequency.setValueAtTime(f.f, t);
      if (f.f1 !== undefined) b.frequency.setTargetAtTime(f.f1, t, f.glide ?? 0.05);
      b.Q.value = f.q ?? 0.7;
      last.connect(b);
      last = b;
    }
    const e = c.createGain();
    const a = o.attack ?? 0.002;
    e.gain.setValueAtTime(0, t);
    e.gain.linearRampToValueAtTime(o.gain, t + a);
    e.gain.setTargetAtTime(0, t + a, o.tau);
    last.connect(e);
    e.connect(v.gain);
    src.start(t, rng() * 1.5);
    src.stop(t + a + o.tau * 8);
    v.srcs.push(src);
    src.addEventListener('ended', () => e.disconnect());
  }

  /** Oscillator with an optional exponential glide and an attack/decay envelope. */
  function tone(v: Voice, t: number, o: { type?: OscillatorType; f0: number; f1?: number; glide?: number; gain: number; attack?: number; tau: number; vib?: { hz: number; depth: number; tau: number } }): void {
    const c = ctx!;
    const osc = c.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(o.f0, t);
    if (o.f1 !== undefined) osc.frequency.setTargetAtTime(o.f1, t, o.glide ?? 0.03);
    const e = c.createGain();
    const a = o.attack ?? 0.002;
    e.gain.setValueAtTime(0, t);
    e.gain.linearRampToValueAtTime(o.gain, t + a);
    e.gain.setTargetAtTime(0, t + a, o.tau);
    osc.connect(e);
    e.connect(v.gain);
    const end = t + a + o.tau * 8;
    if (o.vib) {
      const lfo = c.createOscillator();
      lfo.frequency.value = o.vib.hz;
      const d = c.createGain();
      d.gain.setValueAtTime(o.f0 * o.vib.depth, t);
      d.gain.setTargetAtTime(0, t, o.vib.tau);
      lfo.connect(d);
      d.connect(osc.frequency);
      lfo.start(t);
      lfo.stop(end);
      v.srcs.push(lfo);
    }
    osc.start(t);
    osc.stop(end);
    v.srcs.push(osc);
    osc.addEventListener('ended', () => e.disconnect());
  }

  /** A struck object: a set of decaying sine partials. */
  function modal(v: Voice, t: number, o: { base: number; ratios: readonly number[]; amps: readonly number[]; tau: number; gain: number; detune?: number }): void {
    for (let k = 0; k < o.ratios.length; k++) {
      const f = o.base * o.ratios[k]! * rnd(0.985, 1.015);
      const tau = o.tau / (1 + 0.55 * k);
      tone(v, t, { f0: f, gain: o.gain * o.amps[k]!, attack: 0.0012, tau });
      if (o.detune) tone(v, t, { f0: f * (1 + o.detune), gain: o.gain * o.amps[k]! * 0.6, attack: 0.0012, tau });
    }
  }

  // ---------- one-shot effects: each takes the 0..1 level and builds its nodes into voice v at time t ----------

  function footstep(v: Voice, t: number, l: number): void {
    const f = rnd(92, 108) * (1 + 0.3 * l);
    tone(v, t, { f0: f * 1.7, f1: f * 0.62, glide: 0.028, gain: 1, attack: 0.0025, tau: 0.04 + 0.03 * l }); // rubber body thud
    noise(v, t, { pink: true, filters: [{ type: 'lowpass', f: 700 + 2200 * l, q: 0.7 }], gain: 0.55, attack: 0.0015, tau: 0.016 + 0.01 * l }); // sole slap
    noise(v, t, { filters: [{ type: 'bandpass', f: rnd(2200, 3200), q: 1.2 }], gain: 0.1 * l, attack: 0.001, tau: 0.006 }); // faint grit
  }

  function bodyHit(v: Voice, t: number, l: number): void {
    tone(v, t, { f0: rnd(72, 86) * (1 + 0.15 * l), f1: 36, glide: 0.05, gain: 1, attack: 0.003, tau: 0.07 + 0.1 * l }); // floor thump
    noise(v, t, { pink: true, filters: [{ type: 'lowpass', f: 380 + 500 * l, q: 0.7 }], gain: 0.7, attack: 0.002, tau: 0.05 + 0.05 * l });
    // metallic clatter of the robot body: inharmonic partials, more of them and longer the harder it hits
    const ratios = [1, 1.47, 2.09, 2.56, 3.12, 3.95, 4.7, 5.6];
    const n = 2 + Math.round(l * 5);
    const base = rnd(640, 1100);
    modal(v, t + 0.002, {
      base, ratios: ratios.slice(0, n), amps: [1, 0.8, 0.62, 0.5, 0.4, 0.3, 0.22, 0.16].slice(0, n),
      tau: 0.03 + 0.08 * l, gain: 0.22 * Math.pow(l, 0.8), detune: 0.004,
    });
    const rattles = 1 + Math.round(l * 4);
    for (let i = 0; i < rattles; i++) {
      noise(v, t + 0.015 + i * rnd(0.018, 0.035), {
        filters: [{ type: 'bandpass', f: rnd(2400, 5200), q: 2.5 }], gain: 0.22 * l * (1 - i / (rattles + 1)), attack: 0.0012, tau: 0.01,
      });
    }
  }

  function robotRobot(v: Voice, t: number, l: number): void {
    modal(v, t, { base: rnd(1100, 1700), ratios: [1, 1.52, 2.4, 3.3], amps: [1, 0.7, 0.45, 0.3], tau: 0.03 + 0.04 * l, gain: 0.4, detune: 0.005 });
    noise(v, t, { filters: [{ type: 'highpass', f: 2500 }], gain: 0.3, attack: 0.001, tau: 0.005 });
    tone(v, t, { f0: 190, f1: 110, glide: 0.02, gain: 0.35, tau: 0.03 });
  }

  /** Ball: dense and heavy, a dull short thud with no bounce in its voice. `floor`: lower. */
  function ball(v: Voice, t: number, l: number, floor: boolean): void {
    const base = rnd(118, 140) * (floor ? 0.8 : 1) * (1 + 0.15 * l);
    tone(v, t, { f0: base * 1.9, f1: base * 0.6, glide: 0.03, gain: 1, attack: 0.002, tau: 0.05 + 0.06 * l });
    tone(v, t, { f0: base * 3.1, f1: base * 1.8, glide: 0.02, gain: 0.35, attack: 0.002, tau: 0.02 });
    noise(v, t, { pink: true, filters: [{ type: 'lowpass', f: 900 + 1500 * l }], gain: 0.6, attack: 0.0012, tau: 0.016 + 0.01 * l });
  }

  /** Frying pan: a ringing metal plate (inharmonic partials with a faint beat) plus a dull knock. */
  function pan(v: Voice, t: number, l: number, floor: boolean): void {
    const base = rnd(430, 560) * (floor ? 0.85 : 1);
    modal(v, t, {
      base, ratios: [1, 2.32, 4.25, 6.63, 9.38], amps: [1, 0.7, 0.5, 0.33, 0.2],
      tau: 0.1 + 0.28 * l, gain: 0.34, detune: 0.0035,
    });
    noise(v, t, { filters: [{ type: 'bandpass', f: 1900, q: 0.9 }], gain: 0.55, attack: 0.0008, tau: 0.006 });
    tone(v, t, { f0: 170, f1: 95, glide: 0.025, gain: 0.55, tau: 0.04 });
  }

  /** Cake: a heavy block of steel. A thick, short clank with a low knock under it. */
  function cake(v: Voice, t: number, l: number, floor: boolean): void {
    modal(v, t, { base: rnd(250, 300) * (floor ? 0.88 : 1), ratios: [1, 1.58, 2.76, 4.1, 5.4], amps: [1, 0.75, 0.5, 0.3, 0.18], tau: 0.05 + 0.09 * l, gain: 0.36, detune: 0.005 });
    tone(v, t, { f0: 130, f1: 62, glide: 0.035, gain: 0.8, attack: 0.002, tau: 0.05 });
    noise(v, t, { filters: [{ type: 'bandpass', f: 1500, q: 0.8 }], gain: 0.5, attack: 0.0008, tau: 0.008 });
  }

  /** Fish: a slim steel bar. A clear ring, then the tail rattles once. */
  function fish(v: Voice, t: number, l: number, floor: boolean): void {
    const base = rnd(760, 900) * (floor ? 0.9 : 1);
    modal(v, t, { base, ratios: [1, 2.76, 5.4], amps: [1, 0.55, 0.25], tau: 0.07 + 0.16 * l, gain: 0.42, detune: 0.003 });
    noise(v, t, { filters: [{ type: 'bandpass', f: floor ? 2100 : 2600, q: 0.9 }], gain: 0.6, attack: 0.0008, tau: 0.006 + 0.004 * l });
    tone(v, t, { f0: 180, f1: 90, glide: 0.03, gain: 0.5, attack: 0.002, tau: 0.03 });
    modal(v, t + 0.055, { base: base * 1.31, ratios: [1, 2.4], amps: [1, 0.4], tau: 0.03, gain: 0.12 });
  }

  /** Robot vacuum cleaner bumped: a hollow steel lid. */
  function vacuumBump(v: Voice, t: number, l: number): void {
    modal(v, t, { base: rnd(270, 340), ratios: [1, 1.8, 2.9, 4.2], amps: [1, 0.6, 0.35, 0.2], tau: 0.07, gain: 0.45, detune: 0.006 });
    noise(v, t, { pink: true, filters: [{ type: 'lowpass', f: 800 + 600 * l }], gain: 0.6, attack: 0.001, tau: 0.02 });
    tone(v, t, { f0: 120, f1: 70, glide: 0.03, gain: 0.7, tau: 0.04 });
  }

  /** A foot meets the banana: thin steel shifts under the sole. */
  function peel(v: Voice, t: number): void {
    modal(v, t, { base: rnd(520, 620), ratios: [1, 1.9, 3.3], amps: [1, 0.6, 0.35], tau: 0.03, gain: 0.35, detune: 0.006 });
    noise(v, t, { pink: true, filters: [{ type: 'bandpass', f: 1500, f1: 700, glide: 0.04, q: 1 }], gain: 0.9, attack: 0.003, tau: 0.035 });
    tone(v, t, { f0: 150, f1: 90, glide: 0.04, gain: 0.5, attack: 0.003, tau: 0.04 });
  }

  /** Bowling ball: a hard, dense knock with a low roll behind it. */
  function bowl(v: Voice, t: number, l: number, floor: boolean): void {
    const base = rnd(205, 235) * (floor ? 0.7 : 1);
    tone(v, t, { f0: base * 1.8, f1: base * 0.55, glide: 0.022, gain: 1, attack: 0.0015, tau: 0.045 + 0.05 * l });
    modal(v, t, { base: base * 4.3, ratios: [1, 1.7, 2.6], amps: [1, 0.5, 0.3], tau: 0.018, gain: 0.35 });
    noise(v, t, { pink: true, filters: [{ type: 'lowpass', f: 420 }], gain: 0.5, attack: 0.01, tau: 0.12 });
  }

  /** Crate: a wooden box, short and hollow. */
  function crate(v: Voice, t: number, l: number, floor: boolean): void {
    const base = rnd(165, 195) * (floor ? 0.85 : 1);
    modal(v, t, { base, ratios: [1, 1.61, 2.43, 3.7], amps: [1, 0.8, 0.5, 0.25], tau: 0.035 + 0.02 * l, gain: 0.55 });
    noise(v, t, { pink: true, filters: [{ type: 'bandpass', f: 850, q: 0.8 }], gain: 0.8, attack: 0.001, tau: 0.014 });
    tone(v, t, { f0: 110, f1: 58, glide: 0.03, gain: 0.8, attack: 0.002, tau: 0.06 });
  }

  /** The steel bar at the shin: a tube that rings. */
  function bar(v: Voice, t: number, l: number): void {
    modal(v, t, { base: rnd(610, 680), ratios: [1, 2.76, 5.4, 8.9], amps: [1, 0.6, 0.35, 0.15], tau: 0.1 + 0.2 * l, gain: 0.36, detune: 0.003 });
    noise(v, t, { filters: [{ type: 'bandpass', f: 2800, q: 1 }], gain: 0.5, attack: 0.0008, tau: 0.005 });
    tone(v, t, { f0: 160, f1: 90, glide: 0.03, gain: 0.5, tau: 0.03 });
  }

  /** The jack fires: compressed air and a steel stop. */
  function jackFire(v: Voice, t: number): void {
    noise(v, t, { filters: [{ type: 'bandpass', f: 3400, f1: 900, glide: 0.09, q: 0.7 }], gain: 0.9, attack: 0.004, tau: 0.09 });
    tone(v, t, { f0: 210, f1: 58, glide: 0.03, gain: 1, attack: 0.002, tau: 0.09 });
    modal(v, t + 0.03, { base: 420, ratios: [1, 1.9, 3.1], amps: [1, 0.5, 0.3], tau: 0.05, gain: 0.3 });
  }

  /** The weight on the cable: the heaviest thing in the hall. */
  function weight(v: Voice, t: number, l: number): void {
    tone(v, t, { f0: 118, f1: 44, glide: 0.04, gain: 1, attack: 0.002, tau: 0.12 + 0.1 * l });
    modal(v, t, { base: rnd(330, 370), ratios: [1, 1.52, 2.61, 3.9, 5.1], amps: [1, 0.7, 0.5, 0.3, 0.2], tau: 0.08 + 0.14 * l, gain: 0.32, detune: 0.004 });
    noise(v, t, { pink: true, filters: [{ type: 'lowpass', f: 1200 }], gain: 0.6, attack: 0.001, tau: 0.025 });
  }

  /** A foot meets the ice patch: a crisp tick. */
  function iceTick(v: Voice, t: number): void {
    noise(v, t, { filters: [{ type: 'highpass', f: 3000 }], gain: 0.9, attack: 0.0006, tau: 0.006 });
    modal(v, t, { base: rnd(2300, 2700), ratios: [1, 1.6], amps: [1, 0.5], tau: 0.02, gain: 0.35 });
    tone(v, t, { f0: 210, f1: 140, glide: 0.02, gain: 0.5, tau: 0.03 });
  }

  /** Per effect: one-shot builder, duration (s) and the amplitude ceiling. */
  function pick(pair: ContactPair, item: ItemKind | undefined): { dur: number; max: number; build: (v: Voice, t: number, l: number) => void } | null {
    switch (pair) {
      case 'foot-floor':
        return { dur: 0.3, max: 0.75, build: footstep };
      case 'robot-floor':
        return { dur: 0.9, max: 0.8, build: bodyHit };
      case 'robot-robot':
        return { dur: 0.3, max: 0.28, build: robotRobot };
      default: {
        const floor = pair.startsWith('item-floor');
        switch (item) {
          case 'ball': return { dur: 0.7, max: floor ? 0.5 : 0.6, build: (v, t, l) => ball(v, t, l, floor) };
          case 'pan': return { dur: 1.2, max: 0.7, build: (v, t, l) => pan(v, t, l, floor) };
          case 'cake': return { dur: 0.6, max: 0.5, build: (v, t, l) => cake(v, t, l, floor) };
          case 'fish': return { dur: 0.5, max: 0.55, build: (v, t, l) => fish(v, t, l, floor) };
          case 'vacuum': return { dur: 0.4, max: floor ? 0.12 : 0.35, build: vacuumBump };
          case 'banana': return floor ? null : { dur: 0.5, max: 0.22, build: (v, t) => peel(v, t) };
          case 'ice': return floor ? null : { dur: 0.3, max: 0.25, build: (v, t) => iceTick(v, t) };
          case 'bowl': return { dur: 0.9, max: floor ? 0.35 : 0.65, build: (v, t, l) => bowl(v, t, l, floor) };
          case 'crate': return { dur: 0.6, max: 0.6, build: (v, t, l) => crate(v, t, l, floor) };
          case 'bar': return { dur: 1.0, max: 0.55, build: bar };
          case 'swing': return { dur: 1.2, max: 0.8, build: weight };
          default: return null;
        }
      }
    }
  }

  function play(e: ContactEvent, when?: number): void {
    if (!live()) return;
    const spec = pick(e.pair, e.item);
    if (!spec) return;
    const level = contactLevel(e.normalForce, e.relativeSpeed);
    if (level < 0.015) return;
    const t = nowOf(when);
    const pan = e.pair === 'foot-floor' ? (e.side === 'left' ? -0.2 : 0.2) : 0;
    const v = alloc(t, spec.dur, level, pan);
    if (!v) return;
    v.gain.gain.value = amp(level, spec.max);
    spec.build(v, t, level);
  }

  /** The floor jack goes off (it is a force, not a contact, so the game reports it). */
  function jack(when?: number): void {
    if (!live()) return;
    const t = nowOf(when);
    const v = alloc(t, 0.7, 0.9);
    if (!v) return;
    v.gain.gain.value = 0.6;
    jackFire(v, t);
  }

  // ---------- wind ----------

  function wind(peakForce: number, seconds: number, when?: number): void {
    if (!live()) return;
    const c = ctx!;
    const k = clamp01(peakForce / 150);
    if (k <= 0 || seconds <= 0) return;
    const t = nowOf(when);
    const v = alloc(t, seconds + 0.6, 0.3 + 0.7 * k);
    if (!v) return;
    v.gain.gain.value = 0.05 + 0.75 * Math.pow(k, 1.2);
    const up = seconds * 0.3, hold = seconds * 0.4, down = seconds * 0.3;
    const env = c.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(1, t + up);
    env.gain.setValueAtTime(1, t + up + hold);
    env.gain.linearRampToValueAtTime(0, t + up + hold + down + 0.3);
    env.connect(v.gain);
    const layer = (buf: AudioBuffer | null, f0: number, f1: number, q: number, g: number) => {
      const src = c.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const hp = c.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 90;
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(f0, t);
      bp.frequency.linearRampToValueAtTime(f1, t + up + hold * 0.5);
      bp.frequency.linearRampToValueAtTime(f0 * 0.8, t + seconds + 0.3);
      bp.Q.value = q;
      const lg = c.createGain();
      lg.gain.value = g;
      // slow flutter: gusts are never steady
      const lfo = c.createOscillator();
      lfo.frequency.value = rnd(2.5, 4.5);
      const ld = c.createGain();
      ld.gain.value = g * 0.2;
      lfo.connect(ld);
      ld.connect(lg.gain);
      src.connect(hp);
      hp.connect(bp);
      bp.connect(lg);
      lg.connect(env);
      const end = t + seconds + 0.6;
      src.start(t, rng() * 1.5);
      src.stop(end);
      lfo.start(t);
      lfo.stop(end);
      v.srcs.push(src, lfo);
    };
    layer(pink, 320 + 150 * k, 700 + 500 * k, 0.8, 1);
    layer(white, 1800, 2600 + 800 * k, 0.5, 0.18);
  }

  // ---------- continuous loops ----------

  function loopNoise(buf: AudioBuffer | null): AudioBufferSourceNode {
    const s = ctx!.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    s.start(0, rng() * 1.5);
    return s;
  }

  function makeLoop(kind: LoopKind): Loop {
    const c = ctx!;
    const out = c.createGain();
    out.gain.value = 0;
    out.connect(bus!);
    const srcs: AudioScheduledSourceNode[] = [];
    const t0 = c.currentTime;
    const lfoStart = (hz: number, depth: number, into: AudioParam): void => {
      const lfo = c.createOscillator();
      lfo.frequency.value = hz;
      const d = c.createGain();
      d.gain.value = depth;
      lfo.connect(d);
      d.connect(into);
      lfo.start(t0);
      srcs.push(lfo);
    };
    const target = (p: AudioParam, v: number, now: number, tau = 0.06) => p.setTargetAtTime(v, now, tau);

    if (kind === 'drag' || kind === 'scrape') {
      // The body dragging on the floor (low, rough) or an item scraping along it (higher, thinner).
      const src = loopNoise(pink);
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 0.8;
      const mod = c.createGain();
      mod.gain.value = 0.8;
      lfoStart(kind === 'drag' ? 19 : 31, 0.2, mod.gain); // stick-slip texture
      src.connect(bp);
      bp.connect(mod);
      mod.connect(out);
      srcs.push(src);
      const base = kind === 'drag' ? 420 : 900;
      return { gain: out, srcs, zeroSince: -1, set: (l, now) => { target(bp.frequency, base + 900 * l, now); target(out.gain, (kind === 'drag' ? 0.36 : 0.26) * Math.pow(l, 1.3), now); } };
    }
    if (kind === 'ice') {
      // A skate-like hiss: bright noise that climbs with speed.
      const src = loopNoise(white);
      const hp = c.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 2200;
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 0.6;
      src.connect(hp);
      hp.connect(bp);
      bp.connect(out);
      srcs.push(src);
      return { gain: out, srcs, zeroSince: -1, set: (l, now) => { target(bp.frequency, 4200 + 2500 * l, now); target(out.gain, 0.1 * Math.pow(l, 1.2), now); } };
    }
    if (kind === 'banana') {
      // Steel slipping on the floor under a foot: a narrow scrape with a stick-slip rasp.
      const src = loopNoise(white);
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 7;
      const am = c.createGain();
      am.gain.value = 0.6;
      lfoStart(43, 0.35, am.gain);
      src.connect(bp);
      bp.connect(am);
      am.connect(out);
      srcs.push(src);
      return { gain: out, srcs, zeroSince: -1, set: (l, now) => { target(bp.frequency, 1300 + 1100 * l, now, 0.04); target(out.gain, 0.34 * Math.pow(l, 1.1), now); } };
    }
    if (kind === 'motors') {
      // Many small gearboxes: two close tones and a trace of gear noise. They rise with the speed of the joints.
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 900;
      const tones = [1, 1.013, 2.02].map((k, i) => {
        const o = c.createOscillator();
        o.type = 'triangle';
        o.frequency.value = 150 * k;
        const g = c.createGain();
        g.gain.value = [0.5, 0.5, 0.22][i]!;
        o.connect(g).connect(lp);
        o.start(t0);
        srcs.push(o);
        return { o, k };
      });
      lp.connect(out);
      const src = loopNoise(white);
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 3;
      const ng = c.createGain();
      ng.gain.value = 0.35;
      src.connect(bp);
      bp.connect(ng);
      ng.connect(out);
      srcs.push(src);
      return {
        gain: out, srcs, zeroSince: -1,
        set: (l, now) => {
          for (const { o, k } of tones) target(o.frequency, (130 + 170 * l) * k, now, 0.05);
          target(bp.frequency, 1500 + 1300 * l, now, 0.05);
          target(out.gain, 0.055 * Math.pow(l, 0.8), now, l > 0 ? 0.05 : 0.12);
        },
      };
    }
    // vacuum: motor hum with a fan whine, quiet
    const o1 = c.createOscillator();
    o1.type = 'sawtooth';
    o1.frequency.value = 108;
    const o2 = c.createOscillator();
    o2.type = 'sawtooth';
    o2.frequency.value = 109.3;
    const o3 = c.createOscillator();
    o3.type = 'sine';
    o3.frequency.value = 216;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 650;
    const mix = c.createGain();
    mix.gain.value = 0.5;
    o1.connect(lp);
    o2.connect(lp);
    o3.connect(lp);
    lp.connect(mix);
    mix.connect(out);
    for (const o of [o1, o2, o3]) {
      o.start(t0);
      srcs.push(o);
    }
    const fan = loopNoise(white);
    const fb = c.createBiquadFilter();
    fb.type = 'bandpass';
    fb.frequency.value = 2800;
    fb.Q.value = 3;
    const fg = c.createGain();
    fg.gain.value = 0.18;
    fan.connect(fb);
    fb.connect(fg);
    fg.connect(out);
    srcs.push(fan);
    return {
      gain: out, srcs, zeroSince: -1,
      set: (l, now) => {
        const f = 100 + 28 * l;
        target(o1.frequency, f, now, 0.15);
        target(o2.frequency, f * 1.012, now, 0.15);
        target(o3.frequency, f * 2, now, 0.15);
        target(fb.frequency, 2400 + 900 * l, now, 0.15);
        target(out.gain, 0.06 * Math.min(1, l * 1.5), now, 0.12);
      },
    };
  }

  function updateLoops(): void {
    if (!ctx && !Object.values(wanted).some((l) => l > 0.004)) return;
    const now = setup().currentTime;
    for (const kind of Object.keys(wanted) as LoopKind[]) {
      const l = clamp01(wanted[kind]);
      let lp = loops.get(kind);
      if (l > 0.004 && !lp) {
        if (!live()) continue;
        lp = makeLoop(kind);
        loops.set(kind, lp);
      }
      if (!lp) continue;
      lp.set(l, now);
      if (l > 0.004) lp.zeroSince = -1;
      else if (lp.zeroSince < 0) lp.zeroSince = now;
      else if (now - lp.zeroSince > 0.8) {
        // silent for a while: release the nodes
        for (const s of lp.srcs) {
          try { s.stop(now + 0.05); } catch { /* already stopped */ }
        }
        lp.gain.gain.cancelScheduledValues(now);
        lp.gain.gain.setTargetAtTime(0, now, 0.01);
        const g = lp.gain;
        lp.srcs[0]?.addEventListener('ended', () => g.disconnect());
        loops.delete(kind);
      }
    }
  }

  return {
    onEvents(events, when) {
      for (const e of events) play(e, when);
    },
    play,
    footstep(force, speed = 0.5, side, when) {
      play({ pair: 'foot-floor', normalForce: force, relativeSpeed: speed, impulse: force * 0.02, pos: [0, 0, 0], tick: 0, side }, when);
    },
    wind,
    setSlide(level, kind = 'drag') {
      wanted[kind] = level;
      updateLoops();
    },
    setSlides(levels) {
      for (const k of Object.keys(levels) as SlideKind[]) wanted[k] = levels[k] ?? 0;
      updateLoops();
    },
    setMotors(level) {
      wanted.motors = level;
      updateLoops();
    },
    stopAll() {
      if (!ctx) return;
      const now = ctx.currentTime;
      for (const v of voices) kill(v, now);
      voices.length = 0;
      for (const k of Object.keys(wanted) as LoopKind[]) wanted[k] = 0;
      for (const lp of loops.values()) lp.set(0, now);
    },
    jack,
    get activeVoices() {
      if (!ctx) return 0;
      const now = ctx.currentTime;
      return voices.filter((v) => v.end >= now).length;
    },
    dispose() {
      if (!ctx) return;
      this.stopAll();
      for (const lp of loops.values()) {
        for (const s of lp.srcs) {
          try { s.stop(); } catch { /* already stopped */ }
        }
      }
      loops.clear();
      bus?.disconnect();
      ctx = null;
    },
  };
}
