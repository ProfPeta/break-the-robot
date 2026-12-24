import { vacuumOf, throwOf, placeOf } from '../src/game/items';
import { createSim } from '../tests/helpers/assets';
import { advanceTo, robotPose, trial } from './balance-lib';
import type { SimInput } from '../src/sim/sim';

const sim = await createSim();
const snap = await advanceTo(sim, 3, 200);
const r = robotPose(sim);
console.log('robot pelvis at tick 200', r.x.toFixed(2), r.y.toFixed(2), r.z.toFixed(2));
const idOf = (n: string) => sim.model.body(n).id;
const pos = (n: string) => { const p = sim.bodyPoses(new Float64Array(7 * sim.bodyCount)); const i = 7 * idOf(n); return [p[i]!.toFixed(2), p[i + 1]!.toFixed(2), p[i + 2]!.toFixed(2)]; };

// vacuum from 1.6 m ahead driving back at the robot
sim.restore(snap);
sim.applyInput(vacuumOf(r.x + 1.6, r.y, [-1, 0]) as SimInput);
for (let i = 0; i < 60; i++) {
  await sim.step();
  if (i % 10 === 9) console.log(`t+${i + 1}`, 'vacuum', pos('item_vacuum_0'), 'pelvis', pos('robot/pelvis'), 'upright', sim.getState().uprightness.toFixed(3));
}
// pan thrown at the shins from the front
for (const item of ['ball', 'cake', 'fish', 'pan'] as const) {
  sim.restore(snap);
  const rr = robotPose(sim);
  sim.applyInput(throwOf(item, [rr.x + 0.15, rr.y, 0.4], [-1, 0]) as SimInput);
  let minUp = 1, maxV = 0;
  for (let i = 0; i < 60; i++) { await sim.step(); minUp = Math.min(minUp, sim.getState().uprightness); }
  console.log(item, 'to shins from front: minUp', minUp.toFixed(3), 'item pos', pos(`item_${item}_0`));
}
