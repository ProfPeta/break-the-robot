import type { CamKey } from './camera';
import type { FilmDef, ShotDef } from './film';

/** Seconds of a tick. */
const T = 0.02;
const S = (ticks: number) => ticks * T;

const L = (o: Partial<CamKey> = {}): CamKey[] => [{ t: 0, az: 14, el: 6, dist: 3.9, lookZ: 0.72, fov: 34, lead: 0.35, zf: 0.3, ...o }];
const P = (o: Partial<CamKey> = {}): CamKey[] => [{ t: 0, az: 20, el: 8, dist: 3.9, lookZ: 0.8, fov: 44, lead: 0.15, zf: 0.35, ...o }];

/** One 1.25 s montage shot (two beats of the music), timed on the fall: it starts `pre` seconds before the robot is down, the fall plays slowed. */
function item(n: number, at: number, round: string, label: string, fall: number, o: { pre?: number; slow?: number; cl?: Partial<CamKey>; cp?: Partial<CamKey>; sigma?: number } = {}): ShotDef {
  const pre = o.pre ?? 0.8;
  const slow = o.slow ?? 0.6;
  return {
    kind: 'shot', round, at, dur: 1.25, sim0: S(fall) - pre,
    speed: [{ t: 0, v: 1 }, { t: pre - 0.35, v: 1 }, { t: pre - 0.1, v: slow }, { t: 1.25, v: slow }],
    cam: { landscape: L(o.cl), portrait: P(o.cp) },
    sigma: o.sigma ?? 0.25,
    strip: { chip: `TRIAL ${n}`, text: label, from: 0.05, to: 1.25 },
  };
}

/** push-tiny.json: one push of 9.6 N·s (left ankle, 6 ticks) at tick 296; the robot is down at tick 364. */
const TINY_TICK = 296;
const TINY_SCORE = '9.6';

const WALK_L = L({ dist: 5.2, fov: 34, lead: 0.7, lookZ: 0.8 });

export const FILMS: Record<string, FilmDef> = {
  main: {
    id: 'main', total: 24.7,
    music: { piece: 'ode-to-joy', at: 2, until: 17 },
    thumb: 0.9,
    clangs: [{ time: 21, round: 'pan', gain: 1 }],
    segments: [
      // 0-2 s: the funniest fall, already in motion, no text
      { kind: 'shot', round: 'banana-open', at: 0, dur: 2, sim0: S(211) + 0.12, cam: { landscape: L({ dist: 5.6, fov: 40, lookZ: 1.1, zf: 0.9 }), portrait: P({ dist: 5.2, lookZ: 1.2, zf: 0.9 }) }, sigma: 0.3 },
      // 2-4.5 s: calm walking, wide; the music begins on the first frame
      { kind: 'shot', round: 'push-survive', at: 2, dur: 2.5, sim0: 3.4, cam: { landscape: WALK_L, portrait: P({ dist: 4.6, lookZ: 0.8 }) }, sigma: 0.35, strip: { text: 'SUBJECT HAS LEARNED TO WALK', from: 0.15, to: 2.5 } },
      // 4.5-7 s: a hard push, survived
      { kind: 'shot', round: 'push-survive', at: 4.5, dur: 2.5, sim0: S(359) - 0.6, speed: [{ t: 0, v: 1 }, { t: 0.5, v: 1 }, { t: 0.8, v: 0.55 }, { t: 2.5, v: 0.8 }], cam: { landscape: L({ dist: 4.2, az: 24 }), portrait: P({ az: 28 }) }, sigma: 0.3, strip: { chip: 'TRIAL 1', text: 'SUBJECT REMAINS UPRIGHT', from: 0.1, to: 2.5 } },
      // 7-17 s: eight trials, a cut every two beats
      item(2, 7.0, 'wind', 'WIND', 261),
      item(3, 8.25, 'banana', 'BANANA', 329, { cl: { zf: 0.85, dist: 5.0, lookZ: 0.9 }, cp: { zf: 0.85, dist: 5.2, lookZ: 1.2 } }),
      item(4, 9.5, 'ice', 'ICE', 402),
      item(5, 10.75, 'vacuum', 'VACUUM', 257),
      item(6, 12.0, 'ball', 'BALL', 406),
      item(7, 13.25, 'cake', 'CAKE', 251),
      item(8, 14.5, 'fish', 'FISH', 276),
      item(9, 15.75, 'pan', 'PAN', 203),
      // 17-21 s: music has stopped; one small push
      {
        kind: 'shot', round: 'push-tiny', at: 17, dur: 4, sim0: S(TINY_TICK) - 0.3,
        speed: [{ t: 0, v: 1 }, { t: 1.2, v: 1 }, { t: 1.5, v: 0.45 }, { t: 3.75, v: 0.45 }, { t: 4, v: 0.7 }],
        cam: { landscape: L({ dist: 4.6, az: 18, lookZ: 0.25, zf: 0.1 }), portrait: P({ az: 22, lookZ: 0.15, zf: 0.1 }) }, sigma: 0.3,
        readout: { from: 0.3, to: 2.5 },
        score: { trial: 'TRIAL 10', value: TINY_SCORE, line: 'SUBJECT IS NO LONGER UPRIGHT.', from: 2.6 },
      },
      // 21-24.7 s: the closing card, in silence but for one pan clang
      { kind: 'card', at: 21, dur: 3.7, tasteAt: 1.7 },
    ],
  },
  teaser: {
    id: 'teaser', total: 5,
    clangs: [{ time: 2.6, round: 'pan', gain: 1 }],
    segments: [
      item(1, 0, 'fish', 'FISH', 276, { pre: 1.3 }) && { ...item(1, 0, 'fish', 'FISH', 276, { pre: 1.3 }), dur: 2.6, speed: [{ t: 0, v: 1 }, { t: 0.9, v: 1 }, { t: 1.2, v: 0.5 }, { t: 2.6, v: 0.5 }], strip: { chip: 'TRIAL 1', text: 'FISH', from: 0.1, to: 2.6 } },
      { kind: 'card', at: 2.6, dur: 2.4, tasteAt: 0.55 },
    ],
  },
};
