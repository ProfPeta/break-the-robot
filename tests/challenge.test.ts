import { describe, expect, it } from 'vitest';
import { config } from '../src/config';
import {
  MAX_ENCODED_CHARS, PUSH_BODIES, challengeFromHash, challengeToHash, decodeChallenge, encodeChallenge, parseChallengeBytes,
  quantizeChallenge, serializeChallenge, type Challenge,
} from '../src/game/challenge';
import { levelById, LEVELS } from '../src/game/levels';
import { ITEM_ORDER, bowlOf, placeOf, pushOf, swingOf, throwOf, vacuumOf, windOf, type ThrownId } from '../src/game/items';
import type { Intervention } from '../src/game/round';
import { Rng } from '../src/sim/rng';
import { ITEMS, randomUse } from '../scripts/balance-lib';

// ---- a tiny independent writer for hand-crafted (hostile) payloads
const uv = (n: number): number[] => {
  const o: number[] = [];
  while (n >= 128) { o.push((n % 128) | 128); n = Math.floor(n / 128); }
  return [...o, n];
};
const sv = (n: number) => uv(n >= 0 ? 2 * n : -2 * n - 1);
const mm = (v: number) => sv(Math.round(v * 1000));
const ascii = (s: string) => [s.length, ...[...s].map((c) => c.charCodeAt(0))];
const head = (o: { version?: string; level?: number; seed?: number; count?: number } = {}) => [2, ...ascii(o.version ?? config.version), o.level ?? 0, ...uv(o.seed ?? 5), o.count ?? 1];
const body = (...parts: number[][]) => Uint8Array.from(parts.flat());
const KIND = Object.fromEntries(ITEM_ORDER.map((k, i) => [k, i])) as Record<string, number>;
const okPush = (tickDelta = 10, f: [number, number, number] = [100, 0, 0], ticks = 6) => [KIND.push!, ...uv(tickDelta), 0, ...mm(f[0]), ...mm(f[1]), ...mm(f[2]), ...uv(ticks)];

const sample = (): Challenge => ({
  v: config.version,
  level: 0,
  seed: 123456789,
  inputs: [
    { ...pushOf('robot/pelvis', [0.3, -0.9], 0.62), tick: 100 },
    { ...windOf([-1, 0.2]), tick: 100 },
    { ...throwOf('fish', [3.2, 0.05, 0.7], [0.6, 0.8]), tick: 300 },
  ] as Intervention[],
});

describe('builders and the 3-decimal grid', () => {
  it('every number the items.ts builders and config produce is already on the grid (live inputs round-trip exactly)', () => {
    const rng = new Rng(99);
    let n = 0;
    for (let k = 0; k < 4000; k++) {
      const item = ITEMS[k % ITEMS.length]!;
      const robot = { x: rng.range(-1, 14), y: rng.range(-1, 1), z: 0.75, vx: 0.6 };
      const iv = { ...randomUse(item, robot, rng), tick: Math.floor(rng.range(0, 999)) } as Intervention;
      const c: Challenge = { v: config.version, level: 0, seed: k, inputs: [iv] };
      expect(quantizeChallenge(c)).toEqual(c);
      n++;
    }
    // tiny values and signs around zero, the places where rounding to -0 or 0 could differ
    for (const e of [0, 1e-4, -1e-4, 4e-4, -4e-4, 5e-4, -5e-4, 0.0005001, 0.0004999]) {
      for (const iv of [pushOf('robot/torso_link', [1, e], 0.3), placeOf('banana', e, -e, e), vacuumOf(e, -e, [e, 1]), windOf([e, -1])]) {
        const c: Challenge = { v: config.version, level: 0, seed: 1, inputs: [{ ...iv, tick: 7 } as Intervention] };
        // -0 and +0 are the same number for the sim's arithmetic; compare with Object.is-insensitive equality
        expect(JSON.stringify(quantizeChallenge(c))).toEqual(JSON.stringify(c));
      }
    }
    expect(n).toBe(4000);
  });
});

