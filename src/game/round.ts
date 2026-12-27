/**
 * One round of the game: the rules on top of `Sim`. No DOM, no rendering.
 * The live game, the replay, the balance simulations and the tests all drive this class.
 */
import { config } from '../config';
import { DEFAULT_SCENARIO, type Scenario, type Sim, type SimInput } from '../sim/sim';
import { ITEM_ORDER, type ItemId } from './items';
import { rulesOf, type Level } from './levels';

export type Status = 'running' | 'fell' | 'survived';

/**
 * The rules of one round. Free play is `FREE_RULES`; a level supplies its own through `rulesOf(level)`
 * (src/game/levels.ts). The rules are part of the round's definition: a replay must use the same ones.
 */
export interface RoundRules {
  /** Level id, 0 = free play (sandbox). */
  level: number;
  /** Walking command and floor friction, applied by the sim's reset. */
  scenario: Scenario;
  /** Items the player may use, or null for all of them. */
  items: readonly ItemId[] | null;
  /** Interventions allowed in the round (1..3). */
  maxActions: number;
  /** Time in which the interventions must be made, in seconds. */
  seconds: number;
  /** Shift only (src/game/shift.ts): force that may be spent in this round, N·s; what items cost there (multipliers); the line a robot must not walk over, metres along x. */
  budget?: number;
  price?: Partial<Record<ItemId, number>>;
  line?: number;
}

export const FREE_RULES: RoundRules = {
  level: 0,
  scenario: DEFAULT_SCENARIO,
  items: null,
  maxActions: config.round.interventions,
  seconds: config.round.seconds,
};

/** The item (the name on the item bar) an input belongs to. */
export function itemOf(i: SimInput): ItemId {
  return i.kind === 'place' || i.kind === 'throw' ? i.item : i.kind;
}

/** The score of a list of interventions, in N·s (what a replay of them would add up to). */
export function scoreOf(inputs: readonly SimInput[]): number {
  let t = 0;
  for (const i of inputs) t += costOf(i);
  return t;
}

/** An intervention, stamped with the control step it is applied at. Carries every number the sim needs, so a replay needs no camera. */
export type Intervention = SimInput & { tick: number };
type Distribute<T> = T extends unknown ? Omit<T, 'tick'> : never;
export type NewIntervention = Distribute<Intervention>;

/** What an intervention adds to the score, in N·s: a push costs its real impulse, an item a fixed price from the config. */
export function costOf(i: SimInput): number {
  if (i.kind === 'push') return (Math.sqrt(i.force[0] * i.force[0] + i.force[1] * i.force[1] + i.force[2] * i.force[2]) * i.ticks) / config.sim.policyHz;
  if (i.kind === 'wind') return config.items.wind.cost;
  if (i.kind === 'place') return config.items[i.item].cost;
  if (i.kind === 'throw') return config.items[i.item].cost;
  return config.items[i.kind].cost;
}

/** The control step at which an intervention has finished acting on the sim (for the settle timer). */
function endTick(i: Intervention): number {
  if (i.kind === 'push') return i.tick + i.ticks;
  if (i.kind === 'wind') return i.tick + i.ticks;
  if (i.kind === 'vacuum') return i.tick + Math.min(i.ticks, 150);
  if (i.kind === 'bowl') return i.tick + 75;
  if (i.kind === 'swing') return i.tick + 100;
  return i.tick + 50; // thrown items and placed items need about a second to arrive
}

const DT = 1 / config.sim.policyHz;
const sec = (s: number) => Math.round(s * config.sim.policyHz);

/** The least push the game offers, N·s. */
const MIN_PUSH = 5;

export class Round {
  private status_: Status = 'running';
  private pending: Intervention[] = [];
  private applied: Intervention[] = [];
  private impulse_ = 0;
  private fallTick_: number | null = null;
  private seed_ = 0;
  private crossed_ = false;
  private rules_: RoundRules = FREE_RULES;

  constructor(readonly sim: Sim) {}

  /** Start (or restart) a round. Fast: a MuJoCo reset, no reload. Without `rules` it is free play (level 0). */
  start(seed: number, rules: RoundRules = FREE_RULES): void {
    this.rules_ = rules;
    this.sim.reset(seed, { scenario: rules.scenario });
    this.status_ = 'running';
    this.pending = [];
    this.applied = [];
    this.impulse_ = 0;
    this.fallTick_ = null;
    this.crossed_ = false;
    this.seed_ = seed;
  }

