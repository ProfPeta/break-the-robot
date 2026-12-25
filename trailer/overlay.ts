/**
 * Text and cards for the trailer, drawn on a 2D canvas over (or instead of) the 3D picture.
 * The look of the game's test report: white, black, grey, one yellow fill with black on it. Never yellow text on white.
 * Every box that gets text is reported to `boxes`, so the render can check the mobile safe areas numerically.
 */
import { config } from '../src/config';

const MONO = "'JetBrains Mono', ui-monospace, Menlo, monospace";
const { accent, black, white, grey } = config.colors;
const DARK_GREY = '#595959';

export type Orientation = 'landscape' | 'square' | 'portrait';

export interface Layout {
  W: number;
  H: number;
  kind: Orientation;
  /** Design unit in pixels: type and rules scale with it (1 = 1080 px on the short side). */
  u: number;
  /** Margins (px): left/right 5 %, and for portrait the top and bottom areas that phone apps cover with their own interface. */
  mx: number;
  safeTop: number;
  safeBottom: number;
}

export function layoutFor(W: number, H: number): Layout {
  const kind: Orientation = W > H ? 'landscape' : W === H ? 'square' : 'portrait';
  const u = Math.min(W, H) / 1080;
  return {
    W, H, kind, u, mx: Math.round(W * 0.05),
    safeTop: kind === 'portrait' ? 250 * (H / 1920) : Math.round(H * 0.05),
    safeBottom: kind === 'portrait' ? 340 * (H / 1920) : Math.round(H * 0.05),
  };
}

export interface Box { x: number; y: number; w: number; h: number; what: string }
export const boxes: Box[] = [];
const note = (what: string, x: number, y: number, w: number, h: number) => boxes.push({ what, x, y, w, h });

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
/** The first `p` (0..1) of a string, as typed on a terminal. */
export const typed = (s: string, p: number): string => s.slice(0, Math.ceil(s.length * clamp01(p)));

function wrap(g: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (line && g.measureText(next).width > maxW) {
      out.push(line);
      line = word;
    } else line = next;
  }
  if (line) out.push(line);
  return out;
}

export interface Strip {
  /** 'TRIAL 2' on the yellow chip (optional). */
  chip?: string;
  /** The report line, upper case. */
  text: string;
  /** 0..1 how much of the line has been typed. */
  progress: number;
}

/**
 * The caption strip: a yellow chip with black text, then the line in black on white, boxed by a black rule.
 * Landscape and square: bottom left. Portrait: at the top of the safe area, chip above the (wrapped) line.
 */
