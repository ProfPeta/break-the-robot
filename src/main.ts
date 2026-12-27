import './ui/style.css';
import { config } from './config';
import { Aim } from './game/aim';
import { ITEM_GESTURE, ITEM_LABEL, ITEM_ORDER, type ItemId } from './game/items';
import { Round, costOf, type Intervention } from './game/round';
import { resultLine, type ItemKind, type RoundSummary, type Side } from './game/protocol';
import { Rng } from './sim/rng';
import { challengeFromHash, challengeToHash, physicsOf } from './game/challenge';
import {
  dailySeed, newShift, offerDue, offers, readShiftBest, roundSeed, settle, shiftFromHash, shiftRules, shiftToHash, takeChange, waveOf, writeShiftBest, type ShiftState,
} from './game/shift';
import { recordOf, replay } from './game/record';
import { FREE_PLAY, LEVELS, levelById, levelFromHash, levelToHash, starsFor, type Level } from './game/levels';
import { createProgressStore, defaultStorage, type ResultSummary } from './game/progress';
import { lockReason, renderLevelSelect } from './ui/levelSelect';
import type { Sim } from './sim/sim';
import { audio, unlockAudio } from './audio/context';
import { installAudioGuard } from './audio/lifecycle';
import { createContactState, extractContactEvents } from './audio/contacts';
import { createSfx } from './audio/sfx';
import { createMusic } from './audio/music';
import { ANGLE_STEP, LEVEL_STEP, describeLevel, keyboardIntervention } from './game/keyboard';
import type { RoundRecord } from './game/record';
import { applyPrefs, getPrefs, setMusicMode, setMutedPref } from './audio/prefs';
import { loadSim, type LoadStage } from './loadSim';
import { ITEM_ICON, UI_ICON, icon } from './ui/icons';
import { chartSvg, chartTitle, peakOf, type ChartInput } from './ui/forceChart';
import { drawPlate, scaleOf } from './render/pressure';
import { Viewer } from './render/viewer';
import { ForceTracker, NO_FORCE, type ForceFrame } from './render/force';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function randomSeed(): number {
  return (crypto.getRandomValues(new Uint32Array(1))[0]! >>> 0) % 1_000_000;
}

/** Short names for the bar; the full names (ITEM_LABEL) go to screen readers. */
const SHORT: Record<ItemId, string> = {
  push: 'Push', wind: 'Wind', banana: 'Banana', ice: 'Ice', vacuum: 'Vacuum', ball: 'Ball', cake: 'Cake', fish: 'Fish', pan: 'Pan',
  bowl: 'Bowling', crate: 'Crate', bar: 'Bar', jack: 'Jack', swing: 'Weight',
};

/** What to do, per gesture (and per item where the gesture needs a different sentence). */
const HINT: Record<(typeof ITEM_GESTURE)[ItemId], string> = {
  'drag-body': 'Drag from the robot to push it',
  'drag-direction': 'Drag anywhere to blow',
  'tap-floor': 'Tap the floor in front of it',
  'drag-floor': 'Drag along the floor towards it',
  'drag-aim': 'Drag from the robot to throw it',
};

