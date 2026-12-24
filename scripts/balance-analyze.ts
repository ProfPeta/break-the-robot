/**
 * Turn .tools/balance-data.json into tables, and tune the fixed item costs so that no item is always
 * the cheapest way to win: every item should be the cheapest winner in a fair share of the scenarios
 * it can solve. Prints suggested costs; they are then written into src/config.ts by hand.
 */
import { readFileSync } from 'node:fs';
import { config } from '../src/config';

type Row = { scen: number; item: string; fell: boolean; cost: number; fellAt: number | null; minUp: number };
const rows: Row[] = JSON.parse(readFileSync('.tools/balance-data.json', 'utf8'));
const items = [...new Set(rows.map((r) => r.item))];
const scens = [...new Set(rows.map((r) => r.scen))];
const fixed = items.filter((i) => i !== 'push');
const costs: Record<string, number> = Object.fromEntries(fixed.map((i) => [i, (config.items as Record<string, { cost: number }>)[i]!.cost]));
if (process.env.COSTS) Object.assign(costs, JSON.parse(process.env.COSTS));

const wins = (item: string, scen: number) => rows.filter((r) => r.item === item && r.scen === scen && r.fell);
const price = (item: string, scen: number): number | null => {
  const w = wins(item, scen);
  if (!w.length) return null;
  return item === 'push' ? Math.min(...w.map((r) => r.cost)) : costs[item]!;
};
const shares = () => {
  const cheapest: Record<string, number> = Object.fromEntries(items.map((i) => [i, 0]));
  let solvable = 0;
  for (const s of scens) {
    const options = items.map((i) => [i, price(i, s)] as const).filter((o): o is [string, number] => o[1] !== null);
    if (!options.length) continue;
    solvable++;
    options.sort((a, b) => a[1] - b[1]);
    cheapest[options[0]![0]]!++;
  }
  return { cheapest, solvable };
};

const report = (title: string) => {
  const { cheapest, solvable } = shares();
  console.log(`\n${title}`);
  console.log('item     use-success  scenarios-solvable  cost    cheapest-winner share');
  for (const i of items) {
    const rs = rows.filter((r) => r.item === i);
    const ok = rs.filter((r) => r.fell).length;
    const solv = scens.filter((s) => wins(i, s).length).length;
    const c = i === 'push' ? `${Math.min(...rs.filter((r) => r.fell).map((r) => r.cost), 999).toFixed(0)}+` : String(costs[i]!.toFixed(1));
    console.log(`${i.padEnd(8)} ${((100 * ok) / rs.length).toFixed(0).padStart(5)}%      ${String(solv).padStart(3)}/${scens.length}              ${c.padStart(6)}   ${String(cheapest[i]).padStart(3)}/${solvable} (${((100 * cheapest[i]!) / solvable).toFixed(0)}%)`);
  }
};
report('with the costs currently in config.ts');

// iterate: raise the cost of items that win too often, lower it for items that never do
const targetShare = 1 / items.length;
for (let it = 0; it < (process.env.NOTUNE ? 0 : 200); it++) {
  const { cheapest, solvable } = shares();
  let moved = false;
  for (const i of fixed) {
    const share = cheapest[i]! / solvable;
    if (share > targetShare * 1.25) { costs[i]! *= 1.04; moved = true; }
    else if (share < targetShare * 0.6 && costs[i]! > 2) { costs[i]! *= 0.96; moved = true; }
  }
  if (!moved) break;
}
for (const i of fixed) costs[i] = Math.round(costs[i]!);
report('after tuning (rounded)');
console.log('\nsuggested costs:', JSON.stringify(costs));
