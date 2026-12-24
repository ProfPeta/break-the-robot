import './ui/style.css';
import { config } from './config';
import { Aim } from './game/aim';
import { ITEM_GESTURE, ITEM_LABEL, ITEM_ORDER, type ItemId } from './game/items';
import { Round, costOf, type Intervention } from './game/round';
import { resultLines, trialHeading, type ItemKind, type RoundSummary, type Side } from './game/protocol';
import { Rng } from './sim/rng';
import { challengeFromHash, challengeToHash } from './game/challenge';
import { recordOf, replay } from './game/record';
import type { Sim } from './sim/sim';
import { audio, unlockAudio } from './audio/context';
import { installAudioGuard } from './audio/lifecycle';
import { createContactState, extractContactEvents } from './audio/contacts';
import { createSfx } from './audio/sfx';
import { createMusic } from './audio/music';
import { ANGLE_STEP, LEVEL_STEP, describeLevel, keyboardIntervention } from './game/keyboard';
import type { RoundRecord } from './game/record';
import { applyPrefs, getPrefs, setMusicMode, setMutedPref } from './audio/prefs';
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

const kindOf = (i: Intervention): ItemKind => (i.kind === 'place' || i.kind === 'throw' ? i.item : i.kind);

/** Which side of the robot (walking towards +x, left is +y) something travelling along (dx, dy) comes from. */
function sideFrom(dx: number, dy: number): Side {
  if (Math.abs(dx) >= Math.abs(dy)) return dx < 0 ? 'front' : 'back';
  return dy < 0 ? 'left' : 'right';
}

function directionOf(i: Intervention): Side | undefined {
  if (i.kind === 'push') return sideFrom(i.force[0], i.force[1]);
  if (i.kind === 'wind') return sideFrom(i.dir[0], i.dir[1]);
  if (i.kind === 'throw') return sideFrom(i.vel[0], i.vel[1]);
  if (i.kind === 'vacuum') return sideFrom(i.heading[0], i.heading[1]);
  return undefined;
}

const costText = (id: ItemId) => (id === 'push' ? 'by force' : `${config.items[id].cost} N·s`);

