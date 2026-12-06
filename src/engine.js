// Public entry point used by the web page, the evaluation scripts and tests.

export * from './dates.js';
export * from './csv.js';
export * from './data.js';
export * from './models.js';
export * from './forecast.js';
export * from './inventory.js';
export * from './simulate.js';

import { normalizeSales, normalizeProducts, buildWeekly } from './data.js';
import { selectModel } from './forecast.js';
import { planSku, PLAN_DEFAULTS } from './inventory.js';

export const FORECAST_WEEKS = 12;

/** Load rows (already parsed from CSV/Excel) into weekly series + product settings. */
export function loadDataset(salesRows, productRows = []) {
  const sales = normalizeSales(salesRows);
  const products = normalizeProducts(productRows);
  const info = new Map(sales.skuInfo);
  for (const [sku, p] of products) {
    const cur = info.get(sku) || { name: '', category: '' };
    info.set(sku, { name: p.name || cur.name, category: p.category || cur.category });
  }
  const weekly = buildWeekly(sales.records, info);
  const warnings = [...sales.warnings];
  if (weekly.droppedPartialWeek) warnings.push('The last week in the file is incomplete, so it was left out of the forecast.');
  const noSettings = weekly.skus.filter((s) => !products.has(s.sku)).length;
  if (productRows.length && noSettings) warnings.push(`${noSettings} product(s) have sales but no row in the product file; defaults were used.`);
  return { weekly, products, warnings, dateOrder: sales.dateOrder };
}

/**
 * Forecast every product and turn the forecast into a reorder plan.
 * settings: serviceLevel, reviewWeeks, leadTimeDays (default when the
 * product file has none), overstockWeeks.
 */
export function planAll(dataset, settings = {}) {
  const s = { ...PLAN_DEFAULTS, ...settings };
  const rows = [];
  for (const item of dataset.weekly.skus) {
    const p = dataset.products.get(item.sku) || {};
    const sel = selectModel(item.series);
    const forecast = sel.fit.predict(FORECAST_WEEKS);
    const recentSales13 = item.series.slice(-13).reduce((a, b) => a + b, 0);
    const lead = Number.isFinite(p.leadTimeDays) && p.leadTimeDays > 0 ? p.leadTimeDays : s.leadTimeDays;
    const plan = planSku({
      forecast,
      sigma1: sel.sigma1,
      onHand: p.onHand,
      onOrder: p.onOrder,
      leadTimeDays: lead,
      casePack: p.casePack,
      unitCost: p.unitCost,
      serviceLevel: s.serviceLevel,
      reviewWeeks: s.reviewWeeks,
      overstockWeeks: s.overstockWeeks,
      recentSales13,
    });
    rows.push({
      sku: item.sku,
      name: item.name,
      category: item.category,
      historyWeeks: item.series.length,
      hasStockData: Number.isFinite(p.onHand),
      onHand: Number.isFinite(p.onHand) ? p.onHand : 0,
      onOrder: Number.isFinite(p.onOrder) ? p.onOrder : 0,
      leadTimeDays: lead,
      unitCost: Number.isFinite(p.unitCost) ? p.unitCost : 0,
      casePack: Number.isFinite(p.casePack) ? p.casePack : 1,
      model: sel.model,
      modelScores: sel.scores,
      shortHistory: sel.shortHistory,
      forecast,
      recentSales13,
      ...plan,
    });
  }
  return rows;
}
