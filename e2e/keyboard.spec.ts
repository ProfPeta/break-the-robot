import { expect, test, type Page } from '@playwright/test';
import { config } from '../src/config';

async function open(page: Page, query: string) {
  await page.goto(`/?hook=1&${query}`);
  await page.waitForFunction(() => (window as any).btr?.ready, null, { timeout: 120_000 });
  await page.locator('#begin').click(); // the start screen lies over the walking robot
}
const inputs = (page: Page) => page.evaluate(() => (window as any).btr.round.inputs as { kind: string; item?: string }[]);

const KEYS: [string, string][] = [
  ['1', 'push'], ['2', 'wind'], ['3', 'place'], ['4', 'place'], ['5', 'vacuum'], ['6', 'throw'], ['7', 'throw'], ['8', 'throw'], ['9', 'throw'],
];

for (const [key, kind] of KEYS) {
  test(`keyboard only: key ${key} selects, arrows aim, Enter applies (${kind})`, async ({ page }) => {
    await open(page, 'seed=2&speed=0.3');
    await page.keyboard.press(key);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowUp');
    await expect(page.locator('#kb')).toBeVisible();
    await expect(page.locator('#kb')).toContainText('direction 15');
    await page.keyboard.press('Enter');
    const list = await inputs(page);
    expect(list.length).toBe(1);
    expect(list[0]!.kind).toBe(kind);
    // the intervention is applied at the next control step: wait for the score to show it (reading it at once is a race)
    await expect.poll(() => page.evaluate(() => (window as any).btr.round.impulse as number)).toBeGreaterThan(0);
    const impulse = await page.evaluate(() => (window as any).btr.round.impulse as number);
    if (kind === 'push') expect(impulse).toBeLessThanOrEqual((config.push.maxForce * config.push.ticks) / config.sim.policyHz);
    else expect(impulse).toBe(config.items[key === '1' ? 'wind' : (['wind', 'banana', 'ice', 'vacuum', 'ball', 'cake', 'fish', 'pan'] as const)[Number(key) - 2]!].cost);
  });
}

test('Save video: renders the replay of a finished round and offers the file', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'MediaRecorder export is verified in Chromium');
  test.setTimeout(120_000);
  await open(page, 'seed=3');
  await page.keyboard.press('1');
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(page.locator('#result')).toBeVisible({ timeout: 20_000 });
  const btn = page.locator('#video-btn');
  await expect(btn).toBeVisible();
  await btn.click();
  await expect(page.locator('#share-status')).toContainText(/Video ready/, { timeout: 60_000 });
  await expect(btn).toHaveText('Save the video');
});
