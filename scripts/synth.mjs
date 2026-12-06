// Building blocks for generating realistic synthetic daily sales.
// Everything is driven by a seeded random generator, so the same seed always
// produces byte-for-byte the same files.

import { dayFromYMD, dayOfWeek, formatDay } from '../src/dates.js';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function normal(rand) {
  let u = 0;
  while (u === 0) u = rand();
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export function gamma(rand, shape) {
  if (shape < 1) return gamma(rand, shape + 1) * Math.pow(rand() || 1e-12, 1 / shape);
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x;
    let v;
    do {
      x = normal(rand);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rand();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

export function poisson(rand, mu) {
  if (mu <= 0) return 0;
  if (mu < 30) {
    const L = Math.exp(-mu);
    let k = 0;
    let p = 1;
    do {
      k++;
      p *= rand();
    } while (p > L);
    return k - 1;
  }
  return Math.max(0, Math.round(mu + Math.sqrt(mu) * normal(rand)));
}

/** Negative binomial with mean mu and shape k (smaller k = noisier, burstier sales). */
export function negBinomial(rand, mu, k) {
  if (mu <= 0) return 0;
  if (!k || k > 1e6) return poisson(rand, mu);
  return poisson(rand, gamma(rand, k) * (mu / k));
}

// Approximate calendar of events that move retail demand in the UAE.
export const EVENTS = {
  ramadan: [dayFromYMD(2024, 3, 11), dayFromYMD(2025, 3, 1), dayFromYMD(2026, 2, 18)], // 30 days each
  eidAdha: [dayFromYMD(2024, 6, 16), dayFromYMD(2025, 6, 6), dayFromYMD(2026, 5, 27)], // 4 days each
  schoolStart: [dayFromYMD(2024, 8, 26), dayFromYMD(2025, 8, 25), dayFromYMD(2026, 8, 31)],
};

export function inWindow(day, starts, len) {
  return starts.some((s) => day >= s && day < s + len);
}

/** Multiplier for a seasonal effect on a given day. */
export function effectMultiplier(day, effect) {
  const dt = new Date(day * 86400000);
  const m = dt.getUTCMonth() + 1;
  switch (effect.type) {
    case 'ramadan':
      return inWindow(day, EVENTS.ramadan, 30) ? effect.mult : 1;
    case 'eid': // Eid al-Fitr (3 days after Ramadan) and Eid al-Adha (4 days)
      return inWindow(day, EVENTS.ramadan.map((s) => s + 30), 3) || inWindow(day, EVENTS.eidAdha, 4) ? effect.mult : 1;
    case 'pre_eid': // the week before Eid al-Fitr
      return inWindow(day, EVENTS.ramadan.map((s) => s + 23), 7) ? effect.mult : 1;
    case 'summer': // July-August: many residents travel
      return m === 7 || m === 8 ? effect.mult : 1;
    case 'hot': // May-September: hot months
      return m >= 5 && m <= 9 ? effect.mult : 1;
    case 'winter': // December-February: cool season, more visitors
      return m === 12 || m <= 2 ? effect.mult : 1;
    case 'school':
      return inWindow(day, EVENTS.schoolStart.map((s) => s - 10), 24) ? effect.mult : 1;
    case 'year_end': // 15 Dec - 5 Jan
      return (m === 12 && dt.getUTCDate() >= 15) || (m === 1 && dt.getUTCDate() <= 5) ? effect.mult : 1;
    case 'level_shift': // permanent change from a date (e.g. competitor opens)
      return day >= effect.from ? effect.mult : 1;
    default:
      throw new Error('unknown effect ' + effect.type);
  }
}

export const DOW = [0.9, 0.9, 0.95, 1.05, 1.25, 1.15, 0.8]; // Mon..Sun

/**
 * Generate daily sales for one product.
 * cfg: { base (average units/day), trendPerYear (e.g. 1.2 = +20%/yr), effects,
 *        k (noise shape), launch (day number), promoPerWeek, promoMult,
 *        discontinue (day number) }
 */
export function simulateDaily(cfg, startDay, endDay, rand) {
  const out = [];
  const promoWeeks = new Set();
  for (let w = startDay; w <= endDay; w += 7) if (rand() < (cfg.promoPerWeek || 0)) promoWeeks.add(w);
  for (let d = startDay; d <= endDay; d++) {
    if (cfg.launch && d < cfg.launch) continue;
    if (cfg.discontinue && d >= cfg.discontinue) continue;
    const years = (d - startDay) / 365.25;
    let mu = cfg.base * Math.pow(cfg.trendPerYear || 1, years) * DOW[dayOfWeek(d)];
    for (const e of cfg.effects || []) mu *= effectMultiplier(d, e);
    if (cfg.launch) mu *= Math.min(1, 0.3 + (0.7 * (d - cfg.launch)) / 42); // 6-week ramp-up
    const wk = startDay + Math.floor((d - startDay) / 7) * 7;
    if (promoWeeks.has(wk)) mu *= cfg.promoMult || 1.8;
    out.push({ day: d, units: negBinomial(rand, mu, cfg.k) });
  }
  return out;
}

/** Write sales rows (only days with sales, like a real point-of-sale export). */
export function salesCSV(products, startDay, endDay, seed) {
  const rand = mulberry32(seed);
  const rows = [];
  const weekly = new Map();
  for (const p of products) {
    const daily = simulateDaily(p, startDay, endDay, rand);
    weekly.set(p.sku, daily);
    for (const r of daily) if (r.units > 0) rows.push([formatDay(r.day), p.sku, p.name, p.category, r.units]);
  }
  rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  const text = 'date,sku,product_name,category,units\n' + rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n';
  return { text, daily: weekly, rand };
}

export function csvCell(v) {
  const s = String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/**
 * Product settings file. Stock on hand is set as a number of weeks of recent
 * sales (coverWeeks) so the sample contains a realistic mix of healthy,
 * low and excess stock.
 */
export function productsCSV(products, daily, endDay) {
  const lines = ['sku,product_name,category,on_hand,on_order,lead_time_days,unit_cost,case_pack'];
  for (const p of products) {
    const recent = daily.get(p.sku).filter((r) => r.day > endDay - 56);
    const perWeek = recent.reduce((s, r) => s + r.units, 0) / 8;
    const onHand = Math.round(perWeek * p.coverWeeks + (p.extraStock || 0));
    lines.push([p.sku, p.name, p.category, onHand, p.onOrder || 0, p.lead, p.cost.toFixed(2), p.pack].map(csvCell).join(','));
  }
  return lines.join('\n') + '\n';
}
