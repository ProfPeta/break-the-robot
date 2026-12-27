import { expect, test, type Page } from '@playwright/test';
import { config } from '../src/config';
import { ITEM_ORDER, type ItemId } from '../src/game/items';

type Pt = { x: number; y: number };
const SLOW = 'speed=0.2'; // a slow clock keeps the world almost still between "compute the screen point" and "release"

async function open(page: Page, query: string) {
  await page.goto(`/?hook=1&${query}`);
  await page.waitForFunction(() => (window as any).btr?.ready, null, { timeout: 120_000 });
  await page.locator('#begin').click(); // the start screen lies over the walking robot
  await page.waitForTimeout(600);
}
const world = (page: Page, name: string) => page.evaluate((n) => (window as any).btr.bodyWorld(n) as [number, number, number], name);
const screenOf = (page: Page, x: number, y: number, z: number) =>
  page.evaluate(([a, b, c]) => (window as any).btr.worldScreen(a, b, c) as Pt, [x, y, z] as const);
const inputs = (page: Page) => page.evaluate(() => JSON.parse(JSON.stringify((window as any).btr.round.inputs)) as any[]);
const impulse = (page: Page) => page.evaluate(() => (window as any).btr.round.impulse as number);
const torso = (page: Page) => page.evaluate(() => (window as any).btr.bodyScreen('robot/torso_link') as Pt);

async function drag(page: Page, from: Pt, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 5 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 5 });
  await expect(page.locator('svg.aim')).toBeVisible();
  await page.mouse.up();
}

/** Select an item with its number key and check the bar and the hint follow. */
async function select(page: Page, id: ItemId, hint: RegExp) {
  await page.keyboard.press(String(ITEM_ORDER.indexOf(id) + 1));
  await expect(page.locator(`#items button[data-item="${id}"]`)).toHaveAttribute('aria-pressed', 'true');
  expect(await page.locator('#items button[aria-pressed="true"]').count()).toBe(1);
  await expect(page.locator('#hint')).toHaveText(hint);
}

/** One input of the expected kind, the right price on the score, two interventions left. */
async function expectOne(page: Page, kind: string, cost: number | 'push') {
  await expect.poll(async () => (await inputs(page)).length).toBe(1);
  const [i] = await inputs(page);
  expect(i.kind).toBe(kind);
  expect(await page.evaluate(() => (window as any).btr.round.remaining)).toBe(2);
  if (cost === 'push') {
    await expect.poll(() => impulse(page)).toBeGreaterThan(0);
    const F = Math.hypot(...(i.force as number[]));
    expect(await impulse(page)).toBeCloseTo((F * i.ticks) / config.sim.policyHz, 2);
  } else {
    await expect.poll(() => impulse(page)).toBeCloseTo(cost, 5);
  }
  await expect(page.locator('#hint')).toBeHidden();
  return i;
}

