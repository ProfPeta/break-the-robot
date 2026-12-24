import { expect, test } from '@playwright/test';

const SEEDS = Number(process.env.SEEDS ?? 20);
const SECONDS = Number(process.env.SECONDS ?? 60);

test(`walks ${SECONDS} s without falling in ${SEEDS} of ${SEEDS} seeds (in the browser engine)`, async ({ page }, info) => {
  await page.goto('/?hook=1');
  await page.waitForFunction(() => (window as any).btr, null, { timeout: 120_000 });
  const results: { seed: number; fellAt: number | null; x: number; hash: string }[] = [];
  const t0 = Date.now();
  for (let seed = 0; seed < SEEDS; seed++) {
    results.push(await page.evaluate(([s, sec]) => (window as any).btr.headlessWalk(s, sec), [seed, SECONDS]));
  }
  const survived = results.filter((r) => r.fellAt === null).length;
  console.log(`[${info.project.name}] survived ${survived}/${SEEDS} in ${((Date.now() - t0) / 1000).toFixed(1)} s wall`);
  console.log(`[${info.project.name}] final hashes: ${results.slice(0, 5).map((r) => r.hash).join(' ')}`);
  expect(survived).toBe(SEEDS);
});
