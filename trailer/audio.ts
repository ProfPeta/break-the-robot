/**
 * Offline audio for the trailer, rendered in the page with OfflineAudioContext:
 *  - the sound effects, from the SAME contact events the picture is made from (src/audio/contacts.ts), played by the
 *    game's own synthesizer (src/audio/sfx.ts) at the exact film time of each event;
 *  - the music, from the game's own score and instruments (src/audio/music*.ts), nothing but our synthesis.
 * Stems come back as raw float32 so the driver can write WAV files and mix them with ffmpeg.
 */
import type { ContactEvent } from '../src/audio/contacts';
import { renderOffline } from '../src/audio/music';
import { createSfx } from '../src/audio/sfx';

export const SAMPLE_RATE = 48000;

export interface SfxEvent {
  /** Film time in seconds at which the sound should start. */
  time: number;
  e: ContactEvent;
  /** Level trim for this event (default 1). */
  gain?: number;
}
export interface WindEvent { time: number; peak: number; seconds: number }
export interface SlidePoint { time: number; levels: { drag: number; ice: number; banana: number; scrape: number; vacuum: number } }
export interface SfxPlan {
  total: number;
  events: SfxEvent[];
  winds: WindEvent[];
  slides: SlidePoint[];
  /** Film times at which every continuous loop (slides) is switched off, e.g. at a hard cut. */
  silence: number[];
}

type Item = { time: number; run: () => void };

/** Render the effects of a plan. The context is suspended at each 0.1 s window so the synthesizer sees a running clock. */
export async function renderSfx(plan: SfxPlan): Promise<Float32Array[]> {
  const ctx = new OfflineAudioContext(2, Math.ceil(plan.total * SAMPLE_RATE), SAMPLE_RATE);
  const sfx = createSfx({ ctx, out: ctx.destination, seed: 0x5fe0 });
  const items: Item[] = [];
  const bus = new Map<number, number>();
  for (const ev of plan.events) {
    items.push({
      time: ev.time,
      run: () => {
        const e = ev.gain && ev.gain !== 1 ? { ...ev.e, normalForce: ev.e.normalForce * ev.gain } : ev.e;
        sfx.play(e, ev.time - 0.004);
      },
    });
  }
  for (const w of plan.winds) items.push({ time: w.time, run: () => sfx.wind(w.peak, w.seconds, w.time - 0.004) });
  for (const s of plan.slides) items.push({ time: s.time, run: () => sfx.setSlides(s.levels) });
  for (const t of plan.silence) items.push({ time: t, run: () => sfx.setSlides({ drag: 0, ice: 0, banana: 0, scrape: 0, vacuum: 0 }) });
  items.sort((a, b) => a.time - b.time);
  // group into 0.1 s windows
  const windows = new Map<number, Item[]>();
  for (const it of items) {
    const w = Math.max(0.02, Math.floor(it.time * 10) / 10);
    let list = windows.get(w);
    if (!list) windows.set(w, (list = []));
    list.push(it);
  }
  void bus;
  for (const [w, list] of [...windows].sort((a, b) => a[0] - b[0])) {
    if (w >= plan.total - 0.05) continue;
    void ctx.suspend(w).then(() => {
      for (const it of list) it.run();
      void ctx.resume();
    });
  }
  const buf = await ctx.startRendering();
  sfx.dispose();
  return [buf.getChannelData(0).slice(), buf.getChannelData(1).slice()];
}

/** Render `seconds` of a piece of the game's classical music. */
export async function renderMusicStem(piece: string, seconds: number): Promise<Float32Array[]> {
  const buf = await renderOffline(piece, seconds, SAMPLE_RATE);
  return [buf.getChannelData(0).slice(), buf.getChannelData(1).slice()];
}

/** Float32 samples as base64 (little endian), for the trip to the driver. */
export function f32Base64(a: Float32Array): string {
  const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
