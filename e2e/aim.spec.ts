/**
 * Aiming accuracy against the live game (?hook), with real mouse and real touch input.
 *
 * What is checked, for every gesture that has a direction:
 *  - WYSIWYG: the arrow drawn on screen during the drag points the way the applied vector appears on screen,
 *    where the effect acts (the pushed body, the robot for wind, the target of a throw);
 *  - the world direction that was applied is the intended one to within 5 degrees (the drag is made by
 *    projecting the intended world direction onto the screen at that point, as a player would see it);
 *  - strength grows with the drag, strictly, until the cap, and nothing exceeds the cap;
 *  - a throw arrives where it was aimed, a drag that is too short says so, a stuck press does not block the next one.
 */
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { config } from '../src/config';

type Pt = { x: number; y: number };
const SLOW = 'speed=0.1'; // the world barely moves between "compute the screen point" and "release"
const TOL_DEG = 5;
const G = 9.81;
const SPEED = { ball: 11, cake: 8, fish: 9, pan: 10 } as const;
const KEY = { push: '1', wind: '2', banana: '3', ice: '4', vacuum: '5', ball: '6', cake: '7', fish: '8', pan: '9' } as const;

async function open(page: Page, query = `seed=7&${SLOW}`) {
  await page.goto(`/?hook=1&${query}`);
  await page.waitForFunction(() => (window as any).btr?.ready, null, { timeout: 120_000 });
  await page.locator('#begin').click(); // the start screen lies over the walking robot
  await page.waitForTimeout(700);
}
/** Restart the round and let the follow camera settle (it eases to the new robot), so the screen does not drift under the test. */
const fresh = async (page: Page) => {
  await page.keyboard.press('r');
  await page.waitForTimeout(1100);
};
/**
 * The dev server reloads the page when someone saves a source file; a trial that meets a reload is simply run again
 * on the fresh page (up to 3 times), so the measurement is of the code and not of the editor.
 */
async function retrying<T>(page: Page, query: string, body: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await body();
    } catch (e) {
      if (attempt >= 3 || !/navigation|Execution context|Target closed/.test(String(e))) throw e;
      await open(page, query);
    }
  }
}
/**
 * Everything below that reads the live game does it inside ONE page.evaluate, so the world and the follow camera
 * cannot move between two reads.
 */
type Anchor = string | readonly [number, number, number];
/** Where to press (screen) and the unit screen vector a world heading has at that anchor. */
const aimAt = (page: Page, anchor: Anchor, h: number) =>
  page.evaluate(
    ([anchor, h]) => {
      const b = (window as any).btr;
      const w: number[] = typeof anchor === 'string' ? b.bodyWorld(anchor) : (anchor as number[]);
      const from = typeof anchor === 'string' ? b.bodyScreen(anchor) : b.worldScreen(w[0], w[1], w[2]);
      const r = ((h as number) * Math.PI) / 180;
      const a = b.worldScreen(w[0], w[1], w[2]);
      const c = b.worldScreen(w[0] + Math.cos(r) * 0.3, w[1] + Math.sin(r) * 0.3, w[2]);
      const n = Math.hypot(c.x - a.x, c.y - a.y);
      return { from: from as Pt, sd: [(c.x - a.x) / n, (c.y - a.y) / n] as [number, number] };
    },
    [anchor, h] as const,
  );
/** The applied intervention, its world direction, and the screen direction that direction has where it acts. */
const outcome = (page: Page) =>
  page.evaluate(
    ([speeds, g]) => {
      const b = (window as any).btr;
      const list = JSON.parse(JSON.stringify(b.round.inputs)) as any[];
      if (list.length !== 1) return { n: list.length } as any;
      const i = list[0];
      let at: number[];
      let dir: number[];
      if (i.kind === 'push') {
        at = b.bodyWorld(i.body);
        dir = [i.force[0], i.force[1]];
      } else if (i.kind === 'wind') {
        at = b.bodyWorld('robot/torso_link');
        dir = i.dir;
      } else if (i.kind === 'vacuum') {
        at = [i.x, i.y, 0];
        dir = i.heading;
      } else {
        const T = 2.5 / (speeds as any)[i.item];
        at = [i.pos[0] + i.vel[0] * T, i.pos[1] + i.vel[1] * T, i.pos[2] + i.vel[2] * T - 0.5 * (g as number) * T * T];
        dir = [i.vel[0], i.vel[1]];
      }
      const n = Math.hypot(dir[0]!, dir[1]!);
      const a = b.worldScreen(at[0], at[1], at[2]);
      const c = b.worldScreen(at[0]! + (dir[0]! / n) * 0.3, at[1]! + (dir[1]! / n) * 0.3, at[2]);
      const m = Math.hypot(c.x - a.x, c.y - a.y);
      const torso = b.bodyWorld('robot/torso_link');
      return { n: 1, input: i, at, dir, shown: [(c.x - a.x) / m, (c.y - a.y) / m] as [number, number], torso };
    },
    [SPEED, G] as const,
  );
