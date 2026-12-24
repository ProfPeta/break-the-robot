# Music: licence trail

The game has two music modes: classical (default) and quiet laboratory ambience. Nothing is downloaded and
no recording, MIDI file, sample or audio file of any kind is used. Every sound is generated at run time (or
offline for the trailer) by our own synthesizer code in `src/audio/music-synth.ts`.

## Rule followed

From `PROMPT.md`: the compositions are public domain, but recordings and MIDI files have their own rights.
So the notes are entered by hand as data (`src/audio/music-scores.ts`) and rendered with instruments we wrote.
No audio was taken from YouTube, streaming services or any other download.

## How the notes were entered, and how honest that is

- I (the AI model that wrote this code) typed the notes myself, from my knowledge of the public-domain scores.
- No printed or scanned score was open while doing it. There was no network lookup and no recording was
  listened to. The notation is therefore a from-memory transcription and **may differ slightly from the printed
  score** (a passing note, an octave, a rhythm detail). A musician should proof-read it before the project
  claims fidelity to any particular edition.
- The accompaniments (bass, chords, string pad, Alberti figures) are our own simple harmonisations in the
  style of the period. They are not copied from any edition or arrangement.
- What the tests verify: the renderer plays exactly the notation (pitch of the first 14 melody notes of each
  piece, and the onset of every melody note in the first 9 seconds, are measured from the rendered audio and
  compared to the data), the notation is well formed (bar lengths, grid, ranges), levels, no clicks. What they
  cannot verify is that the notation equals the composer's score.
- Source text format: a line like `f#4/1 f#4/1 g4/1 a4/1 | ...` (pitch, `/`, beats), so it can be proof-read bar
  by bar against a score.

## Pieces

| id | Composer | Work | Year | Public-domain basis | What was entered | Loop |
|---|---|---|---|---|---|---|
| `ode-to-joy` | Ludwig van Beethoven (1770-1827) | Symphony No. 9 in D minor, op. 125, finale: the "Ode to Joy" theme | 1824 | Composer died in 1827, more than 70 years ago; the work is long out of copyright worldwide | The 16-bar melody in D major (4/4), by hand. Accompaniment (bass, off-beat chords, string pad): own I / V / V7 harmonisation | 64 beats at 96 bpm = 40.0 s |
| `fur-elise` | Ludwig van Beethoven | Bagatelle in A minor "Fur Elise", WoO 59 (written c. 1810, first published 1867) | 1810 | Composer died in 1827; the first publication was posthumous and is itself over 150 years old | Only the opening A theme (3/8): pick-up, 8 bars, played three times per loop with the left-hand arpeggios; the string pad joins on the second pass. Section B and C are not included. One detail to proof-read: the three-note pick-up in bar 4 (E4 E5 D#5) | 36.5 beats at 68 bpm = 32.2 s |
| `ah-vous-dirai-je` | Wolfgang Amadeus Mozart (1756-1791) | Twelve Variations on "Ah! vous dirai-je, Maman", K. 265 (300e): the theme | c. 1781-82 (published 1785) | Composer died in 1791; the tune itself is a traditional French melody | The 24-bar theme in C major (2/4), by hand. Alberti-bass accompaniment (I / IV / V7) is our own; the last two lines are doubled an octave up for variety. The variations themselves are not included | 48 beats at 88 bpm = 32.7 s |

Not included: Wagner. The brief names Mozart, Beethoven or Wagner ("or"). I did not enter a Wagner piece
because I could not reproduce the Bridal Chorus ("Treulich gefuhrt") or the Ride of the Valkyries melody note
for note with enough confidence, and a wrong tune is worse than a missing one. To add one later, append a
`Piece` to `PIECES` in `music-scores.ts` with the same licence note (Wagner died in 1883, also public domain).

In classical mode the pieces follow one another, each looping twice, starting at a random piece.

## Instruments (all synthesized, `music-synth.ts`)

- **Piano-like tone:** two slightly detuned oscillators with a custom harmonic spectrum (strong fundamental,
  harmonics falling off), a low-pass filter that starts bright and closes after the hammer strike (brightness
  follows velocity), a fast-then-slow two-stage exponential decay that is shorter for high notes, and a short
  release when the key is lifted (a per-piece sustain-pedal constant). No sample is involved.
- **String pad:** two detuned sawtooth oscillators through a low-pass filter, slow attack and release, mixed low.
- **Room:** a convolution reverb whose impulse response is generated from seeded decaying, darkening noise
  (about 2.2 s tail), mixed about one third wet.
- **Band limit and limiter:** high-pass at 45 Hz and low-pass at 4.6 kHz so the music never competes with the
  sound effects; a tanh soft limiter so the output can never clip.
- **Laboratory ambience:** looped band-limited noise for the room tone (below about 150 Hz), HVAC (around
  380 Hz, level breathing slowly) and a faint grille hiss (around 1.5 kHz), a very quiet 100/150 Hz mains hum,
  and every 6 to 15 seconds one soft distant electronic sound (two beeps, a three-note chirp or a relay tick)
  through the reverb. The timeline is seeded and repeats every 96 s.

## Levels (measured, see `e2e/music.spec.ts`)

Classical pieces render at about -28 dBFS RMS with peaks about -13 dBFS; the lab ambience at about -43 dBFS RMS
(peak 0.04). The `music` bus in `context.ts` is left at gain 1.

## Where the code is

- `src/audio/music-scores.ts`: the note data and the notation parser.
- `src/audio/music-synth.ts`: instruments, effects chain, lab ambience.
- `src/audio/music.ts`: look-ahead scheduler, live player, `renderOffline`, `createMusic`.
- `src/audio/prefs.ts`: persistent music mode and mute.
