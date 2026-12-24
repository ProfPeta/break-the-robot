import { config } from './config';
import { loadSim } from './loadSim';
import { Viewer } from './render/viewer';

const hud = document.getElementById('hud')!;

async function main() {
  const params = new URLSearchParams(location.search);
  const seed = Number(params.get('seed') ?? 1) >>> 0;
  const sim = await loadSim();
  sim.reset(seed);

  // Test hook (used by Playwright): run a headless round inside the real browser engine.
  if (params.has('hook')) {
    (window as unknown as Record<string, unknown>).btr = {
      async headlessWalk(s: number, seconds: number) {
        sim.reset(s);
        let fellAt: number | null = null;
        for (let i = 0; i < seconds * config.sim.policyHz; i++) {
          await sim.step();
          if (sim.getState().fallen) {
            fellAt = (i + 1) / config.sim.policyHz;
            break;
          }
        }
        return { seed: s, fellAt, x: sim.getState().qpos[0], hash: sim.hash() };
      },
    };
    hud.textContent = 'HOOK READY';
    return;
  }

  const viewer = new Viewer(document.getElementById('app')!, sim);
  const dt = 1 / config.sim.policyHz;
  let acc = 0;
  let last = performance.now();
  let busy = false;
  const frame = async (now: number) => {
    requestAnimationFrame(frame);
    acc = Math.min(acc + (now - last) / 1000, 0.25);
    last = now;
    if (!busy) {
      busy = true;
      while (acc >= dt) {
        await sim.step();
        viewer.push(sim);
        acc -= dt;
      }
      busy = false;
    }
    viewer.draw(acc / dt);
    hud.textContent = `SEED ${seed}  T ${(sim.tick / config.sim.policyHz).toFixed(1)} s  ${sim.getState().fallen ? 'DOWN' : 'UPRIGHT'}`;
  };
  requestAnimationFrame(frame);
}

main().catch((e) => {
  hud.textContent = `ERROR ${e instanceof Error ? e.message : String(e)}`;
  console.error(e);
});
