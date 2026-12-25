/** Shared by the trailer scripts: a Vite dev server for trailer/index.html and a real (headed-less) Chrome page on it. */
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const root = resolve(import.meta.dirname, '..');

export async function openTrailerPage({ width = 1280, height = 720, port = 5191 } = {}) {
  process.env.TRAILER_PORT = String(port);
  const server = await createServer({ configFile: resolve(root, 'trailer/vite.config.ts') });
  await server.listen();
  // channel 'chrome' is the installed Google Chrome: the bundled Chromium paints a white ghost in WebGL screenshots
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width, height } });
  const logs = [];
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) logs.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
  await page.goto(`http://127.0.0.1:${port}/trailer/index.html`);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 180000 });
  await page.evaluate(() => window.trailer.init());
  return {
    page, logs, server,
    async close() { await browser.close(); await server.close(); },
  };
}
