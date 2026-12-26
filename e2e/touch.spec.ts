/**
 * Touch behaviour on a phone, with real touch input (Chrome DevTools `Input.dispatchTouchEvent`, the same path a
 * finger takes through the browser: touch events, then pointer events, then gesture handling), not synthetic events.
 */
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { config } from '../src/config';

type Pt = { x: number; y: number };
const SLOW = 'speed=0.2';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 });
test.skip(({ browserName }) => browserName !== 'chromium', 'CDP touch input is Chromium only');

async function open(page: Page, query = `seed=9&${SLOW}`) {
  await page.goto(`/?hook=1&${query}`);
  await page.waitForFunction(() => (window as any).btr?.ready, null, { timeout: 120_000 });
  await page.locator('#begin').click(); // the start screen lies over the walking robot
  await page.waitForTimeout(600);
}
const inputs = (page: Page) => page.evaluate(() => JSON.parse(JSON.stringify((window as any).btr.round.inputs)) as any[]);
const torso = (page: Page) => page.evaluate(() => (window as any).btr.bodyScreen('robot/torso_link') as Pt);
const world = (page: Page, name: string) => page.evaluate((n) => (window as any).btr.bodyWorld(n) as [number, number, number], name);
const screenOf = (page: Page, x: number, y: number, z: number) =>
  page.evaluate(([a, b, c]) => (window as any).btr.worldScreen(a, b, c) as Pt, [x, y, z] as const);

/**
 * Fingers on the glass. For touchStart and touchMove the protocol takes every active point; for touchEnd it takes the
 * points that lift (an empty list lifts them all), and touchCancel takes none.
 */
class Fingers {
  private active = new Map<number, Pt>();
  constructor(private readonly cdp: CDPSession) {}
  private send(type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', points: [number, Pt][]) {
    return this.cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map(([id, p]) => ({ x: p.x, y: p.y, id, radiusX: 8, radiusY: 8, force: 1 })),
    });
  }
  async down(id: number, p: Pt) {
    this.active.set(id, p);
    await this.send('touchStart', [...this.active]);
  }
  async move(id: number, p: Pt) {
    this.active.set(id, p);
    await this.send('touchMove', [...this.active]);
  }
  async up(id: number) {
    const p = this.active.get(id)!;
    this.active.delete(id);
    await this.send('touchEnd', [[id, p]]);
  }
  async cancel() {
    await this.send('touchCancel', []);
    this.active.clear();
  }
  /** Press, drag in a few steps, hold (so the test can look), and optionally release. */
  async drag(from: Pt, dx: number, dy: number, release = true, id = 1) {
    await this.down(id, from);
    for (const k of [0.25, 0.5, 0.75, 1]) await this.move(id, { x: from.x + dx * k, y: from.y + dy * k });
    if (release) await this.up(id);
  }
}

async function fingers(page: Page) {
  return new Fingers(await page.context().newCDPSession(page));
}

/** Tap an item button the way a thumb does, and check it is selected. */
async function pick(page: Page, id: string) {
  await page.locator(`#items button[data-item="${id}"]`).tap();
  await expect(page.locator(`#items button[data-item="${id}"]`)).toHaveAttribute('aria-pressed', 'true');
}

test('push: a finger drag from the robot pushes it', async ({ page }) => {
  await open(page);
  const f = await fingers(page);
  const t = await torso(page);
  await f.drag(t, -110, 0, false);
  await expect(page.locator('svg.aim')).toBeVisible();
  await f.up(1);
  await expect.poll(async () => (await inputs(page)).length).toBe(1);
  const [i] = await inputs(page);
  expect(i.kind).toBe('push');
  expect(i.force[0]).toBeLessThan(0); // dragged to the left: pushed towards -x
  expect(Math.sqrt(i.force[0] ** 2 + i.force[1] ** 2 + i.force[2] ** 2)).toBeLessThanOrEqual(config.push.maxForce + 1e-6);
});

