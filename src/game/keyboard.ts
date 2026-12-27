/**
 * Keyboard play: the pointer gestures have a keyboard equivalent. Arrow keys choose a direction and a
 * level, Enter applies. Pure: turns (item, angle, level, torso position) into the same intervention the
 * pointer gesture would produce, through the shared builders in items.ts.
 */
import { bowlOf, isThrown, pushOf, placeOf, swingOf, SWING_TIME, throwOf, vacuumOf, windOf, type ItemId } from './items';
import type { NewIntervention } from './round';

export const ANGLE_STEP = 15;
export const LEVEL_STEP = 0.1;

/** What the up/down keys mean for an item. */
export const LEVEL_NAME: Record<ItemId, string> = {
  push: 'strength', wind: 'strength (fixed)', banana: 'distance ahead', ice: 'distance ahead', vacuum: 'distance',
  ball: 'height', cake: 'height', fish: 'height', pan: 'height', bowl: 'distance', crate: 'distance ahead', bar: 'distance ahead', jack: 'distance ahead', swing: 'distance ahead',
};

/** Direction the effect travels: 0 degrees is along the robot's walking direction, 90 is to its left, 180 head-on. */
export const directionOf = (angleDeg: number): [number, number] => {
  const a = (angleDeg * Math.PI) / 180;
  return [Math.cos(a), Math.sin(a)];
};

export function keyboardIntervention(item: ItemId, angleDeg: number, level: number, torso: readonly [number, number, number]): NewIntervention {
  const dir = directionOf(angleDeg);
  const [tx, ty] = torso;
  switch (item) {
    case 'push': return pushOf('robot/torso_link', dir, level);
    case 'wind': return windOf(dir);
    case 'banana':
    case 'ice':
    case 'crate':
    case 'bar':
    case 'jack': return placeOf(item, tx + 0.3 + level * 1.3, ty, 0);
    case 'swing': return swingOf(tx + 0.6 * SWING_TIME + (level - 0.5) * 0.6, ty, dir);
    case 'bowl': {
      const d = 1.2 + level * 1.0;
      return bowlOf(tx - dir[0] * d, ty - dir[1] * d, dir);
    }
    case 'vacuum': {
      const d = 1.2 + level * 1.0;
      return vacuumOf(tx - dir[0] * d, ty - dir[1] * d, dir);
    }
    default:
      if (!isThrown(item)) throw new Error(item);
      return throwOf(item, [tx + 0.15, ty, 0.3 + level * 0.8], dir);
  }
}

export const describeLevel = (item: ItemId, level: number): string =>
  item === 'wind' ? '' : `${LEVEL_NAME[item]} ${Math.round(level * 100)}%`;
