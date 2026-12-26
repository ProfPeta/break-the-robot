/**
 * Keeps the Web Audio context alive across the things phones do to it.
 *
 * - Unlock: a browser only lets a context start inside a user gesture. Safari on iOS counts `touchend` and
 *   `click`, Chrome counts `pointerup` for touch (`pointerdown` only for a mouse), so the first of any of those
 *   (or a key press) calls `unlock()`. The listeners stay until the context really reports `running`, so a
 *   gesture that did not count is not the end of it. If the context later drops out of `running` while the tab
 *   is visible (an iOS call or alarm leaves it `interrupted`), they are armed again.
 * - Hidden tab: the music is paused and the context suspended (no battery drain, no sound from a background
 *   tab); when the tab comes back the context resumes and the music fades in again. A resume outside a gesture
 *   may be refused (iOS), in which case the next touch does it.
 * - Silent switch: on iOS the Web Audio output follows the ringer switch. That is left alone on purpose: a
 *   game that plays over a switched-off ringer would be rude. (`navigator.audioSession.type = 'playback'`
 *   would override it; it is not set.)
 *
 * Nothing here needs real audio output: the unit test drives it with fakes.
 */

export interface GuardContext {
  /** `interrupted` exists on Safari only. */
  readonly state: string;
  resume(): Promise<void>;
  suspend(): Promise<void>;
  addEventListener?(type: 'statechange', fn: () => void): void;
}

export interface GuardDeps {
  /** Where gestures arrive (window). */
  events: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
  /** The document: `hidden` and `visibilitychange`. */
  doc: Pick<Document, 'hidden' | 'addEventListener' | 'removeEventListener'>;
  /** The shared context (created on first use). */
  ctx: () => GuardContext;
  /** Resume the context and start the music. Called synchronously from the gesture handler. */
  unlock: () => Promise<unknown>;
  music: { pause(): void; resume(): void };
  /** The page lifecycle events (`pageshow`, `pagehide`) go here; defaults to `events`. */
  page?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
}

/** Events that may count as a user gesture on some browser. Order does not matter. */
export const GESTURE_EVENTS = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'] as const;

export interface AudioGuard {
  /** True while the unlock listeners are installed. */
  readonly armed: boolean;
  /** Remove every listener. */
  dispose(): void;
}

export function installAudioGuard(deps: GuardDeps): AudioGuard {
  const { events, doc, music } = deps;
  const page = deps.page ?? events;
  let armed = false;
  let pausedByHide = false;
  let disposed = false;
  /** `unlock` has gone through once. A context that starts by itself (autoplay allowed) has not started the music yet. */
  let unlocked = false;

  const onGesture = () => {
    // Called inside the gesture: `unlock` must call ctx.resume() before it awaits anything.
    let p: Promise<unknown>;
    try {
      p = deps.unlock();
    } catch {
      return;
    }
    void p.then(() => { unlocked = true; settle(); }, () => undefined);
  };
  const settle = () => {
    if (!disposed && unlocked && deps.ctx().state === 'running') disarm();
  };
  const arm = () => {
    if (armed || disposed) return;
    armed = true;
    for (const t of GESTURE_EVENTS) events.addEventListener(t, onGesture, { capture: true, passive: true });
  };
  const disarm = () => {
    if (!armed) return;
    armed = false;
    for (const t of GESTURE_EVENTS) events.removeEventListener(t, onGesture, { capture: true });
  };

  const onVisibility = () => {
    const ctx = deps.ctx();
    if (doc.hidden) {
      music.pause();
      pausedByHide = true;
      if (ctx.state === 'running') void ctx.suspend().catch(() => undefined);
      return;
    }
    if (pausedByHide) {
      pausedByHide = false;
      music.resume();
    }
    if (ctx.state !== 'running') {
      // may be refused outside a gesture (iOS): then the next touch resumes it
      void ctx.resume().then(settle, () => undefined);
      arm();
    }
  };
  const onPageShow = () => {
    if (!doc.hidden) onVisibility();
  };
  const onState = () => {
    if (deps.ctx().state === 'running') settle();
    else if (!doc.hidden && !pausedByHide) arm();
  };

  doc.addEventListener('visibilitychange', onVisibility);
  page.addEventListener('pageshow', onPageShow);
  deps.ctx().addEventListener?.('statechange', onState);
  arm();

  return {
    get armed() {
      return armed;
    },
    dispose() {
      disposed = true;
      disarm();
      doc.removeEventListener('visibilitychange', onVisibility);
      page.removeEventListener('pageshow', onPageShow);
    },
  };
}
