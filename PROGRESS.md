# Progress

## Done
- Phase 0: tooling, folder, git, doctor, references.
- Phase 1: walking robot in our own page. 20/20 seeds x 60 s upright in Node, Chromium, Firefox, WebKit; final hashes identical in all four. Parity test vs native MuJoCo + onnxruntime saved (`tests/parity.test.ts`).

- Phase 2: playable core. Drag-to-aim push (mouse and touch via pointer events), fall detection, impulse score, HUD, result panel, restart without reload (20-33 ms). Playwright plays a full round in Chromium, Firefox and WebKit.

- Phase 3: nine interventions, item bar and gestures, balance measured (1500 random rounds, 240 greedy rounds), `BALANCE.md`.
- Phase 4 (logic + most UI): records, replay hashes identical in Chromium/Firefox/WebKit (50 rounds), challenge links with validation, slow-motion replay, result lines (88 templates), sound effects, music. Missing: Save video button (in progress).

- Levels engine (owner request, see DECISIONS.md and LEVELS.md): 12 levels in 4 chapters plus free play as level 0, `Scenario` in the sim (walking command, foot friction), level rules in `Round`, level id in records and `#c=` links (format 2, version 0.2.0), stars and unlocks in `progress.ts`, bot validation of every level, replay fixture with levels. Engine only: the level screens, the Round start call and the link button in `main.ts` are the UI side.

## Next
- Phase 4: Save video. Phase 5: look (real robot meshes), mobile polish, performance, accessibility.

## Known problems
- Homebrew is broken on macOS 26.6 (not touched, see DECISIONS.md).
- Viewer draws collision capsules only (placeholder look); real look is Phase 5.
- A dev server (vite, port 5173) may be running in the background (pid in `.tools/vite.pid`); stop it when done.

## Before publishing (Phase 9 notes)
- Git author/committer email in local history is private. Rewrite history with a neutral or GitHub noreply address and set the repo-local `user.email` before the first push (nothing is pushed yet).
- Pages: set Settings > Pages > Source = GitHub Actions once; run the manual workflow.
- Add a favicon (`<link rel="icon">`).