/** The arrow as drawn right now: unit screen vector of the shaft, or null if there is none. */
const arrowOnScreen = (page: Page) =>
  page.evaluate(() => {
    const l = document.querySelector('svg.aim .aim-line');
    if (!l || (l as SVGElement).style.display === 'none') return null;
    const g = (n: string) => Number(l.getAttribute(n));
    const dx = g('x2') - g('x1');
    const dy = g('y2') - g('y1');
    const n = Math.hypot(dx, dy);
    return n > 1 ? ([dx / n, dy / n] as [number, number]) : null;
  });
const inputs = (page: Page) => page.evaluate(() => JSON.parse(JSON.stringify((window as any).btr.round.inputs)) as any[]);
const bodyScreen = (page: Page, n: string) => page.evaluate((n) => (window as any).btr.bodyScreen(n) as Pt, n);
const bodyWorld = (page: Page, n: string) => page.evaluate((n) => (window as any).btr.bodyWorld(n) as [number, number, number], n);

const deg = (r: number) => (r * 180) / Math.PI;
/** Smallest angle between two 2-D directions, in degrees. */
function between(a: readonly number[], b: readonly number[]): number {
  return Math.abs(deg(Math.atan2(a[0]! * b[1]! - a[1]! * b[0]!, a[0]! * b[0]! + a[1]! * b[1]!)));
}

/** A drag with the mouse: press, move in steps, optionally read the arrow before the release. */
async function mouseDrag(page: Page, from: Pt, v: Pt, read?: () => Promise<void>) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  const steps = 8;
  for (let k = 1; k <= steps; k++) await page.mouse.move(from.x + (v.x * k) / steps, from.y + (v.y * k) / steps);
  await read?.();
  await page.mouse.up();
}

const HEADINGS = Array.from({ length: 16 }, (_, k) => k * 22.5); // world headings, degrees: 0 = +x (the way the robot walks)
const results: { gesture: string; n: number; worst: number; mean: number }[] = [];
const record = (gesture: string, errs: number[]) =>
  results.push({ gesture, n: errs.length, worst: Math.max(...errs), mean: errs.reduce((a, b) => a + b, 0) / errs.length });
test.afterAll(() => {
  for (const r of results) console.log(`aim error ${r.gesture}: n=${r.n} mean=${r.mean.toFixed(2)} deg worst=${r.worst.toFixed(2)} deg`);
});

/** One drag in world heading `h` from `anchor`; returns the errors (degrees) and what was applied. */
async function oneDrag(page: Page, anchor: Anchor, h: number, px: number, drag: (from: Pt, v: Pt, read: () => Promise<void>) => Promise<void>, query: string) {
  return retrying(page, query, async () => {
    await fresh(page);
    const { from, sd } = await aimAt(page, anchor, h);
    let arrow: [number, number] | null = null;
    await drag(from, { x: sd[0] * px, y: sd[1] * px }, async () => {
      arrow = await arrowOnScreen(page);
    });
    const o = await outcome(page);
    expect(o.n, `heading ${h}: one intervention was made`).toBe(1);
    expect(arrow, `heading ${h}: the arrow is drawn`).not.toBeNull();
    return {
      world: between(o.dir, [Math.cos((h * Math.PI) / 180), Math.sin((h * Math.PI) / 180)]),
      arrow: between(arrow!, o.shown),
      o,
    };
  });
}

const QUERY = `seed=7&${SLOW}`;

