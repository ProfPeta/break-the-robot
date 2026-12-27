# Break the Robot

Make a walking robot fall with as little force as possible. It runs in your browser, on real physics.

![A robot walks through a concrete hall. A push, a patch of ice and a gust of wind make it fall. Light on its body shows where each force lands.](docs/media/demo.gif)

**Play:** https://profpeta.github.io/break-the-robot/

**Source:** https://github.com/ProfPeta/break-the-robot

The robot has no color of its own. Color is force: it appears on the metal where the force lands, spreads with its size and fades
with it. The less light, the better you played.

| Start | Play | Result |
|---|---|---|
| ![Start screen](docs/media/start.jpg) | ![A push lands and lights up the robot](docs/media/play.jpg) | ![The score, what happened, and the force over time](docs/media/result.jpg) |

## How to play

1. Press **Start**. A round gives you **3 interventions within 20 seconds** (some levels change that).
2. Choose an intervention with the number keys or the bar at the bottom, then use it: drag, tap or throw.
3. If its pelvis tilts more than 70 degrees, it fell: you see it again in slow motion, with your score. If it is still upright 3 seconds after your last
   intervention has settled, it stays standing and the round is over.
4. **Again** restarts without reloading the page. **Challenge a friend** copies a link to your round. **Save video** records the
   fall as a short vertical clip (where the browser supports it).

| Key | Intervention | What you do |
|---|---|---|
| 1 | Push | Press on the robot and drag the way to push. Drag length sets the force. |
| 2 | Wind gust | Drag anywhere; the drag is the wind direction. |
| 3 | Banana peel | Tap the floor ahead of the robot. |
| 4 | Ice patch | Tap the floor ahead of the robot. |
| 5 | Robot vacuum | Press where it starts, drag the way it should drive. |
| 6 | Ball | Press on the target, drag the way it should fly. |
| 7 | Cake | Press on the target, drag the way it should fly. |
| 8 | Fish | Press on the target, drag the way it should fly. |
| 9 | Frying pan | Press on the target, drag the way it should fly. |
| 0 | Bowling ball | Press where it starts, drag the way it should roll. |
| - | Crate | Tap the floor ahead of the robot. |
| = | Bar | Tap the floor ahead of the robot. |
| [ | Floor jack | Tap the floor where a foot will land. |
| ] | Swinging weight | Press where it should hit, drag the way it should swing. |

Time slows down while you aim.

**Aim.** The arrow is the effect: the force or the throw goes where it points, the number at its end is what it costs, and a ring
shows where a thrown item lands. **Keyboard:** left and right choose the direction, up and down the strength, height
or distance; Enter, Space or F applies; Escape cancels a drag; R restarts.

**Score.** A push costs its real impulse (force times time, at most 96 N·s). Every other intervention has a fixed price between
14 and 40 N·s. The prices and how they were measured are in [`BALANCE.md`](BALANCE.md).

**Sound.** By default you hear a quiet room, the robot's steps and its motors. Classical music and mute are under **Levels**. Both
choices are remembered in the browser.

## Levels, stars and par

**Shift** is the endless mode: robots walk to a line, one after another, later in rows. You have one reserve of force, a fall gives some
of it back, and three may pass. After every second round you take one of three changes. The shift of the day is the same for everyone.

The campaign has 24 levels in eight chapters. Each level changes one thing about the
same honest physics: a polished floor, a brisker or sideways walk, a robot that stands still, thrown objects only, one single
attempt, ten seconds. Every level has a fixed robot, so a score on level 7 means the same for everyone; a level earns up to
three stars (1 for a fall within the rules, 2 and 3 for beating two par scores), 72 in total, and later chapters open with stars.
Free play is the original game with any item, no rules and nothing recorded. All levels, par values and the bot validation
are in [`LEVELS.md`](LEVELS.md).

A **challenge link** carries the level, the seed and your inputs after the `#`, nothing else. The friend opens it, watches your
fall replay exactly, and tries to beat the score.

## How it works

- **Physics:** real MuJoCo, compiled to WebAssembly, running in your browser.
- **Walking:** a trained walking policy (98 inputs, 29 outputs, 50 Hz) runs in a WebAssembly kernel of 790 bytes, with the same results as ONNX Runtime to the last bit. The
  observation and the joint control around it were written from the policy's own source and are checked against it by a test.
- **Deterministic replays:** a fixed physics timestep and policy rate, a seeded random generator and no platform-dependent maths
  inside the simulation mean the same seed and inputs give the same final state hash. 50 recorded rounds replay to identical
  hashes in Chromium, Firefox and WebKit. That is why a challenge link needs only the seed and the inputs (a link under 150 characters),
  and why the slow-motion replay and the video are exact. Everything read from a link is validated before use.
- **No server, no accounts, no analytics, no cookies.** Everything runs locally in the browser. What is stored there (local
  storage): your sound and music choice, and your level progress. The link fragment is never sent anywhere.
