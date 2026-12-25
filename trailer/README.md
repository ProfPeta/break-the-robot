# Trailer

One command rebuilds every deliverable from real recorded rounds:

```sh
npm run trailer            # everything: trailer-16x9.mp4, trailer-9x16.mp4, teaser-5s.mp4, thumbnail.png
npm run trailer -- main    # only the main film (both formats); also: teaser, thumb
npm run trailer -- --force # ignore the caches and render everything again
npm run trailer:check      # ffprobe, loudness, true peak, silences, black frames, safe areas, frame sheets
```

Output goes to `trailer/out/` (git-ignored). Needs the project-local ffmpeg (`.tools/bin`, `npm run doctor`) and the installed
Google Chrome (Playwright `channel: 'chrome'`; the bundled Chromium paints a white ghost in WebGL screenshots).

## What it does

Nothing here is a screen recording and nothing is faked: every fall, push, item and score on screen comes from a recorded
round in `trailer/rounds/*.json` (a `RoundRecord`: version, level, seed, interventions with their tick, result, score, final
hash), replayed through the game's own `Sim`, `Round` and `Viewer`.

1. `scripts/trailer-render.mjs` starts a Vite dev server for `trailer/index.html` (its own config, `trailer/vite.config.ts`;
   the game's `vite build` has only `index.html` as an entry, so nothing in `trailer/` ever reaches `dist/` or the first load)
   and one headless Chrome.
2. The page (`trailer/page.ts`) replays a round with `replay()` (the final hash must match the record or it stops), wraps
   `mj_step` so it keeps the pose of every physics substep (200 Hz) and runs `extractContactEvents` after each control step.
   A frame is then drawn at an exact simulation time by interpolating between substeps, so 60 fps video and slow motion are
   both smooth. The camera (`trailer/camera.ts`) follows a Gaussian-smoothed copy of the pelvis path with keyframes in shot
   time, so a frame looks the same however often it is rendered. The viewer got two small hooks for this (`cameraRig`,
   `drawDt` in `src/render/viewer.ts`); the game never sets them.
3. Text and cards (`trailer/overlay.ts`) are drawn on a 2D canvas over the picture, in the look of the game's test report
   (white, black, grey, one yellow fill with black on it; JetBrains Mono, SIL OFL 1.1, already in `public/fonts`).
4. Frames are written as PNG, one directory per segment (`trailer/work/frames/<film>-<format>/<segment>-<hash>/`), and piped
   to ffmpeg: H.264 High, yuv420p, BT.709, 60 fps, AAC, `+faststart`. The hash covers the round file, the segment definition,
   the frame size and the renderer code, so editing one shot re-renders only that shot.
5. Sound is rendered offline in the page with `OfflineAudioContext`: the effects by the game's own synthesizer
   (`src/audio/sfx.ts`) from the same contact events, each at the film time of its event; the music by the game's own
   instruments (`src/audio/music*.ts`) from its hand-entered public-domain score (see `MUSIC.md`). ffmpeg mixes them
   (music under the effects, a light sidechain duck), normalises to -14 LUFS integrated with a -1.5 dBTP ceiling and muxes.

## Files

| Path | What |
|---|---|
| `film.ts`, `shots.ts` | the film definitions: segments, times, speed curves, cameras, captions (edit here to re-cut) |
| `rounds/*.json` | the chosen rounds (committed, a few KB each) |
| `page.ts`, `camera.ts`, `overlay.ts`, `audio.ts` | the render page |
| `vite.config.ts`, `index.html` | the dev-only entry |
| `../scripts/trailer-search*.ts`, `trailer-lib.ts` | the search that found the rounds (below) |
| `../scripts/trailer-sheet.mjs`, `trailer-preview.mjs` | contact sheets and single frames to look at |
| `../scripts/trailer-render.mjs`, `trailer-check.mjs` | `npm run trailer`, `npm run trailer:check` |

## How the rounds were chosen

`scripts/trailer-search.ts` plays 200 real free-play rounds per item (random seed, random moment, a sensible random aim, all
through the real `Round` rules), keeps the best 30 falls per item by a rating (airtime, tumble, a clear hit shortly before the
fall, a fall in the screen plane) and writes them to `trailer/work/cand/`. `scripts/trailer-search-push.ts` does the same for
the two push shots (a hard push the robot survives, the smallest push that still topples it). The rating is only a pre-filter:
`scripts/trailer-sheet.mjs` draws contact sheets (6 frames around the fall of each candidate) and the final pick was made by
eye. The picked rounds were copied to `trailer/rounds/`. The table of what was picked is in `trailer/rounds/README.md`.

## Footprint

Frames are PNG: about 1.1 GB in `trailer/work/frames` for all three films. Measured on an M-series Mac (shared, busy machine):
a clean build (replays, 3 films, audio, encoding, thumbnail) takes about 3.0 minutes; a re-run with every frame cached
(audio and encodes are redone) takes about 55 seconds. Finding new candidate rounds (`scripts/trailer-search*.ts`) is
not part of `npm run trailer`; that took roughly 3 minutes per item and 8 minutes for the lookahead push search. Remove `trailer/work` to start from nothing.
