// Replays the backtest weeks as if a shop had followed a stocking policy,
// using the real (held-back) sales, to measure the service level achieved.

import { planSku } from './inventory.js';

const roundUp = (q, pack) => (pack > 1 ? Math.ceil(q / pack - 1e-9) * pack : Math.ceil(q - 1e-9));

export const POLICIES = {
  /** StockSense: auto-selected forecast + safety stock, order up to target each week. */
  stocksense: (ctx, o) =>
    planSku({
      forecast: ctx.bt.forecasts.auto[o],
      sigma1: ctx.bt.sigma[o],
      leadTimeDays: ctx.leadWeeks * 7,
      serviceLevel: ctx.serviceLevel,
      reviewWeeks: 1,
    }).orderUpTo,
  /** Rule of thumb many small shops use: keep about four weeks of recent average sales. */
  rule_of_thumb: (ctx, o) => {
    const last = ctx.y.slice(Math.max(0, o - 4), o);
    return last.length ? (4 * last.reduce((s, v) => s + v, 0)) / last.length : 0;
  },
};

/**
 * Simulate one product over the backtest window with lost sales (a customer
 * who finds the shelf empty buys nothing). Each week: deliveries arrive,
 * customers buy what is there, then an order is placed to bring the stock
 * position up to the policy's target. Orders arrive after the lead time
 * (rounded up to whole weeks).
 */
export function simulatePolicy(y, bt, { policy = 'stocksense', leadTimeDays = 14, serviceLevel = 0.95, casePack = 1 } = {}) {
  const leadWeeks = Math.max(1, Math.ceil(leadTimeDays / 7 - 1e-9));
  const ctx = { y, bt, leadWeeks, serviceLevel };
  const target = (o) => POLICIES[policy](ctx, o);
  const { start, n } = bt;
  const arrivals = new Float64Array(n + leadWeeks + 2);
  let onHand = roundUp(Math.max(0, target(start)), casePack);
  const r = { weeks: 0, demand: 0, sold: 0, lost: 0, stockoutWeeks: 0, weeksWithDemand: 0, onHandSum: 0, unitsOrdered: 0 };
  for (let t = start; t < n; t++) {
    onHand += arrivals[t];
    const d = y[t];
    const sold = Math.min(d, onHand);
    onHand -= sold;
    r.weeks++;
    r.demand += d;
    r.sold += sold;
    r.lost += d - sold;
    if (d > 0) r.weeksWithDemand++;
    if (d - sold > 1e-9) r.stockoutWeeks++;
    r.onHandSum += onHand;
    if (t + 1 < n) {
      let pipeline = 0;
      for (let k = t + 1; k < arrivals.length; k++) pipeline += arrivals[k];
      const need = target(t + 1) - (onHand + pipeline);
      if (need > 0) {
        const q = roundUp(need, casePack);
        arrivals[t + 1 + leadWeeks] += q;
        r.unitsOrdered += q;
      }
    }
  }
  return r;
}

/** Add simulation results across products and compute the headline rates. */
export function summarizeSims(sims) {
  const t = { weeks: 0, demand: 0, sold: 0, lost: 0, stockoutWeeks: 0, weeksWithDemand: 0, onHandSum: 0, unitsOrdered: 0 };
  for (const s of sims) for (const k of Object.keys(t)) t[k] += s[k];
  const avgWeeklyDemand = t.weeks ? t.demand / t.weeks : 0;
  return {
    ...t,
    fillRate: t.demand ? t.sold / t.demand : null,
    stockoutWeekShare: t.weeksWithDemand ? t.stockoutWeeks / t.weeksWithDemand : null,
    avgWeeksOfCover: avgWeeklyDemand ? t.onHandSum / t.weeks / avgWeeklyDemand : null,
  };
}
