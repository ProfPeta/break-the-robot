/**
 * The 2D side of the video: lays the 3D picture into a 9:16 frame with a lab-report look.
 * White, black and grey; the single accent yellow is only ever a fill with black text on it.
 * All sizes are fractions of the 1080 px wide design, so a 540 px test render looks the same.
 */
import { config } from '../config';

export interface Caption {
  /** 'Trial 14' */
  trial: string;
  /** '48.0 N·s' */
  score: string;
  /** Deadpan result line(s), shown on the final frame. */
  lines: string[];
  /** Small footer on the final frame; defaults to the game title (plus the public URL once there is one). */
  footer?: string;
}

export interface FrameLayout {
  width: number;
  height: number;
  /** Where the 3D picture goes: full width, between the top bar and the caption band. */
  viewTop: number;
  viewHeight: number;
}

/** Split a 9:16 frame into the top bar, the 3D picture and the caption band. */
export function layoutFor(width: number, height: number): FrameLayout {
  const viewTop = Math.round(height * 0.0677);
  const viewHeight = Math.round(height * 0.651);
  return { width, height, viewTop, viewHeight };
}

export interface FrameState {
  caption: Caption;
  /** 0..1 along the whole clip, for the thin progress bar. */
  progress: number;
  /** Seconds into the clip, for the blinking cursor. */
  clockSec: number;
  /** Simulation seconds at the frame, shown as T+ in the band. */
  simSec: number;
  /** Playback speed, 1 = real time. */
  speed: number;
  /** True on the held final frame: the band shows the score and the result line. */
  final: boolean;
}

const MONO = "ui-monospace, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace";
const { accent, black, grey, lightGrey, white } = config.colors;

/** Break `text` into lines no wider than `maxWidth` with the font already set on `g`. */
function wrap(g: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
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

/** Draw one complete frame. `view` is the 3D canvas (already rendered, same task) or a copy of it. */
export function drawFrame(g: CanvasRenderingContext2D, lay: FrameLayout, view: CanvasImageSource | null, st: FrameState): void {
  const { width: W, height: H, viewTop, viewHeight } = lay;
  const u = W / 1080;
  const bandTop = viewTop + viewHeight;
  const pad = 48 * u;
  g.save();
  g.textBaseline = 'alphabetic';
  g.textAlign = 'left';
  g.fillStyle = white;
  g.fillRect(0, 0, W, H);

  // 3D picture
  if (view) g.drawImage(view, 0, viewTop, W, viewHeight);

  // top bar: a yellow square with black on it, the title, and what this is
  g.fillStyle = accent;
  g.fillRect(pad, viewTop / 2 - 17 * u, 34 * u, 34 * u);
  g.fillStyle = black;
  g.fillRect(pad + 11 * u, viewTop / 2 - 6 * u, 12 * u, 12 * u);
  g.font = `700 ${30 * u}px ${MONO}`;
  g.textBaseline = 'middle';
  g.fillText(config.title.toUpperCase(), pad + 52 * u, viewTop / 2 + 1 * u);
  g.textAlign = 'right';
  g.fillStyle = grey;
  g.font = `500 ${24 * u}px ${MONO}`;
  g.fillText('REPLAY', W - pad, viewTop / 2 + 1 * u);
  g.textAlign = 'left';
  g.fillStyle = black;
  g.fillRect(0, viewTop - 3 * u, W, 3 * u);

  // band: progress bar (grey track, yellow fill) on top
  g.fillStyle = lightGrey;
  g.fillRect(0, bandTop, W, 10 * u);
  g.fillStyle = accent;
  g.fillRect(0, bandTop, W * Math.min(1, Math.max(0, st.progress)), 10 * u);
  g.fillStyle = black;
  g.fillRect(0, bandTop, W, 3 * u);
  g.fillRect(0, bandTop + 10 * u, W, 2 * u);

  const bandInner = bandTop + 12 * u;
  g.textBaseline = 'alphabetic';
  if (!st.final) {
    // while it plays: trial name, the clock, and whether it is slowed down
    g.fillStyle = grey;
    g.font = `500 ${26 * u}px ${MONO}`;
    g.fillText('SUBJECT: G1 HUMANOID', pad, bandInner + 70 * u);
    g.fillStyle = black;
    g.font = `700 ${92 * u}px ${MONO}`;
    g.fillText(st.caption.trial, pad, bandInner + 190 * u);
    g.fillStyle = grey;
    g.font = `500 ${40 * u}px ${MONO}`;
    g.fillText(`T+ ${st.simSec.toFixed(2)} s`, pad, bandInner + 270 * u);
    const slow = st.speed < 0.95;
    const label = slow ? `SLOW MOTION ${st.speed.toFixed(2)}x` : 'REAL TIME 1x';
    g.font = `700 ${34 * u}px ${MONO}`;
    const tw = g.measureText(label).width;
    const bx = pad;
    const by = bandInner + 310 * u;
    if (slow) {
      g.fillStyle = accent;
      g.fillRect(bx, by, tw + 40 * u, 66 * u);
      g.fillStyle = black;
    } else {
      g.strokeStyle = black;
      g.lineWidth = 3 * u;
      g.strokeRect(bx + 1.5 * u, by + 1.5 * u, tw + 37 * u, 63 * u);
      g.fillStyle = black;
    }
    g.textBaseline = 'middle';
    g.fillText(label, bx + 20 * u, by + 34 * u);
  } else {
    // final frame: the score as a yellow block with black text, then the deadpan result
    g.fillStyle = grey;
    g.font = `500 ${26 * u}px ${MONO}`;
    g.fillText(`${st.caption.trial.toUpperCase()} / IMPULSE USED`, pad, bandInner + 62 * u);
    const blockY = bandInner + 80 * u;
    const blockH = 170 * u;
    g.fillStyle = accent;
    g.fillRect(pad, blockY, W - 2 * pad, blockH);
    g.fillStyle = black;
    let size = 112;
    g.font = `700 ${size * u}px ${MONO}`;
    while (size > 40 && g.measureText(st.caption.score).width > W - 2 * pad - 56 * u) {
      size -= 4;
      g.font = `700 ${size * u}px ${MONO}`;
    }
    g.textBaseline = 'middle';
    g.fillText(st.caption.score, pad + 28 * u, blockY + blockH / 2 + 4 * u);
    g.textBaseline = 'alphabetic';

    // result lines: shrink until they fit the space above the footer
    const text = st.caption.lines.join(' ');
    const top = blockY + blockH + 28 * u;
    const bottom = H - 76 * u;
    let fs = 40;
    let lines: string[] = [];
    for (; fs >= 24; fs -= 2) {
      g.font = `500 ${fs * u}px ${MONO}`;
      lines = wrap(g, text, W - 2 * pad);
      if (lines.length * fs * 1.3 * u <= bottom - top) break;
    }
    g.fillStyle = black;
    lines.forEach((l, i) => g.fillText(l, pad, top + (fs * 1.0 + i * fs * 1.3) * u));

    // footer; the square after it blinks, which also keeps the picture changing while it is held
    g.fillStyle = grey;
    g.font = `500 ${24 * u}px ${MONO}`;
    const footer = st.caption.footer ?? [config.title, config.publicUrl].filter(Boolean).join('  ');
    g.fillText(footer, pad, H - 34 * u);
    if (Math.floor(st.clockSec * 2) % 2 === 0) {
      g.fillStyle = black;
      g.fillRect(pad + g.measureText(footer).width + 14 * u, H - 34 * u - 20 * u, 14 * u, 20 * u);
    }
  }
  g.restore();
}
