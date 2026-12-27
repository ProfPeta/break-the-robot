import { expect, test, type Page } from '@playwright/test';

type Pt = { x: number; y: number };

/** Open the game. `progress` is written to localStorage before the page loads (a returning player). */
async function open(page: Page, query = '', hash = '', progress?: unknown) {
  if (progress !== undefined) {
    await page.addInitScript((p) => {
      if (!sessionStorage.getItem('seeded')) {
        localStorage.setItem('btr.progress', typeof p === 'string' ? p : JSON.stringify(p));
        sessionStorage.setItem('seeded', '1');
      }
    }, progress);
  }
  await page.goto(`/?hook=1${query ? '&' + query : ''}${hash}`);
  await page.waitForFunction(() => (window as any).btr?.ready, null, { timeout: 120_000 });
  await page.locator('#begin').click(); // the start screen lies over the walking robot
}
const torso = (page: Page) => page.evaluate(() => (window as any).btr.bodyScreen('robot/torso_link') as Pt);
const levelNow = (page: Page) => page.evaluate(() => (window as any).btr.level() as number);

/** Push the robot hard from behind-the-front until the round ends and the result slip shows. */
async function pushToFall(page: Page) {
  await page.waitForTimeout(1200);
  const t = await torso(page);
  await page.mouse.move(t.x, t.y);
  await page.mouse.down();
  await page.mouse.move(t.x - 120, t.y, { steps: 6 });
  await page.mouse.move(t.x - 280, t.y, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('#result')).toBeVisible({ timeout: 30_000 });
}

const DONE_1 = { v: 1, levels: { 1: { best: 15, stars: 3 } } };

test('first visit lands on level 1: its brief, its goal and nine items', async ({ page }) => {
  await open(page);
  expect(await levelNow(page)).toBe(1);
  await expect(page.locator('#hud-kind')).toHaveText('Level');
  await expect(page.locator('#trial')).toHaveText('1');
  await expect(page.locator('#hud-text')).not.toBeEmpty();
  await expect(page.locator('#hud-goal')).toHaveText(/^Three stars: \d+ N·s$/);
  await expect(page.locator('#items button:not([disabled])')).toHaveCount(9);
  expect(await page.evaluate(() => (window as any).btr.round.maxActions)).toBe(3);
});

test('completing level 1 gives a star and opens level 2 in the select', async ({ page }) => {
  await open(page);
  await pushToFall(page);
  await expect(page.locator('#r-trial')).toHaveText('Level 1');
  await expect(page.locator('#r-stars .st.on').first()).toBeVisible({ timeout: 5000 });
  await expect(page.locator('#r-rule')).toContainText('Level 2 is open');
  await expect(page.locator('#next')).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.id)).toBe('next');
  // the select shows level 2 open and level 1 with its result
  await page.locator('#levels-open').click();
  const t2 = page.locator('#levels-panel .tile[data-level="2"]');
  await expect(t2).not.toHaveAttribute('aria-disabled', 'true');
  await expect(page.locator('#levels-panel .tile[data-level="1"] .st.on').first()).toBeVisible();
  await expect(page.locator('#lv-summary')).toContainText('1 / 24');
  // choosing it starts it: pushes only
  await t2.click();
  await expect(page.locator('#levels-panel')).not.toBeVisible();
  expect(await levelNow(page)).toBe(2);
});

test('a locked tile cannot be started and says why; Escape closes the select and focus returns', async ({ page }) => {
  await open(page);
  await page.locator('#levels-open').click();
  await expect(page.locator('#levels-panel')).toBeVisible();
  const locked = page.locator('#levels-panel .tile[data-level="5"]');
  await expect(locked).toHaveAttribute('aria-disabled', 'true');
  await expect(locked).toContainText('Earn 1 star on level 4');
  await expect(page.locator('#levels-panel .tile[data-level="4"]')).toContainText(/Earn 1 star on level 3/);
  // the current level is marked, and the keyboard starts on it
  await expect(page.locator('#levels-panel .tile[aria-current="true"]')).toHaveAttribute('data-level', '1');
  expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.level)).toBe('1');
  await locked.click({ force: true });
  await expect(page.locator('#levels-panel')).toBeVisible(); // still open: nothing started
  expect(await levelNow(page)).toBe(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('#levels-panel')).not.toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.id)).toBe('levels-open');
});

