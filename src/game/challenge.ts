/**
 * Challenge links: a round (version, level, seed, interventions with ticks) packed into a short URL-safe string
 * for the hash fragment, `#c=...`. No server, no DOM. The level (src/game/levels.ts, 0 = free play) carries the
 * scenario, the item set, the action limit and the time, so a link works per level ("beat 31.2 N·s on level 7").
 * The decoder enforces the level's rules: its fixed seed, at most `maxActions` inputs, only its items, ticks inside its time.
 *
 * GRID. Every real number on the wire is an integer count of thousandths (zigzag varint), and the decoder
 * returns `k / 1000`. The builders in `items.ts` already round every value they produce to 3 decimals with
 * `Math.round(v * 1000) / 1000` (pushes: `Math.trunc`), which is the same double as `k / 1000`. So interventions
 * recorded by the LIVE game lie on the grid exactly, and encode -> decode -> replay reproduces the live round
 * bit for bit. The live game does not need to record quantized values. The one assumption is that the numbers
 * the builders copy from `config` (wind peak, vacuum speed, thrown-item speeds) have at most 3 decimals;
 * `tests/challenge.test.ts` checks that, so a config change to an off-grid number fails a test instead of
 * silently breaking challenge replays. `quantizeChallenge` shows what a challenge becomes on the wire.
 *
 * Wire format (all integers LEB128 varints, `sv` = zigzag signed, "mm" = thousandths):
 *   format byte (2) | version: length byte + ASCII | level byte | seed uv | count byte
 *   per input: kind byte (index in ITEM_ORDER) | tick delta uv | fields (below)
 *   push   body byte (6 per robot) | force x,y,z sv(mm) | ticks uv
 *   wind   dir x,y sv(mm) | peak sv(mm) | ticks uv
 *   banana/ice/crate/bar/jack  x,y sv(mm) | quat w,z sv(mm)  (a rotation about the vertical, so x = y = 0)
 *   vacuum x,y sv(mm) | heading x,y sv(mm) | speed sv(mm) | ticks uv
 *   bowl   x,y sv(mm) | heading x,y sv(mm) | speed sv(mm)
 *   swing  x,y sv(mm) | heading x,y sv(mm)
 *   ball/cake/fish/pan  pos x,y,z sv(mm) | vel x,y,z sv(mm) | spin x,y,z sv(mm)
 *   then a 16-bit FNV-1a checksum, all as base64url (no padding).
 *
 * The decoder is a trust boundary: it never throws, validates everything, and only accepts the canonical
 * encoding (it re-serializes what it read and demands the same bytes back).
 */
import { config } from '../config';
import type { Physics, SimInput } from '../sim/sim';
import { ROBOT_PREFIX } from '../sim/world';
import { ITEM_ORDER, type ItemId } from './items';
import { levelById, type Level } from './levels';
import type { Intervention } from './round';

export interface Challenge {
  /** Game version the challenge was made on. */
  v: string;
  /** Level id, 0 = free play. Always set it (`record.level`): a link without it replays as free play. */
  level: number;
  seed: number;
  inputs: Intervention[];
}

export type ChallengeResult = { ok: true; value: Challenge } | { ok: false; reason: string };

/** Bodies a push may target: six per robot (the same six the aim code offers), the first robot first. */
export const PUSH_BODIES: readonly string[] = ROBOT_PREFIX.flatMap((p) =>
  ['torso_link', 'pelvis', 'left_knee_link', 'right_knee_link', 'left_ankle_roll_link', 'right_ankle_roll_link'].map((b) => p + b),
);
/** What version 0.2.0 knew: the first nine items and one robot. */
const LEGACY_ITEMS = 9;
const LEGACY_BODIES = 6;
const LEGACY_LEVELS = 12;

/** The physics a challenge of this version is played on, or null if this game cannot play it. */
export const physicsOf = (version: string): Physics | null => (version === config.version ? 2 : version === config.legacyVersion ? 1 : null);

