/** Keyboard-only play, focus, ARIA state and page metadata. (The axe scan is in a11y.spec.ts.) */
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { config } from '../src/config';

async function open(page: Page, query = 'seed=3&speed=0.2') {
  await page.goto(`/?hook=1&${query}`);
  await page.waitForFunction(() => (window as any).btr?.ready, null, { timeout: 120_000 });
  await page.locator('#begin').click(); // the start screen lies over the walking robot
  await page.waitForTimeout(400);
}
/** Tab key chord. WebKit on macOS (like Safari) skips buttons with plain Tab; Option+Tab walks every control. */
const TAB = (browserName: string) => (browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab');
const SHIFT_TAB = (browserName: string) => (browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Shift+Tab' : 'Shift+Tab');
const inputs = (page: Page) => page.evaluate(() => (window as any).btr.round.inputs as { kind: string }[]);
const active = (page: Page) => page.evaluate(() => document.activeElement?.id || (document.activeElement as HTMLElement)?.dataset.item || document.activeElement?.tagName);
/** The focused element draws a visible ring (a real outline of at least 2 px, not removed). */
const ring = (page: Page) =>
  page.evaluate(() => {
    const cs = getComputedStyle(document.activeElement!);
    return { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) };
  });

test('page metadata: language, title, description, theme colour, favicon, no failed requests', async ({ page, request }) => {
  const failed: string[] = [];
  page.on('response', (r) => r.status() >= 400 && failed.push(`${r.status()} ${r.url()}`));
  page.on('pageerror', (e) => failed.push(`pageerror ${e.message}`));
  await open(page);
  expect(await page.evaluate(() => document.documentElement.lang)).toBe('en');
  expect(await page.title()).toBe('Break the Robot');
  expect(await page.locator('meta[name=description]').getAttribute('content')).toMatch(/robot/i);
  expect(await page.locator('meta[name=theme-color]').getAttribute('content')).toBe(config.colors.room);
  expect(await page.locator('meta[name=color-scheme]').getAttribute('content')).toBe('dark');
  expect(await page.locator('h1').count()).toBe(1);
  const icon = page.locator('link[rel=icon][type="image/svg+xml"]');
  // the source says ./favicon.svg (relative, so it works under a subpath); Vite rewrites it for the configured base
  expect(readFileSync('index.html', 'utf8')).toContain('<link rel="icon" href="./favicon.svg" type="image/svg+xml" />');
  const res = await request.get(new URL((await icon.getAttribute('href'))!, page.url()).toString());
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toContain('svg');
  expect(failed).toEqual([]);
});

test('colour scheme: the hall looks the same on a system set to light', async ({ browser }) => {
  const ctx = await browser.newContext({ colorScheme: 'light' });
  const page = await ctx.newPage();
  await open(page);
  const c = await page.evaluate(() => ({ body: getComputedStyle(document.body).backgroundColor, scheme: getComputedStyle(document.documentElement).colorScheme }));
  expect(c).toEqual({ body: `rgb(${[1, 3, 5].map((i) => parseInt(config.colors.room.slice(i, i + 2), 16)).join(', ')})`, scheme: 'dark' });
  await ctx.close();
});

test('tab order: from Start to the nine items, and back to Levels; every stop shows a focus ring; nothing traps focus', async ({ page, browserName }) => {
  await open(page);
  const order: string[] = [];
  for (let i = 0; i < 9; i++) {
    await page.keyboard.press(TAB(browserName));
    order.push(String(await active(page)));
    const r = await ring(page);
    expect(r.style, `ring on ${order.at(-1)}`).not.toBe('none');
    expect(r.width).toBeGreaterThanOrEqual(2);
  }
  expect(order).toEqual(['push', 'wind', 'banana', 'ice', 'vacuum', 'ball', 'cake', 'fish', 'pan']);
  // Levels comes before the items
  for (let i = 0; i < 9; i++) await page.keyboard.press(SHIFT_TAB(browserName));
  expect(await active(page)).toBe('levels-open');
  expect((await ring(page)).width).toBeGreaterThanOrEqual(2);
  for (let i = 0; i < 9; i++) await page.keyboard.press(TAB(browserName));
  // one more Tab leaves the page (browser UI) or wraps; the focus is not stuck on the last button
  await page.keyboard.press(TAB(browserName));
  expect(await active(page)).not.toBe('pan');
  await page.keyboard.press(SHIFT_TAB(browserName));
  await page.keyboard.press(SHIFT_TAB(browserName));
  expect(['pan', 'fish']).toContain(await active(page));
});

test('toggles carry their state: aria-pressed on mute and on the selected item', async ({ page }) => {
  await open(page);
  await page.locator('#levels-open').click(); // the sound switches live in this dialog
  const mute = page.locator('#mute');
  await expect(mute).toHaveAttribute('aria-pressed', 'true'); // sound is on
  await expect(mute).toHaveAccessibleName('Sound: on');
  await mute.click();
  await expect(mute).toHaveAttribute('aria-pressed', 'false');
  await expect(mute).toHaveAccessibleName('Sound: off');
  await mute.click();
  await expect(page.locator('#music-mode')).toHaveAccessibleName(/^Music: off/);
  await page.locator('#music-mode').click();
  await expect(page.locator('#music-mode')).toHaveAccessibleName(/^Music: on/);
  await page.locator('#music-mode').click();
  await expect(page.locator('#music-mode')).toHaveAccessibleName(/^Music: off/);
  await page.keyboard.press('Escape');
  const wind = page.locator('#items button[data-item="wind"]');
  await expect(wind).toHaveAttribute('aria-pressed', 'false');
  await expect(wind).toHaveAccessibleName('Wind 20 N·s');
  await expect(wind).toHaveAccessibleDescription(/Wind gust\. Key 2\./);
  await wind.click();
  await expect(wind).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#items button[aria-pressed="true"]')).toHaveCount(1);
});

test('keyboard only: Tab to an item, Enter selects, arrows aim, Enter applies; Escape and R work', async ({ page, browserName }) => {
  await open(page);
  for (let i = 0; i < 2; i++) await page.keyboard.press(TAB(browserName)); // push, wind
  expect(await active(page)).toBe('wind');
  await page.keyboard.press('Enter');
  await expect(page.locator('#items button[data-item="wind"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#kb')).toBeVisible(); // chosen from the keyboard: the arrow-key help appears
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter'); // on the selected item: applies it
  await expect.poll(async () => (await inputs(page)).length).toBe(1);
  expect((await inputs(page))[0]!.kind).toBe('wind');
  // R restarts, Cmd+R / Ctrl+R are left to the browser
  const prevented = await page.evaluate(() => {
    const e = new KeyboardEvent('keydown', { key: 'r', metaKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  });
  expect(prevented).toBe(false);
  const before = await page.evaluate(() => (window as any).btr.round.tick as number);
  await page.keyboard.press('r');
  await expect.poll(async () => (await inputs(page)).length).toBe(0);
  expect(await page.evaluate(() => (window as any).btr.round.tick as number)).toBeLessThan(before);
});

test('Escape cancels a drag in progress', async ({ page }) => {
  await open(page);
  const t = await page.evaluate(() => (window as any).btr.bodyScreen('robot/torso_link') as { x: number; y: number });
  await page.mouse.move(t.x, t.y);
  await page.mouse.down();
  await page.mouse.move(t.x - 150, t.y, { steps: 5 });
  await expect(page.locator('svg.aim')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('svg.aim')).toBeHidden();
  await page.mouse.move(t.x - 200, t.y);
  await page.mouse.up();
  await page.waitForTimeout(200);
  expect((await inputs(page)).length).toBe(0);
});

test('result: announced once, focus on Again, share link field has a ring, Tab does not trap', async ({ page, browserName }) => {
  await open(page, 'seed=3');
  const t = await page.evaluate(() => (window as any).btr.bodyScreen('robot/torso_link') as { x: number; y: number });
  await page.mouse.move(t.x, t.y);
  await page.mouse.down();
  await page.mouse.move(t.x - 150, t.y, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('#result')).toBeVisible({ timeout: 60_000 });
  // the panel is a plain group; one polite status line carries the outcome
  expect(await page.locator('#result').getAttribute('role')).toBe('group');
  expect(await page.locator('#result').getAttribute('aria-live')).toBeNull();
  const spoken = await page.locator('#announce').textContent();
  expect(spoken).toMatch(/^Free play\. .+ newton-seconds used\./);
  expect(await page.locator('#announce').getAttribute('role')).toBe('status');
  // the HUD never speaks while the clock runs
  expect(await page.locator('#hud').getAttribute('aria-live')).toBe('off');
  expect(await active(page)).toBe('again');
  expect((await ring(page)).width).toBeGreaterThanOrEqual(2);
  // the link field (shown when the clipboard is refused) is reachable and shows a ring
  await page.evaluate(() => {
    const box = document.querySelector<HTMLInputElement>('#share-link')!;
    box.hidden = false;
    box.value = location.href;
  });
  const seen: string[] = [];
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press(TAB(browserName));
    seen.push(String(await active(page)));
    if (seen.at(-1) === 'share-link') expect((await ring(page)).width).toBeGreaterThanOrEqual(2);
  }
  expect(seen).toContain('challenge-btn');
  expect(seen).toContain('share-link');
  expect(new Set(seen).size).toBeGreaterThan(2);
  // R and Enter on Again both restart
  await page.keyboard.press('r');
  await expect(page.locator('#result')).toBeHidden();
  await expect(page.locator('#announce')).toHaveText('');
});
