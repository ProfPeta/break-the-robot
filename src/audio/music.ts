/**
 * Music player with two modes and a separate mute.
 *
 *  - 'classical' (default): short loops of public-domain pieces (see music-scores.ts and MUSIC.md), played
 *    by our own synthesized piano and string pad. Pieces follow one another, each looping twice.
 *  - 'lab': quiet laboratory ambience (room tone, faint HVAC, now and then a distant electronic sound).
 *
 * Everything is synthesized at run time; nothing is downloaded and no recording is used. Notes are scheduled
 * on the AudioContext clock by a look-ahead scheduler (a timer only wakes it up, it never decides timing),
 * so loops are sample-accurate. Switching modes crossfades. The shared context and buses come from
 * `context.ts`; the mute is `setMuted` from there (it also silences the sound effects).
 *
 * Wiring: `const music = createMusic();` once; call `music.start()` inside the first user gesture; then
 * `music.setMode('lab' | 'classical')` and `music.setMuted(bool)` from the UI. `renderOffline` renders a
 * piece or the lab ambience to an AudioBuffer (tests, trailer).
 */
import { setMuted as setContextMuted, unlockAudio } from './context';
import { PIECES, type Piece } from './music-scores';
import { createChain, labBlip, labTimeline, startLabBeds, Synth, type Chain } from './music-synth';

export { PIECES, type Piece } from './music-scores';

export type MusicMode = 'classical' | 'lab';

export interface LabAmbience {
  readonly kind: 'lab';
  readonly id: 'lab';
  readonly title: string;
  /** The timeline of distant electronic sounds repeats with this period. */
  readonly cycleSeconds: number;
  readonly level: number;
}
export const LAB_AMBIENCE: LabAmbience = { kind: 'lab', id: 'lab', title: 'Laboratory ambience', cycleSeconds: 96, level: 0.17 };

export type MusicSource = Piece | LabAmbience;

/** Length of one loop of a source, in seconds. */
export function loopSeconds(src: MusicSource): number {
  return src.kind === 'lab' ? src.cycleSeconds : (src.loopBeats * 60) / src.bpm;
}

// ---------------------------------------------------------------------------------------------------------
// Scheduling
// ---------------------------------------------------------------------------------------------------------

interface TimedEvent { readonly t: number; readonly play: (when: number) => void }
interface Cycle { readonly seconds: number; readonly events: readonly TimedEvent[] }

/** Overall trim applied to every instrument (piece.level fine-tunes each piece on top of this). */
const CLASSICAL_TRIM = 0.3;

function pieceCycle(piece: Piece, synth: Synth): Cycle {
  const spb = 60 / piece.bpm;
  const events: TimedEvent[] = [];
  for (const part of piece.parts) {
    for (const [midi, start, dur, vel] of part.notes) {
      const d = dur * spb;
      events.push({
        t: start * spb,
        play: part.instrument === 'piano'
          ? (when) => synth.piano(when, midi, d, vel, piece.level * CLASSICAL_TRIM, piece.sustain)
          : (when) => synth.strings(when, midi, d, vel, piece.level * CLASSICAL_TRIM),
      });
    }
  }
  events.sort((a, b) => a.t - b.t);
  return { seconds: loopSeconds(piece), events };
}

function labCycle(lab: LabAmbience, ctx: BaseAudioContext, dest: AudioNode): Cycle {
  const events = labTimeline(lab.cycleSeconds).map((e) => ({
    t: e.t,
    play: (when: number) => labBlip(ctx, dest, when, e.kind, lab.level * 3),
  }));
  return { seconds: lab.cycleSeconds, events };
}

/**
 * Plays a chain of cycles end to end. `pump(horizon)` schedules every event that falls before `horizon` (in
 * AudioContext time). Events whose time has already passed by more than a moment (a starved timer, for
 * instance in a background tab) are skipped instead of being played in a burst.
 */
class Sequencer {
  private cycle: Cycle;
  private idx = 0;
  private origin: number;

  constructor(private readonly nextCycle: () => Cycle, startAt: number) {
    this.origin = startAt;
    this.cycle = nextCycle();
  }

