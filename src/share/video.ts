/**
 * "Save video": export the slow-motion replay of a finished round as a short vertical 9:16 clip, entirely
 * in the browser (MediaRecorder on a canvas stream). No server, no libraries, no sound (the clip is silent).
 *
 * How it works
 *  1. The record is re-simulated through `replay()` (headless, about 50x real time) and the body poses of
 *     every control step are kept in memory. Same seed + inputs = the same fall, in every browser.
 *  2. `buildTimeline` maps video seconds to simulation ticks: real-time lead-in, eased slow motion around
 *     the fall, the rest of the fall, then a held picture with the score and one sentence, then the end card.
 *  3. A second, offscreen `Viewer` (own WebGL canvas, fixed size) draws the poses; the result is copied into
 *     a 2D canvas in the same task as the render (a WebGL canvas without preserveDrawingBuffer is blank
 *     afterwards, and Safari clears it eagerly), and frame.ts writes over it.
 *  4. `canvas.captureStream(fps)` feeds a `MediaRecorder`. It records in real time, so the clip is played
 *     out in real time too: every animation frame we look at the wall clock, work out which video second
 *     it is, and draw exactly that moment. A slow device therefore drops frames but never stretches the
 *     clip. A 12 s clip takes about 12 s plus the replay to export; the tab must stay visible meanwhile.
 *     (The sim is not stepped inside the draw loop: stepping is async and costs milliseconds per tick,
 *     which would make the frame times uneven. The poses are precomputed instead.)
 *  5. During the held final frame the canvas is still redrawn every frame (one faint corner pixel changes), otherwise
 *     canvas capture would emit no frames at the end and the hold would be cut off.
 *
 * `exportReplayVideo` never throws: failures come back as `{ ok: false, error }`.
 */
import { config } from '../config';
import type { RoundRecord } from '../game/record';
import { replay } from '../game/record';
import { Viewer } from '../render/viewer';
import type { Sim } from '../sim/sim';
import { createContactState, extractContactEvents } from '../audio/contacts';
import { ForceTracker, NO_FORCE, type ForceFrame } from '../render/force';
import { TEXT_SHARE, drawFrame, type Caption } from './frame';
import { buildTimeline, type PacingOptions, type Timeline } from './timeline';

export type { Caption } from './frame';
export type { PacingOptions, Timeline } from './timeline';
export { buildTimeline } from './timeline';

