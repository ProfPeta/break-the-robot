# Progress

## Done
- Phase 0: tooling, folder, git, doctor, references.
- Phase 1: walking robot in our own page. 20/20 seeds x 60 s upright in Node, Chromium, Firefox, WebKit; final hashes identical in all four. Parity test vs native MuJoCo + onnxruntime saved (`tests/parity.test.ts`).

- Phase 2: playable core. Drag-to-aim push (mouse and touch via pointer events), fall detection, impulse score, HUD, result panel, restart without reload (20-33 ms). Playwright plays a full round in Chromium, Firefox and WebKit.

- Phase 3: nine interventions, item bar and gestures, balance measured (1500 random rounds, 240 greedy rounds), `BALANCE.md`.
- Phase 4 (logic + most UI): records, replay hashes identical in Chromium/Firefox/WebKit (50 rounds), challenge links with validation, slow-motion replay, result lines (88 templates), sound effects, music. Missing: Save video button (in progress).

- Levels engine (owner request, see DECISIONS.md and LEVELS.md): 12 levels in 4 chapters plus free play as level 0, `Scenario` in the sim (walking command, foot friction), level rules in `Round`, level id in records and `#c=` links (format 2, version 0.2.0), stars and unlocks in `progress.ts`, bot validation of every level, replay fixture with levels. Engine only: the level screens, the Round start call and the link button in `main.ts` are the UI side.

- Published: repository and live game on GitHub Pages.
- The new style (see DECISIONS.md, last section): scene, surfaces, interface, texts, sound, pictures, README, launch texts. Published on `main` and live, checked at phone and desktop size.

## Now: version 0.3.0 (published)
Owner's request: it is badly optimised, the physics is not realistic, and it is a little boring. Free hand to extend the game.

Measured causes:
- A foot sank into the thin solid peel of physics 1 and the contact solver threw the 33 kg robot 3.65 m up (7 m/s in one step). Motors also came back in the air whenever the robot pointed up.
- Simulation costs only 0.7 ms per 20 ms step. The time goes into pixels (floor plus a separate shadow plane, 12 shadow taps, pixel ratio 2) and the robot (97k triangles drawn three times, 165 draw calls).

State:
1. [x] Physics 2, bit-identical physics 1 for old links, replay fixtures for both.
2. [x] Five new things, 24 levels, par values from the bots, Shift, slow motion while aiming.
3. [x] Drawing: 14 draw calls instead of 165, 42k triangles per frame instead of 198k, resolution follows the frame time.
4. [x] Unit tests 185 of 185. E2e in Chromium: all pass but two that failed before this work too: the video export reaches 7.7 fps instead of 15 without a GPU, and two music renders differ by 1.1e-5 (limit 1e-6).
5. [x] Published from `main` after the owner's yes. Not measured: a real phone, frame rate on a real GPU, sound by ear, people playing levels 13 to 24.

## Now: version 0.3.1, phones (branch only, ask before publishing)
See `DECISIONS.md`, "Phones". Done: own policy kernel, lazy item models, cheaper shaders, governor, landscape. The format of links stays 0.3.0.

## Known problems
- The trailer (`trailer/`) shows the old look and is outdated. It will be redone later. The build and the tests do not depend on it.
- Homebrew is broken on macOS 26.6 (not touched, see DECISIONS.md).
- A dev server (vite, port 5173) may be running in the background (pid in `.tools/vite.pid`); stop it when done.