- **Rendering:** three.js. The light on the robot is computed from the real contact points and impulses, on one fixed scale. The
  concrete and the worn metal are textures made from noise by `tools/make_textures.py`. The simulation does not know about rendering;
  the renderer only reads state.
- **Size:** the physics engine is served gzipped and inflated in the browser. Measured first load on a host that does
  no compression itself: about 3.3 MB transferred ([`DECISIONS.md`](DECISIONS.md), "Phones").
- Static site in TypeScript with Vite. The sounds are synthesized in the browser from the physics contacts; the music is
  generated from note data by instruments written for this project. No audio files, recordings or samples.

## Run, test, build

Requires Node.js 24 or newer (`.nvmrc` says 24).

```sh
npm ci
npm run dev        # development server at http://127.0.0.1:5173
npm test           # unit tests (vitest)
npm run build      # type check and production build into dist/
npm run preview    # serves the production build at http://127.0.0.1:4173
```

The build uses relative paths, so `dist/` works from any subpath of a static host. It is a static site: copy `dist/` anywhere.

More commands:

```sh
npm run typecheck      # tsc only
npx playwright install # once, for the browser tests (Chromium, Firefox, WebKit)
npm run test:e2e       # browser tests: full rounds through the real UI, replays in three engines
npm run test:all       # type check, unit tests, browser tests
npm run doctor         # checks the tools the project needs
npm run fixtures       # regenerates model fixtures (needs uv and Python, see tools/)
```

The video-export browser test runs in an installed Chrome (Playwright channel `chrome`), because recording in real time
needs a GPU.

### Pictures

`node scripts/make-media.mjs` (with `npm run dev` running) makes the GIF, the screenshots, the social preview and the icons from
recorded rounds, replayed through the game's own simulation.

The trailer in [`trailer/`](trailer/README.md) shows an earlier look of the game and is outdated.

## Project layout

| Path | What |
|---|---|
| `src/sim/` | MuJoCo and policy wrapper, the deterministic simulation, seeded random numbers |
| `src/game/` | rounds and rules, items, levels, stars and progress, records, challenge links, aiming, keyboard play |
| `src/render/` | three.js viewer, robot and item models, shadows, quality governor |
| `public/textures/`, `public/fonts/` | surface textures, the font |
| `src/audio/` | synthesized sound effects, music instruments and scores, audio lifecycle |
| `src/share/` | the 9:16 video export |
| `src/ui/` | styles and the level select |
| `public/model/` | the simulation model, robot meshes and policy |
| `tests/`, `e2e/` | unit tests (vitest) and browser tests (Playwright) |
| `scripts/` | balance and level validation bots, screenshot, media and measurement tools, the trailer pipeline |
| `trailer/` | the trailer: film definitions, render page, chosen rounds |
| `tools/` | Python tools that build the simulation model, meshes and test fixtures |
| `docs/` | safety note, licence texts, media |
| `BALANCE.md`, `LEVELS.md`, `MUSIC.md`, `DECISIONS.md`, `PROGRESS.md` | measurements, level rules, music licence trail, decisions, status |

## Honest limits

- This is a model of one robot with one walking policy. The thrown items are much heavier than real ones on purpose
  (`BALANCE.md`), otherwise they could not move a 33 kg robot.
- "Save video" is verified in Chromium-based browsers only. Where `MediaRecorder` or the needed codec is missing, use the
  challenge link instead. The clip has no sound.
- The sound effects are synthesized and were checked by measurement, not by ear.
- The music notes were transcribed by hand as data from public-domain scores, from memory, and have not been proof-read against
  a printed score. They may contain errors (`MUSIC.md`).
- Balance and level par values were tuned with bots that play the real rules, not with many human players.
- First-load time depends on the network: about 3.3 MB is transferred the first time.
- Identical replays were tested in Chromium, Firefox and WebKit through Playwright on one machine. Other browsers and devices
  were not tested, and the new look has not yet been tried on a real phone.

## Simulation, not safety advice

This is a physics simulation for entertainment. It says nothing about the safety of a real robot, must not be used to control or
test one, and none of the ways of knocking a robot over that it shows have been validated on hardware. Do not try them on a real
robot: it can cause damage and injury. Details: [`docs/SAFETY.md`](docs/SAFETY.md).

**Unofficial project. Not affiliated with or endorsed by Unitree.** The simulated robot is modelled on the Unitree G1; the name
is used only to say where the model comes from.

## Licence

The code is under the Apache License 2.0, copyright 2026 Petr Mrázek: see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE).
Third-party components, their exact licences and sources (MuJoCo, ONNX Runtime Web, three.js, the walking policy, the robot
model and meshes, the font) are listed in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md). Music and its public-domain basis:
[`MUSIC.md`](MUSIC.md).

## About the author

A personal project by Petr Mrázek.

- Instagram: [@mrazekpetr_](https://www.instagram.com/mrazekpetr_/)
- X: [@PetaProf](https://x.com/PetaProf)
- LinkedIn: [petr-mrazek](https://www.linkedin.com/in/petr-mrazek)

Something is coming.
