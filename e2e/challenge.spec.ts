import { expect, test, type Page } from '@playwright/test';

async function open(page: Page, query: string, hash = '') {
  await page.goto(`/?hook=1&${query}${hash}`);
  await page.waitForFunction(() => (window as any).btr?.ready, null, { timeout: 120_000 });
  await page.locator('#begin').click(); // the start screen lies over the walking robot
}
const torso = (page: Page) => page.evaluate(() => (window as any).btr.bodyScreen('robot/torso_link') as { x: number; y: number });

async function pushOnce(page: Page) {
  await page.waitForTimeout(1200);
  const t = await torso(page);
  await page.mouse.move(t.x, t.y);
  await page.mouse.down();
  await page.mouse.move(t.x - 120, t.y, { steps: 6 });
  await page.mouse.move(t.x - 280, t.y, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('#result')).toBeVisible({ timeout: 20_000 });
}

test('a challenge link carries seed and inputs: a friend sees the score to beat and the same robot', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'clipboard permissions are scripted for Chromium only');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page, 'seed=3');
  await pushOnce(page);
  const score = Number(await page.locator('#r-score').textContent());
  await page.locator('#challenge-btn').click();
  await expect(page.locator('#share-status')).toContainText(/copied|below/);
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/#c=[A-Za-z0-9_-]+$/);
  expect(link.length).toBeLessThan(400);

  const friend = await context.newPage();
  const hash = link.slice(link.indexOf('#'));
  await open(friend, '', hash);
  await expect(friend.locator('#challenge')).toContainText(`Beat ${score.toFixed(1)} N·s`);
  expect(await friend.evaluate(() => (window as any).btr.round.seed)).toBe(3);
});

test('a broken or tampered challenge link is refused with a message and the game still starts', async ({ page }) => {
  await open(page, 'seed=5', '#c=AAAA-not-a-challenge');
  await expect(page.locator('#challenge')).toContainText('cannot be used');
  expect(await page.evaluate(() => (window as any).btr.round.status)).toBe('running');
});
