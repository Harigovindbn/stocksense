// Per-product breakdown of the held-out first run (reads the stored result,
// does not re-tune anything). node scripts/analyse_holdout.mjs -> eval/holdout_analysis.json
import { readFileSync, writeFileSync } from 'node:fs';
const r = JSON.parse(readFileSync(new URL('../eval/holdout_first_run.json', import.meta.url), 'utf8'));
const rows = r.perSku.map((p) => ({ ...p, ssFill: p.sim.stocksense.fillRate, rtFill: p.sim.rule_of_thumb.fillRate }));
const out = {
  worseThanNaive: rows.filter((p) => p.autoWape !== null && p.naiveWape !== null && p.autoWape >= p.naiveWape).map((p) => p.sku + ' ' + p.name),
  worstWape: [...rows].filter((p) => p.autoWape !== null).sort((a, b) => b.autoWape - a.autoWape).slice(0, 8).map((p) => ({ sku: p.sku, name: p.name, autoWape: p.autoWape, naiveWape: p.naiveWape, bias: p.autoBias, model: p.lastChosen })),
  lowestFill: [...rows].filter((p) => p.ssFill !== null).sort((a, b) => a.ssFill - b.ssFill).slice(0, 6).map((p) => ({ sku: p.sku, name: p.name, ssFill: p.ssFill, rtFill: p.rtFill })),
  notBacktested: rows.filter((p) => p.autoWape === null).map((p) => p.sku),
  withinTargetFill: rows.filter((p) => p.ssFill !== null && p.ssFill >= 0.95).length,
  products: rows.length,
};
writeFileSync(new URL('../eval/holdout_analysis.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out, null, 2));