const FORMAT = 2;
const GRID = 1000;
/** A valid challenge is under 200 bytes (about 270 characters); anything longer is refused unread. */
export const MAX_ENCODED_CHARS = 512;
const MAX_FRAGMENT_CHARS = 1024;
const MAX_VERSION_CHARS = 16;
const VERSION_RE = /^[0-9A-Za-z.+-]+$/;
const MAX_VARINT_BYTES = 8;

// Sane physical ranges, metres, m/s, rad/s.
const X_RANGE = [-10, 40] as const;
const Y_RANGE = [-20, 20] as const;
const Z_RANGE = [0, 5] as const;
const MAX_VZ = 20;
const MAX_SPIN = 50;
/** Slack above config caps: the unit-vector rounding of the builders can exceed a cap by 0.07%. */
const CAP_SLACK = 1.002;
const UNIT_TOL = 0.005;

/** Last control step an input may carry in the given level (its time limit). */
const maxTickOf = (level: Level): number => Math.round(level.seconds * config.sim.policyHz) - 1;
/** Interventions a level allows (free play: the config's three). */
const maxInputsOf = (level: Level): number => (level.id === 0 ? config.round.interventions : level.maxActions);
const allows = (level: Level, item: ItemId): boolean => level.id === 0 || level.items.includes(item);

/** Vector length with plain sqrt: Math.hypot may differ between browsers in the last bit, sqrt is exact IEEE. */
const len = (...v: number[]): number => Math.sqrt(v.reduce((a, x) => a + x * x, 0));

class Bad extends Error {}
const bad = (m: string): never => {
  throw new Bad(m);
};

// ---------------------------------------------------------------- bytes

class Writer {
  readonly bytes: number[] = [];
  byte(b: number): void {
    this.bytes.push(b & 0xff);
  }
  uv(n: number): void {
    if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`not an unsigned integer: ${n}`);
    while (n >= 128) {
      this.bytes.push((n % 128) | 128);
      n = Math.floor(n / 128);
    }
    this.bytes.push(n);
  }
  sv(n: number): void {
    if (!Number.isSafeInteger(n)) throw new RangeError(`not an integer: ${n}`);
    this.uv(n >= 0 ? 2 * n : -2 * n - 1);
  }
  /** A real number as thousandths. */
  mm(v: number): void {
    if (!Number.isFinite(v)) throw new RangeError(`not finite: ${v}`);
    this.sv(Math.round(v * GRID));
  }
}

class Reader {
  private i = 0;
  constructor(private readonly b: Uint8Array) {}
  get done(): boolean {
    return this.i >= this.b.length;
  }
  byte(): number {
    if (this.i >= this.b.length) return bad('truncated');
    return this.b[this.i++]!;
  }
  uv(): number {
    let n = 0;
    let mul = 1;
    for (let k = 0; k < MAX_VARINT_BYTES; k++) {
      const b = this.byte();
      n += (b & 127) * mul;
      if (!Number.isSafeInteger(n)) return bad('number too large');
      if (b < 128) return n;
      mul *= 128;
    }
    return bad('number too long');
  }
  sv(): number {
    const u = this.uv();
    return u % 2 === 0 ? u / 2 : -(u + 1) / 2;
  }
  mm(): number {
    return this.sv() / GRID;
  }
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64_INDEX: Record<string, number> = Object.fromEntries([...B64].map((c, i) => [c, i]));

function toBase64Url(bytes: ArrayLike<number>): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]!;
    if (i + 1 < bytes.length) out += B64[(n >> 6) & 63]!;
    if (i + 2 < bytes.length) out += B64[n & 63]!;
  }
  return out;
}

function fromBase64Url(s: string): Uint8Array | null {
  if (s.length % 4 === 1) return null;
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const ch of s) {
    const v = B64_INDEX[ch];
    if (v === undefined) return null;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
      acc &= (1 << bits) - 1;
    }
  }
  if (acc !== 0) return null; // non-zero padding bits: not canonical
  return Uint8Array.from(out);
}

