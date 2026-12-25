/**
 * Trailer renderer page (dev only, served by trailer/vite.config.ts; never part of the game build).
 *
 * Loads recorded rounds (trailer/rounds/*.json, RoundRecord), replays each through the real Sim and Round, keeps the
 * pose of every physics substep (200 Hz) and every contact event, and then draws any moment of it with the real
 * Viewer at an exact time: the driver (scripts/trailer-render.mjs) asks for frame k of the film and gets a PNG.
 * Nothing runs in real time. The same contact events feed the offline audio render (trailer/audio.ts).
 */
import * as THREE from 'three';
import { createContactState, extractContactEvents, type ContactEvent, type SlideLevels } from '../src/audio/contacts';
import { config } from '../src/config';
import { replay, type RoundRecord } from '../src/game/record';
import { loadSim } from '../src/loadSim';
import { Viewer } from '../src/render/viewer';
import type { Sim } from '../src/sim/sim';
import { applyCam, camAt, smoothedXYZ, type CamKey } from './camera';
import { f32Base64, renderMusicStem, renderSfx, SAMPLE_RATE, type SfxPlan } from './audio';
import { FPS, frameCount, segmentAt, TimeMap, typeProgress, type ShotDef } from './film';
import { FILMS } from './shots';
import { boxes, drawEndCard, drawReadout, drawScore, drawStrip, layoutFor } from './overlay';

/** Seconds per physics substep (config.sim.physicsDt) and per control step. */
export const SUB_DT = config.sim.physicsDt;
export const TICK_DT = 1 / config.sim.policyHz;
const SUBS = config.sim.decimation;

export interface Prepared {
  id: string;
  record: RoundRecord;
  nbody: number;
  /** Pose of every body at every physics substep: `poses.subarray(i * stride, (i + 1) * stride)` is the state at i * SUB_DT. */
  poses: Float32Array;
  nPoses: number;
  stride: number;
  /** Pelvis x, y, z at each substep (for the camera). */
  path: Float32Array;
  ticks: number;
  /** Contact events with the time (s) they should sound at. */
  events: { time: number; e: ContactEvent }[];
  /** Slide levels per control step (5 numbers: drag, ice, banana, scrape, vacuum). */
  slides: Float32Array;
  /** Inputs with their time in seconds. */
  inputs: RoundRecord['inputs'];
}

let sim: Sim;
const prepared = new Map<string, Prepared>();

async function ensureSim(): Promise<Sim> {
  if (!sim) sim = await loadSim();
  return sim;
}

/** Re-simulate a record and keep everything needed to draw and sound it at any time. */
export async function prepare(id: string, record?: RoundRecord): Promise<Prepared> {
  const hit = prepared.get(id);
  if (hit) return hit;
  const s = await ensureSim();
  const rec = record ?? ((await (await fetch(`/trailer/rounds/${id}.json`)).json()) as RoundRecord);
  const stride = 7 * s.bodyCount;
  const maxPoses = (rec.fallTick ?? 1500) * SUBS + 3000 * SUBS;
  let poses = new Float32Array(stride * 1400 * SUBS);
  let n = 0;
  const tmp = new Float64Array(stride);
  const grab = () => {
    if ((n + 1) * stride > poses.length) {
      const bigger = new Float32Array(poses.length * 2);
      bigger.set(poses);
      poses = bigger;
    }
    s.bodyPoses(tmp);
    poses.set(tmp, n * stride);
    n++;
  };
  // The physics substeps are the only place where the intermediate states exist: wrap mj_step on this module instance.
  const mj = (s as unknown as { mj: { mj_step: (m: unknown, d: unknown) => void } }).mj;
  const original = mj.mj_step;
  mj.mj_step = (m, d) => {
    original(m, d);
    grab(); // xpos is the state at the START of the substep (mj_step runs its forward first), so this is state i
  };
  const contacts = createContactState();
  const events: Prepared['events'] = [];
  const slideList: number[] = [];
  let ticks = 0;
  try {
    const res = await replay(s, rec, {
      onTick: (round) => {
        const f = extractContactEvents(s, contacts);
        for (const e of f.events) events.push({ time: (e.tick - 1) * TICK_DT + 0.015, e });
        const sl: SlideLevels = f.slide;
        slideList.push(sl.drag, sl.ice, sl.banana, sl.scrape, sl.vacuum);
        ticks = round.tick;
      },
    });
    if (!res.matches) throw new Error(`record ${id} does not replay to its hash (stale game version?)`);
  } finally {
    mj.mj_step = original;
  }
  grab(); // the state after the last step
  const pel = s.pelvisBody;
  const path = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    path[3 * i] = poses[i * stride + 7 * pel]!;
    path[3 * i + 1] = poses[i * stride + 7 * pel + 1]!;
    path[3 * i + 2] = poses[i * stride + 7 * pel + 2]!;
  }
  void maxPoses;
  const p: Prepared = {
    id, record: rec, nbody: s.bodyCount, poses: poses.slice(0, n * stride), nPoses: n, stride, path, ticks, events,
    slides: Float32Array.from(slideList), inputs: rec.inputs,
  };
  prepared.set(id, p);
  return p;
}