describe('challenge encoding', () => {
  it('round-trips and is short', () => {
    const c = sample();
    const s = encodeChallenge(c);
    expect(s).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(s.length).toBeLessThan(150);
    expect(decodeChallenge(s)).toEqual({ ok: true, value: c });
    expect(challengeToHash(c)).toBe(`#c=${s}`);
    expect(challengeFromHash(`#c=${s}`)).toEqual({ ok: true, value: c });
    expect(challengeFromHash(`c=${s}&x=1`)).toEqual({ ok: true, value: c });
    expect(challengeFromHash('')).toBeNull();
    expect(challengeFromHash('#something=else')).toBeNull();
    console.log(`sample challenge: ${s.length} chars`);
  });

  it('a challenge with no inputs works; seed range edges', () => {
    for (const seed of [0, 1, 4294967295]) {
      const c: Challenge = { v: config.version, level: 0, seed, inputs: [] };
      expect(decodeChallenge(encodeChallenge(c))).toEqual({ ok: true, value: c });
    }
  });

  it('the longest legal challenge fits the length cap with room to spare', () => {
    const t = (item: 'ball' | 'pan', tick: number) => ({
      kind: 'throw', item, pos: [-9.999, -19.999, 4.999], vel: [-config.items[item].speed * 0.7, config.items[item].speed * 0.7, -19.999], spin: [-49.999, -49.999, -49.999], tick,
    }) as Intervention;
    const c: Challenge = { v: config.version, level: 0, seed: 4294967295, inputs: [t('ball', 997), t('pan', 998), t('ball', 999)] };
    const s = encodeChallenge(c);
    console.log(`longest legal challenge: ${s.length} chars (cap ${MAX_ENCODED_CHARS})`);
    expect(s.length).toBeLessThan(MAX_ENCODED_CHARS / 2);
    expect(decodeChallenge(s)).toEqual({ ok: true, value: quantizeChallenge(c) }); // the 0.7 x speed above is off-grid, so compare with its grid form
  });

  it('encode refuses what cannot be represented', () => {
    const c = sample();
    expect(() => encodeChallenge({ ...c, v: '9.9.9' })).toThrow();
    expect(() => encodeChallenge({ ...c, seed: -1 })).toThrow();
    expect(() => encodeChallenge({ ...c, seed: 2 ** 32 })).toThrow();
    expect(() => encodeChallenge({ ...c, inputs: [{ ...c.inputs[0]!, body: 'robot/head' } as Intervention] })).toThrow();
    expect(() => encodeChallenge({ ...c, inputs: [{ ...c.inputs[0]!, force: [NaN, 0, 0] } as Intervention] })).toThrow();
    expect(() => encodeChallenge({ ...c, inputs: [{ ...c.inputs[0]!, force: [Infinity, 0, 0] } as Intervention] })).toThrow();
    expect(() => encodeChallenge({ ...c, inputs: [{ ...c.inputs[0]!, force: [900, 0, 0] } as Intervention] })).toThrow();
    expect(() => encodeChallenge({ ...c, inputs: [{ ...c.inputs[0]!, tick: 1000 } as Intervention] })).toThrow();
    expect(() => encodeChallenge({ ...c, inputs: [{ ...c.inputs[1]!, tick: 500 }, { ...c.inputs[0]!, tick: 400 }] })).toThrow();
    expect(() => encodeChallenge({ ...c, inputs: [...c.inputs, ...c.inputs] })).toThrow();
  });
});