async function main() {
  const params = new URLSearchParams(location.search);
  const fixedSeed = params.has('seed') ? Number(params.get('seed')) >>> 0 : null;
  const speed = Math.max(0.1, Math.min(20, Number(params.get('speed') ?? 1)));
  const sim = await loadSim();
  const round = new Round(sim);
  const viewer = new Viewer($('app'), sim);
  viewer.renderer.domElement.setAttribute('role', 'img');
  viewer.renderer.domElement.setAttribute('aria-label', 'A humanoid robot walking in a white laboratory');
  let trial = 0;
  let shownResult = false;
  let lastRecord: RoundRecord | null = null;
  let lastLines: string[] = [];
  let exporting = false;
  let videoReady: { blob: Blob; filename: string } | null = null;
  const kb = { angle: 0, level: 0.5, touched: false };
  let started = false;
  let item: ItemId = 'push';
  // Challenge from the URL: same seed, and the challenger's score to beat (found by replaying their inputs).
  let challenge: { seed: number; target: number | null } | null = null;
  const parsed = challengeFromHash(location.hash);
  if (parsed && !parsed.ok) {
    $('challenge').hidden = false;
    $('challenge').textContent = `This challenge link cannot be used. ${parsed.reason}`;
  } else if (parsed?.ok) {
    const r = await replay(sim, parsed.value);
    challenge = { seed: parsed.value.seed, target: r.round.status === 'fell' ? r.round.impulse : null };
    $('challenge').hidden = false;
    $('challenge').textContent =
      challenge.target === null ? 'Challenge. The previous subject remained upright. Do better.' : `Challenge. Beat ${challenge.target.toFixed(1)} N·s.`;
  }

  // Pose history of the live round, for the slow-motion replay of the fall (no re-simulation needed).
  let history: Float64Array[] = [];
  const snapPoses = () => history.push(sim.bodyPoses(new Float64Array(7 * sim.bodyCount)));
  const framePoses = (f: Float64Array) => ({ bodyPoses: (out: Float64Array) => (out.set(f), out) }) as unknown as Sim;
  const REPLAY_SLOW = 0.25;
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let replayT = 0;
  let replayI = -1;
  const replayRange = (): [number, number] => {
    const f = round.fallTick ?? history.length - 1;
    return [Math.max(0, f - 45), Math.min(history.length - 1, f + 70)];
  };

  const sfx = createSfx();
  const contacts = createContactState();
  let soundedInputs = 0;
  const music = createMusic();
  applyPrefs(music);
  // Audio starts inside a user gesture (pointerdown/up, touchend, click or a key: each browser counts a different one),
  // pauses with a hidden tab and resumes on return. See src/audio/lifecycle.ts.
  const audioGuard = installAudioGuard({
    events: window,
    doc: document,
    ctx: () => audio().ctx,
    unlock: () => Promise.all([unlockAudio(), music.start()]),
    music,
  });
  const modeBtn = $<HTMLButtonElement>('music-mode');
  const muteBtn = $<HTMLButtonElement>('mute');
  const syncSound = () => {
    const p = getPrefs();
    modeBtn.textContent = p.mode === 'classical' ? 'Music: Classical' : 'Music: Lab';
    modeBtn.setAttribute('aria-label', p.mode === 'classical' ? 'Music: classical. Switch to laboratory ambience.' : 'Music: laboratory ambience. Switch to classical.');
    const sound = p.muted ? 'Sound: off' : 'Sound: on';
    muteBtn.textContent = sound;
    muteBtn.setAttribute('aria-label', sound);
    muteBtn.setAttribute('aria-pressed', String(!p.muted));
  };
  modeBtn.addEventListener('click', () => {
    setMusicMode(getPrefs().mode === 'classical' ? 'lab' : 'classical');
    syncSound();
  });
  muteBtn.addEventListener('click', () => {
    setMutedPref(!getPrefs().muted);
    syncSound();
  });
  syncSound();

  // item bar
  const bar = $('items');
  const buttons = new Map<ItemId, HTMLButtonElement>();
  const descs = Object.assign(document.createElement('div'), { hidden: true });
  document.body.appendChild(descs);
  ITEM_ORDER.forEach((id, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.item = id;
    b.setAttribute('aria-pressed', 'false');
    // the accessible name is the visible words (WCAG 2.5.3); the full item name and the key are the description
    const full = ITEM_LABEL[id].toLowerCase() === SHORT[id].toLowerCase() ? '' : `${ITEM_LABEL[id]}. `;
    const desc = Object.assign(document.createElement('span'), { id: `item-desc-${id}`, textContent: `${full}Key ${i + 1}.` });
    descs.appendChild(desc);
    b.setAttribute('aria-describedby', desc.id);
    const key = document.createElement('span');
    key.className = 'key';
    key.setAttribute('aria-hidden', 'true');
    key.textContent = String(i + 1);
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = SHORT[id];
    const cost = document.createElement('span');
    cost.className = 'cost';
    cost.textContent = costText(id);
    b.append(key, name, cost);
    b.addEventListener('click', (e) => {
      selectItem(id);
      if (e.detail === 0) kbShow(); // chosen from the keyboard: show the arrow-key help
    });
    bar.appendChild(b);
    buttons.set(id, b);
  });
  function selectItem(id: ItemId) {
    item = id;
    for (const [k, b] of buttons) b.setAttribute('aria-pressed', String(k === id));
    $('hint').textContent = HINT[ITEM_GESTURE[id]];
    if (kb.touched) kbShow();
  }
  const syncBar = () => {
    const can = round.canAct;
    for (const b of buttons.values()) if (b.disabled === can) b.disabled = !can;
  };
  /** Tell the viewer which parts of the screen the UI covers, so the robot and the floor ahead stay in the free part. */
  const layout = () => {
    const dock = $('dock');
    const result = $('result');
    const topBox = $('top').getBoundingClientRect();
    const phone = matchMedia('(max-width: 640px) and (min-height: 501px)').matches;
    const side = matchMedia('(max-height: 500px) and (min-width: 561px)').matches;
    // the result panel may not grow into the top cluster (beside the robot it only has to clear the sound buttons)
    const reserve = side ? $('sound').getBoundingClientRect().bottom : topBox.bottom;
    document.documentElement.style.setProperty('--top-reserve', `${Math.ceil(reserve + 8)}px`);
    const ins = { top: phone ? topBox.bottom + 6 : 0, right: 0, bottom: 0, left: 0 };
    if (!result.hidden) {
      const r = result.getBoundingClientRect();
      if (side) {
        // short landscape screen: the panel stands at the right, the robot is centred in what is left
        ins.right = innerWidth - r.left + 8;
      } else {
        ins.bottom = innerHeight - r.top + 8;
        // a standing robot in the free band must not reach under the sound buttons
        if (!phone) ins.top = $('sound').getBoundingClientRect().bottom + 6;
      }
    } else if (!dock.hidden) ins.bottom = dock.offsetHeight;
    viewer.setInsets(ins);
  };
  addEventListener('resize', layout);
  addEventListener('orientationchange', layout);
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(layout);
    for (const id of ['dock', 'result', 'top']) ro.observe($(id));
  }
  selectItem('push');

  const pips = $('pips');
  const renderPips = () => {
    pips.setAttribute('aria-label', `${round.remaining} of ${config.round.interventions} interventions left`);
    pips.replaceChildren(
      ...Array.from({ length: config.round.interventions }, (_, i) => {
        const el = document.createElement('i');
        if (i >= round.remaining) el.className = 'used';
        return el;
      }),
    );
  };

  const start = (seed = challenge?.seed ?? fixedSeed ?? randomSeed()) => {
    trial++;
    round.start(seed);
    viewer.reset(sim);
    history = [];
    snapPoses();
    replayI = -1;
    replayT = 0;
    $('share-status').textContent = '';
    $('share-link').hidden = true;
    $('announce').textContent = '';
    document.body.classList.remove('is-result');
    viewer.setLookAhead(true);
    shownResult = false;
    $('result').hidden = true;
    $('dock').hidden = false;
    $('hint').hidden = started;
    $('trial').textContent = String(trial);
    renderPips();
    syncBar();
    layout();
    aim?.cancel();
    sfx.stopAll();
    soundedInputs = 0;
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
    $('kb').hidden = true;
    sfx.setSlides({});
    aim.enabled = false;
    aim.cancel();
    const fell = round.status === 'fell';
    const inputs = round.inputs;
    const xm = sim.data.xmat;
    const tiltX = xm[sim.pelvisBody * 9 + 2]!; // where the pelvis's up axis leans: +x is forward, +y is left
    const tiltY = xm[sim.pelvisBody * 9 + 5]!;
    const summary: RoundSummary = {
      trial,
      won: fell,
      score: round.impulse,
      seconds: fell && round.fallTick !== null ? round.fallTick / config.sim.policyHz : round.seconds,
      items: inputs.map((i) => ({
        kind: kindOf(i),
        tick: i.tick,
        impulse: costOf(i),
        direction: directionOf(i),
        force: i.kind === 'push' ? Math.hypot(...i.force) : undefined,
      })),
      fellTo: fell ? (Math.abs(tiltX) >= Math.abs(tiltY) ? (tiltX > 0 ? 'front' : 'back') : tiltY > 0 ? 'left' : 'right') : undefined,
      lastItem: inputs.length ? kindOf(inputs[inputs.length - 1]!) : undefined,
      interventionsUsed: inputs.length,
    };
    const lines = resultLines(summary, new Rng(round.seed ^ (trial * 2654435761)));
    lastLines = lines;
    lastRecord = recordOf(round, sim);
    videoReady = null;
    $('video-btn').textContent = 'Save video';
    $<HTMLButtonElement>('video-btn').disabled = false;
    $('video-btn').hidden = !(typeof MediaRecorder !== 'undefined' && 'captureStream' in HTMLCanvasElement.prototype);
    $('r-trial').textContent = trialHeading(trial);
    $('r-line').replaceChildren(...lines.map((l) => Object.assign(document.createElement('span'), { textContent: l })));
    if (challenge) {
      const mine = round.impulse;
      const note =
        !fell ? 'Challenge not beaten. The subject remained upright.'
        : challenge.target === null ? 'Challenge beaten. The previous subject did not fall.'
        : mine < challenge.target ? `Challenge beaten by ${(challenge.target - mine).toFixed(1)} N·s.`
        : mine === challenge.target ? 'Challenge tied. The result is the same to one decimal.'
        : `Challenge not beaten. ${(mine - challenge.target).toFixed(1)} N·s over.`;
      $('r-line').append(Object.assign(document.createElement('span'), { textContent: note }));
    }
    $('r-score').textContent = round.impulse.toFixed(1);
    $('result').hidden = false;
    $('dock').hidden = true;
    document.body.classList.add('is-result');
    viewer.setLookAhead(false);
    layout();
    // the panel itself is silent; this is the one announcement of the outcome
    const spoken = Array.from($('r-line').children, (c) => c.textContent).join(' ');
    $('announce').textContent = `${trialHeading(trial)}. ${spoken} ${round.impulse.toFixed(1)} newton-seconds used. Lower is better.`;
    $<HTMLButtonElement>('again').focus({ preventScroll: true });
  };

  $('challenge-btn').addEventListener('click', async () => {
    if (!round.finished || !lastRecord) return;
    const rec = lastRecord;
    const url = `${location.origin}${location.pathname}${challengeToHash({ v: rec.v, seed: rec.seed, inputs: [...rec.inputs] })}`;
    const status = $('share-status');
    const box = $<HTMLInputElement>('share-link');
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) {
        await navigator.share({ title: config.title, text: `Beat my score: ${rec.score.toFixed(1)} N·s`, url });
        status.textContent = 'Challenge shared.';
        return;
      }
      await navigator.clipboard.writeText(url);
      status.textContent = 'Challenge link copied.';
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      status.textContent = 'Copy the link below.';
      box.hidden = false;
      box.value = url;
      box.select();
    }
  });

  $('video-btn').addEventListener('click', async () => {
    const btn = $<HTMLButtonElement>('video-btn');
    const status = $('share-status');
    const v = await import('./share/video');
    if (videoReady) {
      const r = await v.saveBlob(videoReady.blob, videoReady.filename);
      status.textContent = r === 'cancelled' ? '' : 'Video saved.';
      return;
    }
    if (!lastRecord || exporting) return;
    exporting = true;
    btn.disabled = true;
    $<HTMLButtonElement>('again').disabled = true;
    status.textContent = 'Rendering video. Keep this tab visible.';
    const res = await v.exportReplayVideo({
      record: lastRecord,
      sim,
      caption: { trial: trialHeading(trial), score: `${round.impulse.toFixed(1)} N·s`, lines: lastLines },
      onProgress: (p: number) => (status.textContent = `Rendering video. ${Math.round(p * 100)}%`),
    });
    exporting = false;
    btn.disabled = false;
    $<HTMLButtonElement>('again').disabled = false;
    if (res.ok) {
      videoReady = { blob: res.blob, filename: res.filename };
      btn.textContent = 'Save video (ready)';
      status.textContent = `Video ready, ${(res.blob.size / 1e6).toFixed(1)} MB. Press the button again to save it.`;
    } else {
      status.textContent = res.error.code === 'aborted' ? '' : `Video not available. ${res.error.message}`;
    }
  });

  // Keyboard play: arrows pick direction and level, Enter applies.
  const kbText = () => {
    const lv = describeLevel(item, kb.level);
    return `${ITEM_LABEL[item]}: direction ${kb.angle}°${lv ? `, ${lv}` : ''}. Arrows adjust, Enter applies.`;
  };
  const kbShow = () => {
    kb.touched = true;
    $('kb').hidden = false;
    $('kb').textContent = kbText();
  };
  const again = () => {
    if (exporting) return;
    aim.enabled = true;
    start();
  };
  $('again').addEventListener('click', again);
  addEventListener('keydown', (e) => {
    // typing in the share-link field is not game input
    if ((e.target as HTMLElement | null)?.tagName === 'INPUT') return;
    if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && e.key >= '1' && e.key <= '9') {
      const id = ITEM_ORDER[Number(e.key) - 1];
      if (id && round.canAct && !shownResult) selectItem(id);
      return;
    }
    if (!shownResult && round.canAct && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const arrows: Record<string, () => void> = {
        ArrowLeft: () => (kb.angle = (kb.angle + ANGLE_STEP + 360) % 360),
        ArrowRight: () => (kb.angle = (kb.angle - ANGLE_STEP + 360) % 360),
        ArrowUp: () => (kb.level = Math.min(1, Math.round((kb.level + LEVEL_STEP) * 10) / 10)),
        ArrowDown: () => (kb.level = Math.max(0.1, Math.round((kb.level - LEVEL_STEP) * 10) / 10)),
      };
      const focused = document.activeElement as HTMLElement | null;
      // Enter on the item button that is already selected applies it (a keyboard player tabs to a button, picks it, aims with the arrows)
      const onButton = focused?.tagName === 'BUTTON' && !(focused.closest('#items') && focused.getAttribute('aria-pressed') === 'true');
      if (arrows[e.key]) {
        e.preventDefault();
        arrows[e.key]!();
        kbShow();
        return;
      }
      if (kb.touched && (e.key === 'f' || e.key === 'F' || ((e.key === 'Enter' || e.key === ' ') && !onButton))) {
        e.preventDefault();
        const id = sim.model.body('robot/torso_link').id;
        const torso = [sim.data.xpos[3 * id]!, sim.data.xpos[3 * id + 1]!, sim.data.xpos[3 * id + 2]!] as const;
        if (round.schedule(keyboardIntervention(item, kb.angle, kb.level, torso))) {
          started = true;
          $('hint').hidden = true;
          renderPips();
          syncBar();
        }
        return;
      }
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return; // Cmd+R / Ctrl+R stay the browser's reload
    if (e.key === 'r' || e.key === 'R' || (shownResult && (e.key === 'Enter' || e.key === ' ') && document.activeElement?.tagName !== 'BUTTON')) {
      e.preventDefault();
      again();
    }
  });

  const dt = 1 / config.sim.policyHz;
  /** Longest a frame may spend stepping the sim, in ms. Past it the clock falls behind instead of the page freezing. */
  const STEP_BUDGET_MS = 28;
  let acc = 0;
  let last = performance.now();
  let busy = false;
  let lastFrame = performance.now();
  const frame = async (now: number) => {
    requestAnimationFrame(frame);
    acc = Math.min(acc + ((now - last) / 1000) * speed, 0.25);
    last = now;
    if (!busy) {
      busy = true;
      const t0 = performance.now();
      while (acc >= dt && !round.finished) {
        await round.step();
        viewer.push(sim);
        snapPoses();
        const f = extractContactEvents(sim, contacts);
        if (speed <= 1.5) {
          sfx.onEvents(f.events);
          sfx.setSlides(f.slide);
          // the wind is a force applied by the sim, not a contact: sound it from the applied inputs
          for (; soundedInputs < round.inputs.length; soundedInputs++) {
            const i = round.inputs[soundedInputs]!;
            if (i.tick >= round.tick) break;
            if (i.kind === 'wind') sfx.wind(i.peak, i.ticks / config.sim.policyHz);
          }
        }
        acc -= dt;
        if (performance.now() - t0 > STEP_BUDGET_MS) {
          // a slow device plays in slow motion; it never tries to catch up (no spiral of death)
          acc = Math.min(acc, dt);
          break;
        }
      }
      busy = false;
    }
    if (round.finished) acc = 0;
    if (round.finished && shownResult && round.status === 'fell' && history.length > 2 && !reduceMotion.matches) {
      // slow-motion loop of the fall behind the result panel
      const [a, b] = replayRange();
      replayT += ((now - lastFrame) / 1000) * config.sim.policyHz * REPLAY_SLOW;
      if (a + replayT > b + 12) {
        replayT = 0;
        replayI = -1;
      }
      const t = Math.min(a + replayT, b);
      const i = Math.min(Math.floor(t), b - 1);
      if (i !== replayI) {
        if (replayI < 0) viewer.reset(framePoses(history[i]!));
        else viewer.push(framePoses(history[i]!));
        viewer.push(framePoses(history[i + 1]!));
        replayI = i;
      }
      viewer.draw(Math.min(t - i, 0.999));
    } else viewer.draw(round.finished ? 1 : acc / dt);
    lastFrame = now;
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
      /** Web Audio state and the music, for the visibility test. */
      audio: () => ({ state: audio().ctx.state, nowPlaying: music.nowPlaying()?.title ?? null, armed: audioGuard.armed }),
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