/** Best fell score of this browser session (sessionStorage only: gone when the tab closes, never sent anywhere). */
const BEST_KEY = 'btr.best';
const readBest = (): number | null => {
  try {
    const v = Number(sessionStorage.getItem(BEST_KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null; // storage blocked: the line just starts empty every round
  }
};
const writeBest = (v: number) => {
  try {
    sessionStorage.setItem(BEST_KEY, String(v));
  } catch {
    /* ignore */
  }
};

/** Peak force of the best round, per level (0 = free play, this session only): the dashed line of the force chart. */
const PEAK_KEY = 'btr.peaks';
const readPeak = (id: number): number | null => {
  try {
    const v = (JSON.parse((id ? localStorage : sessionStorage).getItem(PEAK_KEY) ?? '{}') as Record<string, unknown>)[id];
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
};
const writePeak = (id: number, v: number) => {
  try {
    const box = id ? localStorage : sessionStorage;
    let all: Record<string, unknown> = {};
    try {
      all = JSON.parse(box.getItem(PEAK_KEY) ?? '{}') as Record<string, unknown>;
    } catch {
      /* start again */
    }
    box.setItem(PEAK_KEY, JSON.stringify({ ...all, [id]: Math.round(v) }));
  } catch {
    /* ignore */
  }
};

/** The level to resume on (the next one after a star, else the one last played). localStorage, never required. */
const LAST_KEY = 'btr.level';
const readLast = (): number | null => {
  try {
    const raw = localStorage.getItem(LAST_KEY);
    return raw !== null && /^\d{1,2}$/.test(raw) ? Number(raw) : null;
  } catch {
    return null;
  }
};
const writeLast = (id: number) => {
  try {
    localStorage.setItem(LAST_KEY, String(id));
  } catch {
    /* ignore */
  }
};
const tenth = (x: number) => Math.round(x * 10) / 10;

const setLabel = (btn: HTMLElement, text: string) => {
  const lbl = btn.querySelector('.lbl');
  if (lbl) lbl.textContent = text;
  else btn.textContent = text;
};

/** Loading screen: three lines that fill as the real steps finish, and the name of the step still running. */
const STAGES: { id: LoadStage; text: string }[] = [
  { id: 'physics', text: 'Loading physics' },
  { id: 'policy', text: 'Loading policy' },
  { id: 'model', text: 'Loading model' },
];
const loadingProgress = () => {
  const done = new Set<LoadStage>();
  const segs = document.querySelectorAll<HTMLElement>('#loading .ld-bar i');
  const text = document.getElementById('loading-stage');
  const paint = () => {
    const next = STAGES.findIndex((s) => !done.has(s.id));
    segs.forEach((el, i) => {
      el.className = done.has(STAGES[i]!.id) ? 'on' : i === next ? 'now' : '';
    });
    if (text) text.textContent = next < 0 ? 'Almost there' : STAGES[next]!.text;
  };
  return (stage: LoadStage) => {
    done.add(stage);
    paint();
  };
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
  if (i.kind === 'vacuum' || i.kind === 'bowl' || i.kind === 'swing') return sideFrom(i.heading[0], i.heading[1]);
  return undefined;
}

/** The keys that choose the items, in the order of the bar. */
const ITEM_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '=', '[', ']'];
/** Time runs slower while the player aims, and for a moment when the robot goes down. The simulation itself does not change. */
const SLOW = { aim: 0.35, fall: 0.4, fallTicks: 28 };

const costText = (id: ItemId) => (id === 'push' ? 'by force' : `${config.items[id].cost} N·s`);

async function main() {
  const params = new URLSearchParams(location.search);
  const fixedSeed = params.has('seed') ? Number(params.get('seed')) >>> 0 : null;
  const speed = Math.max(0.1, Math.min(20, Number(params.get('speed') ?? 1)));
  // a link from version 0.2.0 is played with the physics it was made with
  const parsed = challengeFromHash(location.hash);
  const sim = await loadSim(loadingProgress(), parsed?.ok ? (physicsOf(parsed.value.v) ?? 2) : 2);
  const round = new Round(sim);
  const viewer = new Viewer($('app'), sim);
  viewer.renderer.domElement.setAttribute('role', 'img');
  viewer.renderer.domElement.setAttribute('aria-label', 'A humanoid robot walking in a concrete hall');
  let trial = 0;
  /** The start screen is up: the robot walks behind it. */
  let waiting = true;
  /** The force that is on the screen now. */
  let drawn: ForceFrame = NO_FORCE;
  let shownResult = false;
  let lastRecord: RoundRecord | null = null;
  let lastLine = '';
  let exporting = false;
  let videoReady: { blob: Blob; filename: string } | null = null;
  const kb = { angle: 0, level: 0.5, touched: false };
  let started = false;
  let item: ItemId = 'push';
  /** The challenge line, or a quiet notice about a link that cannot be used. */
  function banner(kind: 'ticket' | 'notice', tag: string | null, msg: string) {
    const el = $('challenge');
    el.className = kind;
    const parts: HTMLElement[] = [];
    if (tag) parts.push(Object.assign(document.createElement('span'), { className: 'tag', textContent: tag }));
    parts.push(Object.assign(document.createElement('span'), { className: 'msg', textContent: msg }));
    el.replaceChildren(...(tag ? [parts[0]!, document.createTextNode(' '), parts[1]!] : parts));
    el.hidden = false;
  }
  const store = createProgressStore();
  /** The shift being played, or null; and the number of robots a friend asks to beat. */
  let shift: ShiftState | null = null;
  let shiftTarget = 0;
  /** The level being played (0 = free play). */
  let current: Level = FREE_PLAY;
  // Challenge from the URL: the level (with its rules), the seed, and the challenger's score to beat (found by replaying their inputs).
  let challenge: { level: Level; seed: number; target: number | null; peak: number } | null = null;
  if (parsed && !parsed.ok) {
    banner('notice', null, `This challenge link cannot be used. ${parsed.reason}`);
  } else if (parsed?.ok) {
    const tracker = new ForceTracker(sim);
    const seen = createContactState();
    let peak = 0;
    const r = await replay(sim, parsed.value, { onTick: (rd) => (peak = Math.max(peak, tracker.step(rd, extractContactEvents(sim, seen)).newtons)) });
    const lv = levelById(parsed.value.level) ?? FREE_PLAY;
    challenge = { level: lv, seed: parsed.value.seed, target: r.round.status === 'fell' ? r.round.impulse : null, peak };
    const where = lv.id ? `Level ${lv.id}. ` : '';
    banner('ticket', 'Challenge', challenge.target === null ? `${where}Their robot never fell. Make yours fall.` : `${where}Beat ${challenge.target.toFixed(1)} N·s.`);
  }

  // Pose history of the live round, for the slow-motion replay of the fall (no re-simulation needed).
  let history: Float64Array[] = [];
  /** The force on the robot at every recorded pose (same index as `history`). */
  let forces: ForceFrame[] = [];
  const force = new ForceTracker(sim);
  const snapPoses = () => history.push(sim.bodyPoses(new Float64Array(7 * sim.bodyCount)));
  const framePoses = (f: Float64Array) => ({ bodyPoses: (out: Float64Array) => (out.set(f), out) }) as unknown as Sim;
  const REPLAY_SLOW = 0.25;
  /** Rewind speed (x real time), and the pauses at the start and end of the slow part, in slow-motion ticks. */
  const REWIND_SPEED = 6;
  const REPLAY_LEAD = 4;
  const REPLAY_HOLD = 12;
  let rewindPos = -1;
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
  /** How fast the robot's joints move on average, 0..1: what its motors sound like. */
  const motorLevel = () => Math.min(1, sim.jointSpeed() / 2.5);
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
    const quiet = p.mode !== 'classical';
    modeBtn.dataset.mode = p.mode;
    modeBtn.textContent = quiet ? 'Music: off' : 'Music: on';
    modeBtn.setAttribute('aria-pressed', String(!quiet));
    muteBtn.textContent = p.muted ? 'Sound: off' : 'Sound: on';
    muteBtn.setAttribute('aria-label', muteBtn.textContent);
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

  // the About panel is a <dialog>: Esc closes it, Tab stays inside, focus returns to its button
  $('about-close').append(icon(UI_ICON.close, 24));
  $('levels-close').append(icon(UI_ICON.close, 24));
  for (const sp of document.querySelectorAll('#r-stars .st')) sp.append(icon(UI_ICON.star, 20));
  $('tagline').textContent = config.tagline;
  // the one quiet line, a link when an X profile is set
  const profile = config.links.find((l) => l.name === 'X' && /^https:\/\//.test(l.url));
  for (const el of document.querySelectorAll('.hint-line')) {
    el.replaceChildren(profile ? Object.assign(document.createElement('a'), { href: profile.url, target: '_blank', rel: 'noopener noreferrer', textContent: config.hint }) : config.hint);
  }
  // the author's profiles from config.links; an entry with no url (or not https) is skipped
  const links = config.links.filter((l) => /^https:\/\//.test(l.url));
  if (links.length) {
    $('about-links').replaceChildren(
      ...links.map((l) => {
        const li = document.createElement('li');
        li.append(Object.assign(document.createElement('a'), { href: l.url, target: '_blank', rel: 'noopener noreferrer', textContent: l.name }));
        return li;
      }),
    );
    $('about-links').hidden = false;
  }
  const aboutPanel = $<HTMLDialogElement>('about-panel');
  const aboutBtn = $('about');
  aboutBtn.addEventListener('click', () => {
    if (!aboutPanel.open) {
      aboutPanel.showModal();
      aboutPanel.scrollTop = 0;
    }
  });
  $('about-close').addEventListener('click', () => aboutPanel.close());
  aboutPanel.addEventListener('click', (e) => {
    if (e.target === aboutPanel) aboutPanel.close(); // a click on the backdrop
  });
  aboutPanel.addEventListener('close', () => aboutBtn.focus({ preventScroll: true }));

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
    const desc = Object.assign(document.createElement('span'), { id: `item-desc-${id}`, textContent: `${full}Key ${ITEM_KEYS[i]}.` });
    descs.appendChild(desc);
    b.setAttribute('aria-describedby', desc.id);
    const key = document.createElement('span');
    key.className = 'key';
    key.setAttribute('aria-hidden', 'true');
    key.textContent = ITEM_KEYS[i]!;
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = SHORT[id];
    const cost = document.createElement('span');
    cost.className = 'cost';
    cost.textContent = costText(id);
    b.append(key, icon(ITEM_ICON[id], 22), name, cost);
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
    $('hint-text').textContent = HINT[ITEM_GESTURE[id]];
    if (kb.touched) kbShow();
  }
  const syncBar = () => {
    for (const [id, b] of buttons) {
      const can = round.canUse(id);
      if (b.disabled === can) b.disabled = !can;
    }
  };
  /** Only what the round allows is on the bar. The keys stay the same everywhere. */
  const markAllowed = () => {
    let shown = 0;
    for (const [id, b] of buttons) {
      const ok = round.allows(id);
      b.classList.toggle('n', !ok);
      shown += Number(ok);
      const price = shift ? (round.rules.price?.[id] ?? 1) : 1;
      b.querySelector('.cost')!.textContent = id === 'push' ? 'by force' : `${tenth(config.items[id].cost * price)} N·s`;
    }
    bar.style.setProperty('--all', String(shown));
    bar.style.setProperty('--cols', String(shown <= 5 ? shown : shown <= 10 ? 5 : 7));
    bar.classList.toggle('many', shown > 10);
    if (!round.allows(item)) selectItem(ITEM_ORDER.find((id) => round.allows(id)) ?? 'push');
  };
  /** Tell the viewer which parts of the screen the UI covers, so the robot and the floor ahead stay in the free part. */
  const layout = () => {
    const dock = $('dock');
    const result = $('result');
    const topBox = $('top').getBoundingClientRect();
    const phone = matchMedia('(max-width: 640px) and (min-height: 501px)').matches;
    // on a phone the result covers the lower part of the screen, elsewhere it is a column at the right
    document.documentElement.style.setProperty('--top-reserve', `${Math.round(innerHeight * 0.2)}px`);
    const ins = { top: phone ? 64 : 0, right: 0, bottom: 0, left: 0 };
    if (waiting) {
      const p = $('tagline').getBoundingClientRect();
      const b = $('begin').getBoundingClientRect();
      if (phone) [ins.top, ins.bottom] = [p.bottom - 24, innerHeight - b.top + 8];
      else ins.left = Math.min(innerWidth * 0.42, p.right);
    } else if (!result.hidden) {
      const r = result.getBoundingClientRect();
      if (phone) [ins.top, ins.bottom] = [16, innerHeight - r.top + 4];
      else ins.right = innerWidth - r.left + 8;
    } else {
      if (phone) ins.top = topBox.bottom + 6;
      if (!$('pick').hidden) ins.bottom = $('pick').offsetHeight;
      else if (!dock.hidden) ins.bottom = dock.offsetHeight;
    }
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
    if (shift) {
      const { passes } = shift;
      const all = Math.max(3, passes);
      pips.setAttribute('aria-label', `${passes} more may pass`);
      pips.replaceChildren(...Array.from({ length: all }, (_, i) => Object.assign(document.createElement('i'), { className: i >= passes ? 'used' : '' })));
      return;
    }
    pips.setAttribute('aria-label', `${round.remaining} of ${round.maxActions} interventions left`);
    pips.replaceChildren(
      ...Array.from({ length: round.maxActions }, (_, i) => {
        const el = document.createElement('i');
        if (i >= round.remaining) el.className = 'used';
        return el;
      }),
    );
  };

  /** The level in two lines, shown until the first intervention. */
  const setupHud = () => {
    $('hud-line').hidden = !shift;
    if (shift) {
      document.body.dataset.mode = 'shift';
      $('hud-kind').textContent = `${shift.stopped} stopped`;
      $('trial').textContent = '';
      $('hud-text').textContent = waveOf(shift.seed, shift.round).label;
      $('hud-goal').textContent = '';
      $('hud-unit').textContent = 'N·s left';
      return;
    }
    $('hud-unit').textContent = 'N·s';
    const lv = current;
    const on = lv.id !== 0;
    document.body.dataset.mode = on ? 'level' : 'free';
    $('hud-kind').textContent = on ? 'Level' : 'Free play';
    $('trial').textContent = on ? String(lv.id) : '';
    $('hud-text').textContent = lv.brief;
    $('hud-goal').textContent = on ? `Three stars: ${lv.par.three} N·s` : '';
  };
  const acted = () => {
    started = true;
    $('hint').hidden = true;
    document.body.classList.add('acted');
    viewer.setLookAhead(false); // it can go either way now
    renderPips();
    syncBar();
    layout();
  };

  const start = (lv: Level = current) => {
    current = lv;
    trial++;
    if (shift) round.start(roundSeed(shift), shiftRules(shift));
    else if (lv.id === 0) round.start(challenge?.seed ?? fixedSeed ?? randomSeed());
    else round.startLevel(lv);
    if (!shift) writeLast(lv.id);
    viewer.setLine(shift ? shift.line : null);
    viewer.reset(sim);
    history = [];
    forces = [NO_FORCE];
    force.reset();
    snapPoses();
    replayI = -1;
    replayT = 0;
    $('share-status').textContent = '';
    $('share-link').hidden = true;
    $('announce').textContent = '';
    document.body.classList.remove('is-result', 'acted');
    viewer.setLookAhead(true);
    viewer.setForce(NO_FORCE);
    shownResult = false;
    $('result').hidden = true;
    $('pick').hidden = true;
    $('toast').hidden = true;
    document.body.classList.remove('is-pick');
    $('dock').hidden = false;
    $('hint').hidden = started;
    setupHud();
    markAllowed();
    renderPips();
    syncBar();
    layout();
    aim?.cancel();
    sfx.stopAll();
    soundedInputs = 0;
    acc = 0;
    drawn = NO_FORCE;
  };

  const aim = new Aim($('app'), viewer, sim, {
    item: () => item,
    canAct: () => round.canUse(item),
    onIntervention: (p) => {
      if (round.schedule(p)) acted();
    },
    price: (id) => tenth(round.priceOf(id)),
  });

  // ---- Shift: one robot after another, see src/game/shift.ts ----------------------------------------
  /** What the round that has just ended did to the shift, and how long the note about it still stays (ms). */
  let between: { over: boolean; wait: number } | null = null;
  const storage = defaultStorage();
  const startShift = (seed: number, target = 0) => {
    if (exporting) return;
    if (sim.physics === 1) {
      location.hash = shiftToHash(seed, target);
      location.reload();
      return;
    }
    challenge = null;
    waiting = false;
    document.body.classList.remove('is-start');
    aim.enabled = true;
    shift = newShift(seed);
    shiftTarget = target;
    between = null;
    if (target > 0) banner('ticket', 'Challenge', `Stop more than ${target}.`);
    else $('challenge').hidden = true;
    $('begin').blur();
    start(FREE_PLAY);
  };
  const toast = (text: string) => {
    $('toast').textContent = text;
    $('toast').hidden = false;
  };
  const endShiftRound = () => {
    shownResult = true;
    aim.enabled = false;
    aim.cancel();
    sfx.setSlides({ drag: 0, ice: 0, banana: 0, scrape: 0, vacuum: 0 });
    sfx.setMotors(0);
    const robots = sim.robotCount;
    let down = 0;
    for (let i = 0; i < robots; i++) if (sim.robot(i).fallen) down++;
    const r = settle(shift!, { robots, down, spent: round.impulse, used: round.used });
    shift = r.state;
    const lost = r.passed === 1 ? 'One got through.' : `${r.passed} got through.`;
    const back = r.back ? ` ${tenth(r.back)}\u00a0N·s\u00a0back.` : '';
    toast(r.passed === 0 ? `${down > 1 ? 'All down.' : round.used === 1 ? 'Down in one.' : 'Down.'}${back}` : `${lost}${down ? back : ''}${r.over ? '' : ` ${shift.passes} more may.`}`);
    renderPips();
    $('hud-kind').textContent = `${shift.stopped} stopped`;
    between = { over: r.over, wait: 1500 };
  };
  const afterShiftRound = () => {
    const { over } = between!;
    between = null;
    if (over) showShiftResult();
    else if (offerDue(shift!)) showOffers();
    else nextShiftRound();
  };
  const nextShiftRound = () => {
    aim.enabled = true;
    start(FREE_PLAY);
  };
  const CHANGE_ICON: Record<string, ItemId> = { floor: 'crate', throws: 'ball', push: 'push', wax: 'ice' };
  const showOffers = () => {
    $('toast').hidden = true;
    $('pick-list').replaceChildren(
      ...offers(shift!).map((c) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.change = c.id;
        const pic = c.id.startsWith('tool:') ? (c.id.slice(5) as ItemId) : CHANGE_ICON[c.id];
        b.append(
          pic ? icon(ITEM_ICON[pic], 26) : document.createElement('span'),
          Object.assign(document.createElement('span'), { className: 't', textContent: c.title }),
          Object.assign(document.createElement('span'), { className: 'd', textContent: c.text }),
        );
        b.addEventListener('click', () => {
          shift = takeChange(shift!, c.id);
          nextShiftRound();
          if (c.id.startsWith('tool:')) selectItem(c.id.slice(5) as ItemId);
        });
        return b;
      }),
    );
    $('pick').hidden = false;
    document.body.classList.add('is-pick');
    layout();
    $('pick-list').querySelector('button')!.focus({ preventScroll: true });
  };
  const showShiftResult = () => {
    const s = shift!;
    $('toast').hidden = true;
    const before = readShiftBest(storage);
    if (s.stopped > before) writeShiftBest(storage, s.stopped);
    $('r-trial').textContent = 'Shift';
    $('r-score').textContent = String(s.stopped);
    $('r-unit').textContent = s.stopped === 1 ? 'robot' : 'robots';
    for (const id of ['r-plate', 'r-chart', 'r-stars', 'next', 'video-btn', 'share-progress']) $(id).hidden = true;
    lastLine = shiftTarget > 0 ? (s.stopped > shiftTarget ? 'More than the challenge asked for.' : s.stopped === shiftTarget ? 'A tie.' : `The mark is ${shiftTarget}.`) : s.stopped === 0 ? 'They walked straight through.' : 'The shift is over. They keep walking.';
    $('r-line').textContent = lastLine;
    $('r-rule').textContent = s.stopped > before ? 'Your best' : `Best ${before}`;
    $('again').classList.remove('quiet', 'wide');
    $('challenge-btn').classList.remove('wide');
    $('result').hidden = false;
    $('dock').hidden = true;
    document.body.classList.add('is-result');
    viewer.setLookAhead(false);
    $('result').scrollTop = 0;
    layout();
    setTimeout(layout, 480);
    $('announce').textContent = `Shift over. ${s.stopped} stopped. ${lastLine}`;
    $('again').focus({ preventScroll: true });
  };

  /** Leave the start screen. The button gives a fresh round; a drag on the robot just plays on. */
  const begin = (fresh: boolean) => {
    if (!waiting) return;
    waiting = false;
    document.body.classList.remove('is-start');
    if (fresh) start();
    else layout();
  };
  $('begin').addEventListener('click', () => begin(true));
  $('begin-shift').addEventListener('click', () => startShift(randomSeed()));
  viewer.renderer.domElement.addEventListener('pointerdown', () => begin(false), true);

  /** Move to another level (or free play): the challenge context ends, the progress stays. */
  const go = (lv: Level) => {
    if (exporting) return;
    if (sim.physics === 1) {
      // leave the old physics with the old link: the page starts again on the chosen level
      location.hash = levelToHash(lv.id);
      location.reload();
      return;
    }
    shift = null;
    between = null;
    challenge = null;
    $('challenge').hidden = true;
    waiting = false;
    document.body.classList.remove('is-start');
    aim.enabled = true;
    start(lv);
  };

  // the level select: a modal dialog like About (Esc closes it, Tab stays inside, focus returns to what opened it)
  const levelsPanel = $<HTMLDialogElement>('levels-panel');
  let levelsOpener: HTMLElement = $('levels-open');
  let picked = false;
  const openLevels = (from: HTMLElement) => {
    if (levelsPanel.open || aboutPanel.open) return;
    levelsOpener = from;
    const bestShift = readShiftBest(storage);
    $('lv-shift').querySelector('.bv')!.textContent = bestShift ? `Best ${bestShift}` : '';
    for (const [id, seed] of [['lv-shift', null], ['lv-daily', dailySeed(new Date())]] as const) {
      $(id).onclick = () => {
        picked = true;
        levelsPanel.close();
        startShift(seed ?? randomSeed());
      };
    }
    renderLevelSelect({
      store,
      current: shift ? -1 : current.id,
      onPick: (lv) => {
        picked = true;
        levelsPanel.close();
        go(lv);
      },
      onFree: () => {
        picked = true;
        levelsPanel.close();
        go(FREE_PLAY);
      },
    });
    levelsPanel.showModal();
    const here = levelsPanel.querySelector<HTMLElement>('[aria-current="true"]');
    here?.focus({ preventScroll: true });
    here?.scrollIntoView({ block: 'nearest' });
  };
  $('levels-open').addEventListener('click', () => openLevels($('levels-open')));
  $('levels-close').addEventListener('click', () => levelsPanel.close());
  levelsPanel.addEventListener('click', (e) => {
    if (e.target === levelsPanel) levelsPanel.close();
  });
  levelsPanel.addEventListener('close', () => {
    if (picked) (document.activeElement as HTMLElement | null)?.blur();
    else if (!levelsOpener.hidden) levelsOpener.focus({ preventScroll: true });
    picked = false;
  });

  const showResult = () => {
    shownResult = true;
    $('kb').hidden = true;
    sfx.setSlides({ drag: 0, ice: 0, banana: 0, scrape: 0, vacuum: 0 });
    sfx.setMotors(0);
    aim.enabled = false;
    aim.cancel();
    const fell = round.status === 'fell';
    const inputs = round.inputs;
    const xm = sim.data.xmat;
    const tiltX = xm[sim.pelvisBody * 9 + 2]!; // where the pelvis's up axis leans: +x is forward, +y is left
    const tiltY = xm[sim.pelvisBody * 9 + 5]!;
    const lv = current;
    const isLevel = lv.id !== 0;
    const heading = isLevel ? `Level ${lv.id}` : 'Free play';
    const lastInput = inputs[inputs.length - 1];
    const summary: RoundSummary = {
      won: fell,
      score: round.impulse,
      seconds: fell && round.fallTick !== null ? round.fallTick / config.sim.policyHz : round.seconds,
      delay: fell && round.fallTick !== null && lastInput && round.fallTick > lastInput.tick ? (round.fallTick - lastInput.tick) / config.sim.policyHz : undefined,
      items: inputs.map((i) => ({
        kind: kindOf(i),
        impulse: costOf(i),
        touched: force.touched(kindOf(i)),
        direction: directionOf(i),
        force: i.kind === 'push' ? Math.hypot(...i.force) : undefined,
      })),
      fellTo: fell ? (Math.abs(tiltX) >= Math.abs(tiltY) ? (tiltX > 0 ? 'front' : 'back') : tiltY > 0 ? 'left' : 'right') : undefined,
      maxActions: round.maxActions,
      robots: sim.robotCount,
      down: Array.from({ length: sim.robotCount }, (_, i) => sim.robot(i)).filter((r) => r.fallen).length,
    };
    $('r-unit').textContent = 'N·s';
    $('r-plate').hidden = false;
    lastLine = resultLine(summary, new Rng(round.seed ^ (trial * 2654435761)));
    lastRecord = recordOf(round, sim);
    videoReady = null;
    setLabel($('video-btn'), 'Save video');
    $<HTMLButtonElement>('video-btn').disabled = false;
    $('share-progress').hidden = true;
    $('video-btn').hidden = !(typeof MediaRecorder !== 'undefined' && 'captureStream' in HTMLCanvasElement.prototype);
    $('r-trial').textContent = heading;
    $('r-line').textContent = lastLine;
    const p = scaleOf(round.impulse);
    const plate = $<HTMLCanvasElement>('r-plate');
    drawPlate(plate.getContext('2d')!, 0, 0, plate.width, p);
    plate.setAttribute('aria-label', `A steel plate lit from one corner by ${round.impulse.toFixed(1)} of ${config.fullScale} N·s`);
    $('r-score').textContent = round.impulse.toFixed(1);
    // Free play: best of the fell rounds this session (sessionStorage only). A level: the best of the level, from the progress store.
    const counted = isLevel && sim.physics === 2 && store.isUnlocked(lv); // a level reached by a challenge link while it is still locked is practice only
    const rec: ResultSummary | null = counted ? store.recordResult(lv, round.status, round.impulse, round.used) : null;
    const stars = isLevel ? (rec ? rec.stars : starsFor(lv, round.status, tenth(round.impulse), round.used)) : 0;
    let best: number | null;
    let isBest: boolean;
    if (isLevel) {
      best = store.best(lv);
      isBest = rec?.isBest ?? false;
    } else {
      const prevBest = readBest();
      isBest = fell && (prevBest === null || round.impulse < prevBest);
      if (isBest) writeBest(round.impulse);
      best = isBest ? round.impulse : prevBest;
    }
    // the stars, one line on how the round stands, and which button leads on
    const starsEl = $('r-stars');
    const nextLv = isLevel ? levelById(lv.id + 1) : null;
    const imp = tenth(round.impulse);
    const facts: string[] = [];
    if (challenge) {
      const t = challenge.target;
      facts.push(
        !fell ? (t === null ? 'Neither robot fell.' : `Not beaten. The mark is ${t.toFixed(1)} N·s.`)
        : t === null ? 'You beat the challenge. Theirs never fell.'
        : imp < tenth(t) ? `You beat the challenge by ${(t - round.impulse).toFixed(1)} N·s.`
        : imp === tenth(t) ? 'A tie, to one decimal.'
        : `${(round.impulse - t).toFixed(1)} N·s over the challenge.`,
      );
    } else if (isLevel && fell) {
      if (stars === 3) facts.push(isBest ? 'Your best' : '');
      else if (stars > 0) facts.push(`${stars + 1} stars: ${lv.par[stars === 2 ? 'three' : 'two']} N·s`);
    } else if (!isLevel) facts.push(fell && isBest ? 'Your best' : '');
    if (best !== null && !(fell && isBest)) facts.push(`Best ${best.toFixed(1)} N·s`);
    if (isLevel) {
      // these two matter more than a best score: they go first
      if (!counted) facts.unshift(sim.physics === 1 ? 'An older link. No stars here.' : `Level ${lv.id} is still locked, so this is practice.`);
      else if (rec?.newlyUnlocked.length) facts.unshift(`Level ${rec.newlyUnlocked[0]} is open.`);
      else if (fell && stars > 0 && nextLv && !store.isUnlocked(nextLv)) facts.push(`Level ${nextLv.id}: ${lockReason(store, nextLv).replace(/^E/, 'e')}.`);
      else if (fell && stars > 0 && !nextLv && store.completed() === LEVELS.length) facts.push('That was the last level. It fell in all of them.');
    }
    const said = facts.filter(Boolean);
    const ruleText = said.map((f) => (/[.]$/.test(f) ? f : `${f}.`)).join(' '); // everything, for the announcement
    $('r-rule').textContent = said[0] ?? ''; // on the screen only the one that matters most

    // the force chart: what the simulation measured on the robot, compared with the best round before this one or the round to beat
    const newtons = forces.map((f) => f.newtons);
    const peak = peakOf(newtons);
    const before = readPeak(lv.id);
    const chart: ChartInput = {
      newtons,
      fallTick: round.fallTick,
      lastTick: lastInput?.tick ?? 0,
      last: summary.items.at(-1)?.kind ?? 'push',
      count: inputs.length,
      compare: challenge && challenge.peak > 0 ? { newtons: challenge.peak, label: 'to beat' } : before !== null ? { newtons: before, label: 'best' } : null,
    };
    $('r-chart').hidden = peak === 0;
    if (peak > 0) $('r-chart-title').textContent = chartTitle(chart);
    if (isBest && fell && peak > 0 && (counted || !isLevel)) writePeak(lv.id, peak);
    starsEl.hidden = !isLevel;
    starsEl.setAttribute('aria-label', `${stars} of 3 stars`);
    const slots = starsEl.querySelectorAll('.st');
    slots.forEach((sl) => sl.classList.remove('on'));
    for (let i = 0; i < stars; i++) {
      // the stars light one after another once the slip has settled (at once with reduced motion)
      if (reduceMotion.matches) slots[i]!.classList.add('on');
      else setTimeout(() => slots[i]?.classList.add('on'), 260 + i * 110);
    }
    const nextOpen = isLevel && counted && fell && stars > 0 && !!nextLv && store.isUnlocked(nextLv);
    const nextBtn = $<HTMLButtonElement>('next');
    nextBtn.hidden = !nextOpen;
    const againBtn = $<HTMLButtonElement>('again');
    againBtn.classList.toggle('quiet', nextOpen); // one ember button on the screen
    // an odd number of buttons: the first one takes the whole row
    const btns = Array.from(document.querySelectorAll<HTMLElement>('#result .actions button')).filter((b) => !b.hidden);
    btns.forEach((b, i) => b.classList.toggle('wide', i === 0 && btns.length % 2 === 1));
    // the resume point: the next level once this one has a star, else this level
    if (isLevel) writeLast(nextOpen ? nextLv!.id : lv.id);
    const resultEl = $('result');
    resultEl.hidden = false;
    if (typeof CSSStartingStyleRule === 'undefined' && !reduceMotion.matches) {
      // no @starting-style (older Firefox and Safari): hold the first frame with .pre, then let the CSS transition run
      resultEl.classList.add('pre');
      resultEl.getBoundingClientRect();
      requestAnimationFrame(() => resultEl.classList.remove('pre'));
    }
    $('dock').hidden = true;
    document.body.classList.add('is-result');
    viewer.setLookAhead(false);
    if (peak > 0) {
      const plot = $('r-chart-plot');
      plot.innerHTML = chartSvg(chart, 100, 100); // sizes the box; drawn again at its real size
      const box = plot.firstElementChild!;
      const paint = () => (plot.innerHTML = chartSvg(chart, plot.clientWidth, box.clientHeight || plot.clientHeight));
      paint();
    }
    resultEl.scrollTop = 0;
    layout();
    setTimeout(layout, 480); // measure again once the entrance has finished
    // the panel itself is silent; this is the one announcement of the outcome
    $('announce').textContent = `${heading}. ${round.impulse.toFixed(1)} newton-seconds used. ${lastLine} ${isLevel ? `${stars} of 3 stars. ` : ''}${ruleText}`;
    (nextOpen ? nextBtn : againBtn).focus({ preventScroll: true });
  };

  $('challenge-btn').addEventListener('click', async () => {
    if (!round.finished || (!lastRecord && !shift)) return;
    const rec = lastRecord;
    const url = `${location.origin}${location.pathname}${shift ? shiftToHash(shift.seed, shift.stopped) : challengeToHash({ v: rec!.v, level: rec!.level, seed: rec!.seed, inputs: [...rec!.inputs] })}`;
    const status = $('share-status');
    const box = $<HTMLInputElement>('share-link');
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) {
        await navigator.share({ title: config.title, text: shift ? `I stopped ${shift.stopped}. Same robots, your turn.` : rec!.result === 'fell' ? `Mine fell at ${rec!.score.toFixed(1)} N·s. Try with less.` : 'Mine is still standing. Try yours.', url });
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
    const prog = $('share-progress');
    prog.style.setProperty('--p', '0');
    prog.hidden = false;
    const res = await v.exportReplayVideo({
      record: lastRecord,
      sim,
      caption: { name: current.id ? `level-${current.id}` : 'free-play', score: round.impulse, line: lastLine },
      pacing: { holdSec: 5 },
      onProgress: (p: number) => {
        status.textContent = `Rendering video. ${Math.round(p * 100)}%`;
        prog.style.setProperty('--p', String(Math.max(0, Math.min(1, p))));
      },
    });
    prog.hidden = true;
    exporting = false;
    btn.disabled = false;
    $<HTMLButtonElement>('again').disabled = false;
    if (res.ok) {
      videoReady = { blob: res.blob, filename: res.filename };
      setLabel(btn, 'Save the video');
      status.textContent = `Video ready, ${(res.blob.size / 1e6).toFixed(1)} MB. Press again to save it.`;
    } else {
      status.textContent = res.error.code === 'aborted' ? '' : `Video not available. ${res.error.message}`;
    }
  });

  // Keyboard play: arrows pick direction and level, Enter applies.
  const kbText = () => {
    const lv = describeLevel(item, kb.level);
    return `${ITEM_LABEL[item]}: direction ${kb.angle}°${lv ? `, ${lv}` : ''}. Arrows change it, Enter applies.`;
  };
  const kbShow = () => {
    kb.touched = true;
    $('kb').hidden = false;
    $('kb').textContent = kbText();
    aim.showKeyboard(item, kb.angle, kb.level); // the arrow shows what Enter will do
  };
  const again = () => {
    if (exporting) return;
    if (shift) {
      startShift(shiftTarget > 0 ? shift.seed : randomSeed(), shiftTarget);
      return;
    }
    aim.enabled = true;
    start();
  };
  $('again').addEventListener('click', again);
  $('next').addEventListener('click', () => {
    const n = levelById(current.id + 1);
    if (n && store.isUnlocked(n)) go(n);
  });
  addEventListener('keydown', (e) => {
    // typing in the share-link field, or reading the About panel, is not game input
    if ((e.target as HTMLElement | null)?.tagName === 'INPUT' || aboutPanel.open || levelsPanel.open) return;
    // any game key on the start screen starts the game (Enter on the button does it by itself)
    if (waiting && !e.ctrlKey && !e.metaKey && !e.altKey && (ITEM_KEYS.includes(e.key) || e.key.startsWith('Arrow'))) begin(true);
    if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat && ITEM_KEYS.includes(e.key)) {
      const id = ITEM_ORDER[ITEM_KEYS.indexOf(e.key)];
      if (id && round.canUse(id) && !shownResult) selectItem(id);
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
        const up = Array.from({ length: sim.robotCount }, (_, i) => sim.robot(i));
        const id = sim.model.body(`${(up.find((x) => !x.fallen) ?? up[0]!).prefix}torso_link`).id;
        const torso = [sim.data.xpos[3 * id]!, sim.data.xpos[3 * id + 1]!, sim.data.xpos[3 * id + 2]!] as const;
        if (round.schedule(keyboardIntervention(item, kb.angle, kb.level, torso))) {
          aim.clearKeyboard();
          acted();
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
  /** The number beside the light: the impulse of the intervention that is glowing now. */
  const forceTag = $('force');
  const tagBodies = ['pelvis', 'torso_link', 'left_knee_link', 'right_knee_link', 'left_ankle_roll_link', 'right_ankle_roll_link', 'left_wrist_yaw_link', 'right_wrist_yaw_link'].map((n) => sim.model.body(`robot/${n}`).id);
  const showForceTag = (f: ForceFrame) => {
    const l = f.lights.at(-1);
    if (!l || l.ground || l.p < 0.02 || waiting) {
      forceTag.hidden = true;
      return;
    }
    const w = viewer.lightPosition(l);
    const at = viewer.worldScreen(w.x, w.y, w.z);
    forceTag.hidden = false;
    forceTag.textContent = `${l.impulse.toFixed(1)} N·s`;
    const wide = forceTag.offsetWidth;
    // beside the robot at the height of the light, or above the robot where there is no room beside it
    const pts = tagBodies.map((n) => viewer.bodyScreen(n));
    const edge = Math.max(...pts.map((q) => q.x)) + 36;
    const beside = edge + wide < innerWidth - 8;
    const x = Math.max(8, Math.min(innerWidth - wide - 8, beside ? edge : at.x - wide / 2));
    const y = Math.max(8, beside ? at.y - 10 : Math.min(...pts.map((q) => q.y)) - 72);
    forceTag.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    // the result lies above it: only over the free part of the picture
    const r = $('result');
    if (shownResult) {
      const b = r.getBoundingClientRect();
      if (at.y > b.top - 24 && x + wide > b.left) forceTag.hidden = true;
    }
  };
  const impulseEl = $('impulse');
  const lineEl = $('hud-line');
  const setText = (el: HTMLElement, text: string) => {
    if (el.textContent !== text) el.textContent = text;
  };
  /** Where the foremost robot that still stands is, metres along the walk. */
  const front = () => {
    let x = -Infinity;
    for (let i = 0; i < sim.robotCount; i++) if (!sim.robot(i).fallen) x = Math.max(x, sim.data.xpos[3 * sim.robot(i).pelvis]!);
    return Number.isFinite(x) ? x : 0;
  };
  const frame = async (now: number) => {
    requestAnimationFrame(frame);
    if (aboutPanel.open || levelsPanel.open) {
      // a dialog is open: the round waits behind it, silently
      sfx.setMotors(0);
      last = now;
      lastFrame = now;
      return;
    }
    const falling = round.fallTick !== null && round.tick < round.fallTick + SLOW.fallTicks;
    const pace = waiting ? 1 : falling ? SLOW.fall : aim.active && !round.finished ? SLOW.aim : 1;
    acc = Math.min(acc + ((now - last) / 1000) * speed * pace, 0.25);
    if (between) {
      between.wait -= (now - last) * speed;
      if (between.wait <= 0) afterShiftRound();
    }
    last = now;
    if (!busy) {
      busy = true;
      const t0 = performance.now();
      while (acc >= dt && !round.finished) {
        await round.step();
        viewer.push(sim);
        snapPoses();
        const f = extractContactEvents(sim, contacts);
        const pressed = force.step(round, f);
        forces.push(pressed);
        viewer.setForce(pressed);
        drawn = pressed;
        if (speed <= 1.5) {
          sfx.onEvents(f.events);
          sfx.setSlides(f.slide);
          sfx.setMotors(round.fallTick === null ? motorLevel() : 0); // after the fall: silence
          // the wind is a force applied by the sim, not a contact: sound it from the applied inputs
          for (; soundedInputs < round.inputs.length; soundedInputs++) {
            const i = round.inputs[soundedInputs]!;
            if (i.tick >= round.tick) break;
            if (i.kind === 'wind') sfx.wind(i.peak, i.ticks / config.sim.policyHz);
          }
          if (sim.underfoot.some((u) => u.item === 'jack')) sfx.jack();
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
    if (viewer.early(shownResult && !$('result').hidden)) return;
    if (round.finished && shownResult && (!shift || !$('result').hidden) && round.status === 'fell' && history.length > 2 && !reduceMotion.matches) {
      // Slow-motion loop of the fall behind the result panel. It never cuts: the recording is first wound back
      // from where the round ended (a quick rewind), then plays slowly, holds on the end and winds back again.
      const [a, b] = replayRange();
      const secs = Math.min(0.1, (now - lastFrame) / 1000);
      if (replayI < 0) {
        rewindPos = history.length - 1;
        replayT = 0;
        replayI = 0;
      }
      let pos: number;
      if (rewindPos >= 0) {
        rewindPos -= secs * config.sim.policyHz * REWIND_SPEED;
        if (rewindPos <= a) {
          rewindPos = -1;
          replayT = -REPLAY_LEAD;
          pos = a;
        } else pos = rewindPos;
      } else {
        replayT += secs * config.sim.policyHz * REPLAY_SLOW;
        if (a + replayT > b + REPLAY_HOLD) {
          rewindPos = b;
          replayT = 0;
        }
        pos = Math.min(a + Math.max(0, replayT), b);
      }
      const i = Math.max(0, Math.min(Math.floor(pos), history.length - 2));
      viewer.push(framePoses(history[i]!));
      viewer.push(framePoses(history[i + 1]!));
      drawn = forces[i + 1] ?? NO_FORCE;
      viewer.setForce(drawn);
      viewer.draw(Math.min(pos - i, 0.999));
    } else viewer.draw(round.finished ? 1 : acc / dt);
    lastFrame = now;
    setText(impulseEl, (shift ? (shownResult ? shift.left : Math.max(0, round.left)) : round.impulse).toFixed(1));
    if (shift && !shownResult && round.fallTick === null) setText(lineEl, `${Math.max(0, shift.line - front()).toFixed(1)} m to the line`);
    showForceTag(drawn);
    syncBar();
    if (round.finished && !shownResult) {
      if (waiting) start(); // nobody has started yet: it simply walks on
      else if (shift) endShiftRound();
      else showResult();
    }
  };

  // fade the loading screen out quickly, then take it away (no fade under reduced motion)
  const loading = $('loading');
  if (reduceMotion.matches) loading.remove();
  else {
    loading.classList.add('done');
    setTimeout(() => loading.remove(), 420);
  }
  // which level the page opens on: a challenge link's level, a #l= link, the level the player left off at, else the first one still open
  const firstOpen = () => LEVELS.find((l) => store.isUnlocked(l) && store.stars(l) === 0) ?? LEVELS[0]!;
  const opening = (): Level => {
    if (challenge) return challenge.level;
    const linked = levelFromHash(location.hash);
    if (linked) {
      if (linked.id === 0 || store.isUnlocked(linked)) return linked;
      banner('notice', null, `Level ${linked.id} is locked. ${lockReason(store, linked)}.`);
    }
    if (fixedSeed !== null) return FREE_PLAY;
    const last = readLast();
    const lv = last === null ? null : levelById(last);
    if (lv && (lv.id === 0 || store.isUnlocked(lv))) return lv;
    return firstOpen();
  };
  start(opening());
  const askedShift = shiftFromHash(location.hash);
  if (askedShift) startShift(askedShift.seed, askedShift.stopped);
  requestAnimationFrame(frame);

  // Test hook for Playwright: only with ?hook. Not used by the game itself.
  if (params.has('hook')) {
    (window as unknown as Record<string, unknown>).btr = {
      round,
      sim,
      viewer,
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
      shift: () => shift,
      store,
      level: () => current.id,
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
  const msg = `Something went wrong. ${e instanceof Error ? e.message : String(e)}`;
  const stage = document.getElementById('loading-stage');
  if (stage) stage.textContent = msg;
  else if (el) el.textContent = msg;
  el?.classList.add('error');
  console.error(e);
});
