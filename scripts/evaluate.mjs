// Walk-forward backtest + stocking simulation for a whole dataset.
//
//   node scripts/evaluate.mjs dev                 -> eval/dev_results.json
//   node scripts/evaluate.mjs holdout --first-run -> eval/holdout_first_run.json (only once!)
//   node scripts/evaluate.mjs holdout             -> prints results, writes nothing

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { evaluateDataset } from './eval_lib.mjs';

const which = process.argv[2] || 'dev';
const files = {
  dev: ['data/sample_sales.csv', 'data/sample_products.csv', 'eval/dev_results.json'],
  holdout: ['data/holdout_sales.csv', 'data/holdout_products.csv', 'eval/holdout_first_run.json'],
}[which];
if (!files) throw new Error('usage: evaluate.mjs dev|holdout [--first-run]');

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const t0 = performance.now();
const result = evaluateDataset(read(files[0]), read(files[1]));
const seconds = (performance.now() - t0) / 1000;

const pct = (v) => (v === null ? '  n/a ' : (100 * v).toFixed(1).padStart(5) + '%');
console.log(`\n${which}: ${result.products} products, ${result.weeks} weeks, backtest = last ${result.settings.testWeeks} weeks, scored 1-${result.settings.scoreHorizon} weeks ahead  (${seconds.toFixed(1)} s)`);
console.log('model                     WAPE    MAPE    bias   beats naive on');
for (const [m, r] of Object.entries(result.models)) {
  console.log(`${m.padEnd(22)} ${pct(r.wape)}  ${pct(r.mape)}  ${pct(r.bias)}   ${r.skusBetterThanNaive}/${result.products}`);
}
console.log('\nstocking simulation (target service level ' + result.settings.serviceLevel * 100 + '%)');
for (const [p, s] of Object.entries(result.simulation)) {
  console.log(`${p.padEnd(14)} fill rate ${pct(s.fillRate)}  stock-out weeks ${pct(s.stockoutWeekShare)}  avg cover ${s.avgWeeksOfCover.toFixed(2)} wks  avg stock value AED ${s.avgStockValue.toFixed(0)}`);
}

const out = new URL(files[2], root);
if (which === 'dev') {
  writeFileSync(out, JSON.stringify(result, null, 2) + '\n');
  console.log('\nwrote ' + files[2]);
} else if (process.argv.includes('--first-run')) {
  if (existsSync(out)) throw new Error(files[2] + ' already exists: the held-out set is only run once.');
  writeFileSync(out, JSON.stringify({ ranAt: new Date().toISOString(), ...result }, null, 2) + '\n');
  console.log('\nwrote ' + files[2]);
}
