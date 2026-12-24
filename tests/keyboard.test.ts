import { describe, expect, it } from 'vitest';
import { config } from '../src/config';
import { ITEM_ORDER } from '../src/game/items';
import { keyboardIntervention } from '../src/game/keyboard';
import { costOf } from '../src/game/round';
import type { SimInput } from '../src/sim/sim';

describe('keyboard play produces valid interventions for every item', () => {
  for (const item of ITEM_ORDER) {
    it(item, () => {
      for (const angle of [0, 45, 90, 180, 270, 345]) {
        for (const level of [0.1, 0.5, 1]) {
          const iv = keyboardIntervention(item, angle, level, [2, 0, 1]) as SimInput;
          const cost = costOf(iv);
          if (item === 'push') {
            expect(cost).toBeGreaterThan(0);
            expect(cost).toBeLessThanOrEqual((config.push.maxForce * config.push.ticks) / config.sim.policyHz + 1e-9);
          } else {
            expect(cost).toBe(config.items[item].cost);
          }
        }
      }
    });
  }
});