function checksum(bytes: ArrayLike<number>): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i]!;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return (h ^ (h >>> 16)) & 0xffff;
}

// ---------------------------------------------------------------- body (de)serialization

const kindCode = (i: SimInput): number => {
  const name: ItemId = i.kind === 'place' || i.kind === 'throw' ? i.item : i.kind;
  const code = ITEM_ORDER.indexOf(name);
  if (code < 0) throw new RangeError(`unknown item ${String(name)}`);
  return code;
};

/** The bytes of a challenge, without checksum. Throws RangeError for data that cannot be represented. */
export function serializeChallenge(c: Challenge): Uint8Array {
  const w = new Writer();
  w.byte(FORMAT);
  if (c.v.length > MAX_VERSION_CHARS) throw new RangeError('version too long');
  w.byte(c.v.length);
  for (const ch of c.v) w.byte(ch.charCodeAt(0));
  const level = levelById(c.level ?? 0);
  if (!level) throw new RangeError(`unknown level ${String(c.level)}`);
  w.byte(level.id);
  w.uv(c.seed);
  if (c.inputs.length > 255) throw new RangeError('too many inputs');
  w.byte(c.inputs.length);
  let prev = 0;
  for (const i of c.inputs) {
    w.byte(kindCode(i));
    w.uv(i.tick - prev);
    prev = i.tick;
    switch (i.kind) {
      case 'push': {
        const b = PUSH_BODIES.indexOf(i.body);
        if (b < 0) throw new RangeError(`unknown body ${i.body}`);
        w.byte(b);
        for (const f of i.force) w.mm(f);
        w.uv(i.ticks);
        break;
      }
      case 'wind':
        w.mm(i.dir[0]); w.mm(i.dir[1]); w.mm(i.peak); w.uv(i.ticks);
        break;
      case 'place':
        if (i.quat[1] !== 0 || i.quat[2] !== 0) throw new RangeError('placed items rotate about the vertical only');
        w.mm(i.x); w.mm(i.y); w.mm(i.quat[0]); w.mm(i.quat[3]);
        break;
      case 'vacuum':
        w.mm(i.x); w.mm(i.y); w.mm(i.heading[0]); w.mm(i.heading[1]); w.mm(i.speed); w.uv(i.ticks);
        break;
      case 'bowl':
      case 'swing':
        w.mm(i.x); w.mm(i.y); w.mm(i.heading[0]); w.mm(i.heading[1]);
        if (i.kind === 'bowl') w.mm(i.speed);
        break;
      case 'throw':
        for (const v of [...i.pos, ...i.vel, ...i.spin]) w.mm(v);
        break;
    }
  }
  return Uint8Array.from(w.bytes);
}

const inRange = (v: number, lo: number, hi: number, what: string): number => (v >= lo && v <= hi ? v : bad(`${what} out of range`));
const count = (v: number, max: number, what: string): number => (Number.isInteger(v) && v >= 1 && v <= max ? v : bad(`${what} out of range`));
const unit = (x: number, y: number, what: string): [number, number] => {
  const n = len(x, y);
  if (n !== 0 && Math.abs(n - 1) > UNIT_TOL) bad(`${what} is not a unit vector`);
  return [x, y];
};

/**
 * Parse and validate the checksum-free bytes. Never throws. Every value is checked; the result is
 * accepted only if re-serializing it gives exactly the same bytes (canonical form, no trailing data).
 */
