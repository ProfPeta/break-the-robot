# Progress

## Done
- Phase 0: tooling, folder, git, doctor, references.
- Phase 1: walking robot in our own page. 20/20 seeds x 60 s upright in Node, Chromium, Firefox, WebKit; final hashes identical in all four. Parity test vs native MuJoCo + onnxruntime saved (`tests/parity.test.ts`).

- Phase 2: playable core. Drag-to-aim push (mouse and touch via pointer events), fall detection, impulse score, HUD, result panel, restart without reload (20-33 ms). Playwright plays a full round in Chromium, Firefox and WebKit.

## Next
- Phase 3: items (wind, banana, ice, vacuum, ball, cake, fish, pan), 500+ headless balance rounds, `BALANCE.md`.

## Known problems
- Homebrew is broken on macOS 26.6 (not touched, see DECISIONS.md).
- Viewer draws collision capsules only (placeholder look); real look is Phase 5.
- Result text is a two-line placeholder; the 40+ protocol lines are Phase 5.
- The `Challenge a friend` and `Save video` buttons do not exist yet (Phase 4).
- A dev server (vite, port 5173) may be running in the background (pid in `.tools/vite.pid`); stop it when done.
