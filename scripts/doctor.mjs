// Checks every tool the project needs. Exits non-zero if anything is missing.
import { execFileSync } from 'node:child_process';
import { existsSync, statfsSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const toolsBin = resolve(root, '.tools/bin');
const env = { ...process.env, PATH: `${toolsBin}:${process.env.PATH}` };

const rows = [];
const add = (name, ok, detail) => rows.push({ name, ok, detail });

const run = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch {
    return null;
  }
};
const which = (cmd) => run('/usr/bin/which', [cmd]);

// Node >= 24
const nodeV = process.versions.node;
add('node >= 24', Number(nodeV.split('.')[0]) >= 24, `v${nodeV}`);

for (const [name, args, re] of [
  ['git', ['--version'], /[\d.]+/],
  ['npm', ['--version'], /[\d.]+/],
  ['uv', ['--version'], /[\d.]+/],
  ['ffmpeg', ['-version'], /version\s+(\S+)/],
  ['ffprobe', ['-version'], /version\s+(\S+)/],
]) {
  const out = run(name, args);
  const m = out && out.split('\n')[0].match(re);
  add(name, !!out, out ? `${m ? m[1] ?? m[0] : out.split('\n')[0]} (${which(name)})` : 'missing');
}

// ffmpeg capabilities the trailer needs
const enc = run('ffmpeg', ['-hide_banner', '-encoders']) ?? '';
add('ffmpeg libx264', /libx264\s/.test(enc), /libx264\s/.test(enc) ? 'ok' : 'missing');
add('ffmpeg aac', /\saac\s/.test(enc), /\saac\s/.test(enc) ? 'ok' : 'missing');
const flt = run('ffmpeg', ['-hide_banner', '-filters']) ?? '';
add('ffmpeg loudnorm', /loudnorm/.test(flt), /loudnorm/.test(flt) ? 'ok' : 'missing');

// Chrome
const chromePaths = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  `${homedir()}/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`,
];
const chrome = chromePaths.find(existsSync);
add('Google Chrome', !!chrome, chrome ? run(chrome, ['--version']) ?? chrome : 'missing');

// Disk (>= 15 GB free)
const st = statfsSync(homedir());
const freeGb = (st.bavail * st.bsize) / 1024 ** 3;
add('free disk >= 15 GB', freeGb >= 15, `${freeGb.toFixed(0)} GB`);

// Playwright browsers
try {
  const { chromium, firefox, webkit } = await import('playwright');
  for (const [n, b] of [['playwright chromium', chromium], ['playwright firefox', firefox], ['playwright webkit', webkit]]) {
    const p = b.executablePath();
    add(n, existsSync(p), existsSync(p) ? 'installed' : 'missing');
  }
} catch (e) {
  add('playwright', false, String(e.message).split('\n')[0]);
}

// Reference clones
for (const r of ['mjswan', 'mjswan_playground']) {
  const p = resolve(root, 'reference', r, '.git');
  add(`reference/${r}`, existsSync(p), existsSync(p) ? run('git', ['-C', resolve(root, 'reference', r), 'rev-parse', '--short', 'HEAD']) : 'missing');
}

// Git identity (repo-local or global)
const gn = run('git', ['-C', root, 'config', 'user.name']);
const ge = run('git', ['-C', root, 'config', 'user.email']);
add('git identity', !!(gn && ge), gn && ge ? `${gn}` : 'not set');

const w = Math.max(...rows.map((r) => r.name.length));
for (const r of rows) console.log(`${r.ok ? 'OK     ' : 'MISSING'}  ${r.name.padEnd(w)}  ${r.detail}`);
const bad = rows.filter((r) => !r.ok);
console.log(bad.length ? `\n${bad.length} problem(s).` : '\nAll checks passed.');
process.exit(bad.length ? 1 : 0);
