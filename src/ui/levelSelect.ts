/**
 * The level select (the "Levels" dialog): a summary line, four chapters of three rows, and free play.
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
  sum.textContent = `${done} / ${LEVELS.length} levels, ${store.totalStars()} / ${LEVELS.length * 3} stars`;
  const note = document.getElementById('lv-note')!;
  note.hidden = store.persistent;
  note.textContent = store.persistent ? '' : 'Progress cannot be saved in this browser. It lasts until this tab is closed.';

  const host = document.getElementById('lv-chapters')!;
  let lockedSeen = false; // only the next closed level explains itself; the others do when they are focused or pressed
  host.replaceChildren(
    ...CHAPTERS.map((c) => {
      const open = store.isChapterUnlocked(c.id);
      const sec = el('section', open ? 'chapter' : 'chapter shut');
      sec.setAttribute('aria-labelledby', `chap-${c.id}`);
      const h = el('h3', '', c.title);
      h.id = `chap-${c.id}`;
      let brief = '';
      if (!open) {
        const first = levelById(c.levels[0]!)!;
        if (starsNeeded(store.get(), first) > 0) brief = `Opens at ${plural(c.minStars, 'star', 'stars')}.`;
      }
      sec.append(h);
      if (brief) sec.append(el('p', '', brief));
      const grid = el('div', 'tiles');
      for (const id of c.levels) {
        const lv = levelById(id)!;
        const ok = store.isUnlocked(lv);
        const best = store.best(lv);
        const b = el('button', ok ? 'tile' : lockedSeen ? 'tile locked' : 'tile locked first');
        lockedSeen ||= !ok;
        b.type = 'button';
        b.dataset.level = String(id);
        if (!ok) b.setAttribute('aria-disabled', 'true');
        if (lv.id === current) b.setAttribute('aria-current', 'true');
        b.append(el('span', 'n', String(id)), el('span', 't', lv.title));
        if (ok) b.append(starRow(store.stars(lv), 18), el('span', 'bv', best === null ? '' : `${best.toFixed(1)} N·s`));
        else b.append(el('span', 'why', lockReason(store, lv)));
        if (ok) b.addEventListener('click', () => opt.onPick(lv));
        grid.append(b);
      }
      sec.append(grid);
      return sec;
    }),
  );
  const free = document.getElementById('lv-free')!;
  if (current === 0) free.setAttribute('aria-current', 'true');
  else free.removeAttribute('aria-current');
  free.onclick = () => opt.onFree();
}
