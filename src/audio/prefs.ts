/**
 * Persistent audio preferences: music mode and mute. Stored in localStorage under `btr.` keys; if storage is
 * unavailable (private mode, blocked cookies, quota) the values live in memory for the session instead.
 *
 * UI wiring: `applyPrefs(music)` once at start-up (it pushes the stored values into the controller and keeps it
 * in sync afterwards); then the buttons only call `setMusicMode(...)` / `setMutedPref(...)`.
 */
import type { MusicController, MusicMode } from './music';

export interface AudioPrefs { readonly mode: MusicMode; readonly muted: boolean }

const KEY_MODE = 'btr.musicMode';
const KEY_MUTED = 'btr.muted';
/** 'lab' is the quiet room: the robot's steps and motors, and nothing else. */
export const DEFAULT_PREFS: AudioPrefs = { mode: 'lab', muted: false };

const memory = new Map<string, string>();

function read(key: string): string | null {
  try {
    const v = globalThis.localStorage?.getItem(key);
    if (v !== null && v !== undefined) return v;
  } catch { /* private mode or blocked storage */ }
  return memory.get(key) ?? null;
}

function write(key: string, value: string): void {
  memory.set(key, value);
  try { globalThis.localStorage?.setItem(key, value); } catch { /* keep the in-memory copy */ }
}

export function getMusicMode(): MusicMode {
  const v = read(KEY_MODE);
  return v === 'lab' || v === 'classical' ? v : DEFAULT_PREFS.mode;
}

export function getMutedPref(): boolean {
  const v = read(KEY_MUTED);
  return v === '1' ? true : v === '0' ? false : DEFAULT_PREFS.muted;
}

export function getPrefs(): AudioPrefs {
  return { mode: getMusicMode(), muted: getMutedPref() };
}

type Listener = (prefs: AudioPrefs) => void;
const listeners = new Set<Listener>();

/** Call `fn` after every change made through this module. Returns the unsubscribe function. */
export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function emit(): void {
  const p = getPrefs();
  for (const fn of [...listeners]) fn(p);
}

export function setMusicMode(mode: MusicMode): void {
  if (mode !== 'classical' && mode !== 'lab') return;
  if (mode === getMusicMode()) return;
  write(KEY_MODE, mode);
  emit();
}

export function setMutedPref(muted: boolean): void {
  if (muted === getMutedPref()) return;
  write(KEY_MUTED, muted ? '1' : '0');
  emit();
}

/** Push the stored preferences into the music controller now, and on every later change. Returns unsubscribe. */
export function applyPrefs(music: MusicController): () => void {
  const apply = (p: AudioPrefs) => { music.setMode(p.mode); music.setMuted(p.muted); };
  apply(getPrefs());
  return subscribe(apply);
}
