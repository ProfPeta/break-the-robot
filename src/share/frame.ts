/**
 * The 2D side of the video: the picture fills a dark 9:16 frame, with the score and one sentence over the held last moment,
 * then a calm end card with the steel plate lit by that score. "Simulation" is on every frame.
 * All sizes are fractions of the 1080 px wide design, so a 540 px test render looks the same.
 */
import { config } from '../config';
import { drawPlate, scaleOf } from '../render/pressure';

export interface Caption {
  /** For the file name: 'level-3'. */
  name: string;
  /** Impulse used, N·s. */
  score: number;
  /** The sentence of the result. */
  line: string;
}

export interface FrameState {
  caption: Caption;
  /** Seconds into the clip. */
  clockSec: number;
  /** 0..1: the score and the sentence over the held picture. */
  score: number;
  /** 0..1: the end card. */
  card: number;
  /** The number beside the light, in frame pixels. */
  force: { text: string; x: number; y: number } | null;
}

/** Share of the frame's height, from the bottom, that the score takes: the camera keeps the robot above it. */
export const TEXT_SHARE = 0.27;

const { room, white, muted } = config.colors;
export const FONT = "'Hanken Grotesk', Arial, sans-serif";

/** Break `text` into lines no wider than `maxWidth` with the font already set on `g`. */
export function wrap(g: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && g.measureText(next).width > maxWidth) {
      out.push(line);
      line = word;
    } else line = next;
  }
  if (line) out.push(line);
  return out;
}

/** Text with the tight tracking of the headings, where the browser can do it. */
function set(g: CanvasRenderingContext2D, weight: 400 | 500, size: number, tracking = 0): void {
  g.font = `${weight} ${size}px ${FONT}`;
  if ('letterSpacing' in g) g.letterSpacing = `${(tracking * size).toFixed(2)}px`;
}

/** "14.0" large with a small "N·s" after it; returns the width. */
function score(g: CanvasRenderingContext2D, value: number, x: number, y: number, size: number): void {
  const text = value.toFixed(1);
  set(g, 500, size, -0.035);
  g.fillText(text, x, y);
  const w = g.measureText(text).width;
  set(g, 500, size * 0.24, 0);
  g.fillText('N·s', x + w + size * 0.12, y);
}

/** Draw one complete frame. `view` is the 3D canvas (already rendered, same task) or a copy of it. */
export function drawFrame(g: CanvasRenderingContext2D, W: number, H: number, view: CanvasImageSource | null, st: FrameState): void {
  const u = W / 1080;
  const pad = 72 * u;
  g.save();
  g.textBaseline = 'alphabetic';
  g.textAlign = 'left';
  g.fillStyle = room;
  g.fillRect(0, 0, W, H);
  if (view && st.card < 1) g.drawImage(view, 0, 0, W, H);

  g.fillStyle = white;
  if (st.card < 1) {
    set(g, 500, 44 * u, -0.02);
    g.fillText(config.title, pad, 132 * u);
    if (st.force) {
      set(g, 500, 52 * u, -0.02);
      const w = g.measureText(st.force.text).width;
      g.fillText(st.force.text, Math.max(pad, Math.min(W - pad - w, st.force.x)), Math.max(220 * u, st.force.y));
    }
    if (st.score > 0) {
      g.globalAlpha = st.score;
      const top = H * (1 - TEXT_SHARE);
      score(g, st.caption.score, pad, top + 150 * u, 240 * u);
      set(g, 500, 58 * u, -0.02);
      wrap(g, st.caption.line, W - 2 * pad).slice(0, 3).forEach((l, i) => g.fillText(l, pad, top + (262 + i * 68) * u));
      g.globalAlpha = 1;
    }
  }
  if (st.card > 0) {
    g.globalAlpha = st.card;
    g.fillStyle = room;
    g.fillRect(0, 0, W, H);
    const size = 520 * u;
    drawPlate(g, pad, 420 * u, size, scaleOf(st.caption.score));
    g.fillStyle = white;
    score(g, st.caption.score, pad, 1110 * u, 150 * u);
    set(g, 500, 132 * u, -0.035);
    g.fillText(config.title, pad, 1360 * u, W - 2 * pad);
    set(g, 400, 48 * u);
    g.fillStyle = muted;
    g.fillText(config.hint, pad, 1450 * u);
    g.globalAlpha = 1;
  }
  // always on top: what this is
  g.fillStyle = white;
  set(g, 400, 36 * u);
  g.textAlign = 'right';
  g.fillText('Simulation', W - pad, 132 * u);

  // canvas capture emits a frame only when the picture changes: one corner pixel keeps a held picture alive, too faint to see
  g.fillStyle = Math.round(st.clockSec * 60) % 2 ? room : '#272D32';
  g.fillRect(0, 0, 2, 2);
  g.restore();
}
