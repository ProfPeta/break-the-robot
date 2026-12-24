# Decisions

## Phase 0

- **Project folder:** `~/Projects/break-the-robot` (did not exist, created). The brief was found at `~/Desktop/Break the robot/break-the-robot-prompt.md` (not in Downloads) and copied to `PROMPT.md`.
- **Homebrew not used.** Homebrew 4.4.16 is installed but crashes on macOS 26.6 ("unknown or unsupported macOS version"). Fixing it needs `brew update`, which would upgrade software the user already has, so it was left untouched.
- **Node 24:** official tarball node-v24.24.0-darwin-arm64 from nodejs.org, SHA-256 verified against SHASUMS256.txt, unpacked into `.tools/node`. The system Node 23.6.0 (Homebrew) is untouched.
- **uv 0.14.0:** official installer (astral.sh) with `UV_INSTALL_DIR=.tools/bin` and `UV_NO_MODIFY_PATH=1`, so no shell profile is edited.
- **ffmpeg / ffprobe:** npm packages `ffmpeg-static` (ffmpeg 6.0, has libx264, aac, loudnorm) and `ffprobe-static`, symlinked into `.tools/bin`. Static builds, project-local, no system changes.
- **`.tools/bin`** is put first on PATH by `scripts/env.sh` and by `npm run doctor`. `.tools/` is git-ignored.
- **Playwright:** Chromium, Firefox and WebKit installed into Playwright's own cache (`~/Library/Caches/ms-playwright`).
- **Git identity:** already set globally (Petr Mrazek); also set repo-locally to the same values. No question needed.
- **Sleep prevention:** `caffeinate -i -w <claude pid>` running in the background, ends with the Claude Code process.

## Reference commits (cloned into git-ignored `reference/`)

- mjswan: `e28337c4130862e69e5ebdeafbf148490e6d890f`
- mjswan_playground: `afbf03991e923864cd7317a595bb7e6a47eed200`