export function drawStrip(g: CanvasRenderingContext2D, lay: Layout, s: Strip): void {
  const { u, W, H } = lay;
  const fs = (lay.kind === 'landscape' ? 50 : lay.kind === 'portrait' ? 58 : 46) * u;
  const chipFs = fs * 0.74;
  const pad = 0.34 * fs;
  const rule = 4 * u;
  g.save();
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  const full = s.text;
  g.font = `700 ${fs}px ${MONO}`;
  const maxW = W - 2 * lay.mx - 2 * pad - 2 * rule;
  // reserve the full size of the finished line so the box does not grow while it is typed
  const chipW = s.chip ? (g.font = `700 ${chipFs}px ${MONO}`, g.measureText(s.chip).width + 2 * pad) : 0;
  g.font = `700 ${fs}px ${MONO}`;
  const sideBySide = lay.kind !== 'portrait' && chipW + g.measureText(full).width + 2 * pad + 2 * rule <= W - 2 * lay.mx;
  const lines = wrap(g, full, sideBySide ? maxW - chipW : maxW);
  const lineH = fs * 1.22;
  const textW = Math.max(...lines.map((l) => g.measureText(l).width));
  const bodyH = lines.length * lineH + 2 * pad * 0.8;
  const chipH = chipFs * 1.25 + pad * 0.7;
  let x = lay.mx;
  let y: number;
  let boxW: number;
  let boxH: number;
  if (sideBySide) {
    boxH = Math.max(bodyH, chipH);
    boxW = chipW + textW + 2 * pad + 2 * rule;
    y = H - lay.safeBottom - boxH - rule * 2;
  } else {
    boxW = Math.max(textW + 2 * pad, chipW) + 2 * rule;
    boxH = bodyH + (s.chip ? chipH : 0) + 2 * rule;
    y = lay.kind === 'portrait' ? lay.safeTop + 40 * u : H - lay.safeBottom - boxH - rule;
  }
  // frame
  g.fillStyle = black;
  g.fillRect(x, y, boxW, boxH + rule * 2 * (sideBySide ? 1 : 0));
  const ix = x + rule;
  const iy = y + rule;
  const ih = boxH - (sideBySide ? 0 : 2 * rule);
  let tx = ix + pad;
  let ty = iy + ih / 2;
  if (sideBySide) {
    if (s.chip) {
      g.fillStyle = accent;
      g.fillRect(ix, iy, chipW, ih);
      g.fillStyle = black;
      g.font = `700 ${chipFs}px ${MONO}`;
      g.fillText(s.chip, ix + pad, iy + ih / 2 + 1 * u);
    }
    g.fillStyle = white;
    g.fillRect(ix + chipW, iy, boxW - 2 * rule - chipW, ih);
    tx = ix + chipW + pad;
    ty = iy + ih / 2 - ((lines.length - 1) * lineH) / 2;
  } else {
    let cy = iy;
    if (s.chip) {
      g.fillStyle = accent;
      g.fillRect(ix, cy, boxW - 2 * rule, chipH);
      g.fillStyle = black;
      g.font = `700 ${chipFs}px ${MONO}`;
      g.fillText(s.chip, ix + pad, cy + chipH / 2 + 1 * u);
      cy += chipH;
    }
    g.fillStyle = white;
    g.fillRect(ix, cy, boxW - 2 * rule, bodyH);
    tx = ix + pad;
    ty = cy + bodyH / 2 - ((lines.length - 1) * lineH) / 2;
  }
  g.fillStyle = black;
  g.font = `700 ${fs}px ${MONO}`;
  let left = Math.ceil(full.length * clamp01(s.progress));
  lines.forEach((l, i) => {
    const shown = l.slice(0, Math.max(0, left));
    left -= l.length + 1;
    g.fillText(shown, tx, ty + i * lineH + 2 * u);
  });
  g.restore();
  note(`strip: ${s.chip ?? ''} ${full}`, x, y, boxW, boxH + (sideBySide ? rule * 2 : 0));
}

export interface Readout {
  /** Simulation time of the shot, seconds. */
  simTime: number;
  /** Playback speed, 1 = real time. */
  speed: number;
}

/** Small data line in a corner: the time in the trial and the playback speed. Real values from the replay. */
export function drawReadout(g: CanvasRenderingContext2D, lay: Layout, r: Readout, alpha = 1): void {
  const { u, W, H } = lay;
  const fs = 26 * u;
  g.save();
  g.globalAlpha = alpha;
  g.font = `700 ${fs}px ${MONO}`;
  g.textBaseline = 'alphabetic';
  const t = `T+ ${r.simTime.toFixed(2).padStart(5, '0')} S`;
  const sp = r.speed < 0.97 ? `   ${r.speed.toFixed(2)}X` : '';
  const text = t + sp;
  const w = g.measureText(text).width;
  const pad = 0.5 * fs;
  const x = lay.kind === 'portrait' ? lay.mx : W - lay.mx - w - 2 * pad;
  const y = lay.kind === 'portrait' ? H - lay.safeBottom - 1.7 * fs : lay.safeTop + 0.2 * fs;
  g.fillStyle = white;
  g.fillRect(x, y, w + 2 * pad, 1.7 * fs);
  g.fillStyle = black;
  g.fillRect(x, y, 4 * u, 1.7 * fs);
  g.fillStyle = DARK_GREY;
  g.fillText(text, x + pad + 4 * u, y + 1.2 * fs);
  g.restore();
  note('readout', x, y, w + 2 * pad, 1.7 * fs);
}

