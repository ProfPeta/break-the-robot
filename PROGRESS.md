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

## Now: version 0.3.0 (branch only, publish only after the owner's explicit yes)
Owner's request: it is badly optimised, the physics is not realistic, and it is a little boring. Free hand to extend the game.

Measured causes:
- A foot sank into the thin solid peel of physics 1 and the contact solver threw the 33 kg robot 3.65 m up (7 m/s in one step). Motors also came back in the air whenever the robot pointed up.
- Simulation costs only 0.7 ms per 20 ms step. The time goes into pixels (floor plus a separate shadow plane, 12 shadow taps, pixel ratio 2) and the robot (97k triangles drawn three times, 165 draw calls).

Plan and state:
1. [in work] Physics 2: `src/sim/world.ts` builds the world (up to 3 robots, new items), `src/sim/sim.ts` has both physics. Physics 1 must stay bit for bit (tests/fixtures/replay_rounds.json) for old links (version 0.2.0). Next: read the result of `npx vite-node scripts/lab/try-items.ts all`, tune costs in `config.items`, check that nothing flies.
2. [ ] Finish the new items (bowl, crate, bar, jack, swing) in round.ts, aim.ts, challenge.ts (format for 0.3.0, old links on physics 1), protocol.ts, contacts, sounds, models, icons, bar with 14 items.
3. [ ] Speed: shadows received by the floor itself, fewer taps, robot as one skinned mesh per material, simplified mesh for shadow and mirror, pixel ratio that goes down and up, no `snapshot()` or layout reads per frame. Measure with `scripts/lab/gpu-cost.mjs` (needs `viewer` in the test hook).
4. [ ] Time slows down while aiming and at the moment of the fall (only the pace, never the ticks).
5. [ ] Endless mode "Shift": robots walk to a line, a force budget, three may pass, choose 1 of 3 upgrades every second robot, tougher robots (fast, heavy, grip, two or three in a row), a daily seed.
6. [ ] Twelve more levels (chapters 5 to 8: heavy tools, robots in a row), new par values for all levels from the bots.
7. [ ] Tests, screens at phone and desktop size, docs, version 0.3.0, private preview, report.

## Known problems
- The trailer (`trailer/`) shows the old look and is outdated. It will be redone later. The build and the tests do not depend on it.
- Homebrew is broken on macOS 26.6 (not touched, see DECISIONS.md).
- A dev server (vite, port 5173) may be running in the background (pid in `.tools/vite.pid`); stop it when done.
