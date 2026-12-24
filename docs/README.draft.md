<!--
  DRAFT. Not the final README. To finish:
  - put the GIF at <!-- GIF -->
  - put the public URL at <!-- LIVE URL --> (and in src/config.ts `publicUrl`)
  - copy the result to /README.md
  Numbers in this file come from BALANCE.md and DECISIONS.md only. Re-check them if the balance changes.
-->

# Break the Robot

<!-- GIF -->

A humanoid robot walks forward on a trained neural network. Subject has three interventions and twenty seconds.
Lower impulse is better.

<!-- LIVE URL -->

## How to play

1. The robot starts walking. You have 3 interventions within 20 seconds.
2. Pick an item (keys 1 to 9, or the bar at the bottom) and use it: drag, tap or throw.
3. If the pelvis tilts more than 70 degrees from upright, you win. If the robot is still up after the last intervention has settled, the robot wins.
4. Score is the total impulse in N·s. Lower is better. Press "Again" to restart (no reload), or "Challenge a friend" to share the round as a link.

## Controls

| Key | Item | Mouse or touch | Cost |
|---|---|---|---|
| 1 | Push | Press on the robot, drag the way to push. Drag length sets the force (full at 28% of the shorter screen side, maximum 800 N for 0.12 s). Drags shorter than 14 px are cancelled. | its real impulse, up to 96 N·s |
| 2 | Wind gust | Drag anywhere; the drag direction is the wind direction. | 20 N·s |
| 3 | Banana peel | Tap the floor ahead of the robot. | 24 N·s |
| 4 | Ice patch | Tap the floor ahead of the robot. | 20 N·s |
| 5 | Robot vacuum | Press where it starts, drag the way it should drive. | 14 N·s |
| 6 | Ball | Press on the target, drag the way it should fly. | 16 N·s |
| 7 | Cake | Press on the target, drag the way it should fly. | 18 N·s |
| 8 | Fish | Press on the target, drag the way it should fly. | 16 N·s |
| 9 | Frying pan | Press on the target, drag the way it should fly. | 14 N·s |

Keyboard: arrow keys choose direction (left, right) and strength, height or distance (up, down); Enter, Space or F applies;
R restarts. A mute button and a music switch (classical or laboratory ambience) are at the top; the choice is remembered in the browser.
After a fall: slow-motion replay, the score, "Again", "Challenge a friend" and, where the browser can record video, "Save video".

Costs and numbers: [`BALANCE.md`](BALANCE.md).

## What is under the hood

- **Physics:** [MuJoCo](https://github.com/google-deepmind/mujoco), compiled to WebAssembly, in your browser.
- **Walking:** a trained policy (98 inputs, 29 outputs) run with ONNX Runtime Web (WebAssembly, one thread) at 50 Hz.
  The observation and the PD control are written from the policy's own source and checked against it by a test.
- **Deterministic replays:** the same seed and the same inputs give the same final state hash. Fixed physics timestep and
  policy rate, a seeded random generator, no `Math.sin`/`Math.cos`/`Math.hypot` inside the simulation.
  50 recorded rounds replay to identical hashes in Chromium, Firefox and WebKit.
- **Challenge links:** the link carries the seed and the inputs after the `#`, so it is never sent to a server.
  Everything read from a link is validated before use. A friend watches the fall, then tries to beat the score.
- **No server, no analytics, no cookies, no accounts.** The only thing stored is your music and mute choice, in the browser's local storage.
- **Rendering:** three.js. The simulation does not know about rendering; the renderer only reads state.
- Static site, built with TypeScript and Vite.

## Run locally

Requires Node.js 24 or newer (`.nvmrc`).

```sh
npm ci
npm run dev      # development server at http://127.0.0.1:5173
npm test         # unit tests (vitest)
npm run build    # type check and production build into dist/
```

`npm run preview` serves the production build. The build uses relative paths, so `dist/` works from any subpath
(for example GitHub Pages at `/<repository>/`).

## Tests

- **Unit tests (`npm test`, vitest):** the simulation against reference values from native MuJoCo and onnxruntime
  (observation and action parity from 20 injected states), 20 seeds walking for 60 s without a fall, round rules,
  record and replay hashes, challenge-link decoding (random bytes, single-character mutations, truncations),
  keyboard play, contact events for sound, result-line text.
- **Browser tests (`npm run test:e2e`, Playwright):** a full round played through the real UI with a restart in under
  1 second, every item, challenge links, replay determinism across Chromium, Firefox and WebKit, sound effects, music levels,
  video export, keyboard play. Needs the Playwright browsers (`npx playwright install`).
- `npm run test:all` runs type check, unit tests and browser tests.
- Balance is measured with headless tools in `scripts/balance-*.ts` (four runs of 500 random rounds and 120 greedy rounds on the final config); results in `BALANCE.md`.

## Limits

- This is a model of one robot with one policy. The thrown items are heavier than real ones on purpose (`BALANCE.md`).
- The robot walks forward at a fixed command. There are no levels, no daily challenge, no leaderboard and no other robots.
- "Save video" depends on the browser's `MediaRecorder` support; where it is missing, use the challenge link.
- The sound effects are synthesized and were checked by measurement, not by ear.
- The music notation was entered from memory and has not been proof-read against a printed score (`MUSIC.md`).
- The balance was tuned with bots, not with many human players.

## Simulation, not safety advice

This is a physics simulation for entertainment. It says nothing about the safety of a real robot, must not be used to control or
test one, and the ways of knocking a robot over that it shows have not been validated on hardware. Do not try them on a real robot:
it can cause damage and injury. Details: [`docs/SAFETY.md`](docs/SAFETY.md).

**Unofficial project. Not affiliated with or endorsed by Unitree.** The robot is modelled on the Unitree G1; the name is used only to say where the model comes from.

## Credits and licenses

Code: Apache-2.0, Copyright 2026 Petr Mrázek ([`LICENSE`](LICENSE), [`NOTICE`](NOTICE)).

Third-party components (MuJoCo, ONNX Runtime Web, three.js, the walking policy and the G1 model and meshes) and their licenses
are listed in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md). Music and its sources: [`MUSIC.md`](MUSIC.md).
The simulation loop was written for this project; [mjswan](https://github.com/ttktjmt/mjswan) and
[mjswan_playground](https://github.com/ttktjmt/mjswan_playground) were used as reference only. The dance scene of the upstream
project is not used (its clip is licensed for noncommercial use only).

A personal project by Petr Mrázek.
