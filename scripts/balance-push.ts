/** How small can a push be and still topple the robot, if it is timed, aimed and placed well? */
import { pushOf } from '../src/game/items';
import { createSim } from '../tests/helpers/assets';
import { advanceTo, trial } from './balance-lib';

const sim = await createSim();
const bodies = ['robot/torso_link', 'robot/pelvis', 'robot/right_knee_link'];
const strengths = [0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 0.65];
const SC = Number(process.env.SC ?? 5);
const first: number[] = [];
const tally: Record<string, number> = {};
for (let sc = 0; sc < SC; sc++) {
  const t0 = 150 + sc * 70;
  const snap = await advanceTo(sim, 20 + sc, t0);
  let best: { s: number; k: number; a: number; b: string } | null = null;
  outer: for (const s of strengths) {
    for (let k = 0; k < 30; k += 3) {
      // advance k ticks with no input, snapshot, then push
      sim.restore(snap);
      for (let i = 0; i < k; i++) await sim.step();
      const sk = sim.snapshot();
      for (let a = 0; a < 8; a++) for (const b of bodies) {
        const ang = (a * Math.PI) / 4;
        const o = await trial(sim, sk, pushOf(b, [Math.cos(ang), Math.sin(ang)], s) as never, 150);
        if (o.fell) { best = { s, k, a, b }; break outer; }
      }
    }
  }
  if (best) { first.push(best.s * 800 * 6 / 50); tally[`${best.b.replace('robot/', '')} dir${best.a * 45}`] = (tally[`${best.b.replace('robot/', '')} dir${best.a * 45}`] ?? 0) + 1; }
  console.log(`scenario ${sc} (t=${t0}): ${best ? `smallest push found ${(best.s * 96).toFixed(1)} N·s  (strength ${best.s}, +${best.k} ticks, dir ${best.a * 45} deg, ${best.b})` : 'none up to 0.65 (62 N·s)'}`);
}
console.log('smallest winning impulses N·s:', first.map((v) => v.toFixed(1)).join(' '));
console.log(tally);