test.describe('mouse', () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test.skip(({ browserName }) => browserName !== 'chromium', 'accuracy is measured in Chromium');

  const drag = (page: Page) => (from: Pt, v: Pt, read: () => Promise<void>) => mouseDrag(page, from, v, read);

  test('push: 16 world headings land within 5 degrees, and the arrow shows what is applied', async ({ page }) => {
    await open(page);
    const w: number[] = [];
    const a: number[] = [];
    for (const h of HEADINGS) {
      await page.keyboard.press(KEY.push);
      const r = await oneDrag(page, 'robot/torso_link', h, 120, drag(page), QUERY);
      expect(r.o.input.kind).toBe('push');
      w.push(r.world);
      a.push(r.arrow);
    }
    record('push world heading', w);
    record('push arrow vs applied', a);
    expect(Math.max(...w)).toBeLessThan(TOL_DEG);
    expect(Math.max(...a)).toBeLessThan(TOL_DEG);
  });

  test('push: from the head, the knee and beside the robot, same accuracy', async ({ page }) => {
    await open(page);
    const w: number[] = [];
    const a: number[] = [];
    for (const [name, anchor] of [['knee', 'robot/left_knee_link'], ['head', 'head'], ['beside', 'beside']] as const) {
      for (const h of HEADINGS.filter((_, k) => k % 2 === 0)) {
        // the intended heading is aimed at the body that is going to be pushed, so find it first
        const r = await retrying(page, QUERY, async () => {
          await fresh(page);
          await page.keyboard.press(KEY.push);
          const t = await bodyWorld(page, 'robot/torso_link');
          const press: Anchor = anchor === 'head' ? [t[0], t[1], t[2] + 0.45] : anchor === 'beside' ? 'robot/torso_link' : anchor;
          const { from } = await aimAt(page, press, h);
          const start = anchor === 'beside' ? { x: from.x + 70, y: from.y - 30 } : from;
          // the push goes to the nearest body: aim the drag at that body's heading
          const pushed = name === 'knee' ? 'robot/left_knee_link' : 'robot/torso_link';
          const { sd } = await aimAt(page, pushed, h);
          let arrow: [number, number] | null = null;
          await mouseDrag(page, start, { x: sd[0] * 110, y: sd[1] * 110 }, async () => {
            arrow = await arrowOnScreen(page);
          });
          const o = await outcome(page);
          expect(o.n, `${name} ${h}`).toBe(1);
          expect(o.input.body, `${name}: the part that was pressed is the part that is pushed`).toBe(pushed);
          expect(arrow).not.toBeNull();
          return { world: between(o.dir, [Math.cos((h * Math.PI) / 180), Math.sin((h * Math.PI) / 180)]), arrow: between(arrow!, o.shown) };
        });
        w.push(r.world);
        a.push(r.arrow);
      }
    }
    record('push (knee, head, beside) world heading', w);
    record('push (knee, head, beside) arrow vs applied', a);
    expect(Math.max(...w)).toBeLessThan(TOL_DEG);
    expect(Math.max(...a)).toBeLessThan(TOL_DEG);
  });

  test('push: every body part snaps, a press beside the robot still pushes it', async ({ page }) => {
    await open(page);
    const parts = ['robot/torso_link', 'robot/pelvis', 'robot/left_knee_link', 'robot/right_knee_link', 'robot/left_ankle_roll_link', 'robot/right_ankle_roll_link'];
    for (const part of parts) {
      await retrying(page, QUERY, async () => {
        await fresh(page);
        await page.keyboard.press(KEY.push);
        await mouseDrag(page, await bodyScreen(page, part), { x: -110, y: 0 });
        const list = await inputs(page);
        expect(list.length, part).toBe(1);
        expect(list[0].body, `press on ${part} pushes ${part}`).toBe(part);
      });
    }
    // 70 px away from the robot (a loose finger), and way off in the corner: still a push, never nothing
    for (const off of [{ x: 70, y: -40 }, { x: -80, y: 60 }, { x: 400, y: 200 }]) {
      await retrying(page, QUERY, async () => {
        await fresh(page);
        await page.keyboard.press(KEY.push);
        const t = await bodyScreen(page, 'robot/torso_link');
        await mouseDrag(page, { x: t.x + off.x, y: t.y + off.y }, { x: 0, y: -110 });
        const list = await inputs(page);
        expect(list.length, `press off by ${off.x},${off.y}`).toBe(1);
        expect(list[0].kind).toBe('push');
      });
    }
  });

  test('push: strength grows with the drag, strictly, up to the cap', async ({ page }) => {
    await open(page);
    const full = Math.min(1280, 800) * config.push.fullDragFraction;
    const lengths = [4, 10, 16, 24, 36, 52, 72, 100, 140, 180, full - 10, full + 40, full * 2];
    const forces: number[] = [];
    for (const px of lengths) {
      forces.push(
        await retrying(page, QUERY, async () => {
          await fresh(page);
          await page.keyboard.press(KEY.push);
          await mouseDrag(page, await bodyScreen(page, 'robot/torso_link'), { x: -px, y: 0 });
          const list = await inputs(page);
          return list.length ? Math.hypot(...(list[0].force as number[])) : 0;
        }),
      );
    }
    console.log('strength curve (px -> N):', lengths.map((p, i) => `${Math.round(p)}:${forces[i]!.toFixed(0)}`).join(' '));
    for (let k = 1; k < lengths.length; k++) {
      expect(forces[k]!, `${lengths[k]} px`).toBeGreaterThanOrEqual(forces[k - 1]!);
      if (lengths[k]! > config.push.minDragPx && lengths[k]! < full) expect(forces[k]!, `${lengths[k]} px is stronger than ${lengths[k - 1]} px`).toBeGreaterThan(forces[k - 1]!);
    }
    expect(forces[0]).toBe(0); // 4 px: too short
    expect(forces.at(-1)).toBeLessThanOrEqual(config.push.maxForce);
    expect(forces.at(-1)).toBeGreaterThan(config.push.maxForce * 0.99);
    // the first push that counts is a small one: no jump from nothing to 50 N
    expect(forces.find((f) => f > 0)!).toBeLessThan(config.push.maxForce * 0.1);
  });

  test('push: the same drag length gives the same force in every direction', async ({ page }) => {
    await open(page);
    const f: number[] = [];
    for (const a of [0, 45, 90, 135, 180, 225, 270, 315]) {
      f.push(
        await retrying(page, QUERY, async () => {
          await fresh(page);
          await page.keyboard.press(KEY.push);
          const r = (a * Math.PI) / 180;
          await mouseDrag(page, await bodyScreen(page, 'robot/torso_link'), { x: Math.cos(r) * 100, y: Math.sin(r) * 100 });
          const list = await inputs(page);
          return Math.hypot(...(list[0].force as number[]));
        }),
      );
    }
    expect(Math.max(...f) - Math.min(...f)).toBeLessThan(1);
  });

  test('wind: 16 headings, drawn on the robot, within 5 degrees', async ({ page }) => {
    await open(page);
    const w: number[] = [];
    const a: number[] = [];
    for (const h of HEADINGS) {
      await page.keyboard.press(KEY.wind);
      // the heading is aimed at the robot, the finger starts anywhere: a point in the open on the left of the picture
      const r = await retrying(page, QUERY, async () => {
        await fresh(page);
        await page.keyboard.press(KEY.wind);
        const { sd } = await aimAt(page, 'robot/torso_link', h);
        let arrow: [number, number] | null = null;
        await mouseDrag(page, { x: 250, y: 380 }, { x: sd[0] * 130, y: sd[1] * 130 }, async () => {
          arrow = await arrowOnScreen(page);
        });
        const o = await outcome(page);
        expect(o.n, `heading ${h}`).toBe(1);
        expect(arrow).not.toBeNull();
        return { world: between(o.dir, [Math.cos((h * Math.PI) / 180), Math.sin((h * Math.PI) / 180)]), arrow: between(arrow!, o.shown) };
      });
      w.push(r.world);
      a.push(r.arrow);
    }
    record('wind world heading', w);
    record('wind arrow vs applied', a);
    expect(Math.max(...w)).toBeLessThan(TOL_DEG);
    expect(Math.max(...a)).toBeLessThan(TOL_DEG);
  });

  for (const item of ['ball', 'pan'] as const) {
    test(`${item}: 16 headings within 5 degrees, and it arrives where it was aimed`, async ({ page }) => {
      await open(page);
      const w: number[] = [];
      const a: number[] = [];
      const miss: number[] = [];
      for (const h of HEADINGS) {
        const r = await retrying(page, QUERY, async () => {
          await fresh(page);
          await page.keyboard.press(KEY[item]);
          const { from, sd } = await aimAt(page, 'robot/torso_link', h);
          let arrow: [number, number] | null = null;
          await mouseDrag(page, from, { x: sd[0] * 120, y: sd[1] * 120 }, async () => {
            arrow = await arrowOnScreen(page);
          });
          const o = await outcome(page);
          expect(o.n, `heading ${h}`).toBe(1);
          expect(o.input.kind).toBe('throw');
          expect(arrow).not.toBeNull();
          return {
            world: between(o.dir, [Math.cos((h * Math.PI) / 180), Math.sin((h * Math.PI) / 180)]),
            arrow: between(arrow!, o.shown),
            miss: Math.hypot(o.at[0] - o.torso[0], o.at[1] - o.torso[1], o.at[2] - o.torso[2]),
          };
        });
        w.push(r.world);
        a.push(r.arrow);
        miss.push(r.miss);
      }
      record(`${item} world heading`, w);
      record(`${item} arrow vs applied`, a);
      console.log(`${item}: arrival point to the pressed body: mean ${(miss.reduce((x, y) => x + y, 0) / miss.length).toFixed(3)} m, worst ${Math.max(...miss).toFixed(3)} m`);
      expect(Math.max(...w)).toBeLessThan(TOL_DEG);
      expect(Math.max(...a)).toBeLessThan(TOL_DEG);
      // the robot walks on while the item flies: the aim leads it, so allow a hand's width
      expect(Math.max(...miss)).toBeLessThan(0.2);
    });
  }

  test('a throw pressed on the head or the knee arrives there, not a metre away', async ({ page }) => {
    await open(page);
    for (const [name, press, ref] of [
      ['head', 'head', 'head'],
      ['knee', 'robot/left_knee_link', 'robot/left_knee_link'],
      ['pelvis', 'robot/pelvis', 'robot/pelvis'],
    ] as const) {
      const miss = await retrying(page, QUERY, async () => {
        await fresh(page);
        await page.keyboard.press(KEY.ball);
        const t = await bodyWorld(page, 'robot/torso_link');
        const want: [number, number, number] = ref === 'head' ? [t[0], t[1], t[2] + 0.45] : await bodyWorld(page, ref);
        const { from } = await aimAt(page, press === 'head' ? want : press, 90);
        await mouseDrag(page, from, { x: 0, y: -110 });
        const o = await outcome(page);
        expect(o.n, name).toBe(1);
        return Math.hypot(o.at[0] - want[0], o.at[1] - want[1], o.at[2] - want[2]);
      });
      // the throw leads the walking robot (about 0.1 m at 0.4 m/s) and a knee swings: 0.35 m is still on the part; it used to be 2 to 5 m off
      expect(miss, `${name}: arrival point to the pressed point, metres`).toBeLessThan(0.35);
    }
  });

  test('vacuum: starts where pressed, heads where dragged (16 headings)', async ({ page }) => {
    await open(page);
    const w: number[] = [];
    for (const h of HEADINGS) {
      const r = await retrying(page, QUERY, async () => {
        await fresh(page);
        await page.keyboard.press(KEY.vacuum);
        const [rx] = await bodyWorld(page, 'robot/pelvis');
        const start: [number, number, number] = [rx + 1.2, 0.3, 0];
        const { from, sd } = await aimAt(page, start, h);
        await mouseDrag(page, from, { x: sd[0] * 100, y: sd[1] * 100 });
        const o = await outcome(page);
        expect(o.n, `heading ${h}`).toBe(1);
        expect(Math.hypot(o.input.x - start[0], o.input.y - start[1])).toBeLessThan(0.05);
        return between(o.dir, [Math.cos((h * Math.PI) / 180), Math.sin((h * Math.PI) / 180)]);
      });
      w.push(r);
    }
    record('vacuum world heading', w);
    expect(Math.max(...w)).toBeLessThan(TOL_DEG);
  });

  test('banana and ice land under the pointer', async ({ page }) => {
    await open(page);
    for (const item of ['banana', 'ice'] as const) {
      const errs: number[] = [];
      for (const [dx, dy] of [[0.6, 0.0], [1.2, 0.4], [0.9, -0.5], [-0.8, 0.2]]) {
        errs.push(
          await retrying(page, QUERY, async () => {
            await fresh(page);
            await page.keyboard.press(KEY[item]);
            const [rx] = await bodyWorld(page, 'robot/pelvis');
            const { from } = await aimAt(page, [rx + dx!, dy!, 0], 0);
            await page.mouse.click(from.x, from.y);
            const list = await inputs(page);
            expect(list.length).toBe(1);
            return Math.hypot(list[0].x - (rx + dx!), list[0].y - dy!);
          }),
        );
      }
      expect(Math.max(...errs), item).toBeLessThan(0.05);
    }
  });

  test('a drag that is too short says so instead of doing nothing', async ({ page }) => {
    await open(page);
    for (const item of ['push', 'wind', 'ball', 'vacuum'] as const) {
      await retrying(page, QUERY, async () => {
        await fresh(page);
        await page.keyboard.press(KEY[item]);
        const from = await bodyScreen(page, 'robot/torso_link');
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(from.x + 6, from.y, { steps: 2 });
        await expect(page.locator('svg.aim .aim-note'), `${item}: while dragging`).toContainText(/farther/i);
        await page.mouse.up();
        await expect(page.locator('svg.aim .aim-note'), `${item}: after release`).toContainText(/too short/i);
        expect((await inputs(page)).length, item).toBe(0);
        await expect(page.locator('svg.aim')).toBeHidden({ timeout: 4000 }); // and it goes away by itself
      });
    }
  });

  test('a lost pointerup does not block the next gesture', async ({ page }) => {
    await open(page);
    await retrying(page, QUERY, async () => {
      await fresh(page);
      await page.keyboard.press(KEY.push);
      const from = await bodyScreen(page, 'robot/torso_link');
      // a press whose release never arrives (the browser lost it)...
      await page.evaluate(([x, y]) => {
        const c = document.querySelector('#app canvas')!;
        c.dispatchEvent(new PointerEvent('pointerdown', { clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, bubbles: true }));
      }, [from.x, from.y]);
      // ...then a normal drag must still work
      await mouseDrag(page, from, { x: -110, y: 0 });
      await expect.poll(async () => (await inputs(page)).length).toBe(1);
    });
  });

  test('Escape drops a drag at once, every time', async ({ page }) => {
    await open(page);
    for (let k = 0; k < 6; k++) {
      await retrying(page, QUERY, async () => {
        await fresh(page);
        await page.keyboard.press(KEY.push);
        const t = await bodyScreen(page, 'robot/torso_link');
        await page.mouse.move(t.x, t.y);
        await page.mouse.down();
        await page.mouse.move(t.x - 150, t.y, { steps: 5 });
        await expect(page.locator('svg.aim')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('svg.aim')).toBeHidden();
        await page.mouse.move(t.x - 200, t.y);
        await page.mouse.up();
        await page.waitForTimeout(100);
        expect((await inputs(page)).length).toBe(0);
        // and the next gesture is not blocked
        await mouseDrag(page, t, { x: -120, y: 0 });
        expect((await inputs(page)).length).toBe(1);
      });
    }
  });

  test('a drag released outside the window still aims', async ({ page }) => {
    await open(page);
    await page.keyboard.press(KEY.push);
    const from = await bodyScreen(page, 'robot/torso_link');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(1279, from.y, { steps: 6 });
    await page.mouse.move(1500, from.y - 10, { steps: 3 }); // beyond the edge
    await page.mouse.up();
    const list = await inputs(page);
    expect(list.length).toBe(1);
    expect(list[0].force[0]).toBeGreaterThan(0);
  });
});

