/**
 * One round of the game: the rules on top of `Sim`. No DOM, no rendering.
 * The live game, the replay, the balance simulations and the tests all drive this class.
 */
import { config } from '../config';
import type { Sim, SimInput } from '../sim/sim';

export type Status = 'running' | 'fell' | 'survived';

/** An intervention, stamped with the control step it is applied at. Carries every number the sim needs, so a replay needs no camera. */
export type Intervention = SimInput & { tick: number };
type Distribute<T> = T extends unknown ? Omit<T, 'tick'> : never;
export type NewIntervention = Distribute<Intervention>;

/** What an intervention adds to the score, in N·s: a push costs its real impulse, an item a fixed price from the config. */
export function costOf(i: SimInput): number {
  if (i.kind === 'push') return (Math.sqrt(i.force[0] * i.force[0] + i.force[1] * i.force[1] + i.force[2] * i.force[2]) * i.ticks) / config.sim.policyHz;
  if (i.kind === 'wind') return config.items.wind.cost;
  if (i.kind === 'place') return config.items[i.item].cost;
  if (i.kind === 'vacuum') return config.items.vacuum.cost;
  return config.items[i.item].cost;
}

/** The control step at which an intervention has finished acting on the sim (for the settle timer). */
function endTick(i: Intervention): number {
  if (i.kind === 'push') return i.tick + i.ticks;
  if (i.kind === 'wind') return i.tick + i.ticks;
  if (i.kind === 'vacuum') return i.tick + Math.min(i.ticks, 150);
  return i.tick + 50; // thrown items and placed items need about a second to arrive
}

const DT = 1 / config.sim.policyHz;
const sec = (s: number) => Math.round(s * config.sim.policyHz);

export class Round {
  private status_: Status = 'running';
  private pending: Intervention[] = [];
  private applied: Intervention[] = [];
  private impulse_ = 0;
  private fallTick_: number | null = null;
  private seed_ = 0;

  constructor(readonly sim: Sim) {}

  /** Start (or restart) a round. Fast: a MuJoCo reset, no reload. */
  start(seed: number): void {
    this.sim.reset(seed);
    this.status_ = 'running';
    this.pending = [];
    this.applied = [];
    this.impulse_ = 0;
    this.fallTick_ = null;
    this.seed_ = seed;
  }

  get seed(): number {
    return this.seed_;
  }
  get tick(): number {
    return this.sim.tick;
  }
  get seconds(): number {
    return this.sim.tick * DT;
  }
  get status(): Status {
    return this.status_;
  }
  /** Score so far, in N·s: the real impulse of pushes plus the fixed price of items. */
  get impulse(): number {
    return this.impulse_;
  }
  get used(): number {
    return this.applied.length + this.pending.length;
  }
  get remaining(): number {
    return config.round.interventions - this.used;
  }
  /** Interventions in the order they were applied: the replay and the challenge link carry these. */
  get inputs(): readonly Intervention[] {
    return [...this.applied, ...this.pending];
  }
  get fallTick(): number | null {
    return this.fallTick_;
  }
  /** True while the player may still act. */
  get canAct(): boolean {
    return this.status_ === 'running' && this.remaining > 0 && this.tick < sec(config.round.seconds);
  }
  /** True once the simulation no longer needs to advance (result is final and the fall has played out). */
  get finished(): boolean {
    if (this.status_ === 'running') return false;
    if (this.status_ === 'survived') return true;
    return this.tick >= this.fallTick_! + sec(config.round.afterFallSeconds);
  }

  /** Queue an intervention for the next control step. Returns false if it is not allowed now. */
  schedule(i: NewIntervention): boolean {
    if (!this.canAct) return false;
    this.pending.push({ ...i, tick: this.tick } as Intervention);
    return true;
  }

  /** Replay support: queue an intervention at an explicit tick, without the rules check. */
  scheduleAt(i: Intervention): void {
    this.pending.push(i);
    this.pending.sort((a, b) => a.tick - b.tick);
  }

  private apply(i: Intervention): void {
    const { tick: _tick, ...input } = i;
    this.sim.applyInput(input as SimInput);
    this.impulse_ += costOf(i);
    this.applied.push(i);
  }

  /** The tick at which a still-running round is decided in the robot's favour, or null if not yet known. */
  private survivalTick(): number | null {
    const c = config.round;
    const last = this.applied.length ? Math.max(...this.applied.map(endTick)) : 0;
    const allUsed = this.applied.length >= c.interventions && this.pending.length === 0;
    if (allUsed) return last + sec(c.settleSeconds);
    if (this.tick >= sec(c.seconds)) return Math.max(sec(c.seconds), last) + sec(c.settleSeconds);
    return null;
  }

  async step(): Promise<void> {
    if (this.finished) return;
    while (this.pending.length && this.pending[0]!.tick <= this.tick) this.apply(this.pending.shift()!);
    await this.sim.step();
    if (this.status_ !== 'running') return;
    const s = this.sim.getState();
    if (s.fallen) {
      this.status_ = 'fell';
      this.fallTick_ = this.tick;
      return;
    }
    const decided = this.survivalTick();
    if (decided !== null && this.tick >= decided) {
      const wobbling = s.uprightness < config.round.settleUpright;
      if (!wobbling || this.tick >= decided + sec(config.round.settleExtraSeconds)) this.status_ = 'survived';
    }
  }

  /** Advance until finished (or `maxTicks`), for headless runs. */
  async run(maxTicks = 100000): Promise<void> {
    for (let i = 0; i < maxTicks && !this.finished; i++) await this.step();
  }
}
