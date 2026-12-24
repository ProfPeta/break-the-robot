/**
 * Note data for the classical music loops. Everything here was typed in by hand, from knowledge of the
 * public-domain printed scores. No recording, MIDI file or audio file was used or consulted. See MUSIC.md
 * for the licence trail of every piece.
 *
 * Note format: `[midi, startBeat, durationBeats, velocity 0..1]`, where one beat is one quarter note.
 * Pieces are written with a tiny text notation (see `line`) so the source can be proof-read against the score:
 *   `f#4/1` = F-sharp in octave 4 (c4 = middle C = MIDI 60), one beat; `r/.5` = half-beat rest;
 *   `c4+e4+g4/2` = chord; `bb3/1` = B-flat; an optional `@80` sets the velocity to 0.80; `|` is a bar line (ignored).
 */

export type Instrument = 'piano' | 'strings';
export type NoteTuple = readonly [midi: number, start: number, dur: number, vel: number];
export interface Part { readonly instrument: Instrument; readonly notes: readonly NoteTuple[] }

export interface Piece {
  readonly kind: 'classical';
  readonly id: string;
  readonly title: string;
  readonly composer: string;
  readonly work: string;
  readonly year: string;
  /** Quarter notes per minute. */
  readonly bpm: number;
  /** Length of one loop in beats; the last notes ring over the loop point into the first ones. */
  readonly loopBeats: number;
  /** Output trim so that all pieces sit at the same background loudness. */
  readonly level: number;
  /** Piano release time constant in seconds (a crude sustain pedal). */
  readonly sustain: number;
  readonly parts: readonly Part[];
}

const SEMITONE: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