/** Fingers on the glass (Chrome DevTools touch input, the path a real finger takes). */
class Finger {
  constructor(private readonly cdp: CDPSession) {}
  private send(type: 'touchStart' | 'touchMove' | 'touchEnd', p: Pt) {
    return this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: p.x, y: p.y, id: 1, radiusX: 8, radiusY: 8, force: 1 }] });
  }
  async drag(from: Pt, v: Pt, read?: () => Promise<void>) {
    await this.send('touchStart', from);
    for (const k of [0.25, 0.5, 0.75, 1]) await this.send('touchMove', { x: from.x + v.x * k, y: from.y + v.y * k });
    await read?.();
    await this.send('touchEnd', from);
  }
}

test.describe('touch', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 });
  test.skip(({ browserName }) => browserName !== 'chromium', 'CDP touch input is Chromium only');

  const pickItem = async (page: Page, id: keyof typeof KEY) => {
    await page.locator(`#items button[data-item="${id}"]`).tap();
    await expect(page.locator(`#items button[data-item="${id}"]`)).toHaveAttribute('aria-pressed', 'true');
  };

  for (const item of ['push', 'wind', 'ball'] as const) {
    test(`${item}: a finger drag in 8 world headings lands within 5 degrees`, async ({ page }) => {
      await open(page);
      const finger = new Finger(await page.context().newCDPSession(page));
      const w: number[] = [];
      const a: number[] = [];
      for (const h of HEADINGS.filter((_, k) => k % 2 === 0)) {
        const r = await retrying(page, QUERY, async () => {
          await fresh(page);
          await pickItem(page, item);
          const { from, sd } = await aimAt(page, 'robot/torso_link', h);
          let arrow: [number, number] | null = null;
          await finger.drag(item === 'wind' ? { x: 90, y: 560 } : from, { x: sd[0] * 90, y: sd[1] * 90 }, async () => {
            arrow = await arrowOnScreen(page);
          });
          const o = await outcome(page);
          expect(o.n, `heading ${h}`).toBe(1);
          expect(arrow, `heading ${h}: the arrow is drawn`).not.toBeNull();
          return { world: between(o.dir, [Math.cos((h * Math.PI) / 180), Math.sin((h * Math.PI) / 180)]), arrow: between(arrow!, o.shown) };
        });
        w.push(r.world);
        a.push(r.arrow);
      }
      record(`touch ${item} world heading`, w);
      record(`touch ${item} arrow vs applied`, a);
      expect(Math.max(...w)).toBeLessThan(TOL_DEG);
      expect(Math.max(...a)).toBeLessThan(TOL_DEG);
    });
  }

  test('push: strength grows with the finger drag', async ({ page }) => {
    await open(page);
    const finger = new Finger(await page.context().newCDPSession(page));
    const forces: number[] = [];
    for (const px of [6, 20, 40, 70, 100]) {
      forces.push(
        await retrying(page, QUERY, async () => {
          await fresh(page);
          await finger.drag(await bodyScreen(page, 'robot/torso_link'), { x: -px, y: 0 });
          const list = await inputs(page);
          return list.length ? Math.hypot(...(list[0].force as number[])) : 0;
        }),
      );
    }
    expect(forces[0]).toBe(0);
    for (let k = 2; k < forces.length; k++) expect(forces[k]!).toBeGreaterThan(forces[k - 1]!);
  });
});

