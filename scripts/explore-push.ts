import { Round } from '../src/game/round';
import { createSim } from '../tests/helpers/assets';

const sim = await createSim();
const r = new Round(sim);
const bodies = ['robot/torso_link', 'robot/pelvis', 'robot/left_knee_link'];
const dirs: Record<string, [number, number, number]> = { side: [0, 1, 0], fwd: [1, 0, 0], back: [-1, 0, 0] };
const forces = [400, 800, 1200, 1600, 2400];
const ticksList = [6, 15];
console.log('body dir ticks | force N (impulse Ns) -> falls out of 8 seeds (varied push time)');
for (const body of bodies) {
  for (const [dn, d] of Object.entries(dirs)) {
    for (const ticks of ticksList) {
      const cells: string[] = [];
      for (const F of forces) {
        let falls = 0;
        for (let seed = 0; seed < 8; seed++) {
          r.start(seed);
          for (let i = 0; i < 120 + seed * 4; i++) await r.step();
          r.schedule({ kind: 'push', body, force: [d[0] * F, d[1] * F, d[2] * F], ticks });
          for (let i = 0; i < 300 && r.status === 'running'; i++) await r.step();
          if (r.status === 'fell') falls++;
        }
        cells.push(`${F}(${((F * ticks) / 50).toFixed(0)}):${falls}`);
      }
      console.log(`${body.replace('robot/', '').padEnd(16)} ${dn.padEnd(5)} ${String(ticks).padStart(2)} | ${cells.join('  ')}`);
    }
  }
}
