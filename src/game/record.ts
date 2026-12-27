/**
 * A finished round as plain data, and its headless replay. No DOM.
 *
 * A round is fully determined by (game version, level, seed, interventions with their control-step ticks):
 * `replay` re-runs it through the real `Round` class on any `Sim`, and the final `Sim.hash()` must equal
 * the recorded one. The live game, the challenge link, the trailer and the tests all use this.
 */
import { config } from '../config';
import type { Sim } from '../sim/sim';
import { levelById, rulesOf } from './levels';
import { Round, type Intervention } from './round';

export type RoundResult = 'fell' | 'survived';

export interface RoundRecord {
  /** Game version (config.version) the round was played on; a replay needs the same physics and numbers. */
  v: string;
  /** Level id (src/game/levels.ts), 0 = free play. A level fixes the scenario, the item set, the action limit and the time. */
  level: number;
  seed: number;
  /** Interventions in the order they were applied, each stamped with the control step it acts at. */
  inputs: Intervention[];
  result: RoundResult;
  /** Control step at which the pelvis passed the fall threshold, or null if the robot survived. */
  fallTick: number | null;
  /** Total impulse in N·s (the score). */
  score: number;
  /** `Sim.hash()` once the round was finished (after the fall had played out, or at the survival decision). */
  finalHash: string;
}

/**
 * Record a finished round. Call it once `round.finished` is true: the final hash is the state the live
 * loop stopped on, and the replay stops at exactly the same step. Throws if the round is still going.
 */
export function recordOf(round: Round, sim: Sim, version: string = sim.physics === 1 ? config.legacyVersion : config.version): RoundRecord {
  if (!round.finished) throw new Error('recordOf: the round is not finished yet');
  return {
    v: version,
    level: round.level,
    seed: round.seed,
    inputs: round.inputs.map((i) => structuredClone(i) as Intervention),
    result: round.status === 'fell' ? 'fell' : 'survived',
    fallTick: round.fallTick,
    score: round.impulse,
    finalHash: sim.hash(),
  };
}

export interface ReplayOptions {
  /** Called after every control step, with the round (read `round.tick`, `round.sim`). For drawing or hash checkpoints. */
  onTick?: (round: Round) => void;
}

export interface ReplayResult {
  round: Round;
  /** `sim.hash()` at the end of the replay. */
  hash: string;
  /** True when the hash, result, fall tick and score all equal the record's. */
  matches: boolean;
}

/**
 * Re-run a record on `sim` (headless, no rendering) through the real Round rules: `start(seed)`, every
 * input queued at exactly its tick with `scheduleAt`, stepping until the round is finished. The record's level
 * (absent = free play) supplies the scenario, the action limit and the time, exactly as when it was played.
 * The sim is left in the final state of the round.
 */
export async function replay(sim: Sim, record: Pick<RoundRecord, 'seed' | 'inputs'> & Partial<RoundRecord>, opts: ReplayOptions = {}): Promise<ReplayResult> {
  const round = new Round(sim);
  const level = levelById(record.level ?? 0);
  if (!level) throw new RangeError(`replay: unknown level ${String(record.level)}`);
  round.start(record.seed, rulesOf(level));
  for (const i of record.inputs) round.scheduleAt({ ...i } as Intervention);
  while (!round.finished) {
    await round.step();
    opts.onTick?.(round);
  }
  const hash = sim.hash();
  const result: RoundResult = round.status === 'fell' ? 'fell' : 'survived';
  const matches =
    record.finalHash === hash && record.result === result && record.fallTick === round.fallTick && record.score === round.impulse;
  return { round, hash, matches };
}