test('wind: a finger drag anywhere gives a gust', async ({ page }) => {
  await open(page);
  await pick(page, 'wind');
  const f = await fingers(page);
  await f.drag({ x: 300, y: 400 }, -120, 0);
  await expect.poll(async () => (await inputs(page)).length).toBe(1);
  expect((await inputs(page))[0].kind).toBe('wind');
});

test('banana: a tap on the floor ahead places it where the finger was', async ({ page }) => {
  await open(page);
  await pick(page, 'banana');
  const [px] = await world(page, 'robot/pelvis');
  const p = await screenOf(page, px + 0.8, 0, 0);
  const f = await fingers(page);
  await f.down(1, p);
  await expect(page.locator('svg.aim')).toBeVisible(); // the marker shows under the finger
  await f.up(1);
  await expect.poll(async () => (await inputs(page)).length).toBe(1);
  const [i] = await inputs(page);
  expect(i.kind).toBe('place');
  expect(i.item).toBe('banana');
  expect(Math.abs(i.x - (px + 0.8))).toBeLessThan(0.3);
});

test('vacuum: press where it starts, drag where it drives', async ({ page }) => {
  await open(page);
  await pick(page, 'vacuum');
  const [px] = await world(page, 'robot/pelvis');
  const p = await screenOf(page, px + 0.9, 0.4, 0);
  const f = await fingers(page);
  await f.drag(p, -80, 20);
  await expect.poll(async () => (await inputs(page)).length).toBe(1);
  expect((await inputs(page))[0].kind).toBe('vacuum');
});

test('throw: press on the target, drag the way it should fly', async ({ page }) => {
  await open(page);
  await pick(page, 'fish');
  const f = await fingers(page);
  await f.drag(await torso(page), 90, 20);
  await expect.poll(async () => (await inputs(page)).length).toBe(1);
  const [i] = await inputs(page);
  expect(i.kind).toBe('throw');
  expect(i.item).toBe('fish');
});

test('a second finger does not break the aim; lifting it first changes nothing', async ({ page }) => {
  await open(page);
  const f = await fingers(page);
  const t = await torso(page);
  await f.down(1, t);
  await f.move(1, { x: t.x - 60, y: t.y });
  // a second finger lands elsewhere, wanders about, and lifts
  await f.down(2, { x: 60, y: 300 });
  await f.move(2, { x: 200, y: 250 });
  await f.move(1, { x: t.x - 120, y: t.y });
  await f.up(2);
  expect((await inputs(page)).length).toBe(0); // finger 2 did not release the push
  await expect(page.locator('svg.aim')).toBeVisible();
  await f.up(1);
  await expect.poll(async () => (await inputs(page)).length).toBe(1);
  const [i] = await inputs(page);
  expect(i.kind).toBe('push');
  expect(i.force[0]).toBeLessThan(0); // direction from finger 1 only
  expect(Math.abs(i.force[1])).toBeLessThan(Math.abs(i.force[0]) * 0.5);
});

test('a second finger put down first does not start a second gesture while one is in progress', async ({ page }) => {
  await open(page);
  const f = await fingers(page);
  const t = await torso(page);
  await f.down(1, t);
  await f.move(1, { x: t.x - 120, y: t.y });
  await f.down(2, { x: t.x + 80, y: t.y + 100 });
  await f.up(1); // the push is released by finger 1
  await expect.poll(async () => (await inputs(page)).length).toBe(1);
  await f.move(2, { x: t.x + 200, y: t.y + 100 });
  await f.up(2); // finger 2 started after the gesture began, so it makes nothing
  await page.waitForTimeout(200);
  expect((await inputs(page)).length).toBe(1);
});

