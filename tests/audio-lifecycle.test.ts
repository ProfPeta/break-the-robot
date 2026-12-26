import { describe, expect, it } from 'vitest';
import { GESTURE_EVENTS, installAudioGuard, type GuardContext, type GuardDeps } from '../src/audio/lifecycle';

/** A tiny EventTarget that remembers its listeners, so the tests can fire events and count what is installed. */
function fakeTarget() {
  const map = new Map<string, Set<() => void>>();
  return {
    addEventListener: (t: string, fn: () => void) => void (map.get(t) ?? map.set(t, new Set()).get(t)!).add(fn),
    removeEventListener: (t: string, fn: () => void) => void map.get(t)?.delete(fn),
    fire: (t: string) => [...(map.get(t) ?? [])].forEach((fn) => fn()),
    count: (only?: readonly string[]) => [...map].filter(([t]) => !only || only.includes(t)).reduce((n, [, s]) => n + s.size, 0),
  };
}

/** A context that only starts when `resume()` is called "inside a gesture" (the flag), like a browser. */
function fakeContext(initial = 'suspended') {
  const ctx = {
    state: initial,
    gesture: false,
    resumes: 0,
    suspends: 0,
    listeners: [] as (() => void)[],
    async resume() {
      ctx.resumes++;
      if (ctx.gesture) ctx.set('running');
    },
    async suspend() {
      ctx.suspends++;
      ctx.set('suspended');
    },
    addEventListener(_t: 'statechange', fn: () => void) {
      ctx.listeners.push(fn);
    },
    set(s: string) {
      ctx.state = s;
      ctx.listeners.forEach((fn) => fn());
    },
  };
  return ctx satisfies GuardContext & Record<string, unknown>;
}

function setup(initial = 'suspended') {
  const events = fakeTarget();
  const doc = Object.assign(fakeTarget(), { hidden: false });
  const ctx = fakeContext(initial);
  const music = { paused: 0, resumed: 0, pause() { this.paused++; }, resume() { this.resumed++; } };
  const unlocks = { n: 0 };
  const guard = installAudioGuard({
    events: events as unknown as GuardDeps['events'],
    doc: doc as unknown as GuardDeps['doc'],
    ctx: () => ctx,
    music,
    unlock: () => {
      unlocks.n++;
      return ctx.resume(); // synchronous call into resume(), as unlockAudio does
    },
  });
  /** Do something as if inside a user gesture. */
  const gesture = async (type: string) => {
    ctx.gesture = true;
    events.fire(type);
    await Promise.resolve();
    await Promise.resolve();
    ctx.gesture = false;
  };
  const flush = async () => {
    for (let i = 0; i < 4; i++) await Promise.resolve();
  };
  return { events, doc, ctx, music, unlocks, guard, gesture, flush };
}

describe('audio unlock', () => {
  it('a context that starts by itself (autoplay allowed) still waits for a gesture to start the music', async () => {
    const { guard, ctx, unlocks, gesture, flush } = setup();
    ctx.set('running');
    await flush();
    expect(guard.armed).toBe(true);
    await gesture('click');
    await flush();
    expect(unlocks.n).toBe(1);
    expect(guard.armed).toBe(false);
  });

  it('listens for every kind of gesture a browser may count (iOS touchend, Chrome pointerup, click, key)', () => {
    const { guard, events } = setup();
    expect(guard.armed).toBe(true);
    expect(events.count(GESTURE_EVENTS)).toBe(GESTURE_EVENTS.length);
    for (const t of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) expect(GESTURE_EVENTS).toContain(t);
  });

  it('keeps listening after a gesture that did not count (pointerdown of a touch), and stops once running', async () => {
    const { ctx, events, guard, unlocks } = setup();
    events.fire('pointerdown'); // not a gesture for this context: resume() is called, nothing starts
    await Promise.resolve();
    expect(unlocks.n).toBe(1);
    expect(ctx.state).toBe('suspended');
    expect(guard.armed).toBe(true);
    await setupGesture(ctx, events, 'touchend'); // the touchend counts
    expect(ctx.state).toBe('running');
    expect(guard.armed).toBe(false);
    expect(events.count(GESTURE_EVENTS)).toBe(0);
  });

  it('arms the listeners again when the context is interrupted (an iOS call or alarm)', async () => {
    const { ctx, guard, gesture } = setup();
    await gesture('pointerup');
    expect(guard.armed).toBe(false);
    ctx.set('interrupted');
    expect(guard.armed).toBe(true);
    await gesture('touchend');
    expect(ctx.state).toBe('running');
    expect(guard.armed).toBe(false);
  });
});

async function setupGesture(ctx: { gesture: boolean }, events: { fire(t: string): void }, type: string) {
  ctx.gesture = true;
  events.fire(type);
  await Promise.resolve();
  await Promise.resolve();
  ctx.gesture = false;
}

describe('hidden tab', () => {
  it('pauses the music and suspends the context when hidden, resumes both on return', async () => {
    const { ctx, doc, music, gesture, flush } = setup();
    await gesture('click');
    expect(ctx.state).toBe('running');
    doc.hidden = true;
    doc.fire('visibilitychange');
    await flush();
    expect(music.paused).toBe(1);
    expect(ctx.suspends).toBe(1);
    expect(ctx.state).toBe('suspended');
    doc.hidden = false;
    ctx.gesture = true; // a desktop browser lets the page resume its own context
    doc.fire('visibilitychange');
    await flush();
    expect(music.resumed).toBe(1);
    expect(ctx.state).toBe('running');
  });

  it('when the browser refuses a resume outside a gesture (iOS), the next touch does it', async () => {
    const { ctx, doc, guard, gesture, flush } = setup();
    await gesture('click');
    doc.hidden = true;
    doc.fire('visibilitychange');
    await flush();
    doc.hidden = false;
    doc.fire('visibilitychange'); // resume() is called without a gesture: refused, state stays suspended
    await flush();
    expect(ctx.state).toBe('suspended');
    expect(guard.armed).toBe(true);
    await gesture('touchend');
    expect(ctx.state).toBe('running');
  });

  it('does not touch a context that never started (no gesture yet) and is hidden', async () => {
    const { ctx, doc, music, flush } = setup();
    doc.hidden = true;
    doc.fire('visibilitychange');
    await flush();
    expect(ctx.suspends).toBe(0);
    expect(music.paused).toBe(1); // a harmless no-op in the real music controller
  });

  it('does not arm on the statechange that its own suspend() causes', async () => {
    const { ctx, doc, guard, gesture, flush } = setup();
    await gesture('click');
    doc.hidden = true;
    doc.fire('visibilitychange');
    await flush();
    expect(ctx.state).toBe('suspended');
    expect(guard.armed).toBe(false);
  });

  it('dispose removes every listener', async () => {
    const { events, doc, guard } = setup();
    guard.dispose();
    expect(events.count()).toBe(0);
    expect(doc.count()).toBe(0);
  });
});