test.describe('keyboard', () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test.skip(({ browserName }) => browserName !== 'chromium', 'accuracy is measured in Chromium');

  test('the arrow keys show an arrow, and it is the push that Enter applies', async ({ page }) => {
    await open(page);
    const errs: number[] = [];
    for (let presses = 1; presses <= 12; presses += 2) {
      await retrying(page, QUERY, async () => {
        await fresh(page);
        await page.keyboard.press(KEY.push);
        for (let k = 0; k < presses; k++) await page.keyboard.press('ArrowLeft');
        for (let k = 0; k < 4; k++) await page.keyboard.press('ArrowUp');
        await expect(page.locator('svg.aim')).toBeVisible();
        await page.waitForTimeout(100);
        const arrow = await arrowOnScreen(page);
        expect(arrow, 'the preview arrow is drawn').not.toBeNull();
        // the angle the readout says (it is kept between rounds), so the check does not depend on the count of earlier presses
        const angle = Number(/direction (\d+)/.exec((await page.locator('#kb').textContent()) ?? '')![1]);
        await page.keyboard.press('Enter');
        const o = await outcome(page);
        expect(o.n).toBe(1);
        errs.push(between(arrow!, o.shown));
        expect(between(o.dir, [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)])).toBeLessThan(0.5);
        await expect(page.locator('svg.aim')).toBeHidden(); // applied: the preview is gone
      });
    }
    record('keyboard arrow vs applied', errs);
    expect(Math.max(...errs)).toBeLessThan(TOL_DEG);
  });
});