export interface ScoreBlock {
  trial: string;
  /** '11.8' */
  value: string;
  line: string;
  /** 0..1 reveal of the yellow block and the line. */
  progress: number;
}

/** The result: IMPULSE USED in a yellow block with black text, then the deadpan line. */
export function drawScore(g: CanvasRenderingContext2D, lay: Layout, s: ScoreBlock): void {
  const { u, W, H } = lay;
  g.save();
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  const labelFs = 30 * u;
  const valFs = (lay.kind === 'landscape' ? 150 : 128) * u;
  const lineFs = (lay.kind === 'landscape' ? 44 : 40) * u;
  const x = lay.mx;
  const blockW = Math.min(W - 2 * lay.mx, (lay.kind === 'landscape' ? 980 : W - 2 * lay.mx));
  const blockH = valFs * 1.45;
  const unit = ' N·s';
  const shownVal = typed(s.value, s.progress * 1.6);
  g.font = `700 ${lineFs}px ${MONO}`;
  const lines = wrap(g, s.line, blockW);
  const totalH = labelFs * 1.8 + blockH + lines.length * lineFs * 1.35 + 24 * u;
  const y0 = lay.kind === 'portrait' ? H - lay.safeBottom - totalH - 40 * u : H - lay.safeBottom - totalH;
  // label
  g.fillStyle = black;
  g.font = `700 ${labelFs}px ${MONO}`;
  g.fillText(`${s.trial} / IMPULSE USED`, x, y0 + labelFs);
  const by = y0 + labelFs * 1.8;
  g.fillStyle = accent;
  g.fillRect(x, by, blockW, blockH);
  g.fillStyle = black;
  g.fillRect(x, by, blockW, 5 * u);
  g.fillRect(x, by + blockH - 5 * u, blockW, 5 * u);
  g.font = `700 ${valFs}px ${MONO}`;
  g.textBaseline = 'middle';
  g.fillText(shownVal, x + 0.28 * valFs, by + blockH / 2 + 5 * u);
  const vw = g.measureText(s.value).width;
  g.font = `700 ${valFs * 0.5}px ${MONO}`;
  if (s.progress > 0.55) g.fillText(unit, x + 0.28 * valFs + vw, by + blockH / 2 + valFs * 0.16);
  g.textBaseline = 'alphabetic';
  g.fillStyle = black;
  g.font = `700 ${lineFs}px ${MONO}`;
  const lp = clamp01((s.progress - 0.45) / 0.55);
  let left = Math.ceil(s.line.length * lp);
  lines.forEach((l, i) => {
    g.fillText(l.slice(0, Math.max(0, left)), x, by + blockH + lineFs * 1.5 + i * lineFs * 1.35);
    left -= l.length + 1;
  });
  g.restore();
  note(`score ${s.value}`, x, y0, blockW, totalH);
}

export interface EndCard {
  /** Seconds since the card appeared. */
  t: number;
  /** When the "small taste" line starts to type (seconds since the card appeared). */
  tasteAt: number;
  url: string;
}

export const TASTE_LINE = 'A small taste. Something much bigger is coming.';
export const DISCLAIMER = 'Unofficial project. Not affiliated with or endorsed by Unitree.';
export const SUBTITLE = 'PLAY FREE IN YOUR BROWSER';

