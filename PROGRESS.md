# Progress

## Done
- Phase 0: tooling, folder, git, doctor, references.
- Phase 1: walking robot in our own page. 20/20 seeds x 60 s upright in Node, Chromium, Firefox, WebKit; final hashes identical in all four. Parity test vs native MuJoCo + onnxruntime saved (`tests/parity.test.ts`).

## Next
- Phase 2: playable core (drag to push, fall detection, score, restart under 1 s, HUD, mouse and touch) and a Playwright test that plays a full round.

## Known problems
- Homebrew is broken on macOS 26.6 (not touched, see DECISIONS.md).
- Viewer draws collision capsules only (placeholder look); real look is Phase 5.
- A dev server (vite, port 5173) may be running in the background (pid in `.tools/vite.pid`); stop it when done.
