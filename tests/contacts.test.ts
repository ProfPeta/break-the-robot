import { describe, expect, it } from 'vitest';
import { createContactState, extractContactEvents, MAX_EVENTS_PER_TICK, type ContactEvent, type ContactFrame } from '../src/audio/contacts';
import { placeOf, throwOf, vacuumOf } from '../src/game/items';
import { Round } from '../src/game/round';
import { createSim } from './helpers/assets';

/** Run `ticks` control steps, extracting contact events after each one. */
async function run(r: Round, st = createContactState(), ticks: number, each?: (f: ContactFrame, i: number) => void) {
  const events: ContactEvent[] = [];
  const slide = { drag: 0, ice: 0, banana: 0, scrape: 0, vacuum: 0 };
  let maxPerTick = 0;
  for (let i = 0; i < ticks; i++) {
    await r.step();
    const f = extractContactEvents(r.sim, st);
    events.push(...f.events);
    maxPerTick = Math.max(maxPerTick, f.events.length);
    for (const k of Object.keys(slide) as (keyof typeof slide)[]) slide[k] = Math.max(slide[k], f.slide[k]);
    each?.(f, i);
  }
  return { events, slide, maxPerTick, st };
}

const pelvis = (r: Round): [number, number] => {
  const p = r.sim.data.xpos;
  return [p[3 * r.sim.pelvisBody]!, p[3 * r.sim.pelvisBody + 1]!];
};

