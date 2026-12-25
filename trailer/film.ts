/**
 * What a film is: a list of segments laid out on a 60 fps clock. A shot shows a window of one recorded round (with a
 * speed curve and a camera), a card is a title screen. Pure data and maths: no DOM, so the page, the audio plan and the
 * driver can all read the same definition.
 */
import type { CamKey } from './camera';

export const FPS = 60;

/** Simulation seconds per output second, linearly interpolated between keys (time in seconds since the shot started). */
export interface SpeedKey { t: number; v: number }

export interface StripDef {
  chip?: string;
  text: string;
  /** Seconds since the shot started. */
  from: number;
  to: number;
}

export interface ScoreDef {
  trial: string;
  /** Real score of the round, N·s, one decimal. */
  value: string;
  line: string;
  from: number;
}

export interface ShotDef {
  kind: 'shot';
  /** Round file in trailer/rounds (without .json). */
  round: string;
  /** Film time the shot starts, and its length, in seconds (whole frames at 60 fps). */
  at: number;
  dur: number;
  /** Simulation time the shot starts at, seconds. */
  sim0: number;
  speed?: SpeedKey[];
  cam: { landscape: CamKey[]; portrait: CamKey[]; square?: CamKey[] };
  /** Seconds of smoothing of the followed path (default 0.3). */
  sigma?: number;
  strip?: StripDef;
  score?: ScoreDef;
  /** Show the T+ / speed readout (from this shot-time). */
  readout?: { from: number; to: number };
  /** Level trim of this shot's effects (default 1). */
  gain?: number;
  /** Do not play this shot's contact sounds from this shot-time on (e.g. when the next card must start in silence). */
  mute?: boolean;
}

export interface CardDef {
  kind: 'card';
  at: number;
  dur: number;
  /** Seconds after the card appears that the "small taste" line starts to type. */
  tasteAt: number;
}

export type Segment = ShotDef | CardDef;

export interface FilmDef {
  id: string;
  total: number;
  segments: Segment[];
  /** Classical piece, from `at` to `until` (film seconds). The first note falls on `at`. */
  music?: { piece: string; at: number; until: number };
  /** Extra one-shot sounds at film times: the last pan clang of the title card. */
  clangs: { time: number; round: string; gain: number }[];
  /** Mix trims in dB: the music under the effects, and the effects. */
  musicDb?: number;
  sfxDb?: number;
  /** Film time of the frame used for thumbnail.png. */
  thumb?: number;
}

export const frameCount = (f: FilmDef): number => Math.round(f.total * FPS);

/** Which segment is on screen at a film frame. */
export function segmentAt(f: FilmDef, frame: number): Segment | null {
  const t = (frame + 0.5) / FPS;
  for (const s of f.segments) if (t >= s.at && t < s.at + s.dur) return s;
  return null;
}

/** The map from shot time to simulation time of a shot (integral of its speed curve), with the inverse. */
export class TimeMap {
  private readonly table: Float64Array;
  private readonly step = 0.001;
  constructor(private readonly shot: ShotDef) {
    const n = Math.ceil(shot.dur / this.step) + 2;
    this.table = new Float64Array(n);
    this.table[0] = shot.sim0;
    for (let i = 1; i < n; i++) this.table[i] = this.table[i - 1]! + this.speedAt((i - 0.5) * this.step) * this.step;
  }

  speedAt(t: number): number {
    const k = this.shot.speed;
    if (!k || k.length === 0) return 1;
    if (t <= k[0]!.t) return k[0]!.v;
    for (let i = 1; i < k.length; i++) {
      if (t <= k[i]!.t) {
        const a = k[i - 1]!;
        const b = k[i]!;
        return a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t || 1);
      }
    }
    return k[k.length - 1]!.v;
  }

  /** Simulation seconds at shot time `t`. */
  sim(t: number): number {
    const x = Math.max(0, t) / this.step;
    const i = Math.min(this.table.length - 2, Math.floor(x));
    return this.table[i]! + (this.table[i + 1]! - this.table[i]!) * (x - i);
  }

  /** Shot time at simulation time `s` (NaN if the shot does not show it). */
  shotTime(s: number): number {
    const tab = this.table;
    if (s < tab[0]! || s > tab[Math.ceil(this.shot.dur / this.step)]!) return NaN;
    let lo = 0;
    let hi = tab.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (tab[mid]! <= s) lo = mid;
      else hi = mid;
    }
    const span = tab[hi]! - tab[lo]!;
    return (lo + (span > 0 ? (s - tab[lo]!) / span : 0)) * this.step;
  }
}

/** Typing progress 0..1 of a line that starts at `from` and takes `secs`. */
export const typeProgress = (t: number, from: number, secs = 0.35): number => Math.min(1, Math.max(0, (t - from) / secs));