// ---------------------------------------------------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------------------------------------------------

export interface DrawSpec {
  id: string;
  /** Simulation time in seconds. */
  simTime: number;
  /** Output seconds since the shot started (the camera keys use this). */
  shotTime: number;
  cam: readonly CamKey[];
  /** Seconds of Gaussian smoothing of the followed path. */
  sigma?: number;
  /** Simulation seconds per output frame, for the wind streaks (they animate with wall time in the live game). */
  windDt?: number;
}

export interface Surface {
  W: number;
  H: number;
  viewer: Viewer;
  out: HTMLCanvasElement;
  g: CanvasRenderingContext2D;
}

let surface: Surface | null = null;

/** The drawing surface for a frame size (a fixed-size viewer and a 2D canvas the overlays are drawn on). */
export async function surfaceFor(W: number, H: number): Promise<Surface> {
  if (surface && surface.W === W && surface.H === H) return surface;
  if (surface) {
    surface.viewer.dispose();
    surface.out.remove();
  }
  const s = await ensureSim();
  const host = document.getElementById('host')!;
  const viewer = new Viewer(host, s, { fixedSize: { width: W, height: H } });
  const out = document.createElement('canvas');
  out.width = W;
  out.height = H;
  out.style.display = 'none';
  document.body.appendChild(out);
  const g = out.getContext('2d', { alpha: false })!;
  // the robot meshes load asynchronously: wait until they are in (a few frames of the idle pose)
  await new Promise((r) => setTimeout(r, 800));
  surface = { W, H, viewer, out, g };
  return surface;
}

const prevBuf = new Map<number, Float64Array>();
const bufFor = (n: number, which: number): Float64Array => {
  const key = n * 2 + which;
  let b = prevBuf.get(key);
  if (!b) prevBuf.set(key, (b = new Float64Array(n)));
  return b;
};

/** Draw the 3D picture of `spec` into the surface's viewer canvas (does not copy it anywhere). */
export function draw3d(surf: Surface, spec: DrawSpec): void {
  const p = prepared.get(spec.id);
  if (!p) throw new Error(`round ${spec.id} was not prepared`);
  const { viewer } = surf;
  const n = Math.min(p.nPoses - 1.001, Math.max(0, spec.simTime / SUB_DT));
  const i = Math.floor(n);
  const a = n - i;
  const pv = bufFor(p.stride, 0);
  const cv = bufFor(p.stride, 1);
  pv.set(p.poses.subarray(i * p.stride, (i + 1) * p.stride));
  cv.set(p.poses.subarray((i + 1) * p.stride, (i + 2) * p.stride));
  // a wind gust has no body: show it from the recorded input (age in control steps)
  const tickF = spec.simTime / TICK_DT;
  let wind: { dir: readonly [number, number]; age: number; total: number } | null = null;
  for (const inp of p.inputs) {
    if (inp.kind === 'wind' && tickF >= inp.tick && tickF < inp.tick + inp.ticks) wind = { dir: inp.dir, age: Math.floor(tickF - inp.tick), total: inp.ticks };
  }
  viewer.setPoseFrame(pv, cv);
  // `push` swaps prev/curr and reads the wind of a live sim; feed it the two poses and the wind through a stand-in
  const frames = [pv, cv];
  let k = 0;
  const standIn = {
    bodyPoses: (out: Float64Array) => (out.set(frames[k++ % 2]!), out),
    snapshot: () => ({ winds: wind ? [wind] : [] }),
  } as unknown as Sim;
  viewer.push(standIn);
  viewer.push(standIn);
  const sig = spec.sigma ?? 0.3;
  const [fx, fy, fz] = smoothedXYZ(p.path, 1 / SUB_DT, spec.simTime, sig);
  const cs = camAt(spec.cam, spec.shotTime);
  viewer.drawDt = spec.windDt ?? 1 / 60;
  viewer.cameraRig = (_pelvis: THREE.Vector3, camera: THREE.PerspectiveCamera, focus: THREE.Vector3) => applyCam(camera, focus, cs, fx, fy, fz);
  viewer.draw(a);
}

export async function init(): Promise<void> {
  await ensureSim();
  await document.fonts.load('700 40px "JetBrains Mono"');
  await document.fonts.load('400 40px "JetBrains Mono"');
}

