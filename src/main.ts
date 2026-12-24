import './ui/style.css';
import { config } from './config';
import { Aim } from './game/aim';
import { ITEM_GESTURE, ITEM_LABEL, ITEM_ORDER, type ItemId } from './game/items';
import { Round } from './game/round';
import { loadSim } from './loadSim';
import { Viewer } from './render/viewer';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function randomSeed(): number {
  return (crypto.getRandomValues(new Uint32Array(1))[0]! >>> 0) % 1_000_000;
}

/** Short names for the bar; the full names (ITEM_LABEL) go to screen readers. */
const SHORT: Record<ItemId, string> = {
  push: 'Push', wind: 'Wind', banana: 'Banana', ice: 'Ice', vacuum: 'Vacuum', ball: 'Ball', cake: 'Cake', fish: 'Fish', pan: 'Pan',
};

/** What to do, per gesture (and per item where the gesture needs a different sentence). */
const HINT: Record<(typeof ITEM_GESTURE)[ItemId], string> = {
  'drag-body': 'Drag from the robot to push it',
  'drag-direction': 'Drag anywhere to blow the wind',
  'tap-floor': 'Tap the floor ahead of the robot',
  'drag-floor': 'Press where it starts, drag where it drives',
  'drag-aim': 'Press on the target, drag the way it should fly',
};

const costText = (id: ItemId) => (id === 'push' ? 'by force' : `${config.items[id].cost} N·s`);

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
  let item: ItemId = 'push';

  // item bar
  const bar = $('items');
  const buttons = new Map<ItemId, HTMLButtonElement>();
  ITEM_ORDER.forEach((id, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.item = id;
    b.setAttribute('aria-pressed', 'false');
    b.setAttribute('aria-label', `${ITEM_LABEL[id]}, ${id === 'push' ? 'cost by force' : `cost ${config.items[id].cost} newton-seconds`}. Key ${i + 1}.`);
    const key = document.createElement('span');
    key.className = 'key';
    key.textContent = String(i + 1);
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = SHORT[id];
    const cost = document.createElement('span');
    cost.className = 'cost';
    cost.textContent = costText(id);
    b.append(key, name, cost);
    b.addEventListener('click', () => selectItem(id));
    bar.appendChild(b);
    buttons.set(id, b);
  });
  function selectItem(id: ItemId) {
    item = id;
    for (const [k, b] of buttons) b.setAttribute('aria-pressed', String(k === id));
    $('hint').textContent = HINT[ITEM_GESTURE[id]];
  }
  const syncBar = () => {
    const can = round.canAct;
    for (const b of buttons.values()) if (b.disabled === can) b.disabled = !can;
  };
  const layout = () => {
    const dock = $('dock');
    const result = $('result');
    viewer.setBottomInset(!result.hidden ? result.offsetHeight + 24 : dock.hidden ? 0 : dock.offsetHeight);
  };
  addEventListener('resize', layout);
  selectItem('push');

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
    $('dock').hidden = false;
    $('hint').hidden = started;
    $('trial').textContent = String(trial);
    renderPips();
    syncBar();
    layout();
    aim?.cancel();
    acc = 0;
  };

  const aim = new Aim($('app'), viewer, sim, {
    item: () => item,
    canAct: () => round.canAct,
    onIntervention: (p) => {
      if (round.schedule(p)) {
        started = true;
        $('hint').hidden = true;
        renderPips();
        syncBar();
      }
    },
  });

  const showResult = () => {
    shownResult = true;
    aim.enabled = false;
    aim.cancel();
    const fell = round.status === 'fell';
    $('r-trial').textContent = `Trial ${trial}`;
    $('r-line').textContent = fell ? 'Subject is no longer upright.' : 'Subject remained upright.';
    $('r-score').textContent = round.impulse.toFixed(1);
    $('result').hidden = false;
    $('dock').hidden = true;
    layout();
    $<HTMLButtonElement>('again').focus({ preventScroll: true });
  };

  const again = () => {
    aim.enabled = true;
    start();
  };
  $('again').addEventListener('click', again);
  addEventListener('keydown', (e) => {
    if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && e.key >= '1' && e.key <= '9') {
      const id = ITEM_ORDER[Number(e.key) - 1];
      if (id && round.canAct && !shownResult) selectItem(id);
      return;
    }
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
    syncBar();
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
      /** Screen position (CSS px) of a world point. */
      worldScreen: (x: number, y: number, z: number) => viewer.worldScreen(x, y, z),
      /** World position of a body. */
      bodyWorld: (name: string) => {
        const id = sim.model.body(name).id;
        return [sim.data.xpos[3 * id]!, sim.data.xpos[3 * id + 1]!, sim.data.xpos[3 * id + 2]!];
      },
      /** Item bodies that are in play (not parked): name and world position. */
      itemsInPlay: () => {
        const out: { name: string; x: number; y: number; z: number }[] = [];
        for (let b = 0; b < sim.bodyCount; b++) {
          const name = sim.model.body(b).name;
          const z = sim.data.xpos[3 * b + 2]!;
          if (name.startsWith('item_') && z < 20) out.push({ name, x: sim.data.xpos[3 * b]!, y: sim.data.xpos[3 * b + 1]!, z });
        }
        return out;
      },
      item: () => item,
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