export interface ExportOptions {
  /** The finished round to replay. */
  record: RoundRecord;
  /**
   * The simulation to replay on. `replay()` resets and overwrites it, so use a Sim the game is not
   * drawing from right now (the game's own Sim is fine once the round is over and before "Again").
   */
  sim: Sim;
  caption: Caption;
  /** Frame size; must be even and 9:16. Default 1080 x 1920. */
  width?: number;
  height?: number;
  /** Default 30. */
  fps?: number;
  /** Slow-motion speed around the fall, as a fraction of real time. Default 0.25. */
  slowdown?: number;
  /** Fine control of the pacing (lead-in, window, hold). */
  pacing?: Omit<PacingOptions, 'slowdown'>;
  /** Which container to prefer when the browser can do both. Default 'mp4' (what social apps accept). */
  prefer?: 'mp4' | 'webm';
  /** Bits per second; default scales with the frame size (about 6 Mbit/s at 1080 x 1920). */
  videoBitsPerSecond?: number;
  /** File name without extension. Default `break-the-robot-<caption.name>`. */
  fileName?: string;
  /** 0..1: the replay takes the first 15 %, the recording the rest. */
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

export type ExportErrorCode = 'unsupported' | 'aborted' | 'replay-failed' | 'record-failed' | 'empty';

export type ExportResult =
  | {
      ok: true;
      blob: Blob;
      /** Container type without codecs, e.g. 'video/mp4' or 'video/webm'. */
      mime: string;
      /** The recorder's full type including codecs, e.g. 'video/webm;codecs=vp9'. */
      mimeFull: string;
      filename: string;
      width: number;
      height: number;
      fps: number;
      /** Length the clip was planned (and recorded in real time) to have, in seconds. */
      durationSec: number;
      /** False if the replay did not reproduce the record's final hash (other game version or engine). */
      replayMatches: boolean;
      /** Wall-clock milliseconds the whole export took. */
      exportMs: number;
    }
  | { ok: false; error: { code: ExportErrorCode; message: string } };

const MP4 = ['video/mp4;codecs=avc1', 'video/mp4;codecs=avc1.640028', 'video/mp4;codecs=avc1.42E01E', 'video/mp4'];
const WEBM = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm;codecs=h264', 'video/webm'];

/** The best container the browser can record, or null if it cannot record canvas video at all. */
export function pickMimeType(prefer: 'mp4' | 'webm' = 'mp4'): string | null {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return null;
  const order = prefer === 'mp4' ? [...MP4, ...WEBM] : [...WEBM, ...MP4];
  return order.find((m) => MediaRecorder.isTypeSupported(m)) ?? null;
}

/** True if this browser can export the video (MediaRecorder, canvas capture and a usable container). Cheap; use it to show or hide the button. */
export function canExportVideo(): boolean {
  if (typeof document === 'undefined' || typeof HTMLCanvasElement === 'undefined') return false;
  if (typeof HTMLCanvasElement.prototype.captureStream !== 'function') return false;
  return pickMimeType() !== null;
}

class ExportError extends Error {
  constructor(readonly code: ExportErrorCode, message: string) {
    super(message);
  }
}

/** Resolves on the next animation frame, or after 120 ms when the tab is hidden and frames stop. Returns the clock. */
function nextFrame(): Promise<number> {
  return new Promise((resolve) => {
    let done = false;
    const fin = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(performance.now());
    };
    const timer = setTimeout(fin, 120);
    requestAnimationFrame(fin);
  });
}

