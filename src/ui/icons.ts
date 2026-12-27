/**
 * Inline line icons, drawn for this game: thin strokes in the color of the text, no icon library.
 * Item icons use a 24 px box. `.s` shapes are solid (see `.ico` in style.css). Everything is decoration: the buttons carry the words.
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
  push: '<path d="M2 12h10M8 8l4 4-4 4"/><path d="M16 6h5v12h-5z"/>',
  // three streamlines with curled ends
  wind: '<path d="M3 8h10a3 3 0 1 0-3-3"/><path d="M3 13h14a3 3 0 1 1-3 3"/><path d="M3 18h7"/>',
  // a crescent with a stalk
  banana: '<path d="M3 7c1 8 7 13 18 7l-1.5-3.5C13 14 8 11 7.5 5z"/><path d="M3 7l2-4"/>',
  // a slab of ice: top face, front, side
  ice: '<path d="M3 11l6-5h12l-6 5z"/><path d="M3 11v7h12v-7M15 18l6-5V6"/>',
  // a robot vacuum seen from above
  vacuum: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.5"/><path d="M12 3v2.5M3.5 12H6M18 12h2.5"/>',
  // a ball with panel seams
  ball: '<circle cx="12" cy="12" r="9"/><path d="M12 3v18M5.5 5.8c4 3 4 9.4 0 12.4M18.5 5.8c-4 3-4 9.4 0 12.4"/>',
  // a slice of cake, side view, with a frosting band
  cake: '<path d="M3 11l18-4v4L3 15z"/><path d="M3 11v8h18V7M3 15v4"/><path d="M13 7.5l1-4"/>',
  // a fish facing left
  fish: '<path d="M2 12c4-6 10-6 14-1l5-4v10l-5-4c-4 5-10 5-14-1z"/><circle class="s" cx="7" cy="11" r="1"/>',
  // a frying pan seen from above
  // a bowling ball with its three holes
  bowl: '<circle cx="12" cy="12" r="9"/><circle class="s" cx="13" cy="7.5" r="1"/><circle class="s" cx="16.5" cy="9" r="1"/><circle class="s" cx="14" cy="11" r="1"/>',
  // a crate, front view
  crate: '<path d="M3 5h18v14H3z"/><path d="M3 9.7h18M3 14.3h18M7 5v14M17 5v14"/>',
  // a bar on two feet
  bar: '<path d="M2 11h20"/><path d="M5 11v7M19 11v7M3 18h4M17 18h4"/>',
  // a plate pushed up by a piston
  jack: '<path d="M4 9h16"/><path d="M12 9v8M8.5 17h7v3h-7z"/><path d="M6 5l-2 1.5M18 5l2 1.5"/>',
  // a weight on a cable
  swing: '<path d="M4 3h8M8 3l7 10"/><circle cx="17" cy="16.5" r="4.5"/>',
  pan: '<circle cx="9" cy="12" r="7"/><circle cx="9" cy="12" r="3"/><path d="M16 10.5h6.5v3H16"/>',
};

export const UI_ICON = {
  close: '<path d="M5 5l14 14M19 5L5 19"/>',
  // a five-point star: an outline, filled when earned
  star: '<path d="M12 2.5l2.9 6.4 7 .7-5.3 4.7 1.6 6.9L12 17.5 5.8 21.2l1.6-6.9L2.1 9.6l7-.7z"/>',
} as const;
