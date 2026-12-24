import { placeOf } from '../src/game/items';
import { createSim } from '../tests/helpers/assets';
import { advanceTo, robotPose, trial } from './balance-lib';
import type { SimInput } from '../src/sim/sim';

const sim = await createSim();
const m = sim.model;
const bananaGeoms: number[] = [];
for (let g = 0; g < m.ngeom; g++) if (m.geom_bodyid[g] === m.body('item_banana_0').id) bananaGeoms.push(g);
const setBanana = (fric: number, hz: number, wx: number, wy: number) => {
  for (const g of bananaGeoms) { m.geom_friction[3 * g] = fric; m.geom_size[3 * g] = wx; m.geom_size[3 * g + 1] = wy; m.geom_size[3 * g + 2] = hz; m.geom_pos[3 * g + 2] = hz; }
};
const variants: [string, number, number, number, number][] = [
  ['fric .015 40x18', 0.015, 0.008, 0.20, 0.09],
  ['fric .008 40x18', 0.008, 0.008, 0.20, 0.09],
  ['fric .004 40x18', 0.004, 0.008, 0.20, 0.09],
  ['fric .000 40x18', 0.0, 0.008, 0.20, 0.09],
  ['fric .004 32x14', 0.004, 0.008, 0.16, 0.07],
];
const ticks = [130, 220, 310, 400];
for (const [name, f, h, wx, wy] of variants) {
  setBanana(f, h, wx, wy);
  let total = 0, hits = 0;
  for (const tick of ticks) {
    const snap = await advanceTo(sim, 5, tick);
    const r = robotPose(sim);
    for (let ax = 0.2; ax <= 1.3; ax += 0.1) for (let ay = -0.2; ay <= 0.201; ay += 0.1) {
      const o = await trial(sim, snap, placeOf('banana', r.x + ax, r.y + ay, 0) as never, 150);
      total++; if (o.fell) hits++;
    }
  }
  console.log(`${name.padEnd(22)} falls ${hits}/${total} (${((100 * hits) / total).toFixed(0)}%)`);
}