  pump(horizon: number, now: number): void {
    for (;;) {
      if (this.idx >= this.cycle.events.length) {
        this.origin += this.cycle.seconds;
        this.cycle = this.nextCycle();
        this.idx = 0;
        if (this.origin >= horizon) return;
        continue;
      }
      const ev = this.cycle.events[this.idx]!;
      const when = this.origin + ev.t;
      if (when >= horizon) return;
      if (when >= now - 0.03) ev.play(Math.max(when, now));
      this.idx++;
    }
  }
}

// ---------------------------------------------------------------------------------------------------------
// Offline rendering
// ---------------------------------------------------------------------------------------------------------

/**
 * Render `seconds` of a piece (looping if it is shorter) or of the lab ambience into an AudioBuffer.
 * Deterministic: the same arguments always give the same samples. Uses the same instruments, reverb and
 * limiter as the live player, at unity gain (no mute, no bus gain).
 */
export async function renderOffline(src: MusicSource | string, seconds: number, sampleRate = 44100): Promise<AudioBuffer> {
  const source = typeof src === 'string' ? (src === 'lab' ? LAB_AMBIENCE : PIECES.find((p) => p.id === src)) : src;
  if (!source) throw new Error(`unknown music source "${String(src)}"`);
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * sampleRate), sampleRate);
  const chain = createChain(ctx, ctx.destination);
  let cycle: () => Cycle;
  if (source.kind === 'lab') {
    startLabBeds(ctx, chain.direct, 0, source.level);
    cycle = () => labCycle(source, ctx, chain.input);
  } else {
    const c = pieceCycle(source, new Synth(ctx, chain.input));
    cycle = () => c;
  }
  new Sequencer(cycle, 0).pump(seconds, -Infinity);
  return ctx.startRendering();
}

// ---------------------------------------------------------------------------------------------------------
// Live player
// ---------------------------------------------------------------------------------------------------------

const LOOKAHEAD = 1.25; // s of audio scheduled ahead; covers a background tab whose timers run once a second
const TICK_MS = 50;
const CROSSFADE = 1.4; // s
const LOOPS_PER_PIECE = 2;

interface Layer {
  /** Every output of the layer; fading the layer fades all of them. */
  readonly gains: readonly GainNode[];
  readonly seq: Sequencer;
  readonly stop: () => void;
}

class Player {
  private readonly chain: Chain;
  private layer: Layer | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pieceIndex: number;
  private loopsLeft = LOOPS_PER_PIECE;
  private current: Piece | null = null;
  private paused = false;
  private disposed = false;

  constructor(private readonly ctx: AudioContext, bus: AudioNode, private mode: MusicMode) {
    this.chain = createChain(ctx, bus);
    this.pieceIndex = Math.floor(Math.random() * PIECES.length);
    this.startLayer(mode, 0.05);
    this.tick();
  }

  nowPlaying(): Piece | null { return this.mode === 'classical' && !this.paused ? this.current : null; }

  setMode(mode: MusicMode): void {
    if (mode === this.mode || this.disposed) return;
    this.mode = mode;
    if (!this.paused) this.crossfadeTo(mode);
  }

  /** Skip to the next piece (classical mode). */
  next(): void {
    if (this.mode !== 'classical' || this.paused || this.disposed) return;
    this.pieceIndex = (this.pieceIndex + 1) % PIECES.length;
    this.loopsLeft = LOOPS_PER_PIECE;
    this.crossfadeTo('classical');
  }

  pause(): void {
    if (this.paused || this.disposed) return;
    this.paused = true;
    this.fadeOut(this.layer, 0.25);
    this.layer = null;
  }

  resume(): void {
    if (!this.paused || this.disposed) return;
    this.paused = false;
    this.loopsLeft = LOOPS_PER_PIECE;
    this.startLayer(this.mode, CROSSFADE);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    this.fadeOut(this.layer, 0.15);
    this.layer = null;
    setTimeout(() => { this.chain.output.disconnect(); this.chain.input.disconnect(); this.chain.direct.disconnect(); }, 500);
  }

  private crossfadeTo(mode: MusicMode): void {
    this.fadeOut(this.layer, CROSSFADE);
    this.startLayer(mode, CROSSFADE);
  }

  private fadeOut(layer: Layer | null, seconds: number): void {
    if (!layer) return;
    const now = this.ctx.currentTime;
    for (const g of layer.gains) {
      g.gain.cancelScheduledValues(now);
      g.gain.setValueAtTime(g.gain.value, now);
      g.gain.linearRampToValueAtTime(0, now + seconds);
    }
    setTimeout(layer.stop, (seconds + 0.5) * 1000);
  }