describe('contact events', () => {
  it('walking: foot-floor events at about the gait rate, nothing else, no spam', async () => {
    const r = new Round(await createSim());
    r.start(3);
    const SECONDS = 20;
    let steadyDrag = 0; // the first steps scuff once (a foot lands moving forward); the steady gait must not slide
    const { events, slide, maxPerTick } = await run(r, createContactState(), SECONDS * 50, (f, i) => {
      if (i > 60) steadyDrag = Math.max(steadyDrag, f.slide.drag);
    });
    const left = events.filter((e) => e.pair === 'foot-floor' && e.side === 'left');
    const right = events.filter((e) => e.pair === 'foot-floor' && e.side === 'right');
    console.log(`walk ${SECONDS} s: left ${left.length} (${(left.length / SECONDS).toFixed(2)}/s), right ${right.length} (${(right.length / SECONDS).toFixed(2)}/s), others ${events.length - left.length - right.length}, max slide.drag ${slide.drag.toFixed(3)}, after the first 60 steps ${steadyDrag.toFixed(3)}`);
    // The gait clock is 0.6 s, so each foot lands 1.67 times a second.
    for (const n of [left.length, right.length]) {
      expect(n / SECONDS).toBeGreaterThan(1.4);
      expect(n / SECONDS).toBeLessThan(1.9);
    }
    expect(events.length).toBe(left.length + right.length); // no body, item or self-collision events while walking
    expect(maxPerTick).toBeLessThanOrEqual(1);
    // the feet alternate
    const feet = events.filter((e) => e.pair === 'foot-floor');
    const alternating = feet.slice(1).filter((e, i) => e.side !== feet[i]!.side).length;
    expect(alternating / (feet.length - 1)).toBeGreaterThan(0.9);
    // events are far enough apart (the tick of two events of the same foot differs by about 30)
    for (const side of [left, right]) for (let i = 1; i < side.length; i++) expect(side[i]!.tick - side[i - 1]!.tick).toBeGreaterThanOrEqual(8);
    // landing forces are those of a 33 kg robot: a few hundred newtons, and the foot is moving down when it lands
    for (const e of feet) {
      expect(e.normalForce).toBeGreaterThan(15);
      expect(e.normalForce).toBeLessThan(1500);
      expect(e.relativeSpeed).toBeGreaterThan(0);
      expect(e.impulse).toBeCloseTo(e.normalForce * 0.02, 9);
    }
    expect(steadyDrag).toBeLessThan(0.1); // walking is not sliding
  });

  it('starts silent: the first call after a restart is a baseline and the settling steps make no sound', async () => {
    const r = new Round(await createSim());
    const st = createContactState();
    r.start(1);
    const a = await run(r, st, 6);
    expect(a.events).toHaveLength(0);
    // restart in the middle of a walk: tick goes back to 0, the tracker re-baselines and the stand-up is silent
    r.start(2);
    const b = await run(r, st, 6);
    expect(b.events).toHaveLength(0);
  });

  it('a pushed-over robot: large robot-floor impacts, merged to at most N events per tick, rate limited', async () => {
    const r = new Round(await createSim());
    r.start(3);
    const st = createContactState();
    const twin = createContactState(); // a second tracker on the same sim must give the same answer (the extractor is read-only)
    await run(r, st, 100);
    extractContactEvents(r.sim, twin);
    r.schedule({ kind: 'push', body: 'robot/torso_link', force: [0, 800, 0], ticks: 6 });
    let same = true;
    const { events, slide, maxPerTick } = await run(r, st, 300, (f) => {
      const g = extractContactEvents(r.sim, twin);
      if (JSON.stringify(g.events) !== JSON.stringify(f.events)) same = false;
    });
    expect(r.status).toBe('fell');
    const hits = events.filter((e) => e.pair === 'robot-floor');
    const strongest = Math.max(...hits.map((e) => e.normalForce));
    const fastest = Math.max(...hits.map((e) => e.relativeSpeed));
    console.log(`push-over: ${events.length} events in 6 s (${hits.length} robot-floor, max force ${strongest.toFixed(0)} N, max speed ${fastest.toFixed(1)} m/s), max per tick ${maxPerTick}, slide.drag ${slide.drag.toFixed(2)}`);
    expect(hits.length).toBeGreaterThanOrEqual(3);
    expect(strongest).toBeGreaterThan(1000); // a 33 kg robot falling hard
    expect(fastest).toBeGreaterThan(2);
    expect(maxPerTick).toBeLessThanOrEqual(MAX_EVENTS_PER_TICK);
    expect(events.length).toBeLessThan(80); // tidy: not one event per contact per tick
    expect(same).toBe(true);
    expect(slide.drag).toBeGreaterThan(0.3); // it slides and drags on the floor
    // no event repeats within the cooldown unless it is much harder
    const byPair = new Map<string, ContactEvent>();
    for (const e of events) {
      const key = e.pair + (e.side ?? '');
      const p = byPair.get(key);
      if (p) expect(e.tick - p.tick >= 5 || (e.normalForce > p.normalForce * 1.6 && e.tick - p.tick >= 2)).toBe(true);
      byPair.set(key, e);
    }
  });

  for (const item of ['ball', 'pan', 'fish', 'cake'] as const) {
    it(`a thrown ${item} makes ${item}-specific events with a real closing speed`, async () => {
      const r = new Round(await createSim());
      r.start(3);
      const st = createContactState();
      await run(r, st, 100);
      const [x, y] = pelvis(r);
      r.schedule(throwOf(item, [x + 0.25, y, 0.8], [-1, 0]));
      const { events } = await run(r, st, 250);
      const mine = events.filter((e) => e.item === item);
      console.log(`${item}: ${mine.map((e) => `${e.pair} ${e.normalForce.toFixed(0)}N ${e.relativeSpeed.toFixed(1)}m/s`).join(', ')}`);
      expect(mine.length).toBeGreaterThanOrEqual(1);
      expect(mine.length).toBeLessThan(20);
      for (const e of mine) expect(e.pair).toMatch(new RegExp(`^(robot-item|item-floor):${item}$`));
      expect(Math.max(...mine.map((e) => e.relativeSpeed))).toBeGreaterThan(1.5); // thrown at 8 to 11 m/s
      expect(Math.max(...mine.map((e) => e.normalForce))).toBeGreaterThan(100);
    });
  }

  it('resting contact does not repeat: a cake and a pan lying on the floor are silent', async () => {
    const r = new Round(await createSim());
    r.start(5);
    const st = createContactState();
    await run(r, st, 20);
    // thrown to the sides of the walking robot, onto the floor
    const [x, y] = pelvis(r);
    r.schedule(throwOf('cake', [x + 1, y - 2.5, 0.05], [0, -1]));
    r.schedule(throwOf('pan', [x + 1, y + 2.5, 0.05], [0, 1]));
    const landing = await run(r, st, 150);
    expect(landing.events.some((e) => e.item === 'cake')).toBe(true);
    expect(landing.events.some((e) => e.item === 'pan')).toBe(true);
    // let them come to a stop, then watch 4 s of pure resting: no item events at all
    const bodies = ['item_cake_0', 'item_pan_0'].map((n) => r.sim.model.body(n).id);
    const at = () => bodies.map((b) => [r.sim.data.xpos[3 * b]!, r.sim.data.xpos[3 * b + 1]!]);
    await run(r, st, 150);
    const before = at();
    const rest = await run(r, st, 200);
    const after = at();
    const moved = Math.max(...before.map((p, i) => Math.hypot(p[0]! - after[i]![0]!, p[1]! - after[i]![1]!)));
    const items = rest.events.filter((e) => e.item);
    console.log(`resting: items moved ${moved.toFixed(4)} m in 4 s, ${items.length} item events (${landing.events.filter((e) => e.item).length} while landing)`);
    expect(moved).toBeLessThan(0.01); // they really are at rest
    expect(items).toHaveLength(0);
    // the robot's own steady stance repeats once per step only
    const feet = rest.events.filter((e) => e.pair === 'foot-floor');
    expect(feet.length).toBeLessThanOrEqual(Math.ceil(4 * 3.4) + 1);
  });

  it('banana and ice: the foot touching the patch is an event and sliding gives a slide level', async () => {
    for (const kind of ['banana', 'ice'] as const) {
      const r = new Round(await createSim());
      r.start(3);
      const st = createContactState();
      await run(r, st, 100);
      const [x, y] = pelvis(r);
      r.schedule(placeOf(kind, x + 0.5, y, 0));
      const { events, slide } = await run(r, st, 200);
      const hit = events.filter((e) => e.pair === `robot-item:${kind}`);
      console.log(`${kind}: ${hit.length} foot events, max slide level ${slide[kind].toFixed(2)}, max drag ${slide.drag.toFixed(2)}`);
      expect(hit.length).toBeGreaterThanOrEqual(1);
      expect(slide[kind]).toBeGreaterThan(0.1);
      expect(slide[kind === 'ice' ? 'banana' : 'ice']).toBe(0);
    }
  });

  it('the robot vacuum gives a vacuum slide level (motor hum) while it drives', async () => {
    const r = new Round(await createSim());
    r.start(3);
    const st = createContactState();
    await run(r, st, 100);
    const [x, y] = pelvis(r);
    r.schedule(vacuumOf(x + 1.5, y + 0.5, [0, -1]));
    let drivingLevel = 0;
    const { events } = await run(r, st, 100, (f, i) => {
      if (i > 20 && i < 60) drivingLevel = Math.max(drivingLevel, f.slide.vacuum);
    });
    expect(drivingLevel).toBeGreaterThan(0.5);
    expect(events.filter((e) => e.item === 'vacuum').length).toBeLessThan(10);
  });
});
