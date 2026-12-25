#!/bin/sh
# Rebuilds docs/media/demo.gif from the 16:9 trailer (8 s, 720 px wide, 15 fps, 64 colours).
# Needs trailer/out/trailer-16x9.mp4 (npm run trailer) and the project-local ffmpeg:
#   PATH="$PWD/.tools/bin:$PATH" sh scripts/make-demo-gif.sh
set -eu
SRC=trailer/out/trailer-16x9.mp4
OUT=docs/media/demo.gif
PAL=$(mktemp -t btr-palette).png
START=4.0
LEN=8.0
VF="fps=15,scale=720:-1:flags=lanczos"
ffmpeg -v error -y -ss "$START" -t "$LEN" -i "$SRC" -vf "$VF,palettegen=stats_mode=diff:max_colors=64" "$PAL"
ffmpeg -v error -y -ss "$START" -t "$LEN" -i "$SRC" -i "$PAL" -lavfi "$VF[x];[x][1:v]paletteuse=dither=sierra2_4a:diff_mode=rectangle" -loop 0 "$OUT"
rm -f "$PAL"
ls -l "$OUT"