/** PNG of a canvas as base64 (no data: prefix). */
export async function pngBase64(c: HTMLCanvasElement): Promise<string> {
  const blob: Blob = await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), 'image/png'));
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Debug and contact sheets: one frame of a prepared round with a camera, as base64 PNG. */
export async function snap(o: { W: number; H: number; spec: DrawSpec }): Promise<string> {
  const surf = await surfaceFor(o.W, o.H);
  draw3d(surf, o.spec);
  surf.g.drawImage(surf.viewer.renderer.domElement, 0, 0);
  return pngBase64(surf.out);
}

/**
 * Contact sheet: for each round a row of frames at the given times (seconds relative to `anchor`: the fall, else the
 * first input), drawn with the default follow camera. Returns a base64 PNG.
 */
export async function sheet(o: {
  rounds: { id: string; label: string; record?: RoundRecord; anchor?: number }[];
  offsets: number[];
  cell: { w: number; h: number };
  cam?: CamKey[];
}): Promise<string> {
  const { cell, offsets } = o;
  const surf = await surfaceFor(cell.w, cell.h);
  const out = document.createElement('canvas');
  out.width = cell.w * offsets.length;
  out.height = cell.h * o.rounds.length;
  const g = out.getContext('2d', { alpha: false })!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, out.width, out.height);
  const cam: CamKey[] = o.cam ?? [{ t: 0, az: 18, el: 8, dist: 5.4, lookZ: 0.8, fov: 40, lead: 0.25, zf: 1 }];
  for (let r = 0; r < o.rounds.length; r++) {
    const ro = o.rounds[r]!;
    const p = await prepare(ro.id, ro.record);
    const anchor = ro.anchor ?? ((p.record.fallTick ?? p.record.inputs[0]?.tick ?? 100) * TICK_DT);
    for (let c = 0; c < offsets.length; c++) {
      draw3d(surf, { id: ro.id, simTime: Math.max(0, anchor + offsets[c]!), shotTime: 0, cam, sigma: 0.35 });
      g.drawImage(surf.viewer.renderer.domElement, c * cell.w, r * cell.h);
      g.fillStyle = '#000';
      g.font = `700 ${Math.round(cell.h / 14)}px "JetBrains Mono"`;
      g.fillText(`${ro.label}  t=${(anchor + offsets[c]!).toFixed(2)}`, c * cell.w + 6, r * cell.h + cell.h / 12);
    }
  }
  return pngBase64(out);
}

// ---------------------------------------------------------------------------------------------------------------------
// Films
// ---------------------------------------------------------------------------------------------------------------------

const timeMaps = new WeakMap<ShotDef, TimeMap>();
const mapOf = (s: ShotDef): TimeMap => {
  let m = timeMaps.get(s);
  if (!m) timeMaps.set(s, (m = new TimeMap(s)));
  return m;
};

export interface FrameInfo {
  png: string;
  boxes: typeof boxes;
  segment: string;
  simTime: number | null;
}

/** Everything one segment needs before its frames can be drawn: the rounds, replayed. */
export async function prepareFilm(filmId: string, only?: number): Promise<void> {
  const film = FILMS[filmId]!;
  for (const [i, seg] of film.segments.entries()) {
    if (only !== undefined && i !== only) continue;
    if (seg.kind === 'shot') await prepare(seg.round);
  }
}

/** Draw frame `frame` of a film at W x H and return it as PNG. */
export async function renderFrame(o: { film: string; W: number; H: number; frame: number; plain?: boolean }): Promise<FrameInfo> {
  const film = FILMS[o.film];
  if (!film) throw new Error(`unknown film ${o.film}`);
  const surf = await surfaceFor(o.W, o.H);
  const lay = layoutFor(o.W, o.H);
  const g = surf.g;
  boxes.length = 0;
  const seg = segmentAt(film, o.frame);
  const t = o.frame / FPS;
  let simTime: number | null = null;
  let name = 'none';
  if (!seg) {
    g.fillStyle = '#fff';
    g.fillRect(0, 0, o.W, o.H);
  } else if (seg.kind === 'card') {
    name = 'card';
    drawEndCard(g, lay, { t: t - seg.at, tasteAt: seg.tasteAt, url: config.publicUrl });
  } else {
    name = seg.round;
    await prepare(seg.round);
    const tm = mapOf(seg);
    const tau = Math.max(0, t - seg.at);
    simTime = tm.sim(tau);
    const cam = lay.kind === 'portrait' ? seg.cam.portrait : lay.kind === 'square' ? (seg.cam.square ?? seg.cam.landscape) : seg.cam.landscape;
    draw3d(surf, { id: seg.round, simTime, shotTime: tau, cam, sigma: seg.sigma, windDt: tm.speedAt(tau) / FPS });
    g.drawImage(surf.viewer.renderer.domElement, 0, 0);
    if (!o.plain) {
      if (seg.readout && tau >= seg.readout.from && tau < seg.readout.to) drawReadout(g, lay, { simTime, speed: tm.speedAt(tau) });
      if (seg.strip && tau >= seg.strip.from && tau < seg.strip.to) {
        drawStrip(g, lay, { chip: seg.strip.chip, text: seg.strip.text, progress: typeProgress(tau, seg.strip.from) });
      }
      if (seg.score && tau >= seg.score.from) {
        drawScore(g, lay, { trial: seg.score.trial, value: seg.score.value, line: seg.score.line, progress: typeProgress(tau, seg.score.from, 0.7) });
      }
    }
  }
  return { png: await pngBase64(surf.out), boxes: boxes.map((b) => ({ ...b })), segment: name, simTime };
}