export function parseChallengeBytes(bytes: Uint8Array): ChallengeResult {
  try {
    const r = new Reader(bytes);
    if (r.byte() !== FORMAT) return { ok: false, reason: 'Unknown challenge format.' };
    const vlen = r.byte();
    if (vlen < 1 || vlen > MAX_VERSION_CHARS) bad('bad version field');
    let v = '';
    for (let k = 0; k < vlen; k++) v += String.fromCharCode(r.byte());
    if (!VERSION_RE.test(v)) bad('bad version field');
    const physics = physicsOf(v);
    if (physics === null) {
      return { ok: false, reason: `This challenge was made on version ${v}; this game is version ${config.version}.` };
    }
    const level = levelById(r.byte());
    if (!level || (physics === 1 && level.id > LEGACY_LEVELS)) return { ok: false, reason: 'Invalid challenge: unknown level.' };
    const seed = r.uv();
    if (seed > 0xffffffff) bad('seed out of range');
    if (level.id !== 0 && seed !== level.seed) bad('seed does not belong to the level');
    const n = r.byte();
    if (n > maxInputsOf(level)) bad('too many interventions');
    const inputs: Intervention[] = [];
    let tick = 0;
    for (let k = 0; k < n; k++) {
      const code = r.byte();
      const item = ITEM_ORDER[code];
      if (item === undefined || (physics === 1 && code >= LEGACY_ITEMS)) bad('unknown item');
      if (!allows(level, item!)) bad('item not allowed in this level');
      tick += r.uv();
      if (tick > maxTickOf(level)) bad('tick outside the round');
      inputs.push({ ...readInput(r, item!, physics === 1 ? LEGACY_BODIES : LEGACY_BODIES * (level.robots ?? 1)), tick } as Intervention);
    }
    if (!r.done) bad('trailing data');
    const value: Challenge = { v, level: level.id, seed, inputs };
    const again = serializeChallenge(value);
    if (again.length !== bytes.length || again.some((b, k) => b !== bytes[k])) bad('not in canonical form');
    return { ok: true, value };
  } catch (e) {
    return { ok: false, reason: e instanceof Bad ? `Invalid challenge: ${e.message}.` : 'Invalid challenge.' };
  }
}

function readInput(r: Reader, item: ItemId, bodies: number): SimInput {
  const c = config;
  switch (item) {
    case 'push': {
      const code = r.byte();
      const body = PUSH_BODIES[code];
      if (body === undefined || code >= bodies) bad('unknown body');
      const cap = c.push.maxForce * CAP_SLACK;
      const force: [number, number, number] = [r.mm(), r.mm(), r.mm()];
      if (!(len(...force) <= cap)) bad('push force above the maximum');
      return { kind: 'push', body: body!, force, ticks: count(r.uv(), c.push.ticks, 'push duration') };
    }
    case 'wind': {
      const dir = unit(r.mm(), r.mm(), 'wind direction');
      const peak = inRange(r.mm(), 0, c.items.wind.peakForce * CAP_SLACK, 'wind force');
      return { kind: 'wind', dir, peak, ticks: count(r.uv(), c.items.wind.ticks, 'wind duration') };
    }
    case 'bowl':
    case 'swing': {
      const x = inRange(r.mm(), ...X_RANGE, 'x');
      const y = inRange(r.mm(), ...Y_RANGE, 'y');
      const heading = unit(r.mm(), r.mm(), 'heading');
      if (item === 'swing') return { kind: 'swing', x, y, heading };
      return { kind: 'bowl', x, y, heading, speed: inRange(r.mm(), 0, c.items.bowl.speed * CAP_SLACK, 'ball speed') };
    }
    case 'crate':
    case 'bar':
    case 'jack':
    case 'banana':
    case 'ice': {
      const x = inRange(r.mm(), ...X_RANGE, 'x');
      const y = inRange(r.mm(), ...Y_RANGE, 'y');
      const w = inRange(r.mm(), -1, 1, 'rotation');
      const z = inRange(r.mm(), -1, 1, 'rotation');
      if (Math.abs(len(w, z) - 1) > UNIT_TOL) bad('rotation is not a unit quaternion');
      return { kind: 'place', item, x, y, quat: [w, 0, 0, z] };
    }
    case 'vacuum': {
      const x = inRange(r.mm(), ...X_RANGE, 'x');
      const y = inRange(r.mm(), ...Y_RANGE, 'y');
      const heading = unit(r.mm(), r.mm(), 'vacuum heading');
      const speed = inRange(r.mm(), 0, c.items.vacuum.speed * CAP_SLACK, 'vacuum speed');
      return { kind: 'vacuum', x, y, heading, speed, ticks: count(r.uv(), c.items.vacuum.ticks, 'vacuum duration') };
    }
    case 'ball':
    case 'cake':
    case 'fish':
    case 'pan': {
      const pos: [number, number, number] = [inRange(r.mm(), ...X_RANGE, 'x'), inRange(r.mm(), ...Y_RANGE, 'y'), inRange(r.mm(), ...Z_RANGE, 'z')];
      const vel: [number, number, number] = [r.mm(), r.mm(), inRange(r.mm(), -MAX_VZ, MAX_VZ, 'vertical speed')];
      if (!(len(vel[0], vel[1]) <= c.items[item].speed * CAP_SLACK)) bad('throw speed above the maximum');
      const spin: [number, number, number] = [inRange(r.mm(), -MAX_SPIN, MAX_SPIN, 'spin'), inRange(r.mm(), -MAX_SPIN, MAX_SPIN, 'spin'), inRange(r.mm(), -MAX_SPIN, MAX_SPIN, 'spin')];
      return { kind: 'throw', item, pos, vel, spin };
    }
  }
}

