/**
 * "Save video": exports the slow-motion replay of a recorded round (a fixture round that fell) at 540x960 in the
 * browser, writes it to disk and checks it with ffprobe: codec, size, duration, frame rate. Three frames
 * (start, at the fall, final) are extracted with ffmpeg for a visual check.
 *
 * Output goes to VIDEO_OUT (default: <os tmp>/btr-video). Needs ffmpeg/ffprobe on PATH (`.tools/bin`).
 * Runs in a blank page on the dev server, like replay.spec.ts. ROUND=n picks the fixture round (default: the shortest one that fell).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { ReplayFixture } from '../scripts/make-replay-fixture';

const fixture = JSON.parse(readFileSync(resolve(import.meta.dirname, '../tests/fixtures/replay_rounds.json'), 'utf8')) as ReplayFixture;
const outDir = process.env.VIDEO_OUT ?? join(tmpdir(), 'btr-video');
const fellRounds = fixture.rounds.map((r, i) => ({ r, i })).filter((x) => x.r.record.result === 'fell');
const pick = process.env.ROUND ? fixture.rounds[Number(process.env.ROUND)]! : fellRounds.sort((a, b) => a.r.record.fallTick! - b.r.record.fallTick!)[0]!.r;
const record = pick.record;

interface InPage {
  ok: boolean;
  error?: { code: string; message: string };
  base64?: string;
  mime?: string;
  mimeFull?: string;
  filename?: string;
  durationSec?: number;
  exportMs?: number;
  replayMatches?: boolean;
  progress: number[];
  supported: boolean;
}

test('exports the replay as a 9:16 video that ffprobe accepts', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Chromium only; Firefox and WebKit are not verified (see the report)');
  mkdirSync(outDir, { recursive: true });
  await page.route('**/__video_blank.html', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>video</title><body style="margin:0;background:#fff">' }));
  await page.goto('/__video_blank.html');

  const run = () =>
    page.evaluate(
      async ({ record }) => {
        const load = new Function('p', 'return import(p)') as (p: string) => Promise<any>;
        const { loadSim } = await load('/src/loadSim.ts');
        const video = await load('/src/share/video.ts');
        const sim = await loadSim();
        const progress: number[] = [];
        const res = await video.exportReplayVideo({
          record,
          sim,
          width: 540,
          height: 960,
          caption: {
            trial: 'Trial 14',
            score: `${record.score.toFixed(1)} N·s`,
            lines: ['Subject encountered a fish.', 'Subject is no longer upright.'],
          },
          onProgress: (f: number) => progress.push(f),
        });
        const out: InPage = { ok: res.ok, progress, supported: video.canExportVideo() };
        if (!res.ok) return { ...out, error: res.error };
        const bytes = new Uint8Array(await res.blob.arrayBuffer());
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return {
          ...out,
          base64: btoa(bin),
          mime: res.blob.type,
          mimeFull: res.mimeFull,
          filename: res.filename,
          durationSec: res.durationSec,
          exportMs: res.exportMs,
          replayMatches: res.replayMatches,
        };
      },
      { record },
    );
  let res: InPage;
  try {
    res = await run();
  } catch (e) {
    if (!String(e).includes('Execution context was destroyed')) throw e; // Vite re-optimised its dependencies on the first visit
    await page.goto('/__video_blank.html');
    res = await run();
  }

  expect(res.error, 'export error').toBeUndefined();
  expect(res.ok).toBe(true);
  expect(res.replayMatches, 'the replay reproduced the recorded round').toBe(true);
  expect(res.mime).toMatch(/^video\/(mp4|webm)$/);
  const file = join(outDir, res.filename!);
  const buf = Buffer.from(res.base64!, 'base64');
  writeFileSync(file, buf);
  expect(buf.length, 'file size in bytes').toBeGreaterThan(20_000);
  expect(res.progress.at(-1)).toBe(1);
  expect(res.progress).toEqual([...res.progress].sort((a, b) => a - b)); // never goes backwards

  // ffprobe: codec, size, frames, duration (from the container, else from the last packet: Chrome's WebM has no duration header)
  const probe = JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-count_packets', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height,avg_frame_rate,nb_read_packets:format=duration', '-of', 'json', file], { encoding: 'utf8' }),
  ) as { streams: { codec_name: string; width: number; height: number; avg_frame_rate: string; nb_read_packets: string }[]; format: { duration?: string } };
  const s = probe.streams[0]!;
  const lastPts = Math.max(...execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file], { encoding: 'utf8' }).split('\n').map(Number).filter(Number.isFinite));
  const fmtDur = Number(probe.format.duration);
  const duration = Number.isFinite(fmtDur) && fmtDur > 0 ? fmtDur : lastPts;
  const packets = Number(s.nb_read_packets);
  console.log(
    `[video] round seed ${record.seed} (fell at tick ${record.fallTick}): ${res.mimeFull} -> ${res.filename}, ${(buf.length / 1024).toFixed(0)} kB, ${s.codec_name} ${s.width}x${s.height}, ` +
      `${duration.toFixed(2)} s (planned ${res.durationSec!.toFixed(2)} s), ${packets} frames = ${(packets / duration).toFixed(1)} fps, export took ${(res.exportMs! / 1000).toFixed(1)} s`,
  );
  expect([s.width, s.height]).toEqual([540, 960]);
  expect(duration).toBeGreaterThan(1);
  expect(Math.abs(duration - res.durationSec!) / res.durationSec!, 'duration vs plan').toBeLessThan(0.2);
  expect(packets / duration, 'frame rate').toBeGreaterThan(15);

  // three frames for a visual check: start, in the slow motion at the fall, the final frame with the score
  const stills = [0.3, res.durationSec! * 0.55, duration - 0.4];
  stills.forEach((t, k) => {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', t.toFixed(2), '-i', file, '-frames:v', '1', join(outDir, `frame-${k}.png`)]);
  });
});
