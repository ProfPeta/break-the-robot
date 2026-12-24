import { it } from 'vitest';
import { createSim } from './helpers/assets';
it('node hashes for the first seeds (for comparison with browsers)', async () => {
  const sim = await createSim();
  const out: string[] = [];
  for (let seed = 0; seed < 5; seed++) {
    sim.reset(seed);
    for (let i = 0; i < 60 * 50; i++) await sim.step();
    out.push(sim.hash());
  }
  console.log('[node] final hashes 60 s: ' + out.join(' '));
});
