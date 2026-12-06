// Shared evaluation code (used by evaluate.mjs and by the tests that check
// the stored results still reproduce exactly).

import {
  parseCSV,
  loadDataset,
  backtest,
  finalize,
  mergeAcc,
  emptyAcc,
  simulatePolicy,
  summarizeSims,
  MODELS,
  BACKTEST,
} from '../src/engine.js';

const round = (v, d = 4) => (v === null || v === undefined ? null : Math.round(v * 10 ** d) / 10 ** d);

export function evaluateDataset(salesText, productsText, { serviceLevel = 0.95 } = {}) {
  const ds = loadDataset(parseCSV(salesText), parseCSV(productsText));
  const models = [...Object.keys(MODELS), 'auto'];
  const total = Object.fromEntries(models.map((m) => [m, emptyAcc()]));
  const better = Object.fromEntries(models.map((m) => [m, 0]));
  const perSku = [];
  const sims = { stocksense: [], rule_of_thumb: [] };
  const stockValue = { stocksense: 0, rule_of_thumb: 0 };
  const chosenCount = {};
  for (const item of ds.weekly.skus) {
    const bt = backtest(item.series);
    const p = ds.products.get(item.sku) || {};
    const naive = finalize(bt.acc.naive);
    for (const m of models) {
      total[m] = mergeAcc(total[m], bt.acc[m]);
      const r = finalize(bt.acc[m]);
      if (r.wape !== null && naive.wape !== null && r.wape < naive.wape - 1e-12) better[m]++;
    }
    for (const c of Object.values(bt.chosen)) chosenCount[c] = (chosenCount[c] || 0) + 1;
    const auto = finalize(bt.acc.auto);
    const simRow = {};
    for (const pol of Object.keys(sims)) {
      const s = simulatePolicy(item.series, bt, { policy: pol, leadTimeDays: p.leadTimeDays, serviceLevel, casePack: p.casePack });
      sims[pol].push(s);
      stockValue[pol] += (s.onHandSum / s.weeks) * (p.unitCost || 0);
      simRow[pol] = { fillRate: round(s.demand ? s.sold / s.demand : null), avgOnHand: round(s.onHandSum / s.weeks, 2) };
    }
    perSku.push({
      sku: item.sku,
      name: item.name,
      historyWeeks: item.series.length,
      autoWape: round(auto.wape),
      naiveWape: round(naive.wape),
      autoBias: round(auto.bias),
      lastChosen: bt.chosen[bt.n - 1],
      sim: simRow,
    });
  }
  const modelsOut = {};
  for (const m of models) {
    const r = finalize(total[m]);
    modelsOut[m] = { wape: round(r.wape), mape: round(r.mape), bias: round(r.bias), pairs: r.n, skusBetterThanNaive: better[m] };
  }
  const simulation = {};
  for (const pol of Object.keys(sims)) {
    const s = summarizeSims(sims[pol]);
    simulation[pol] = {
      fillRate: round(s.fillRate),
      stockoutWeekShare: round(s.stockoutWeekShare),
      avgWeeksOfCover: round(s.avgWeeksOfCover, 3),
      avgStockValue: round(stockValue[pol], 2),
      unitsDemanded: s.demand,
      unitsLost: round(s.lost, 2),
    };
  }
  return {
    products: ds.weekly.skus.length,
    weeks: ds.weekly.weeks.length,
    settings: { ...BACKTEST, serviceLevel, reviewWeeks: 1 },
    models: modelsOut,
    chosenModels: chosenCount,
    simulation,
    perSku,
  };
}
