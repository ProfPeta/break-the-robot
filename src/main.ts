import './ui/style.css';
import { config } from './config';
import { Aim } from './game/aim';
import { Round } from './game/round';
import { loadSim } from './loadSim';
import { Viewer } from './render/viewer';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function randomSeed(): number {
  return (crypto.getRandomValues(new Uint32Array(1))[0]! >>> 0) % 1_000_000;
}

async function main() {
  const params = new URLSearchParams(location.search);
  const fixedSeed = params.has('seed') ? Number(params.get('seed')) >>> 0 : null;
  const speed = Math.max(0.1, Math.min(20, Number(params.get('speed') ?? 1)));
  const sim = await loadSim();
  const round = new Round(sim);
  const viewer = new Viewer($('app'), sim);
  let trial = 0;
  let shownResult = false;
  let started = false;

  const pips = $('pips');
  const renderPips = () => {
    pips.replaceChildren(
      ...Array.from({ length: config.round.interventions }, (_, i) => {
        const el = document.createElement('i');
        if (i >= round.remaining) el.className = 'used';
        return el;
      }),
    );
  };

  const start = (seed = fixedSeed ?? randomSeed()) => {
    trial++;
    round.start(seed);
    viewer.reset(sim);
    shownResult = false;
    $('result').hidden = true;
    $('hint').hidden = started;
    $('trial').textContent = String(trial);
    renderPips();
    acc = 0;
  };

  const aim = new Aim($('app'), viewer, sim, (p) => {
    if (round.schedule(p)) {
      started = true;
      $('hint').hidden = true;
      renderPips();
    }
  });

  const showResult = () => {
    shownResult = true;
    aim.enabled = false;
    const fell = round.status === 'fell';
    $('r-trial').textContent = `Trial ${trial}`;
    $('r-line').textContent = fell ? 'Subject is no longer upright.' : 'Subject remained upright.';
    $('r-score').textContent = round.impulse.toFixed(1);
    $('result').hidden = false;
    $<HTMLButtonElement>('again').focus({ preventScroll: true });
  };

  const again = () => {
    aim.enabled = true;
    start();
  };
  $('again').addEventListener('click', again);
  addEventListener('keydown', (e) => {
    if (e.key === 'r' || e.key === 'R' || (shownResult && (e.key === 'Enter' || e.key === ' ') && document.activeElement?.tagName !== 'BUTTON')) {
      e.preventDefault();
      again();
    }
  });

  const dt = 1 / config.sim.policyHz;
  let acc = 0;
  let last = performance.now();
  let busy = false;
  const frame = async (now: number) => {
    requestAnimationFrame(frame);
    acc = Math.min(acc + ((now - last) / 1000) * speed, 0.25);
    last = now;
    if (!busy) {
      busy = true;
      while (acc >= dt && !round.finished) {
        await round.step();
        viewer.push(sim);
        acc -= dt;
      }
      busy = false;
    }
    if (round.finished) acc = 0;
    viewer.draw(round.finished ? 1 : acc / dt);
    $('impulse').textContent = round.impulse.toFixed(1);
    $('time').textContent = Math.min(round.seconds, config.round.seconds).toFixed(1);
    if (round.finished && !shownResult) showResult();
  };

  $('loading').remove();
  start();
  requestAnimationFrame(frame);

  // Test hook for Playwright: only with ?hook. Not used by the game itself.
  if (params.has('hook')) {
    (window as unknown as Record<string, unknown>).btr = {
      round,
      ready: true,
      bodyScreen: (name: string) => viewer.bodyScreen(sim.model.body(name).id),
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
        const r = { seed: s, fellAt, x: sim.getState().qpos[0], hash: sim.hash() };
        round.start(1);
        return r;
      },
    };
  }
}

main().catch((e) => {
  const el = document.getElementById('loading');
  if (el) el.textContent = `ERROR ${e instanceof Error ? e.message : String(e)}`;
  console.error(e);
});
