import { describe, expect, it } from 'vitest';
import { Round } from '../src/game/round';
import { createSim } from './helpers/assets';

describe('Round rules', () => {
  it('a round with no input is won by the robot, after 20 s plus the settle time, with zero impulse', async () => {
    const r = new Round(await createSim());
    r.start(3);
    await r.run();
    expect(r.status).toBe('survived');
    expect(r.impulse).toBe(0);
    expect(r.seconds).toBeGreaterThanOrEqual(23);
    expect(r.seconds).toBeLessThan(27);
  });

  it('a strong sideways push knocks the robot down, and the impulse is force x time', async () => {
    const r = new Round(await createSim());
    r.start(3);
    for (let i = 0; i < 100; i++) await r.step();
    expect(r.schedule({ kind: 'push', body: 'robot/torso_link', force: [0, 800, 0], ticks: 6 })).toBe(true);
    await r.run();
    expect(r.status).toBe('fell');
    expect(r.impulse).toBeCloseTo((800 * 6) / 50, 9);
    expect(r.inputs).toHaveLength(1);
    expect(r.inputs[0]!.tick).toBe(100);
  });

  it('allows only three interventions, and ends 3 s after the last one if the robot is still up', async () => {
    const r = new Round(await createSim());
    r.start(5);
    const push = { kind: 'push' as const, body: 'robot/torso_link', force: [0, 5, 0] as [number, number, number], ticks: 2 };
    expect(r.schedule(push)).toBe(true);
    expect(r.schedule(push)).toBe(true);
    expect(r.schedule(push)).toBe(true);
    expect(r.schedule(push)).toBe(false);
    await r.run();
    expect(r.status).toBe('survived');
    expect(r.seconds).toBeLessThan(8); // all three used at t=0, so decided about 3 s later
    expect(r.inputs).toHaveLength(3);
  });

  it('restarts in well under a second', async () => {
    const r = new Round(await createSim());
    r.start(1);
    for (let i = 0; i < 200; i++) await r.step();
    const t0 = performance.now();
    r.start(2);
    await r.step();
    const ms = performance.now() - t0;
    console.log(`restart + first step: ${ms.toFixed(1)} ms`);
    expect(ms).toBeLessThan(200);
    expect(r.tick).toBe(1);
    expect(r.impulse).toBe(0);
  });
});