/** The closing card: the title on a yellow band, what to do, one deadpan line about what is coming, the disclaimer. */
export function drawEndCard(g: CanvasRenderingContext2D, lay: Layout, c: EndCard): void {
  const { u, W, H } = lay;
  g.save();
  g.fillStyle = white;
  g.fillRect(0, 0, W, H);
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  const portrait = lay.kind === 'portrait';
  const mx = lay.mx;
  const titleFs = (lay.kind === 'landscape' ? 148 : portrait ? 112 : 104) * u;
  g.font = `700 ${titleFs}px ${MONO}`;
  // the title on two lines in portrait/square if it does not fit on one
  const title = config.title.toUpperCase();
  const oneLineW = g.measureText(title).width;
  const lines = oneLineW + 2 * 0.5 * titleFs <= W - 2 * mx ? [title] : ['BREAK THE', 'ROBOT'];
  const bandPad = 0.42 * titleFs;
  const bandH = lines.length * titleFs * 1.12 + 2 * bandPad;
  const subFs = (lay.kind === 'landscape' ? 58 : 44) * u;
  const tasteFs = (lay.kind === 'landscape' ? 44 : 38) * u;
  const discFs = (lay.kind === 'landscape' ? 24 : 27) * u;
  g.font = `700 ${tasteFs}px ${MONO}`;
  const tasteLines = wrap(g, TASTE_LINE, W - 2 * mx);
  const urlH = c.url ? subFs * 1.5 : 0;
  const contentH = bandH + subFs * 2.1 + urlH + 120 * u + tasteLines.length * tasteFs * 1.4;
  const top = portrait ? Math.max(lay.safeTop + 60 * u, (H - contentH) / 2 - 40 * u) : Math.max(lay.safeTop, (H - contentH) / 2 - 24 * u);
  // band
  const bandW = W - 2 * mx;
  g.fillStyle = black;
  g.fillRect(mx, top - 6 * u, bandW, 6 * u);
  g.fillStyle = accent;
  g.fillRect(mx, top, bandW, bandH);
  g.fillStyle = black;
  g.fillRect(mx, top + bandH, bandW, 6 * u);
  g.font = `700 ${titleFs}px ${MONO}`;
  lines.forEach((l, i) => g.fillText(l, mx + bandPad, top + bandPad + titleFs * (0.88 + i * 1.12)));
  note('title', mx, top, bandW, bandH);
  // what to do
  let y = top + bandH + subFs * 1.7;
  g.fillStyle = black;
  g.font = `700 ${subFs}px ${MONO}`;
  g.fillText(SUBTITLE, mx, y);
  note('subtitle', mx, y - subFs, g.measureText(SUBTITLE).width, subFs * 1.2);
  if (c.url) {
    y += subFs * 1.5;
    g.font = `400 ${subFs * 0.8}px ${MONO}`;
    g.fillText(c.url, mx, y);
    note('url', mx, y - subFs * 0.8, g.measureText(c.url).width, subFs);
  }
  // the one line about what is coming: a rule, then typed
  y += 120 * u;
  const p = clamp01((c.t - c.tasteAt) / 0.9);
  if (c.t >= c.tasteAt) {
    g.fillStyle = black;
    g.fillRect(mx, y - tasteFs * 1.6, 120 * u, 6 * u);
    g.font = `700 ${tasteFs}px ${MONO}`;
    let left = Math.ceil(TASTE_LINE.length * p);
    tasteLines.forEach((l, i) => {
      g.fillText(l.slice(0, Math.max(0, left)), mx, y + i * tasteFs * 1.4);
      left -= l.length + 1;
    });
    note('taste', mx, y - tasteFs * 1.6, W - 2 * mx, tasteLines.length * tasteFs * 1.4 + tasteFs * 1.6);
  }
  // disclaimer, small, bottom
  g.fillStyle = DARK_GREY;
  g.font = `400 ${discFs}px ${MONO}`;
  const dLines = wrap(g, DISCLAIMER, W - 2 * mx);
  const dy = H - lay.safeBottom - (dLines.length - 1) * discFs * 1.4 - discFs * 0.9;
  dLines.forEach((l, i) => g.fillText(l, mx, dy + i * discFs * 1.4));
  note('disclaimer', mx, dy - discFs, W - 2 * mx, dLines.length * discFs * 1.4 + discFs * 0.4);
  void grey;
  g.restore();
}
