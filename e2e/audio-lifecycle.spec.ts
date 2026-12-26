/** The Web Audio context and the music follow the tab: unlocked by a gesture, paused and suspended when hidden, resumed on return. */
import { expect, test, type Page } from '@playwright/test';

test.skip(({ browserName }) => browserName !== 'chromium', 'checked in Chromium');

const audio = (page: Page) => page.evaluate(() => (window as any).btr.audio() as { state: string; nowPlaying: string | null; armed: boolean });
const setHidden = (page: Page, hidden: boolean) =>
  page.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);

test('audio starts on the first gesture, pauses with a hidden tab and resumes on return', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('btr.musicMode', 'classical')); // music, so there is a piece to ask for
  await page.goto('/?hook=1&seed=3&speed=0.2');
  await page.waitForFunction(() => (window as any).btr?.ready, null, { timeout: 120_000 });
  await page.locator('#begin').click(); // the start screen lies over the walking robot
  // (the automated browser lets a context start without a gesture, so the gesture gating itself is unit-tested in tests/audio-lifecycle.test.ts)
  await page.mouse.click(30, 400); // a click on the picture: not a gesture on the dock, not an intervention
  await expect.poll(async () => (await audio(page)).state).toBe('running');
  await expect.poll(async () => (await audio(page)).nowPlaying).not.toBeNull();
  expect((await audio(page)).armed).toBe(false);

  await setHidden(page, true);
  await expect.poll(async () => (await audio(page)).state).toBe('suspended');
  expect((await audio(page)).nowPlaying).toBeNull();

  await setHidden(page, false);
  await expect.poll(async () => (await audio(page)).state).toBe('running');
  await expect.poll(async () => (await audio(page)).nowPlaying).not.toBeNull();
});