/** The sound plan of a film: every contact event of every shot at its film time, the wind gusts, the slides, the clangs. */
export async function audioPlan(filmId: string): Promise<SfxPlan> {
  const film = FILMS[filmId]!;
  const plan: SfxPlan = { total: film.total, events: [], winds: [], slides: [], silence: [] };
  for (const seg of film.segments) {
    if (seg.kind !== 'shot' || seg.mute) continue;
    const p = await prepare(seg.round);
    const tm = mapOf(seg);
    const end = tm.sim(seg.dur);
    for (const ev of p.events) {
      if (ev.time < seg.sim0 || ev.time > end) continue;
      const tau = tm.shotTime(ev.time);
      if (Number.isFinite(tau) && tau < seg.dur) plan.events.push({ time: seg.at + tau, e: ev.e, gain: seg.gain });
    }
    for (const inp of p.inputs) {
      if (inp.kind !== 'wind') continue;
      const s0 = inp.tick * TICK_DT;
      const tau = tm.shotTime(s0);
      if (Number.isFinite(tau)) plan.winds.push({ time: seg.at + tau, peak: inp.peak, seconds: (inp.ticks * TICK_DT) / Math.max(0.2, tm.speedAt(tau)) });
    }
    for (let tau = 0; tau < seg.dur; tau += 0.1) {
      const tick = Math.min(p.ticks - 1, Math.max(0, Math.floor(tm.sim(tau) / TICK_DT)));
      const L = p.slides.subarray(5 * tick, 5 * tick + 5);
      plan.slides.push({ time: seg.at + tau, levels: { drag: L[0]!, ice: L[1]!, banana: L[2]!, scrape: L[3]!, vacuum: L[4]! } });
    }
    plan.silence.push(seg.at + seg.dur);
  }
  for (const c of film.clangs) {
    const p = await prepare(c.round);
    const hits = p.events.filter((x) => x.e.pair.startsWith('robot-item:pan') || x.e.pair.startsWith('item-floor:pan'));
    hits.sort((a, b) => b.e.normalForce - a.e.normalForce);
    const best = hits[0];
    if (best) plan.events.push({ time: c.time, e: { ...best.e, tick: 0 }, gain: c.gain });
  }
  return plan;
}

/** Render the stems of a film: effects and music, as base64 float32 channels. */
export async function renderAudio(filmId: string): Promise<{ sfx: string[]; music: string[] | null; sampleRate: number; events: number; musicAt: number; musicUntil: number }> {
  const film = FILMS[filmId]!;
  const plan = await audioPlan(filmId);
  const sfx = await renderSfx(plan);
  let music: string[] | null = null;
  if (film.music) music = (await renderMusicStem(film.music.piece, film.music.until - film.music.at + 0.5)).map(f32Base64);
  return { sfx: sfx.map(f32Base64), music, sampleRate: SAMPLE_RATE, events: plan.events.length, musicAt: film.music?.at ?? 0, musicUntil: film.music?.until ?? 0 };
}

export const filmInfo = (id: string) => {
  const f = FILMS[id]!;
  return {
    frames: frameCount(f), total: f.total, def: f, defs: f.segments,
    segments: f.segments.map((s) => ({ kind: s.kind, at: s.at, dur: s.dur, round: s.kind === 'shot' ? s.round : null })),
  };
};
export const thumbInfo = () => ({ film: 'main', time: FILMS.main!.thumb ?? 0 });

declare global {
  interface Window {
    trailer: Record<string, unknown>;
    __ready?: boolean;
  }
}
window.trailer = { init, prepare, snap, sheet, surfaceFor, draw3d, pngBase64, prepareFilm, renderFrame, renderAudio, filmInfo, thumbInfo };
window.__ready = true;