describe('decoder as a trust boundary: hostile input is rejected without throwing', () => {
  const fail = (r: ReturnType<typeof decodeChallenge>, re?: RegExp) => {
    expect(r.ok).toBe(false);
    if (!r.ok && re) expect(r.reason).toMatch(re);
  };
  const raw = (b: Uint8Array) => parseChallengeBytes(b);

  it('wrong types, empty, oversized, bad alphabet', () => {
    for (const v of [undefined, null, 5, {}, [], true, NaN, Symbol('x')] as unknown[]) fail(decodeChallenge(v));
    fail(decodeChallenge(''));
    fail(decodeChallenge('A'.repeat(MAX_ENCODED_CHARS + 1)), /too long/);
    fail(decodeChallenge('A'.repeat(1_000_000)), /too long/);
    for (const s of ['abc=', 'ab cd', 'ab+/', '%00%00', '../../etc', '<script>', 'ünicode', 'A\0B', '\n']) fail(decodeChallenge(s));
    expect(challengeFromHash(`#c=${'A'.repeat(100_000)}`)?.ok).toBe(false);
    expect(challengeFromHash(null)).toBeNull();
    expect(challengeFromHash(42)).toBeNull();
  });

  it('truncation at every length and extra trailing data', () => {
    const s = encodeChallenge(sample());
    for (let n = 0; n < s.length; n++) fail(decodeChallenge(s.slice(0, n)));
    fail(decodeChallenge(s + 'A'));
    fail(decodeChallenge(s + 'AAAA'));
    const bytes = serializeChallenge(sample());
    for (let n = 0; n < bytes.length; n++) fail(raw(bytes.subarray(0, n)));
    fail(raw(Uint8Array.from([...bytes, 0])));
  });

  it('every single-character change of a valid link is rejected', () => {
    const s = encodeChallenge(sample());
    let tried = 0;
    for (let i = 0; i < s.length; i++) {
      for (const ch of 'AaZz09-_') {
        if (s[i] === ch) continue;
        fail(decodeChallenge(s.slice(0, i) + ch + s.slice(i + 1)));
        tried++;
      }
    }
    console.log(`single-character mutations rejected: ${tried}`);
  });

  it('wrong format and unknown version give clear errors', () => {
    fail(raw(Uint8Array.from([1, ...ascii(config.version), 5, 0])), /format/);
    fail(raw(Uint8Array.from([3, ...ascii(config.version), 0, 5, 0])), /format/);
    fail(raw(body(head({ version: '9.9.9', count: 0 }))), /version 9\.9\.9/);
    fail(raw(body(head({ version: '0.0.1', count: 0 }))), /version/);
    fail(raw(body([2, 0, 0, 5, 0])), /version/);
    fail(raw(body([2, 40, ...new Array(40).fill(65), 0, 5, 0])), /version/);
    fail(raw(body([2, ...ascii('<b>'), 0, 5, 0])), /version/);
  });

  it('seed out of range and too many inputs', () => {
    fail(raw(body(head({ seed: 2 ** 32, count: 0 }))), /seed/);
    fail(raw(body(head({ seed: 2 ** 40, count: 0 }))), /seed|large/);
    const many = [KIND.wind!, 0, ...mm(1), ...mm(0), ...mm(50), ...uv(10)];
    fail(raw(body(head({ count: 4 }), many, many, many, many)), /too many/);
    fail(raw(body(head({ count: 255 }))), /too many/);
  });

  it('bad kinds and bodies', () => {
    fail(raw(body(head(), [ITEM_ORDER.length, 0])), /unknown item/);
    // version 0.2.0 had nine things, one robot and twelve levels
    const old = config.legacyVersion;
    fail(raw(body(head({ version: old }), [9, 0])), /unknown item/);
    fail(raw(body(head({ version: old }), [KIND.push!, 0, 6, ...mm(1), ...mm(0), ...mm(0), 6])), /body/);
    fail(raw(body(head({ version: old, level: 13, seed: 113, count: 0 }))), /unknown level/);
    expect(raw(body(head({ version: old }), okPush(5))).ok).toBe(true);
    fail(raw(body(head(), [255, 0])), /unknown item/);
    fail(raw(body(head(), [KIND.push!, 0, 7, ...mm(1), ...mm(0), ...mm(0), 6])), /body/);
    fail(raw(body(head(), [KIND.push!, 0, 255, ...mm(1), ...mm(0), ...mm(0), 6])), /body/);
  });

  it('ticks: outside the round, decreasing (cannot be written), absurd', () => {
    const max = config.round.seconds * config.sim.policyHz;
    expect(raw(body(head(), okPush(max - 1))).ok).toBe(true);
    fail(raw(body(head(), okPush(max))), /tick/);
    fail(raw(body(head(), okPush(2 ** 40))), /tick|large/);
    // two inputs whose summed ticks leave the round
    fail(raw(body(head({ count: 2 }), okPush(900), okPush(900))), /tick/);
  });

  it('force, durations and speeds above the caps', () => {
    expect(raw(body(head(), okPush(5, [config.push.maxForce, 0, 0]))).ok).toBe(true);
    fail(raw(body(head(), okPush(5, [config.push.maxForce * 1.01, 0, 0]))), /force/);
    fail(raw(body(head(), okPush(5, [600, 600, 0]))), /force/);
    fail(raw(body(head(), okPush(5, [0, 0, 5000]))), /force/);
    fail(raw(body(head(), okPush(5, [1e9, 0, 0]))), /force|large/);
    fail(raw(body(head(), okPush(5, [-1e9, 0, 0]))), /force|large/);
    fail(raw(body(head(), okPush(5, [1, 0, 0], 0))), /duration/);
    fail(raw(body(head(), okPush(5, [1, 0, 0], config.push.ticks + 1))), /duration/);
    fail(raw(body(head(), okPush(5, [1, 0, 0], 2 ** 40))), /duration|large/);
    const wind = (dx: number, dy: number, peak: number, ticks: number) => body(head(), [KIND.wind!, 0, ...mm(dx), ...mm(dy), ...mm(peak), ...uv(ticks)]);
    expect(raw(wind(1, 0, config.items.wind.peakForce, config.items.wind.ticks)).ok).toBe(true);
    fail(raw(wind(1, 0, config.items.wind.peakForce * 2, 10)), /wind force/);
    fail(raw(wind(1, 0, -5, 10)), /wind force/);
    fail(raw(wind(1, 0, 50, config.items.wind.ticks + 1)), /duration/);
    fail(raw(wind(5, 5, 50, 10)), /unit/);
    fail(raw(wind(0.3, 0.3, 50, 10)), /unit/);
    const vac = (x: number, y: number, speed: number, ticks: number) => body(head(), [KIND.vacuum!, 0, ...mm(x), ...mm(y), ...mm(1), ...mm(0), ...mm(speed), ...uv(ticks)]);
    expect(raw(vac(2, 1, config.items.vacuum.speed, config.items.vacuum.ticks)).ok).toBe(true);
    fail(raw(vac(2, 1, config.items.vacuum.speed * 3, 10)), /speed/);
    fail(raw(vac(2, 1, 0.5, config.items.vacuum.ticks + 1)), /duration/);
    fail(raw(vac(1e6, 1, 0.5, 10)), /x|large/);
    fail(raw(vac(2, -1e6, 0.5, 10)), /y|large/);
  });

  it('positions, quaternions, throws', () => {
    const place = (x: number, y: number, w: number, z: number) => body(head(), [KIND.banana!, 0, ...mm(x), ...mm(y), ...mm(w), ...mm(z)]);
    expect(raw(place(2, 0.1, 1, 0)).ok).toBe(true);
    fail(raw(place(500, 0, 1, 0)), /x/);
    fail(raw(place(-500, 0, 1, 0)), /x/);
    fail(raw(place(2, 500, 1, 0)), /y/);
    fail(raw(place(2, 0, 3, 0)), /rotation/);
    fail(raw(place(2, 0, 0, 0)), /unit quaternion/);
    fail(raw(place(2, 0, 0.7, 0.7)), /unit quaternion/); // norm 0.9899, outside the 0.5% tolerance
    expect(raw(place(2, 0, 0.707, 0.707)).ok).toBe(true); // norm 0.99984: rounding of a real yaw
  });

  it('thrown objects: speed, height, spin', () => {
    const sp = config.items.ball.speed;
    const th = (pos: number[], vel: number[], spin: number[]) => body(head(), [KIND.ball!, 0, ...pos.flatMap(mm), ...vel.flatMap(mm), ...spin.flatMap(mm)]);
    expect(raw(th([2, 0, 1], [sp, 0, 1], [0, 4, 0])).ok).toBe(true);
    fail(raw(th([2, 0, 1], [sp * 2, 0, 1], [0, 4, 0])), /throw speed/);
    fail(raw(th([2, 0, 1], [sp, 0, 99], [0, 4, 0])), /vertical/);
    fail(raw(th([2, 0, 99], [sp, 0, 1], [0, 4, 0])), /z/);
    fail(raw(th([2, 0, -1], [sp, 0, 1], [0, 4, 0])), /z/);
    fail(raw(th([2, 0, 1], [sp, 0, 1], [0, 400, 0])), /spin/);
    fail(raw(th([2, 0, 1], [1e9, 0, 1], [0, 4, 0])), /speed|large/);
  });

  it('malformed numbers: overlong, overflowing and unterminated varints', () => {
    fail(raw(body(head({ count: 0 }), [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01])), /./); // trailing garbage
    fail(raw(Uint8Array.from([2, ...ascii(config.version), 0, ...new Array(12).fill(0xff)])), /number|large|long/);
    fail(raw(Uint8Array.from([2, ...ascii(config.version), 0, 0x80])), /truncated/);
    fail(raw(Uint8Array.from([2, ...ascii(config.version), 0, 0x80, 0x00, 0])), /canonical/); // non-minimal varint
    fail(raw(body(head(), [KIND.push!, ...new Array(9).fill(0x80), 0x7f])), /number/);
    // 2^53 and beyond (what NaN or Infinity would turn into on any sane wire)
    fail(raw(body(head(), [KIND.push!, 0, 0, ...uv(2 ** 53 - 1)])), /./);
    fail(raw(body(head(), [KIND.wind!, 0, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x1f])), /./);
  });

  it('a hostile list of structurally valid but non-canonical data is rejected', () => {
    // same ticks written with a redundant continuation byte
    fail(raw(body(head(), [KIND.push!, 0x8a, 0x00, 0, ...mm(100), ...mm(0), ...mm(0), 6])), /canonical/);
  });

  it('1000 random byte strings, 1000 random text strings and 1000 random raw payloads never throw and never validate', () => {
    const rng = new Rng(31337);
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    let okCount = 0;
    let n = 0;
    for (let k = 0; k < 1000; k++) {
      const len = Math.floor(rng.range(0, 300));
      const bytes = Uint8Array.from({ length: len }, () => Math.floor(rng.next() * 256));
      // as base64url text (so the alphabet is right and only the checksum/structure can reject it)
      let s = '';
      for (let i = 0; i < len; i++) s += alphabet[bytes[i]! & 63];
      // as arbitrary unicode text
      let u = '';
      for (let i = 0; i < len; i++) u += String.fromCharCode(Math.floor(rng.next() * 0x10000));
      for (const r of [decodeChallenge(s), decodeChallenge(u), parseChallengeBytes(bytes), challengeFromHash('#c=' + s) ?? { ok: false }]) {
        n++;
        if (r.ok) okCount++;
      }
    }
    expect(n).toBe(4000);
    expect(okCount).toBe(0);
  });

  it('mutated valid payloads (bit flips in the body, checksum bypassed) either fail or still satisfy every rule', () => {
    const rng = new Rng(7);
    const valid = serializeChallenge(sample());
    let ok = 0;
    let failed = 0;
    for (let k = 0; k < 3000; k++) {
      const b = Uint8Array.from(valid);
      for (let m = 0; m < 1 + Math.floor(rng.next() * 3); m++) {
        const at = Math.floor(rng.next() * b.length);
        b[at] = b[at]! ^ (1 << Math.floor(rng.next() * 8));
      }
      const r = parseChallengeBytes(b);
      if (!r.ok) { failed++; continue; }
      ok++;
      // anything accepted must be canonical, in range and re-encodable
      const s = encodeChallenge(r.value);
      expect(decodeChallenge(s)).toEqual(r);
      const lv = levelById(r.value.level)!;
      expect(lv).not.toBeNull();
      expect(r.value.inputs.length).toBeLessThanOrEqual(lv.id === 0 ? config.round.interventions : lv.maxActions);
      let prev = 0;
      for (const i of r.value.inputs) {
        expect(i.tick).toBeGreaterThanOrEqual(prev);
        expect(i.tick).toBeLessThan(lv.seconds * config.sim.policyHz);
        prev = i.tick;
        if (i.kind === 'push') {
          expect(PUSH_BODIES).toContain(i.body);
          expect(Math.hypot(...i.force)).toBeLessThanOrEqual(config.push.maxForce * 1.002);
        }
      }
    }
    console.log(`bit-flip mutations: ${failed} rejected, ${ok} still valid (all re-checked)`);
    expect(failed).toBeGreaterThan(1000);
  });

  it('bit-for-bit fuzz of the wire layer: random mutations of the string never throw', () => {
    const rng = new Rng(11);
    const s = encodeChallenge(sample());
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_=+/ %';
    for (let k = 0; k < 2000; k++) {
      const a = [...s];
      for (let m = 0; m < 1 + Math.floor(rng.next() * 4); m++) a[Math.floor(rng.next() * a.length)] = alphabet[Math.floor(rng.next() * alphabet.length)]!;
      const r = decodeChallenge(a.join(''));
      if (r.ok) expect(encodeChallenge(r.value)).toBe(a.join('')); // accepted strings are canonical
    }
  });
});