test('item restrictions are enforced in the bar and by the keys', async ({ page }) => {
  await open(page, '', '', DONE_1); // resumes on level 2: pushes only
  expect(await levelNow(page)).toBe(2);
  await expect(page.locator('#hud-text')).toHaveText('Pushes only.');
  await expect(page.locator('#items button[data-item="push"]')).toBeEnabled();
  for (const id of ['wind', 'banana', 'ice', 'vacuum', 'ball', 'cake', 'fish', 'pan']) {
    const b = page.locator(`#items button[data-item="${id}"]`);
    await expect(b).toBeDisabled();
    await expect(b).toBeHidden(); // only what the level allows is on the bar
  }
  await page.keyboard.press('4'); // ice
  expect(await page.evaluate(() => (window as any).btr.item())).toBe('push');
  // the engine refuses it too
  const refused = await page.evaluate(() => (window as any).btr.round.schedule({ kind: 'wind', dir: [1, 0, 0], peak: 10, ticks: 10 }));
  expect(refused).toBe(false);
});

test('a challenge link to a level round-trips with the level and its rules', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'clipboard permissions are scripted for Chromium only');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page, '', '', DONE_1); // level 2
  await pushToFall(page);
  const score = Number(await page.locator('#r-score').textContent());
  await page.locator('#challenge-btn').click();
  await expect(page.locator('#share-status')).toContainText(/copied|below/);
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/#c=[A-Za-z0-9_-]+$/);
  const friend = await context.newPage();
  await open(friend, '', link.slice(link.indexOf('#')));
  await expect(friend.locator('#challenge')).toContainText('Level 2');
  await expect(friend.locator('#challenge')).toContainText(`Beat ${score.toFixed(1)} N·s`);
  expect(await levelNow(friend)).toBe(2);
  await expect(friend.locator('#items button[data-item="wind"]')).toBeDisabled();
  expect(await friend.evaluate(() => (window as any).btr.round.seed)).toBe(102);
});

test('progress survives a reload, and the page resumes on the next unfinished level', async ({ page }) => {
  await open(page);
  await pushToFall(page);
  await expect(page.locator('#r-rule')).toContainText('Level 2 is open');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('btr.progress')!));
  expect(saved.levels['1'].stars).toBeGreaterThanOrEqual(1);
  await page.reload();
  await page.waitForFunction(() => (window as any).btr?.ready, null, { timeout: 120_000 });
  await page.locator('#begin').click(); // the start screen lies over the walking robot
  expect(await levelNow(page)).toBe(2);
  await page.locator('#levels-open').click();
  await expect(page.locator('#levels-panel .tile[data-level="1"] .st.on').first()).toBeVisible();
  await expect(page.locator('#levels-panel .tile[data-level="1"] .bv')).toContainText('N·s');
});

test('free play is a mode inside the select and never touches the campaign progress', async ({ page }) => {
  await open(page);
  await page.locator('#levels-open').click();
  await page.locator('#lv-free').click();
  expect(await levelNow(page)).toBe(0);
  await expect(page.locator('#hud-kind')).toHaveText('Free play');
  await expect(page.locator('#hud-goal')).toBeEmpty();
  await expect(page.locator('#items button:not([disabled])')).toHaveCount(14);
  await pushToFall(page);
  await expect(page.locator('#r-stars')).toBeHidden();
  await expect(page.locator('#next')).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('btr.progress'))).toBeNull();
});

test('corrupt or blocked storage is survived: level 1, an empty select, no error', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await open(page, '', '', '{"v":1,"levels":{"1":{"best":"x","stars":9},"99":[]}}garbage');
  expect(await levelNow(page)).toBe(1);
  await page.locator('#levels-open').click();
  await expect(page.locator('#lv-summary')).toContainText('0 / 72');
  await expect(page.locator('#levels-panel .tile[data-level="2"]')).toHaveAttribute('aria-disabled', 'true');
  expect(errors).toEqual([]);
});

test('a level the player has not unlocked is not opened by a #l= link', async ({ page }) => {
  await open(page, '', '#l=7');
  expect(await levelNow(page)).toBe(1);
  await expect(page.locator('#challenge')).toContainText('Level 7 is locked');
});