const extFor = (mime: string) => (mime.startsWith('video/mp4') ? 'mp4' : 'webm');
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export async function exportReplayVideo(opts: ExportOptions): Promise<ExportResult> {
  const t0 = performance.now();
  let host: HTMLDivElement | null = null;
  let viewer: Viewer | null = null;
  let stream: MediaStream | null = null;
  let recorder: MediaRecorder | null = null;
  try {
    const W = opts.width ?? 1080;
    const H = opts.height ?? 1920;
    const fps = opts.fps ?? 30;
    if (W % 2 || H % 2 || Math.abs(W / H - 9 / 16) > 0.01) throw new ExportError('unsupported', `Frame size ${W}x${H} is not an even 9:16 size.`);
    const progress = (f: number) => opts.onProgress?.(Math.min(1, Math.max(0, f)));
    const aborted = () => {
      if (opts.signal?.aborted) throw new ExportError('aborted', 'Export cancelled.');
    };

    // 0. can this browser record at all? Decide before spending time on the replay.
    if (typeof HTMLCanvasElement === 'undefined' || typeof HTMLCanvasElement.prototype.captureStream !== 'function') {
      throw new ExportError('unsupported', 'This browser cannot capture a canvas as video (no canvas.captureStream).');
    }
    const mimeFull = pickMimeType(opts.prefer ?? 'mp4');
    if (!mimeFull) throw new ExportError('unsupported', 'This browser cannot record video (no MediaRecorder container available).');
    aborted();

    await document.fonts?.load("500 40px 'Hanken Grotesk'").catch(() => undefined);

    // 1. re-simulate through replay() and keep the pose of every control step
    const { record, sim } = opts;
    const poses: Float64Array[] = [];
    const forces: ForceFrame[] = [];
    const tracker = new ForceTracker(sim);
    const contacts = createContactState();
    const estimate = (record.fallTick ?? 1000) + config.round.afterFallSeconds * config.sim.policyHz;
    let rep;
    try {
      rep = await replay(sim, record, {
        onTick: (round) => {
          aborted();
          forces[round.tick] = tracker.step(round, extractContactEvents(sim, contacts));
          poses[round.tick] = sim.bodyPoses(new Float64Array(7 * sim.bodyCount));
          if (round.tick % 25 === 0) progress(0.15 * Math.min(1, round.tick / estimate));
        },
      });
    } catch (e) {
      if (e instanceof ExportError) throw e;
      throw new ExportError('replay-failed', `The replay failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    const endTick = rep.round.tick;
    if (endTick < 2 || !poses[endTick]) throw new ExportError('replay-failed', 'The replay produced no frames.');
    progress(0.15);
    aborted();

    // 2. pacing
    const tl: Timeline = buildTimeline(
      { fallTick: rep.round.fallTick, inputTicks: record.inputs.map((i) => i.tick), endTick },
      { ...opts.pacing, slowdown: opts.slowdown },
    );

    // 3. canvases: the 2D output, and an offscreen viewer for the 3D picture
    const out = document.createElement('canvas');
    out.width = W;
    out.height = H;
    const g = out.getContext('2d', { alpha: false });
    if (!g) throw new ExportError('unsupported', 'No 2D canvas available.');
    host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = `position:fixed;left:-${W + 100}px;top:0;width:${W}px;height:${H}px;overflow:hidden;pointer-events:none`;
    document.body.appendChild(host);
    viewer = new Viewer(host, sim, { fixedSize: { width: W, height: H }, cameraScale: 0.72, followY: true });
    viewer.setLookAhead(false);
    viewer.setInsets({ top: H * 0.08, right: 0, bottom: H * TEXT_SHARE, left: 0 });
    const view = viewer.renderer.domElement;

    let snap: HTMLCanvasElement | null = null; // copy of the last 3D picture for the held final frame
    const draw = (v: number, firstFrame = false) => {
      const final = v >= tl.playSec;
      const x = tl.tickAt(v);
      let source: CanvasImageSource = snap ?? view;
      let tag: { text: string; x: number; y: number } | null = null;
      if (!(final && snap)) {
        const i = Math.min(tl.tickEnd - 1, Math.max(tl.tickStart, Math.floor(x)));
        const pressed = forces[i + 1] ?? NO_FORCE;
        viewer!.setPoseFrame(poses[i]!, poses[i + 1]!);
        viewer!.setForce(pressed);
        if (firstFrame) viewer!.snapCamera();
        viewer!.draw(Math.min(1, Math.max(0, x - i)));
        source = view;
        const l = pressed.lights.at(-1);
        if (l && !l.ground && l.p > 0.02 && !final) {
          const w = viewer!.lightPosition(l);
          const at = viewer!.worldScreen(w.x, w.y, w.z);
          tag = { text: `${l.impulse.toFixed(1)} N·s`, x: at.x + W * 0.17, y: at.y };
        }
        if (final) {
          snap = document.createElement('canvas');
          snap.width = view.width;
          snap.height = view.height;
          snap.getContext('2d')!.drawImage(view, 0, 0); // same task as the render
          source = snap;
        }
      }
      const held = v - tl.playSec;
      const ease = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;
      drawFrame(g, W, H, source, {
        caption: opts.caption,
        clockSec: v,
        score: final ? ease(held / 0.4) : 0,
        card: final ? ease((held - tl.holdSec / 2) / 0.5) : 0,
        force: tag,
      });
    };

    // 4. record. Draw the first frame (and compile shaders) before the recorder starts.
    stream = (out as HTMLCanvasElement).captureStream(fps);
    const bits = opts.videoBitsPerSecond ?? Math.round(W * H * fps * 0.1);
    try {
      recorder = new MediaRecorder(stream, { mimeType: mimeFull, videoBitsPerSecond: bits });
    } catch (e) {
      throw new ExportError('unsupported', `MediaRecorder refused ${mimeFull}: ${e instanceof Error ? e.message : String(e)}`);
    }
    const chunks: Blob[] = [];
    let recError: string | null = null;
    recorder.addEventListener('dataavailable', (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    });
    recorder.addEventListener('error', (e) => {
      recError = (e as unknown as { error?: Error }).error?.message ?? 'recorder error';
    });
    const stopped = new Promise<void>((resolve) => recorder!.addEventListener('stop', () => resolve(), { once: true }));

    draw(0, true);
    recorder.start(1000); // a timeslice: Safari and older Chromium deliver data in pieces, not only at stop
    const start = performance.now();
    const frameMs = 1000 / fps;
    let last = -Infinity;
    for (;;) {
      aborted();
      const now = await nextFrame();
      const v = (now - start) / 1000;
      if (recError) throw new ExportError('record-failed', recError);
      if (v < tl.totalSec && now - last < frameMs * 0.8) continue; // at most `fps` frames per second
      last = now;
      draw(Math.min(v, tl.totalSec));
      progress(0.15 + 0.85 * Math.min(1, v / tl.totalSec));
      if (v >= tl.totalSec) break;
    }
    // two more frames so the last picture is certainly in the recording, then close it
    for (let k = 0; k < 2; k++) {
      await nextFrame();
      draw(tl.totalSec);
    }
    recorder.stop();
    await Promise.race([stopped, new Promise<void>((_, rej) => setTimeout(() => rej(new ExportError('record-failed', 'The recorder did not finish.')), 10_000))]);
    if (recError) throw new ExportError('record-failed', recError);

    const type = mimeFull.split(';')[0]!;
    const blob = new Blob(chunks, { type });
    if (blob.size < 1000) throw new ExportError('empty', 'The recording is empty.');
    progress(1);
    const base = opts.fileName ?? `break-the-robot-${slug(opts.caption.name) || 'replay'}`;
    return {
      ok: true,
      blob,
      mime: type,
      mimeFull,
      filename: `${base}.${extFor(type)}`,
      width: W,
      height: H,
      fps,
      durationSec: tl.totalSec,
      replayMatches: rep.matches,
      exportMs: performance.now() - t0,
    };
  } catch (e) {
    if (e instanceof ExportError) return { ok: false, error: { code: e.code, message: e.message } };
    return { ok: false, error: { code: 'record-failed', message: e instanceof Error ? e.message : String(e) } };
  } finally {
    try {
      if (recorder && recorder.state !== 'inactive') recorder.stop();
    } catch {
      /* already stopped */
    }
    stream?.getTracks().forEach((t) => t.stop());
    viewer?.dispose();
    host?.remove();
  }
}

export type SaveOutcome = 'shared' | 'downloaded' | 'cancelled';

/** Save through a download link (object URL, revoked later). */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000); // Safari needs the URL to outlive the click
}

/**
 * Let the player keep the file. On phones and tablets (coarse pointer) with Web Share level 2 this opens the
 * share sheet with the video as a File (on iOS that is the way to "Save Video" to Photos or post it).
 * Everywhere else, and when sharing is refused, it downloads. Call it from a click handler: `navigator.share`
 * needs a fresh user gesture, which a 10+ second export has long used up, so do not call it right after the
 * export finishes by itself. Show a "Share" / "Save" button when the export is done and call this from it.
 */
export async function saveBlob(blob: Blob, filename: string, opts: { share?: 'auto' | 'always' | 'never'; title?: string } = {}): Promise<SaveOutcome> {
  const mode = opts.share ?? 'auto';
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (mode !== 'never' && typeof nav.share === 'function' && typeof nav.canShare === 'function') {
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    if (mode === 'always' || coarse) {
      try {
        const file = new File([blob], filename, { type: blob.type });
        if (nav.canShare({ files: [file] })) {
          await nav.share({ files: [file], title: opts.title ?? config.title });
          return 'shared';
        }
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled'; // the player closed the sheet
        // NotAllowedError (no fresh gesture) or anything else: fall back to a download
      }
    }
  }
  downloadBlob(blob, filename);
  return 'downloaded';
}