test('a gesture that starts on the item dock does not aim', async ({ page }) => {
  await open(page);
  const f = await fingers(page);
  const b = (await page.locator('#items button[data-item="wind"]').boundingBox())!;
  const from = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  await f.drag(from, 0, -300, false); // from a button up into the picture
  await expect(page.locator('svg.aim')).toBeHidden();
  await f.up(1);
  await page.waitForTimeout(200);
  expect((await inputs(page)).length).toBe(0);
});

test('pointercancel (the system takes the touch) drops the gesture and makes no intervention', async ({ page }) => {
  await open(page);
  const f = await fingers(page);
  const t = await torso(page);
  await f.drag(t, -110, 0, false);
  await expect(page.locator('svg.aim')).toBeVisible();
  await f.cancel();
  await expect(page.locator('svg.aim')).toBeHidden();
  await page.waitForTimeout(200);
  expect((await inputs(page)).length).toBe(0);
  // and the next gesture works
  await f.drag(t, -110, 0);
  await expect.poll(async () => (await inputs(page)).length).toBe(1);
});

test('no page scroll, zoom, text selection or context menu on the game surface', async ({ page }) => {
  await open(page);
  const css = await page.evaluate(() => {
    const c = document.querySelector('#app canvas')!;
    const cs = getComputedStyle(c);
    const bs = getComputedStyle(document.body);
    const hs = getComputedStyle(document.documentElement);
    return {
      canvasTouchAction: cs.touchAction,
      bodyTouchAction: bs.touchAction,
      userSelect: bs.userSelect,
      callout: (bs as any).webkitTouchCallout ?? bs.getPropertyValue('-webkit-touch-callout'),
      overscroll: hs.overscrollBehaviorY,
      overflow: bs.overflow,
      viewport: document.querySelector('meta[name=viewport]')!.getAttribute('content'),
      colorScheme: hs.colorScheme,
    };
  });
  expect(css.canvasTouchAction).toBe('none');
  expect(css.bodyTouchAction).toBe('none');
  expect(css.userSelect).toBe('none');
  expect(css.overscroll).toBe('none');
  expect(css.overflow).toBe('hidden');
  expect(css.viewport).toContain('user-scalable=no');
  expect(css.colorScheme).toBe('light');
  const f = await fingers(page);
  // a swipe down from the top of the picture is a pull-to-refresh on a phone; and a long press must not open a menu
  await f.drag({ x: 200, y: 300 }, 0, 400, false);
  await f.up(1);
  const prevented = await page.evaluate(() => {
    const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    document.querySelector('#app canvas')!.dispatchEvent(e);
    return e.defaultPrevented;
  });
  expect(prevented).toBe(true);
  const after = await page.evaluate(() => ({ y: window.scrollY, x: window.scrollX, scale: window.visualViewport!.scale, sel: String(getSelection()) }));
  expect(after).toEqual({ x: 0, y: 0, scale: 1, sel: '' });
  // the share link field stays selectable (it is the one thing that must be)
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('#share-link')!).userSelect)).toBe('text');
});

test('rotating the phone: the picture follows the new size and the robot stays in the free part', async ({ page }) => {
  await open(page);
  const check = async (w: number, h: number) => {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(900); // the framing eases over a few frames
    const m = await page.evaluate(() => {
      const c = document.querySelector('#app canvas') as HTMLCanvasElement;
      const t = (window as any).btr.bodyScreen('robot/torso_link') as Pt;
      const dock = document.querySelector('#dock')!.getBoundingClientRect();
      return { cw: c.clientWidth, ch: c.clientHeight, t, dockTop: dock.top, vw: innerWidth, vh: innerHeight };
    });
    expect(m.cw).toBe(w);
    expect(m.ch).toBe(h);
    expect(m.t.x).toBeGreaterThan(0);
    expect(m.t.x).toBeLessThan(m.vw);
    expect(m.t.y).toBeGreaterThan(0);
    expect(m.t.y).toBeLessThan(m.dockTop);
  };
  await check(844, 390);
  await check(390, 844);
  await check(360, 640);
});
