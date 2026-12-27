import { expect, test, type Page } from '@playwright/test';

const ready = async (page: Page, hash = '') => {
  await page.goto(`/?hook=1&speed=4${hash}`);
  await page.waitForFunction(() => (window as any).btr?.ready, null, { timeout: 120_000 });
};
/** End the round quickly: a full push from the side at every robot. */
const pushAll = (page: Page) => page.evaluate(() => {
  const { round, sim } = (window as any).btr;
  for (let i = 0; i < sim.robotCount; i++) round.schedule({ kind: 'push', body: `${sim.robot(i).prefix}torso_link`, force: [0, 340, 0], ticks: 10 });
});
const shift = (page: Page) => page.evaluate(() => (window as any).btr.shift());

test('a shift: stop a robot, get force back, choose a change, carry on', async ({ page }) => {
  await ready(page);
  await page.locator('#begin-shift').click();
  await expect(page.locator('#hud-unit')).toHaveText('N·s left');
  await expect(page.locator('#impulse')).toHaveText('150.0');
  await expect(page.locator('#hud-line')).toContainText('m to the line');
  await expect(page.locator('#items button:visible')).toHaveCount(4);
  for (const n of [1, 2]) {
    await page.waitForFunction((k) => (window as any).btr.shift().round === k && (window as any).btr.round.tick > 40 && (window as any).btr.round.status === 'running', n, { timeout: 60_000 });
    await pushAll(page);
    await page.waitForFunction((k) => (window as any).btr.shift().round > k, n, { timeout: 60_000 });
  }
  await expect(page.locator('#pick')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#pick-list button')).toHaveCount(3);
  await expect(page.locator('#dock')).toBeHidden();
  await page.locator('#pick-list button').first().click(); // the first one is always a new thing
  await expect(page.locator('#pick')).toBeHidden();
  await expect(page.locator('#items button:visible')).toHaveCount(5);
  const s = await shift(page);
  expect(s.taken).toHaveLength(1);
  expect(s.stopped + (3 - s.passes)).toBe(2);
});

test('three robots over the line end the shift; the result counts robots and gives a link with the same robots', async ({ page }) => {
  test.setTimeout(240_000);
  await ready(page, '#s=77.5');
  await expect(page.locator('#challenge')).toContainText('Stop more than 5');
  expect((await shift(page)).seed).toBe(77);
  const pick = page.locator('#pick-list button').first();
  await expect(async () => {
    if (await pick.isVisible()) await pick.click();
    await expect(page.locator('#result')).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 200_000 });
  await expect(page.locator('#r-score')).toHaveText('0');
  await expect(page.locator('#r-unit')).toHaveText('robots');
  await expect(page.locator('#r-line')).toHaveText('The mark is 5.');
  await expect(page.locator('#video-btn')).toBeHidden();
  await page.locator('#again').click();
  expect((await shift(page)).seed).toBe(77); // a friend's shift starts again with the same robots
});

test('the campaign is one click away from a shift, and untouched by it', async ({ page }) => {
  await ready(page);
  await page.locator('#begin-shift').click();
  await page.locator('#levels-open').click();
  await expect(page.locator('#lv-daily')).toBeVisible();
  await page.locator('#levels-panel .tile[data-level="1"]').click();
  expect(await shift(page)).toBeNull();
  await expect(page.locator('#hud-unit')).toHaveText('N·s');
  await expect(page.locator('#hud-line')).toBeHidden();
  await expect(page.locator('#items button:visible')).toHaveCount(9);
  await page.locator('#levels-open').click();
  await page.locator('#lv-daily').click();
  expect((await shift(page)).seed).toBeGreaterThan(20_260_000);
});