  /** Start a level: its fixed seed, scenario, item set, action limit and time. */
  startLevel(level: Level): void {
    this.start(level.seed, rulesOf(level));
  }

  get seed(): number {
    return this.seed_;
  }
  get rules(): RoundRules {
    return this.rules_;
  }
  /** Level id of this round, 0 = free play. */
  get level(): number {
    return this.rules_.level;
  }
  /** Interventions allowed in this round. */
  get maxActions(): number {
    return this.rules_.maxActions;
  }
  /** Time limit for the interventions, in seconds. */
  get timeLimit(): number {
    return this.rules_.seconds;
  }
  /** True if the level allows this item (free play: every item the physics of this round has). */
  allows(item: ItemId): boolean {
    if (this.sim.physics === 1 && ITEM_ORDER.indexOf(item) > 8) return false;
    return this.rules_.items === null || this.rules_.items.includes(item);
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
    return this.rules_.maxActions - this.used;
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
    return this.status_ === 'running' && this.remaining > 0 && this.tick < sec(this.rules_.seconds);
  }
  /** True if `item` may be used right now: the round takes input, the level allows the item and there is force left for it. */
  canUse(item: ItemId): boolean {
    return this.canAct && this.allows(item) && this.priceOf(item) <= this.left;
  }
  /** Force left to spend, N·s (no limit outside Shift). */
  get left(): number {
    return this.rules_.budget === undefined ? Infinity : this.rules_.budget - this.impulse_ - this.pending.reduce((t, i) => t + this.price(i), 0);
  }
  /** What an item costs in this round (a push: the least one that makes sense). */
  priceOf(item: ItemId): number {
    return (item === 'push' ? MIN_PUSH : config.items[item].cost) * (this.rules_.price?.[item] ?? 1);
  }
  private price(i: SimInput): number {
    return costOf(i) * (this.rules_.price?.[itemOf(i)] ?? 1);
  }
  /** Shift: a robot has walked over the line. */
  get crossed(): boolean {
    return this.crossed_;
  }
  /** True once the simulation no longer needs to advance (result is final and the fall has played out). */
  get finished(): boolean {
    if (this.status_ === 'running') return false;
    if (this.status_ === 'survived') return true;
    return this.tick >= this.fallTick_! + sec(config.round.afterFallSeconds);
  }

  /** Queue an intervention for the next control step. Returns false if it is not allowed now (round over, no actions left, time up, item not in the level). */
  schedule(i: NewIntervention): boolean {
    if (!this.canAct || !this.allows(itemOf(i as SimInput))) return false;
    let use = i;
    const over = this.price(i as SimInput) / this.left;
    if (over > 1) {
      // a push takes what is left, anything else has a fixed price
      if (i.kind !== 'push' || this.left < 1) return false;
      use = { ...i, force: i.force.map((f) => Math.trunc((f / over) * 1000) / 1000) as [number, number, number] };
    }
    this.pending.push({ ...use, tick: this.tick } as Intervention);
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
    this.impulse_ += this.price(i);
    this.applied.push(i);
  }

  /** The tick at which a still-running round is decided in the robot's favour, or null if not yet known. */
  private survivalTick(): number | null {
    const c = config.round;
    const last = this.applied.length ? Math.max(...this.applied.map(endTick)) : 0;
    const allUsed = this.applied.length >= this.rules_.maxActions && this.pending.length === 0;
    if (allUsed) return last + sec(c.settleSeconds);
    const end = sec(this.rules_.seconds);
    if (this.tick >= end) return Math.max(end, last) + sec(c.settleSeconds);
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
    const line = this.rules_.line;
    if (line !== undefined) {
      // Shift: the round lasts until every robot is down, one is over the line, or the time is up
      for (let i = 0; i < this.sim.robotCount; i++) {
        const r = this.sim.robot(i);
        if (!r.fallen && this.sim.data.xpos[3 * r.pelvis]! > line) this.crossed_ = true;
      }
      if (this.crossed_ || this.tick >= sec(this.rules_.seconds)) this.status_ = 'survived';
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
