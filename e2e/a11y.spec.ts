/** Automated accessibility scan (axe-core: WCAG 2.0/2.1 A and AA plus best practices) on the states a player sees. */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

test.skip(({ browserName }) => browserName !== 'chromium', 'axe runs in Chromium');

type Pt = { x: number; y: number };
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'];

async function open(page: Page, query = 'seed=3&speed=0.2', hash = '', begin = true) {
  await page.goto(`/?hook=1&${query}${hash}`);
  await page.waitForFunction(() => (window as any).btr?.ready, null, { timeout: 120_000 });
  if (begin) await page.locator('#begin').click(); // the start screen lies over the walking robot
  await page.waitForTimeout(500);
}
async function scan(page: Page, label: string) {
  // meta-viewport (user-scalable=no) is kept on purpose: pinch-zoom would break the touch controls of a game
  // that fills the screen (decision recorded in DECISIONS.md); everything else must pass.
  const r = await new AxeBuilder({ page }).withTags(TAGS).disableRules(['meta-viewport']).analyze();
  const lines = r.violations.map((v) => `${v.id} (${v.impact}): ${v.help}\n  ${v.nodes.map((n) => n.target.join(' ') + ' -> ' + (n.failureSummary ?? '').replace(/\n/g, ' ')).join('\n  ')}`);
  expect(lines, `${label}: axe violations`).toEqual([]);
}
const torso = (page: Page) => page.evaluate(() => (window as any).btr.bodyScreen('robot/torso_link') as Pt);

async function finishRound(page: Page) {
  const t = await torso(page);
  await page.mouse.move(t.x, t.y);
  await page.mouse.down();
  await page.mouse.move(t.x - 150, t.y, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('#result')).toBeVisible({ timeout: 60_000 });
}

for (const [name, viewport] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport });

    test('start, then play', async ({ page }) => {
      await open(page, undefined, undefined, false);
      await expect(page.locator('#begin')).toBeVisible();
      await scan(page, 'start');
      await page.locator('#begin').click();
      await expect(page.locator('#hud')).toBeVisible();
      await scan(page, 'play');
    });

    test('aim in progress', async ({ page }) => {
      await open(page);
      const t = await torso(page);
      await page.mouse.move(t.x, t.y);
      await page.mouse.down();
      await page.mouse.move(t.x - 100, t.y, { steps: 4 });
      await expect(page.locator('svg.aim')).toBeVisible();
      await scan(page, 'aim');
      await page.mouse.up();
    });

    test('keyboard hint visible', async ({ page }) => {
      await open(page);
      await page.keyboard.press('ArrowLeft');
      await expect(page.locator('#kb')).toBeVisible();
      await scan(page, 'keyboard hint');
    });

    test('result with the challenge banner and the share link field', async ({ page }) => {
      await open(page, 'seed=3', '#c=AgUwLjIuMAADAQBIANnNXY_qGwAGKeM');
      await expect(page.locator('#challenge')).toBeVisible();
      await scan(page, 'challenge banner');
      await finishRound(page);
      await page.evaluate(() => {
        document.querySelector('#share-status')!.textContent = 'Copy the link below.';
        const box = document.querySelector<HTMLInputElement>('#share-link')!;
        box.hidden = false;
        box.value = location.href;
      });
      await scan(page, 'result');
    });

    test('levels: HUD with the goal, the select dialog, and the level result', async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem('btr.progress', JSON.stringify({ v: 1, levels: { 1: { best: 15, stars: 3 }, 2: { best: 40, stars: 1 } } })));
      await open(page, 'speed=0.2'); // no seed: the campaign, resuming on level 3
      await expect(page.locator('#hud-goal')).toBeVisible();
      await scan(page, 'level start');
      await page.locator('#levels-open').click();
      await expect(page.locator('#levels-panel')).toBeVisible();
      await page.waitForTimeout(400);
      await scan(page, 'level select');
      await page.keyboard.press('Escape');
      await expect(page.locator('#levels-panel')).not.toBeVisible();
      // level 3 may need more than one shove: push until the slip shows
      for (let i = 0; i < 3 && (await page.locator('#result').isHidden()); i++) {
        if (await page.evaluate(() => (window as any).btr.round.canAct)) {
          const t = await torso(page);
          await page.mouse.move(t.x, t.y);
          await page.mouse.down();
          await page.mouse.move(t.x - 300, t.y, { steps: 6 });
          await page.mouse.up();
        }
        await page.waitForTimeout(3500);
      }
      await expect(page.locator('#result')).toBeVisible({ timeout: 60_000 });
      await page.waitForTimeout(1200);
      await scan(page, 'level result');
    });
  });
}