/** `c4` -> 60, `f#4` -> 66, `bb3` -> 58. */
export function pitch(name: string): number {
  const m = /^([a-g])(#|b)?(-?\d)$/.exec(name);
  if (!m) throw new Error(`bad pitch "${name}"`);
  const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  return 12 * (Number(m[3]) + 1) + SEMITONE[m[1]!]! + acc;
}

/**
 * Parse a line of notation into note tuples starting at `start` (beats). Notes in a token joined with `+` sound
 * together. Notes that start on the first beat of a bar (every `beatsPerBar` beats) get a small accent.
 */
export function line(src: string, start: number, vel = 0.7, beatsPerBar = 4): { notes: NoteTuple[]; end: number } {
  const notes: NoteTuple[] = [];
  let t = start;
  for (const tok of src.replace(/\|/g, ' ').trim().split(/\s+/)) {
    const m = /^([^/]+)\/(\d*\.?\d+)(?:@(\d+))?$/.exec(tok);
    if (!m) throw new Error(`bad token "${tok}"`);
    const dur = Number(m[2]);
    if (m[1] !== 'r') {
      const accent = Math.abs(((t - start) / beatsPerBar) % 1) < 1e-9 ? 0.07 : 0;
      const v = m[3] ? Number(m[3]) / 100 : Math.min(1, vel + accent);
      for (const p of m[1]!.split('+')) notes.push([pitch(p), t, dur, v]);
    }
    t += dur;
  }
  return { notes, end: t };
}

const sum = (src: string) => line(src, 0).end;

// ---------------------------------------------------------------------------------------------------------
// 1. Beethoven, "Ode to Joy" (An die Freude), theme of the finale of Symphony No. 9 in D minor, op. 125 (1824).
//    Public domain: Ludwig van Beethoven died in 1827. The melody and the simple harmony below were entered
//    by hand from the public-domain score (original key D major, 4/4). The accompaniment is a plain
//    tonic/dominant harmonisation written for this game, not a copy of any edition or recording.
// ---------------------------------------------------------------------------------------------------------
const ODE_MELODY = `
  f#4/1 f#4/1 g4/1 a4/1 | a4/1 g4/1 f#4/1 e4/1 | d4/1 d4/1 e4/1 f#4/1 | f#4/1.5 e4/.5 e4/2 |
  f#4/1 f#4/1 g4/1 a4/1 | a4/1 g4/1 f#4/1 e4/1 | d4/1 d4/1 e4/1 f#4/1 | e4/1.5 d4/.5 d4/2 |
  e4/1 e4/1 f#4/1 d4/1 | e4/1 f#4/.5 g4/.5 f#4/1 d4/1 | e4/1 f#4/.5 g4/.5 f#4/1 e4/1 | d4/1 e4/1 a3/2 |
  f#4/1 f#4/1 g4/1 a4/1 | a4/1 g4/1 f#4/1 e4/1 | d4/1 d4/1 e4/1 f#4/1 | e4/1.5 d4/.5 d4/2
`;
/** Chord for each half bar (two beats), 16 bars. */
const ODE_HARMONY =
  ('D D  D A7  D A  D A   D D  D A7  D A  A D   A D  A7 D  A7 A7  D A   D D  D A7  D A  A D').split(/\s+/);
const ODE_CHORDS: Record<string, { bass: number; tones: number[] }> = {
  D: { bass: pitch('d2'), tones: [pitch('f#3'), pitch('a3'), pitch('d4')] },
  A: { bass: pitch('a2'), tones: [pitch('e3'), pitch('a3'), pitch('c#4')] },
  A7: { bass: pitch('a2'), tones: [pitch('e3'), pitch('g3'), pitch('c#4')] },
};

function odeParts(): Part[] {
  const mel = line(ODE_MELODY, 0, 0.74).notes;
  const bass: NoteTuple[] = [];
  const chords: NoteTuple[] = [];
  const pad: NoteTuple[] = [];
  ODE_HARMONY.forEach((name, h) => {
    const c = ODE_CHORDS[name]!;
    const t = h * 2;
    bass.push([c.bass, t, 1.9, 0.5]);
    for (const n of c.tones) { chords.push([n, t + 1, 0.85, 0.3]); pad.push([n, t, 2.1, 0.55]); }
  });
  return [
    { instrument: 'piano', notes: [...mel, ...bass, ...chords] },
    { instrument: 'strings', notes: pad },
  ];
}

// ---------------------------------------------------------------------------------------------------------
// 2. Beethoven, "Fur Elise" (Bagatelle in A minor, WoO 59, 1810, published 1867), the opening A theme only.
//    Public domain: Beethoven died in 1827. Entered by hand from the public-domain score (3/8, one sixteenth
//    = 0.25 beat). The A theme is played three times; the string pad joins from the second time.
// ---------------------------------------------------------------------------------------------------------
const ELISE_BARS = [
  'e5/.25 d#5/.25 e5/.25 b4/.25 d5/.25 c5/.25',
  'a4/.5 r/.25 c4/.25 e4/.25 a4/.25',
  'b4/.5 r/.25 e4/.25 g#4/.25 b4/.25',
  'c5/.5 r/.25 e4/.25 e5/.25 d#5/.25',
  'e5/.25 d#5/.25 e5/.25 b4/.25 d5/.25 c5/.25',
  'a4/.5 r/.25 c4/.25 e4/.25 a4/.25',
  'b4/.5 r/.25 e4/.25 c5/.25 b4/.25',
] as const;
/** Left-hand arpeggios (sixteenths on the first three positions of the bar), bars 2, 3, 4, 6, 7 and 8. */
const ELISE_LH: Record<number, string> = {
  2: 'a2/.25 e3/.25 a3/.25', 3: 'e2/.25 e3/.25 g#3/.25', 4: 'a2/.25 e3/.25 a3/.25',
  6: 'a2/.25 e3/.25 a3/.25', 7: 'e2/.25 e3/.25 g#3/.25', 8: 'a2/.25 e3/.25 a3/.25',
};
/** Pad chord per bar: E7, Am, E, Am, E7, Am, E, Am. */
const ELISE_PAD = [
  ['g#3', 'd4', 'e4'], ['a3', 'c4', 'e4'], ['g#3', 'b3', 'e4'], ['a3', 'c4', 'e4'],
  ['g#3', 'd4', 'e4'], ['a3', 'c4', 'e4'], ['g#3', 'b3', 'e4'], ['a3', 'c4', 'e4'],
] as const;

function eliseParts(): Part[] {
  const piano: NoteTuple[] = [];
  const pad: NoteTuple[] = [];
  piano.push(...line('e5/.25 d#5/.25', 0, 0.58, 1.5).notes); // the pick-up that opens the loop
  const PASSES = 3;
  for (let p = 0; p < PASSES; p++) {
    const base = 0.5 + 12 * p;
    ELISE_BARS.forEach((bar, i) => piano.push(...line(bar, base + 1.5 * i, 0.58, 1.5).notes));
    const m8 = base + 1.5 * 7;
    // bar 8: A4, then (on the first two passes) the pick-up E5 D#5 into the next pass, on the last pass a held A4
    if (p < PASSES - 1) piano.push(...line('a4/.5 r/.5 e5/.25 d#5/.25', m8, 0.58, 1.5).notes);
    else piano.push(...line('a4/1.5', m8, 0.5, 1.5).notes);
    for (const [bar, src] of Object.entries(ELISE_LH)) {
      piano.push(...line(src, base + 1.5 * (Number(bar) - 1), 0.4, 1.5).notes);
    }
    if (p > 0) ELISE_PAD.forEach((ch, i) => { for (const n of ch) pad.push([pitch(n), base + 1.5 * i, 1.6, 0.5]); });
  }
  return [{ instrument: 'piano', notes: piano }, { instrument: 'strings', notes: pad }];
}
const ELISE_BEATS = 0.5 + 12 * 3;

// ---------------------------------------------------------------------------------------------------------
// 3. Mozart, "Ah! vous dirai-je, Maman", the theme (K. 265 / 300e, composed c. 1781-82, published 1785).
//    Public domain: Wolfgang Amadeus Mozart died in 1791. The tune (also known as "Twinkle, Twinkle") is
//    entered by hand from the public-domain theme (C major, 2/4). The Alberti-bass accompaniment is a plain
//    classical-style harmonisation (I, IV, V7) written for this game.
// ---------------------------------------------------------------------------------------------------------
const AH_L1 = 'c4/1 c4/1 g4/1 g4/1 a4/1 a4/1 g4/2';
const AH_L2 = 'f4/1 f4/1 e4/1 e4/1 d4/1 d4/1 c4/2';
const AH_L3 = 'g4/1 g4/1 f4/1 f4/1 e4/1 e4/1 d4/2';
const AH_MELODY = [AH_L1, AH_L2, AH_L3, AH_L3, AH_L1, AH_L2];
/** Chord for each bar of two beats, 4 bars per line. */
const AH_HARMONY = 'C C F C  F C G7 C  C G7 C G7  C G7 C G7  C C F C  F C G7 C'.split(/\s+/);
/** Alberti figure for one beat: lowest, highest, middle, highest (four sixteenths). */
const AH_ALBERTI: Record<string, number[]> = {
  C: [pitch('c3'), pitch('g3'), pitch('e3'), pitch('g3')],
  F: [pitch('f2'), pitch('c3'), pitch('a2'), pitch('c3')],
  G7: [pitch('g2'), pitch('f3'), pitch('b2'), pitch('f3')],
};
const AH_PAD: Record<string, string[]> = { C: ['e3', 'g3', 'c4'], F: ['f3', 'a3', 'c4'], G7: ['d3', 'f3', 'b3'] };

function ahParts(): Part[] {
  const notes: NoteTuple[] = [];
  const pad: NoteTuple[] = [];
  let t = 0;
  AH_MELODY.forEach((src, i) => {
    const m = line(src, t, 0.7, 2).notes;
    notes.push(...m);
    if (i >= 4) for (const n of m) notes.push([n[0] + 12, n[1], n[2], 0.3]); // the last two lines are doubled an octave up
    t += sum(src);
  });
  AH_HARMONY.forEach((name, bar) => {
    const fig = AH_ALBERTI[name]!;
    for (let beat = 0; beat < 2; beat++) {
      fig.forEach((m, k) => notes.push([m, bar * 2 + beat + k * 0.25, 0.27, k === 0 && beat === 0 ? 0.36 : 0.27]));
    }
    if (bar >= 8) for (const n of AH_PAD[name]!) pad.push([pitch(n), bar * 2, 2.1, 0.42]);
  });
  return [{ instrument: 'piano', notes }, { instrument: 'strings', notes: pad }];
}

export const PIECES: readonly Piece[] = [
  {
    kind: 'classical', id: 'ode-to-joy', title: 'Ode to Joy', composer: 'Ludwig van Beethoven',
    work: 'Symphony No. 9, op. 125, finale (theme)', year: '1824', bpm: 96, loopBeats: 64, level: 0.89, sustain: 0.28,
    parts: odeParts(),
  },
  {
    kind: 'classical', id: 'fur-elise', title: 'Fur Elise', composer: 'Ludwig van Beethoven',
    work: 'Bagatelle in A minor, WoO 59 (A theme)', year: '1810', bpm: 68, loopBeats: ELISE_BEATS, level: 1.03, sustain: 0.42,
    parts: eliseParts(),
  },
  {
    kind: 'classical', id: 'ah-vous-dirai-je', title: 'Ah! vous dirai-je, Maman', composer: 'Wolfgang Amadeus Mozart',
    work: 'Twelve Variations K. 265, theme', year: '1781-82', bpm: 88, loopBeats: 48, level: 1.07, sustain: 0.2,
    parts: ahParts(),
  },
];
