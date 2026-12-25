/**
 * Builds docs/media/social-preview.png (1200x630) from a real frame of the trailer.
 *   node scripts/make-social-preview.mjs [frame.png]
 * The default frame is the 1920x1080 frame at 10.6 s of trailer/out/trailer-16x9.mp4 (the ice fall, without its caption in the
 * crop), taken with the project-local ffmpeg; trailer/out is git-ignored, so pass a PNG to use another frame. The card is rendered as HTML/CSS
 * in the game's look (white lab, one yellow band with black text, JetBrains Mono) by the installed Google Chrome
 * (Playwright channel 'chrome') and screenshotted at exactly 1200x630. There is no URL on it because none exists yet.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, 'docs/media/social-preview.png');
const video = resolve(root, 'trailer/out/trailer-16x9.mp4');
let frame = process.argv[2] ? resolve(process.argv[2]) : '';
if (!frame) {
  if (!existsSync(video)) {
    console.error(`Not found: ${video}\nRun "npm run trailer -- main" first, or pass a PNG of a real 1920x1080 frame.`);
    process.exit(1);
  }
  frame = resolve(tmpdir(), 'btr-social-frame.png');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', '10.6', '-i', video, '-frames:v', '1', frame], { stdio: 'inherit' });
}
if (!existsSync(frame)) {
  console.error(`Frame not found: ${frame}`);
  process.exit(1);
}
const uri = (file, mime) => `data:${mime};base64,${readFileSync(file).toString('base64')}`;
const img = uri(frame, 'image/png');
const f700 = uri(resolve(root, 'public/fonts/jetbrains-mono-latin-700.woff2'), 'font/woff2');
const f400 = uri(resolve(root, 'public/fonts/jetbrains-mono-latin-400.woff2'), 'font/woff2');

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'JetBrains Mono'; font-weight: 700; src: url(${f700}) format('woff2'); }
@font-face { font-family: 'JetBrains Mono'; font-weight: 400; src: url(${f400}) format('woff2'); }
* { box-sizing: border-box; margin: 0; }
html, body { width: 1200px; height: 630px; background: #fff; overflow: hidden; font-family: 'JetBrains Mono', monospace; color: #0a0a0a; }
.card { position: relative; width: 1200px; height: 630px; background: #fff; overflow: hidden; }
/* the real frame (1920x1080) at 1:1, cropped to its middle: robot and ice patch below the title, no caption chip */
.shot { position: absolute; width: 1920px; height: 1080px; left: -230px; top: -290px; display: block; }
.band { position: absolute; left: 48px; top: 40px; padding: 20px 32px 18px; background: #FFD100; border: 3px solid #0a0a0a; }
.band h1 { font-size: 60px; line-height: 1; font-weight: 700; letter-spacing: 0.04em; white-space: nowrap; }
.sub { position: absolute; left: 48px; top: 160px; padding: 8px 14px; background: #fff; border: 2px solid #0a0a0a; font-size: 24px; line-height: 1.2; font-weight: 400; letter-spacing: 0.02em; }
</style></head><body><div class="card">
<img class="shot" src="${img}" alt="">
<div class="band"><h1>BREAK THE ROBOT</h1></div>
<div class="sub">Play free in your browser</div>
</div></body></html>`;

mkdirSync(dirname(out), { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await page.setContent(html, { waitUntil: 'load' });
await page.evaluate(() => document.fonts.ready);
writeFileSync(out, await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: 1200, height: 630 } }));
await browser.close();
console.log(`wrote ${out}`);
