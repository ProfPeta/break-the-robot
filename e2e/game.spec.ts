import { expect, test, type Page } from '@playwright/test';

async function open(page: Page, query: string) {
  await page.goto(`/?hook=1&${query}`);
  await page.waitForFunction(() => (window as any).btr?.ready, null, { timeout: 120_000 });
  await page.locator('#begin').click(); // the start screen lies over the walking robot
}
const torso = (page: Page) => page.evaluate(() => (window as any).btr.bodyScreen('robot/torso_link') as { x: number; y: number });

test('plays a full round with the mouse, the robot falls, then Again restarts in under 1 s', async ({ page }) => {
  await open(page, 'seed=3');
  await page.waitForTimeout(1500);
  await expect(page.locator('#hint')).toBeVisible();

  // drag from the torso backwards (screen left) with a full-strength pull
  const t = await torso(page);
  await page.mouse.move(t.x, t.y);
  await page.mouse.down();
  await page.mouse.move(t.x - 120, t.y, { steps: 6 });
  await page.mouse.move(t.x - 280, t.y, { steps: 6 });
  await expect(page.locator('svg.aim')).toBeVisible();
  await page.mouse.up();

  await expect(page.locator('#result')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#r-line')).toContainText('fell');
  const score = Number(await page.locator('#r-score').textContent());
  expect(score).toBeGreaterThan(0);
  expect(score).toBeLessThanOrEqual(96.0);
  expect(await page.evaluate(() => (window as any).btr.round.status)).toBe('fell');
  await expect(page.locator('#hint')).toBeHidden();
  expect(await page.locator('#pips i.used').count()).toBe(1);

  // restart: from the click until the next frame has been drawn
  const ms = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const t0 = performance.now();
        document.getElementById('again')!.click();
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now() - t0)));
      }),
  );
  console.log(`restart (click to second frame): ${ms.toFixed(0)} ms`);
  expect(ms).toBeLessThan(1000);
  await expect(page.locator('#result')).toBeHidden();
  expect(await page.evaluate(() => (window as any).btr.round.inputs.length)).toBe(0);
  expect(await page.locator('#pips i.used').count()).toBe(0);
  expect(await page.evaluate(() => (window as any).btr.round.status)).toBe('running');
});

test('a round with no pushes is won by the robot', async ({ page }) => {
  await open(page, 'seed=4&speed=12');
  await expect(page.locator('#result')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#r-line')).toHaveText(/Nobody touched it|still up|still upright|did nothing|no force/i);
  expect(await page.evaluate(() => (window as any).btr.round.status)).not.toBe('fell');
  await expect(page.locator('#r-score')).toHaveText('0.0');
});

test('touch pointer events push the robot too', async ({ page }) => {
  await open(page, 'seed=5');
  await page.waitForTimeout(1200);
  const t = await torso(page);
  await page.evaluate(({ x, y }) => {
    const canvas = document.querySelector('#app canvas')!;
    const mk = (type: string, px: number, py: number) =>
      new PointerEvent(type, { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: px, clientY: py, bubbles: true, cancelable: true });
    canvas.dispatchEvent(mk('pointerdown', x, y));
    window.dispatchEvent(mk('pointermove', x - 150, y));
    window.dispatchEvent(mk('pointermove', x - 300, y));
    window.dispatchEvent(mk('pointerup', x - 300, y));
  }, t);
  await expect(page.locator('#result')).toBeVisible({ timeout: 15_000 });
  expect(await page.evaluate(() => (window as any).btr.round.impulse)).toBeGreaterThan(10);
});
