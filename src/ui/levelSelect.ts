/**
 * The level select (the "Protocol" dialog): a summary line, four chapters of three tiles, and free play.
 * Pure DOM building from the progress store; main.ts opens the dialog and starts the level a tile names.
 */
import { CHAPTERS, LEVELS, levelById, type Level } from '../game/levels';
import { starsNeeded } from '../game/progress';
import type { ProgressStore } from '../game/progress';
import { UI_ICON, icon } from './icons';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

/** Three star slots; `n` of them are filled. */
export function starRow(n: number, size = 18): HTMLElement {
  const row = el('span', 'stars3');
  row.setAttribute('role', 'img');
  row.setAttribute('aria-label', `${n} of 3 stars`);
  for (let i = 0; i < 3; i++) {
    const s = el('span', i < n ? 'st on' : 'st');
    s.append(icon(UI_ICON.star, size));
    row.append(s);
  }
  return row;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Why a level is closed, in one short line. */
export function lockReason(store: ProgressStore, level: Level): string {
  const { after } = level.unlock;
  if (after !== null && store.stars(levelById(after)!) < 1) return `Earn 1 star on level ${after}`;
  const need = starsNeeded(store.get(), level);
  return need > 0 ? `Earn ${plural(need, 'more star', 'more stars')} in total` : 'Locked';
}

export interface LevelSelectOptions {
  store: ProgressStore;
  /** Level that is being played now (0 = free play). */
  current: number;
  /** A tile was chosen: only open levels call this. */
  onPick: (level: Level) => void;
  onFree: () => void;
}

/** Fill the dialog body. Called each time the dialog opens, so the numbers are always current. */
export function renderLevelSelect(opt: LevelSelectOptions): void {
  const { store, current } = opt;
  const sum = document.getElementById('lv-summary')!;
  const done = store.completed();
  sum.replaceChildren(
    el('span', 'k', 'Stars'), el('b', '', `${store.totalStars()} / ${LEVELS.length * 3}`),
    el('span', 'k', 'Completed'), el('b', '', `${done} / ${LEVELS.length}`),
    el('span', 'k', 'Total'), el('b', '', done ? `${store.totalScore().toFixed(1)} N·s` : 'none yet'),
  );
  const note = document.getElementById('lv-note')!;
  note.hidden = store.persistent;
  note.textContent = store.persistent ? '' : 'Progress cannot be saved in this browser. It lasts until this tab is closed.';

  const host = document.getElementById('lv-chapters')!;
  host.replaceChildren(
    ...CHAPTERS.map((c) => {
      const open = store.isChapterUnlocked(c.id);
      const sec = el('section', open ? 'chapter' : 'chapter shut');
      sec.setAttribute('aria-labelledby', `chap-${c.id}`);
      const head = el('div', 'ch-head');
      const h = el('h3');
      h.id = `chap-${c.id}`;
      h.append(el('span', 'k', `Chapter ${c.id}`), document.createTextNode(' '), el('span', 'ct', c.title));
      head.append(h);
      if (!open) {
        const first = levelById(c.levels[0]!)!;
        const need = starsNeeded(store.get(), first);
        const why = need > 0 ? `${plural(c.minStars, 'star', 'stars')} in total opens it` : lockReason(store, first);
        head.append(el('span', 'why', why));
      }
      sec.append(head, el('p', 'cb', c.brief));
      const grid = el('div', 'tiles');
      for (const id of c.levels) {
        const lv = levelById(id)!;
        const ok = store.isUnlocked(lv);
        const stars = store.stars(lv);
        const best = store.best(lv);
        const b = el('button', ['tile', ok ? '' : 'locked', lv.id === current ? 'cur' : ''].filter(Boolean).join(' '));
        b.type = 'button';
        b.dataset.level = String(id);
        if (!ok) b.setAttribute('aria-disabled', 'true');
        if (lv.id === current) b.setAttribute('aria-current', 'true');
        const top = el('span', 'tt');
        top.append(el('span', 'n', String(id).padStart(2, '0')), el('span', 't', lv.title));
        const bot = el('span', 'tb');
        if (ok) bot.append(starRow(stars, 16), el('span', 'bv', best === null ? 'no result' : `${best.toFixed(1)} N·s`));
        else bot.append(icon(UI_ICON.lock, 16), el('span', 'why', lockReason(store, lv)));
        b.append(top, bot);
        if (ok) b.addEventListener('click', () => opt.onPick(lv));
        grid.append(b);
      }
      sec.append(grid);
      return sec;
    }),
  );
  const free = document.getElementById('lv-free')!;
  free.classList.toggle('cur', current === 0);
  if (current === 0) free.setAttribute('aria-current', 'true');
  else free.removeAttribute('aria-current');
  free.onclick = () => opt.onFree();
}