describe('levels in challenge links', () => {
  const fail = (r: ReturnType<typeof decodeChallenge>, re?: RegExp) => {
    expect(r.ok).toBe(false);
    if (!r.ok && re) expect(r.reason).toMatch(re);
  };
  const raw = (b: Uint8Array) => parseChallengeBytes(b);
  const level = (id: number) => levelById(id)!;
  const wind = { kind: 'wind', dir: [1, 0], peak: config.items.wind.peakForce, ticks: config.items.wind.ticks } as const;

  it('every level round-trips with its fixed seed, and the link carries the level', () => {
    for (const l of LEVELS) {
      const item = l.items[0]!;
      const iv = item === 'push' ? pushOf('robot/pelvis', [1, 0], 0.5) : item === 'wind' ? windOf([1, 0]) : item === 'banana' || item === 'ice' ? placeOf(item, 2, 0, 0.3)
        : item === 'vacuum' ? vacuumOf(2, 1, [0, -1]) : item === 'bowl' ? bowlOf(2, 1, [0, -1]) : item === 'swing' ? swingOf(2, 0, [1, 0])
        : item === 'crate' || item === 'bar' || item === 'jack' ? placeOf(item, 2, 0, 0.3) : throwOf(item as ThrownId, [2, 0, 0.7], [1, 0]);
      const c: Challenge = { v: config.version, level: l.id, seed: l.seed, inputs: [{ ...iv, tick: 100 } as Intervention] };
      const s = encodeChallenge(c);
      expect(decodeChallenge(s)).toEqual({ ok: true, value: c });
      expect(challengeFromHash(challengeToHash(c))).toEqual({ ok: true, value: c });
    }
  });

  it('the level is part of the link: the same inputs under another level are another link', () => {
    const c: Challenge = { v: config.version, level: 0, seed: level(3).seed, inputs: [{ ...windOf([1, 0]), tick: 50 } as Intervention] };
    expect(encodeChallenge(c)).not.toBe(encodeChallenge({ ...c, level: 3 }));
  });

  it('unknown levels, a seed that is not the level seed, too many actions, a forbidden item and a late tick are refused', () => {
    fail(raw(body(head({ level: 13, count: 0 }))), /level/);
    fail(raw(body(head({ level: 255, count: 0 }))), /level/);
    fail(raw(body(head({ level: 3, seed: level(3).seed + 1, count: 0 }))), /seed/);
    fail(raw(body(head({ level: 3, seed: 5, count: 0 }))), /seed/);
    const w = (d: number) => [KIND.wind!, ...uv(d), ...mm(1), ...mm(0), ...mm(config.items.wind.peakForce), ...uv(config.items.wind.ticks)];
    // level 3: wind only, 3 actions, 20 s
    expect(raw(body(head({ level: 3, seed: level(3).seed, count: 3 }), w(10), w(10), w(10))).ok).toBe(true);
    // level 7: two actions
    fail(raw(body(head({ level: 7, seed: level(7).seed, count: 3 }), w(10), w(10), w(10))), /too many/);
    // level 10: one action
    fail(raw(body(head({ level: 10, seed: level(10).seed, count: 2 }), w(10), w(10))), /too many/);
    // level 2: pushes only
    fail(raw(body(head({ level: 2, seed: level(2).seed, count: 1 }), w(10))), /not allowed/);
    // level 6: no push
    fail(raw(body(head({ level: 6, seed: level(6).seed, count: 1 }), okPush(10))), /not allowed/);
    // level 12: 10 s
    expect(raw(body(head({ level: 12, seed: level(12).seed, count: 1 }), w(499))).ok).toBe(true);
    fail(raw(body(head({ level: 12, seed: level(12).seed, count: 1 }), w(500))), /tick/);
    // the same late tick is fine in a 20 s level
    expect(raw(body(head({ level: 6, seed: level(6).seed, count: 1 }), w(500))).ok).toBe(true);
  });

  it('encode refuses an unknown level (a bug, not user input); a missing level is free play', () => {
    const c: Challenge = { v: config.version, level: 0, seed: 5, inputs: [{ ...wind, tick: 3 } as Intervention] };
    expect(() => encodeChallenge({ ...c, level: 99 })).toThrow();
    expect(() => encodeChallenge({ ...c, level: -1 })).toThrow();
    expect(() => encodeChallenge({ ...c, level: 1.5 })).toThrow();
    expect(() => encodeChallenge({ ...c, level: 7 })).toThrow(); // wrong seed for level 7
    const noLevel = { v: c.v, seed: c.seed, inputs: c.inputs } as unknown as Challenge;
    expect(decodeChallenge(encodeChallenge(noLevel))).toEqual({ ok: true, value: c });
  });

  it('fuzz: random byte strings under every level header never throw and never validate', () => {
    const rng = new Rng(2025);
    let n = 0;
    for (let k = 0; k < 2000; k++) {
      const l = LEVELS[k % LEVELS.length]!;
      const tail = Array.from({ length: Math.floor(rng.range(0, 80)) }, () => Math.floor(rng.next() * 256));
      const r = parseChallengeBytes(Uint8Array.from([...head({ level: l.id, seed: l.seed, count: Math.floor(rng.range(0, 4)) }), ...tail]));
      n++;
      if (r.ok) {
        // whatever slipped through must obey the level
        expect(r.value.level).toBe(l.id);
        expect(r.value.inputs.length).toBeLessThanOrEqual(l.maxActions);
        for (const i of r.value.inputs) expect(l.items).toContain(i.kind === 'place' || i.kind === 'throw' ? i.item : i.kind);
      }
    }
    expect(n).toBe(2000);
  });
});