// ---------------------------------------------------------------- strings

/** Challenge -> URL-safe string. Throws RangeError if it cannot be represented or would not decode (a bug, not user input). */
export function encodeChallenge(c: Challenge): string {
  const body = serializeChallenge(c);
  const sum = checksum(body);
  const all = new Uint8Array(body.length + 2);
  all.set(body);
  all[body.length] = sum >> 8;
  all[body.length + 1] = sum & 0xff;
  const s = toBase64Url(all);
  const back = decodeChallenge(s);
  if (!back.ok) throw new RangeError(`challenge cannot be encoded: ${back.reason}`);
  return s;
}

/** URL-safe string -> Challenge. Never throws; anything unexpected gives `{ ok: false, reason }`. */
export function decodeChallenge(s: unknown): ChallengeResult {
  try {
    if (typeof s !== 'string') return { ok: false, reason: 'Invalid challenge: not a string.' };
    if (s.length === 0) return { ok: false, reason: 'Invalid challenge: empty.' };
    if (s.length > MAX_ENCODED_CHARS) return { ok: false, reason: 'Invalid challenge: too long.' };
    const all = fromBase64Url(s);
    if (!all) return { ok: false, reason: 'Invalid challenge: not valid base64url.' };
    if (all.length < 3) return { ok: false, reason: 'Invalid challenge: too short.' };
    const body = all.subarray(0, all.length - 2);
    if (checksum(body) !== ((all[all.length - 2]! << 8) | all[all.length - 1]!)) {
      return { ok: false, reason: 'Invalid challenge: damaged link (checksum).' };
    }
    return parseChallengeBytes(body);
  } catch {
    return { ok: false, reason: 'Invalid challenge.' };
  }
}

/** `#c=...` for `location.hash`. */
export function challengeToHash(c: Challenge): string {
  return `#c=${encodeChallenge(c)}`;
}

/** Read a challenge from `location.hash` (with or without the `#`). Returns null if the hash carries none, a result otherwise. */
export function challengeFromHash(hash: unknown): ChallengeResult | null {
  try {
    if (typeof hash !== 'string') return null;
    if (hash.length > MAX_FRAGMENT_CHARS) return /(^|[#&])c=/.test(hash.slice(0, 64)) ? { ok: false, reason: 'Invalid challenge: too long.' } : null;
    const part = hash.replace(/^#/, '').split('&').find((p) => p.startsWith('c='));
    return part === undefined ? null : decodeChallenge(part.slice(2));
  } catch {
    return { ok: false, reason: 'Invalid challenge.' };
  }
}

/** What a challenge becomes on the wire (every number on the 3-decimal grid). Equal to the input when it is already on the grid. */
export function quantizeChallenge(c: Challenge): Challenge {
  const r = parseChallengeBytes(serializeChallenge(c));
  if (!r.ok) throw new RangeError(r.reason);
  return r.value;
}