test('item bar: fourteen real buttons, push selected, costs from the config, keys 1-9', async ({ page, browserName }) => {
  await open(page, `seed=1&${SLOW}`);
  const buttons = page.locator('#items button');
  expect(await buttons.count()).toBe(14);
  for (const [n, id] of ITEM_ORDER.entries()) {
    const b = buttons.nth(n);
    await expect(b).toHaveAttribute('data-item', id);
    await expect(b.locator('.cost')).toHaveText(id === 'push' ? 'by force' : `${config.items[id].cost} N·s`);
    const box = (await b.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(48);
    expect(box.height).toBeGreaterThanOrEqual(48);
  }
  await expect(buttons.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#hint')).toHaveText('Drag from the robot to push it');
  await select(page, 'banana', /Tap the floor in front of it/);
  await select(page, 'vacuum', /Drag along the floor/);
  await select(page, 'wind', /Drag anywhere to blow/);
  await select(page, 'fish', /Drag from the robot to throw it/);
  // a click works too, and the button can be reached with the keyboard and shows a focus ring
  await buttons.nth(4).click();
  await expect(buttons.nth(4)).toHaveAttribute('aria-pressed', 'true');
  // keyboard focus shows a ring (Safari skips buttons on a plain Tab; Alt+Tab reaches them)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  expect(await page.evaluate(() => document.activeElement?.closest('#items') !== null)).toBe(true);
  const outline = await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle);
  expect(outline).not.toBe('none');
});

test('push: drag from the robot', async ({ page }) => {
  await open(page, `seed=2&${SLOW}`);
  await select(page, 'push', /Drag from the robot/);
  await drag(page, await torso(page), -150, 0);
  const i = await expectOne(page, 'push', 'push');
  expect(i.force[0]).toBeLessThan(0);
  expect(i.body).toMatch(/^robot\//);
});

test('wind: drag anywhere gives a direction', async ({ page }) => {
  await open(page, `seed=2&${SLOW}`);
  await select(page, 'wind', /Drag anywhere/);
  await drag(page, { x: 300, y: 420 }, 200, 0); // open scene (not on the robot, the HUD or the dock), towards screen right = +x
  const i = await expectOne(page, 'wind', config.items.wind.cost);
  expect(i.dir[0]).toBeGreaterThan(0.9);
  expect(Math.hypot(...(i.dir as number[]))).toBeCloseTo(1, 2);
  expect(i.peak).toBe(config.items.wind.peakForce);
});

for (const id of ['banana', 'ice'] as const) {
  test(`${id}: tap the floor ahead of the robot`, async ({ page }) => {
    await open(page, `seed=3&${SLOW}`);
    await select(page, id, /Tap the floor in front of it/);
    const [px] = await world(page, 'robot/pelvis');
    const p = await screenOf(page, px + 0.9, 0.05, 0);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await expect(page.locator('svg.aim .aim-mark')).toBeVisible(); // the marker, not an arrow
    await expect(page.locator('svg.aim .aim-line')).toBeHidden();
    await page.mouse.up();
    const i = await expectOne(page, 'place', config.items[id].cost);
    expect(i.item).toBe(id);
    expect(Math.abs(i.x - (px + 0.9))).toBeLessThan(0.2);
    expect(Math.abs(i.y - 0.05)).toBeLessThan(0.2);
    expect(i.quat).toEqual([1, 0, 0, 0]);
  });
}

test('vacuum: press where it starts, drag where it drives', async ({ page }) => {
  await open(page, `seed=4&${SLOW}`);
  await select(page, 'vacuum', /Drag along the floor/);
  const [px] = await world(page, 'robot/pelvis');
  const p = await screenOf(page, px + 1.4, 0.2, 0);
  await drag(page, p, -160, 0);
  const i = await expectOne(page, 'vacuum', config.items.vacuum.cost);
  expect(Math.abs(i.x - (px + 1.4))).toBeLessThan(0.2);
  expect(i.heading[0]).toBeLessThan(-0.9);
  expect(i.speed).toBe(config.items.vacuum.speed);
});

for (const id of ['ball', 'cake', 'fish', 'pan'] as const) {
  test(`${id}: press on the target, drag the way it should fly`, async ({ page }) => {
    await open(page, `seed=5&${SLOW}`);
    await select(page, id, /Drag from the robot to throw it/);
    const [px] = await world(page, 'robot/pelvis');
    const p = await screenOf(page, px, 0, 1.0);
    await drag(page, p, -170, 0);
    const i = await expectOne(page, 'throw', config.items[id].cost);
    expect(i.item).toBe(id);
    // it starts behind the target (to the +x side) and flies towards -x at the configured speed
    expect(i.pos[0]).toBeGreaterThan(px + 1.5);
    expect(i.vel[0]).toBeLessThan(0);
    expect(Math.hypot(i.vel[0], i.vel[1])).toBeCloseTo(config.items[id].speed, 1);
  });
}

test('a drag shorter than the minimum is cancelled for drag gestures', async ({ page }) => {
  await open(page, `seed=6&${SLOW}`);
  await select(page, 'ball', /Drag from the robot to throw it/);
  const p = await torso(page);
  await drag(page, p, config.push.minDragPx - 6, 0);
  await page.waitForTimeout(300);
  expect((await inputs(page)).length).toBe(0);
  expect(await impulse(page)).toBe(0);
  await expect(page.locator('#hint')).toBeVisible();
});

test('a banana placed ahead of the walking robot is really in the simulation', async ({ page }) => {
  await open(page, 'seed=7');
  await page.keyboard.press('3');
  const [px] = await world(page, 'robot/pelvis');
  const p = await screenOf(page, px + 1.0, 0, 0);
  await page.mouse.click(p.x, p.y);
  await expect.poll(async () => (await inputs(page)).map((i) => i.kind)).toEqual(['place']);
  await expect
    .poll(async () => (await page.evaluate(() => (window as any).btr.itemsInPlay())).map((b: any) => b.name))
    .toEqual(['item_banana_0']);
  const [b] = await page.evaluate(() => (window as any).btr.itemsInPlay());
  expect(Math.abs(b.x - (px + 1.0))).toBeLessThan(0.3);
  expect(b.z).toBeLessThan(0.05);
  // the robot walks up to it; the banana is still on the floor, and it is drawn there
  await page.waitForTimeout(1500);
  const robotX = (await world(page, 'robot/pelvis'))[0];
  expect(robotX).toBeGreaterThan(px + 0.4);
  const [b2] = await page.evaluate(() => (window as any).btr.itemsInPlay());
  expect(b2.name).toBe('item_banana_0');
});

test('the bar locks after the third intervention, and the result panel replaces it', async ({ page }) => {
  await open(page, 'seed=8&speed=4');
  await page.keyboard.press('3');
  for (let k = 0; k < 3; k++) {
    const [px] = await world(page, 'robot/pelvis');
    // behind the robot, so the round is decided by the timer and not by a slip
    const p = await screenOf(page, px - 1.0 - k * 0.3, 0, 0);
    await page.mouse.click(p.x, p.y);
    await page.waitForTimeout(150);
  }
  expect((await inputs(page)).length).toBe(3);
  for (const b of await page.locator('#items button').all()) await expect(b).toBeDisabled();
  await expect(page.locator('#result')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('#dock')).toBeHidden();
  const again = (await page.locator('#again').boundingBox())!;
  const vp = page.viewportSize()!;
  expect(again.y + again.height).toBeLessThanOrEqual(vp.height);
  await page.locator('#again').click();
  await expect(page.locator('#dock')).toBeVisible();
  for (const b of await page.locator('#items button').all()) await expect(b).toBeEnabled();
});

test.describe('phone, touch', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('the bar fits, does not touch the HUD, and a tap places a banana', async ({ page }) => {
    await open(page, `seed=9&${SLOW}`);
    const hud = (await page.locator('#hud').boundingBox())!;
    for (const b of await page.locator('#items button').all()) {
      const box = (await b.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(48);
      expect(box.height).toBeGreaterThanOrEqual(48);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      expect(box.y + box.height).toBeLessThanOrEqual(844);
      expect(box.y).toBeGreaterThan(hud.y + hud.height);
    }
    const hint = (await page.locator('#hint').boundingBox())!;
    const bar = (await page.locator('#items').boundingBox())!;
    expect(hint.y + hint.height).toBeLessThanOrEqual(bar.y);
    expect(hint.y).toBeGreaterThan(hud.y + hud.height);

    await page.locator('#items button[data-item="banana"]').tap();
    await expect(page.locator('#items button[data-item="banana"]')).toHaveAttribute('aria-pressed', 'true');
    const [px] = await world(page, 'robot/pelvis');
    const p = await screenOf(page, px + 0.8, 0, 0);
    await page.touchscreen.tap(p.x, p.y);
    const i = await expectOne(page, 'place', config.items.banana.cost);
    expect(Math.abs(i.x - (px + 0.8))).toBeLessThan(0.25);
  });
});
