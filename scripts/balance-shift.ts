/** How long a Shift lasts for two bots: `RUNS=6 npx vite-node scripts/balance-shift.ts`. The careful one looks ahead, the casual one does not. */
import { Rng } from '../src/sim/rng';
import { Round } from '../src/game/round';
import { newShift, offerDue, offers, roundSeed, settle, shiftRules, takeChange, waveOf, SHIFT } from '../src/game/shift';
import { createSim } from '../tests/helpers/assets';
import { poseOf, randomUseFor } from './levels-lib';
import { trial } from './balance-lib';
import { costOf } from '../src/game/round';

const RUNS = Number(process.env.RUNS ?? 6);
const CAP = Number(process.env.CAP ?? 40);
const sim = await createSim();
for (const who of (process.env.WHO ?? 'casual,careful').split(',')) {
  const scores: number[] = [];
  for (let run = 0; run < RUNS; run++) {
    let s = newShift(1000 + run);
    const rng = new Rng(50 + run);
    const log: string[] = [];
    for (let over = false; !over && s.round <= CAP; ) {
      if (offerDue(s)) s = takeChange(s, offers(s)[Math.floor(rng.next() * 3)]!.id);
      const round = new Round(sim);
      const rules = shiftRules(s);
      round.start(roundSeed(s), rules);
      let next = 60;
      while (!round.finished) {
        if (round.status === 'running' && round.tick === next) {
          const can = s.tools.filter((t) => round.canUse(t));
          if (can.length) {
            const one = () => randomUseFor(can[Math.floor(rng.next() * can.length)]!, poseOf(sim, rng), rng);
            let iv = one();
            if (who === 'careful') {
              const snap = sim.snapshot();
              let best = -Infinity;
              for (let k = 0; k < 10; k++) {
                const c = one();
                const o = await trial(sim, snap, c, 110);
                const v = (o.fell ? 100 : 100 * o.down) - costOf(c as never);
                if (v > best) [best, iv] = [v, c];
              }
              sim.restore(snap);
            }
            round.schedule(iv);
          }
          next += 130;
        }
        await round.step();
        // the fall need not play out here
        if (round.status === 'fell') break;
      }
      let down = 0;
      for (let i = 0; i < sim.robotCount; i++) if (sim.robot(i).fallen) down++;
      const r = settle(s, { robots: sim.robotCount, down, spent: round.impulse, used: round.used });
      log.push(`${s.round}:${waveOf(s.seed, s.round).label || '-'} ${down}/${sim.robotCount} -${round.impulse.toFixed(0)} =${r.state.left.toFixed(0)}`);
      s = r.state;
      over = r.over;
    }
    scores.push(s.stopped);
    if (process.env.LOG) console.log(who, run, log.join(' | '));
  }
  console.log(who, 'stopped', scores.join(' '), `(reserve ${SHIFT.reserve}, refund ${SHIFT.refund})`);
}
