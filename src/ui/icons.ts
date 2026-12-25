/**
 * Inline line icons, drawn for this game: black 2 px strokes, square caps, mitred joins, no icon library.
 * Item icons use a 24 px box, gesture pictograms a 32 px box. `.a` paths take the yellow accent fill
 * (see `.ico` in style.css), `.s` shapes are solid ink. Everything is decoration: the buttons carry the words.
 */
import type { ItemId } from '../game/items';

const NS = 'http://www.w3.org/2000/svg';

/** Builds an `<svg class="ico">` from static markup in this file (never from user input). */
export function icon(inner: string, size = 24, box = 24, cls = ''): SVGSVGElement {
  const t = document.createElement('template');
  t.innerHTML = `<svg xmlns="${NS}" class="ico ${cls}" viewBox="0 0 ${box} ${box}" width="${size}" height="${size}" aria-hidden="true" focusable="false">${inner}</svg>`;
  return t.content.firstElementChild as SVGSVGElement;
}

export const ITEM_ICON: Record<ItemId, string> = {
  // an arrow into a body
  push: '<path d="M2 12h10M8 8l4 4-4 4"/><path class="a" d="M16 6h5v12h-5z"/>',
  // three streamlines with curled ends
  wind: '<path d="M3 8h10a3 3 0 1 0-3-3"/><path d="M3 13h14a3 3 0 1 1-3 3"/><path d="M3 18h7"/>',
  // a crescent with a stalk
  banana: '<path class="a" d="M3 7c1 8 7 13 18 7l-1.5-3.5C13 14 8 11 7.5 5z"/><path d="M3 7l2-4"/>',
  // a slab of ice: top face, front, side
  ice: '<path class="a" d="M3 11l6-5h12l-6 5z"/><path d="M3 11v7h12v-7M15 18l6-5V6"/>',
  // a robot vacuum seen from above
  vacuum: '<circle cx="12" cy="12" r="9"/><circle class="a" cx="12" cy="12" r="3.5"/><path d="M12 3v2.5M3.5 12H6M18 12h2.5"/>',
  // a ball with panel seams
  ball: '<circle class="a" cx="12" cy="12" r="9"/><path d="M12 3v18M5.5 5.8c4 3 4 9.4 0 12.4M18.5 5.8c-4 3-4 9.4 0 12.4"/>',
  // a slice of cake, side view, with a frosting band
  cake: '<path class="a" d="M3 11l18-4v4L3 15z"/><path d="M3 11v8h18V7M3 15v4"/><path d="M13 7.5l1-4"/>',
  // a fish facing left
  fish: '<path class="a" d="M2 12c4-6 10-6 14-1l5-4v10l-5-4c-4 5-10 5-14-1z"/><circle class="s" cx="7" cy="11" r="1"/>',
  // a frying pan seen from above
  pan: '<circle class="a" cx="9" cy="12" r="7"/><circle cx="9" cy="12" r="3"/><path d="M16 10.5h6.5v3H16"/>',
};

export type Gesture = 'drag-body' | 'drag-direction' | 'tap-floor' | 'drag-floor' | 'drag-aim';

/** Pictograms for the hint strip: what the hand does. */
export const GESTURE_ICON: Record<Gesture, string> = {
  // press on the robot, drag away
  'drag-body': '<circle cx="8" cy="6.5" r="3"/><path d="M5 12h6v9H5zM6.5 21v6M9.5 21v6"/><path d="M14 16h13M22 11l5 5-5 5"/>',
  // drag anywhere
  'drag-direction': '<circle class="s" cx="6" cy="16" r="2.5"/><path d="M10 16h17M21 10l6 6-6 6"/>',
  // tap
  'tap-floor': '<circle class="s" cx="16" cy="16" r="3"/><circle cx="16" cy="16" r="8"/><path d="M16 1.5v3M16 27.5v3M1.5 16h3M27.5 16h3"/>',
  // press on the floor, drag along it
  'drag-floor': '<path d="M3 27h26"/><circle class="s" cx="7" cy="19" r="2.5"/><path d="M11 19h16M21 13l6 6-6 6"/>',
  // press on the target, drag the way it flies
  'drag-aim': '<circle cx="9" cy="17" r="7"/><circle class="s" cx="9" cy="17" r="2.5"/><g transform="rotate(-24 9 17)"><path d="M12 17h16M23 12l5 5-5 5"/></g>',
};

export const UI_ICON = {
  note: '<path d="M9 17V5l11-2v12"/><circle class="s" cx="6.5" cy="17.5" r="3"/><circle class="s" cx="17.5" cy="15.5" r="3"/>',
  speakerOn: '<path class="a" d="M3 9h4l5-4v14l-5-4H3z"/><path d="M16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12"/>',
  speakerOff: '<path d="M3 9h4l5-4v14l-5-4H3z"/><path d="M16 9l5 6M21 9l-5 6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><circle class="s" cx="12" cy="7.5" r="1.3"/>',
  again: '<path d="M20 12a8 8 0 1 1-2.5-5.8"/><path d="M20 3.5v5h-5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  film: '<path d="M3 5h18v14H3z"/><path class="s" d="M10 9l5 3-5 3z"/>',
  close: '<path d="M5 5l14 14M19 5L5 19"/>',
  // a checklist sheet: the protocol (level select)
  protocol: '<path d="M5 3h14v18H5z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  // a padlock
  lock: '<path d="M5 11h14v10H5z"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  next: '<path d="M4 12h14M13 7l5 5-5 5"/><path d="M21 5v14"/>',
  // a five-point star; `.a` takes the fill (yellow when earned, paper when empty)
  star: '<path class="a" d="M12 2.5l2.9 6.4 7 .7-5.3 4.7 1.6 6.9L12 17.5 5.8 21.2l1.6-6.9L2.1 9.6l7-.7z"/>',
} as const;
