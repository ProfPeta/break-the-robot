# Progress

## Done
- Phase 0: tooling, folder, git, doctor, references.
- Phase 1: walking robot in our own page. 20/20 seeds x 60 s upright in Node, Chromium, Firefox, WebKit; final hashes identical in all four. Parity test vs native MuJoCo + onnxruntime saved (`tests/parity.test.ts`).

- Phase 2: playable core. Drag-to-aim push (mouse and touch via pointer events), fall detection, impulse score, HUD, result panel, restart without reload (20-33 ms). Playwright plays a full round in Chromium, Firefox and WebKit.

- Phase 3: nine interventions, item bar and gestures, balance measured (1500 random rounds, 240 greedy rounds), `BALANCE.md`.
- Phase 4 (logic + most UI): records, replay hashes identical in Chromium/Firefox/WebKit (50 rounds), challenge links with validation, slow-motion replay, result lines (88 templates), sound effects, music. Missing: Save video button (in progress).

- Levels engine (owner request, see DECISIONS.md and LEVELS.md): 12 levels in 4 chapters plus free play as level 0, `Scenario` in the sim (walking command, foot friction), level rules in `Round`, level id in records and `#c=` links (format 2, version 0.2.0), stars and unlocks in `progress.ts`, bot validation of every level, replay fixture with levels. Engine only: the level screens, the Round start call and the link button in `main.ts` are the UI side.

- Release package, prepared and not published (nothing pushed, posted or uploaded): `README.md` (final), `docs/media/demo.gif` (8 s cut from the 16:9 trailer, 720 px, 15 fps, 3.7 MB, `scripts/make-demo-gif.sh`), `docs/media/social-preview.png` (1200x630 from a real trailer frame, `scripts/make-social-preview.mjs`), Open Graph / Twitter tags in `index.html` (the image tags are added at build time by `scripts/social-meta.mjs` once `publicUrl` is set), `LAUNCH.md` (3 X posts, a short thread, Show HN title and first comment, owner's checklist, alt texts).

## Next
- Phase 9 only after the owner's explicit yes: fill the places listed in `LAUNCH.md` section 5 (README `**Play:**` line under `<!-- LIVE URL -->`, every `<URL>` and `<REPO URL>` in `LAUNCH.md`, `publicUrl` in `src/config.ts`), rebuild the trailer so its last card shows the URL, upload the social preview by hand in the repository settings, rewrite the git author email before the first push (see below). Posting stays with the owner.

## Known problems
- Homebrew is broken on macOS 26.6 (not touched, see DECISIONS.md).
- A dev server (vite, port 5173) may be running in the background (pid in `.tools/vite.pid`); stop it when done.

## Before publishing (Phase 9 notes)
- Git author/committer email in local history is private. Rewrite history with a neutral or GitHub noreply address and set the repo-local `user.email` before the first push (nothing is pushed yet).
- Pages: set Settings > Pages > Source = GitHub Actions once; run the manual workflow.

## Verification state (honest)
- Unit tests, typecheck and e2e pass in Chromium and Firefox; WebKit passes after the accessibility spec learned that Safari-like WebKit on macOS tabs through buttons with Option+Tab.
- Never done: listening to the sound, music and trailer audio (only measured); testing on a real phone or in Safari; human playtests of the level par values (they come from bots); a musician proof-reading the transcribed scores.