  private startLayer(mode: MusicMode, fade: number): void {
    const { ctx } = this;
    const now = ctx.currentTime;
    const fadeIn = (g: GainNode) => {
      g.gain.setValueAtTime(0, now);
      g.gain.linearRampToValueAtTime(1, now + fade);
      return g;
    };
    if (mode === 'classical') {
      // Instruments of this layer feed the layer gain, so fading the gain fades every note, even ones already scheduled.
      const gain = fadeIn(ctx.createGain());
      gain.connect(this.chain.input);
      const synth = new Synth(ctx, gain);
      const cycles = new Map<string, Cycle>();
      const seq = new Sequencer(() => {
        if (this.loopsLeft <= 0) {
          this.pieceIndex = (this.pieceIndex + 1) % PIECES.length;
          this.loopsLeft = LOOPS_PER_PIECE;
        }
        this.loopsLeft--;
        const piece = PIECES[this.pieceIndex]!;
        this.current = piece;
        let c = cycles.get(piece.id);
        if (!c) { c = pieceCycle(piece, synth); cycles.set(piece.id, c); }
        return c;
      }, now + 0.15);
      this.layer = { gains: [gain], seq, stop: () => gain.disconnect() };
    } else {
      // Beds skip the reverb (they are already diffuse); the distant electronic sounds go through it.
      const bedGain = fadeIn(ctx.createGain());
      bedGain.connect(this.chain.direct);
      const blipGain = fadeIn(ctx.createGain());
      blipGain.connect(this.chain.input);
      const beds = startLabBeds(ctx, bedGain, now, LAB_AMBIENCE.level);
      const c = labCycle(LAB_AMBIENCE, ctx, blipGain);
      this.current = null;
      this.layer = {
        gains: [bedGain, blipGain],
        seq: new Sequencer(() => c, now + 0.15),
        stop: () => { beds.stop(ctx.currentTime); bedGain.disconnect(); blipGain.disconnect(); },
      };
    }
  }

  private tick = (): void => {
    if (this.disposed) return;
    if (this.layer && !this.paused) {
      const now = this.ctx.currentTime;
      this.layer.seq.pump(now + LOOKAHEAD, now);
    }
    this.timer = setTimeout(this.tick, TICK_MS);
  };
}

// ---------------------------------------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------------------------------------

export interface MusicController {
  /** Call from inside the first user gesture (pointerdown / keydown). Safe to call again. */
  start(): Promise<void>;
  setMode(mode: MusicMode): void;
  getMode(): MusicMode;
  /** Mutes everything (music and sound effects) through the shared master bus. */
  setMuted(muted: boolean): void;
  isMuted(): boolean;
  /** The classical piece now playing, or null (lab mode, not started, paused). */
  nowPlaying(): Piece | null;
  /** Skip to the next piece. */
  next(): void;
  /** Stop making sound without losing the mode (for a hidden tab). */
  pause(): void;
  resume(): void;
  dispose(): void;
}

export function createMusic(initial: { mode?: MusicMode; muted?: boolean } = {}): MusicController {
  let mode: MusicMode = initial.mode ?? 'classical';
  let muted = initial.muted ?? false;
  let player: Player | null = null;
  let starting: Promise<void> | null = null;
  let disposed = false;

  const ctl: MusicController = {
    start() {
      if (disposed) return Promise.resolve();
      starting ??= unlockAudio().then((b) => {
        if (disposed || player) return;
        setContextMuted(muted);
        player = new Player(b.ctx, b.music, mode);
      }, (e) => { starting = null; throw e; }); // not unlocked (no gesture): the caller may try again
      return starting;
    },
    setMode(m) {
      mode = m;
      player?.setMode(m);
    },
    getMode: () => mode,
    setMuted(m) {
      if (m === muted) return; // nothing to do, and no need to create the AudioContext before the first gesture
      muted = m;
      setContextMuted(m);
    },
    isMuted: () => muted,
    nowPlaying: () => player?.nowPlaying() ?? null,
    next: () => player?.next(),
    pause: () => player?.pause(),
    resume: () => player?.resume(),
    dispose() {
      disposed = true;
      player?.dispose();
      player = null;
    },
  };
  // Make the mute effective for the sound effects even before the first gesture (the context stays suspended).
  if (muted) setContextMuted(true);
  return ctl;
}
