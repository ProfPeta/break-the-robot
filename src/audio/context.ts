/**
 * The one shared Web Audio context and its three gain buses. Everything that makes sound plugs into
 * `sfx` (contact effects) or `music` (music and the quiet room); `master` carries the mute.
 * Browsers (iOS above all) only start audio inside a user gesture, so call `unlockAudio()` from a
 * pointerdown/keydown handler. Before that, `audio()` still works but nothing is audible.
 */
export interface AudioBuses { ctx: AudioContext; master: GainNode; sfx: GainNode; music: GainNode }

let buses: AudioBuses | null = null;

export function audio(): AudioBuses {
  if (buses) return buses;
  const Ctor: typeof AudioContext = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctor();
  const master = ctx.createGain();
  const sfx = ctx.createGain();
  const music = ctx.createGain();
  sfx.connect(master);
  music.connect(master);
  master.connect(ctx.destination);
  buses = { ctx, master, sfx, music };
  return buses;
}

/** Create (if needed) and resume the context. Must be called from inside a user gesture. */
export async function unlockAudio(): Promise<AudioBuses> {
  const b = audio();
  if (b.ctx.state !== 'running') await b.ctx.resume();
  return b;
}

/** Mute everything (effects and music) without stopping anything. */
export function setMuted(muted: boolean): void {
  const { ctx, master } = audio();
  master.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, 0.02);
}
