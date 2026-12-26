/**
 * The force chart on the result: newtons on the robot over time, from the first intervention to just after the fall.
 * The line takes its color from the pressure scale by its height (the same scale as the light), the peak carries its number,
 * and a dashed white line marks the peak of the best round, or of the round to beat. Pure: returns SVG markup and a title.
 */
import { config } from '../config';
import { RAMP } from '../render/pressure';

export interface ChartInput {
  /** The player's force in every control step, newtons. The ground is not in it. */
  newtons: readonly number[];
  fallTick: number | null;
  /** Tick of the last intervention, and what it was. */
  lastTick: number;
  last: string;
  count: number;
  /** Peak to compare with, and whose it is. */
  compare: { newtons: number; label: string } | null;
}

const HZ = config.sim.policyHz;
const FULL_N = (config.fullScale * HZ) / config.push.ticks;

export const peakOf = (newtons: readonly number[]): number => newtons.reduce((a, b) => Math.max(a, b), 0);

export function chartTitle(c: ChartInput): string {
  if (c.fallTick === null) return `It took ${Math.round(peakOf(c.newtons))} N at the peak and stayed up`;
  const t = ((c.fallTick - c.lastTick) / HZ).toFixed(1);
  return `It fell ${t} seconds after the ${c.count > 1 ? 'last ' : ''}${c.last}`;
}

export function chartSvg(c: ChartInput, w: number, h: number): string {
  const peak = peakOf(c.newtons);
  const at = c.newtons.indexOf(peak);
  const firstForce = c.newtons.findIndex((n) => n > 0);
  let lastForce = c.newtons.length - 1;
  while (lastForce > 0 && !(c.newtons[lastForce]! > 0)) lastForce--;
  const a = Math.max(0, firstForce - 15);
  const b = Math.max(a + 40, Math.min(c.newtons.length - 1, (c.fallTick ?? lastForce) + 25));
  const top = 20;
  const base = h - 20;
  const max = Math.max(peak, c.compare?.newtons ?? 0, 1) * 1.04;
  const X = (t: number) => ((t - a) / (b - a)) * w;
  const Y = (n: number) => base - (n / max) * (base - top);
  const f = (v: number) => v.toFixed(1);
  let d = '';
  for (let t = a; t <= b; t++) d += `${d ? 'L' : 'M'}${f(X(t))} ${f(Y(c.newtons[t] ?? 0))}`;
  const stops = RAMP.map(([p, col]) => `<stop offset="${p}" stop-color="${col}"/>`).join('');
  // the number stands beside the end of the peak, however long the peak lasts
  let end = at;
  while (end < b && (c.newtons[end + 1] ?? 0) >= peak * 0.97) end++;
  const px = X(end);
  const right = px > w - 70;
  const lx = right ? X(at) - 8 : px + 8;
  // the two numbers must not lie on each other
  const cmp = c.compare;
  const cy = cmp ? Y(cmp.newtons) : 0;
  const cmpLeft = px > w / 2;
  const marks: string[] = [];
  if (c.fallTick !== null && c.fallTick <= b) {
    const x = X(c.fallTick);
    marks.push(`<line x1="${f(x)}" x2="${f(x)}" y1="${base - 8}" y2="${base + 4}" class="tick"/><text x="${f(Math.min(w - 50, Math.max(36, x)))}" y="${h - 4}" text-anchor="middle">fall</text>`);
  }
  return `<svg viewBox="0 0 ${w} ${h}" aria-hidden="true" focusable="false"><defs><linearGradient id="force-ramp" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${f(Y(0))}" y2="${f(Y(FULL_N))}">${stops}</linearGradient></defs>
<line x1="0" x2="${w}" y1="${base}" y2="${base}" class="base"/>
${cmp ? `<line x1="0" x2="${w}" y1="${f(cy)}" y2="${f(cy)}" class="cmp"/><text x="${cmpLeft ? 0 : w}" y="${f(cy - 5)}" text-anchor="${cmpLeft ? 'start' : 'end'}" class="peak">${cmp.label} ${Math.round(cmp.newtons)} N</text>` : ''}
<path d="${d}" class="under"/><path d="${d}" class="line" stroke="url(#force-ramp)"/>
<text x="${f(lx)}" y="${f(Math.max(12, Y(peak) + (cmp && Math.abs(cy - Y(peak)) < 16 && cy <= Y(peak) ? 18 : 4)))}" text-anchor="${right ? 'end' : 'start'}" class="peak">${Math.round(peak)} N</text>
${marks.join('')}</svg>`;
}
