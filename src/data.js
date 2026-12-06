// Turns uploaded rows (from CSV or Excel) into clean weekly sales series.

import { parseDate, detectDateOrder, weekStart, dayOfWeek } from './dates.js';

const SALES_ALIASES = {
  date: ['date', 'day', 'sale_date', 'sales_date', 'order_date', 'transaction_date', 'invoice_date', 'week', 'week_start'],
  sku: ['sku', 'item', 'item_code', 'product_code', 'product_id', 'item_id', 'code', 'barcode', 'article', 'product'],
  units: ['units', 'units_sold', 'qty', 'quantity', 'qty_sold', 'quantity_sold', 'sales_qty', 'sold', 'volume'],
  name: ['name', 'product_name', 'item_name', 'description', 'product_description'],
  category: ['category', 'department', 'group', 'product_category'],
};

const PRODUCT_ALIASES = {
  sku: SALES_ALIASES.sku,
  name: SALES_ALIASES.name,
  category: SALES_ALIASES.category,
  onHand: ['on_hand', 'onhand', 'stock', 'stock_on_hand', 'soh', 'inventory', 'current_stock', 'qty_on_hand'],
  onOrder: ['on_order', 'onorder', 'open_orders', 'incoming', 'qty_on_order'],
  leadTimeDays: ['lead_time_days', 'lead_time', 'leadtime', 'lead_days', 'supplier_lead_time'],
  unitCost: ['unit_cost', 'cost', 'cost_price', 'unit_price', 'price'],
  casePack: ['case_pack', 'pack_size', 'case_size', 'moq', 'order_multiple'],
};

const norm = (h) => String(h).trim().toLowerCase().replace(/[\s\-./()]+/g, '_').replace(/^_+|_+$/g, '');

/** Map our field names to the actual header names found in the file. */
export function mapColumns(headers, aliases) {
  const normalized = headers.map(norm);
  const mapping = {};
  const used = new Set();
  for (const [field, names] of Object.entries(aliases)) {
    for (const n of names) {
      const idx = normalized.findIndex((h, i) => h === n && !used.has(i));
      if (idx !== -1) {
        mapping[field] = headers[idx];
        used.add(idx);
        break;
      }
    }
  }
  return mapping;
}

function toNumber(v) {
  if (typeof v === 'number') return v;
  if (v === null || v === undefined) return NaN;
  const s = String(v).trim().replace(/,/g, '');
  if (s === '') return NaN;
  return Number(s);
}

/**
 * Clean the sales rows. Required columns: a date, a product code and units sold.
 * Returns { records, skuInfo, warnings, mapping, dateOrder }.
 */
export function normalizeSales(rows) {
  const warnings = [];
  if (!rows.length) throw new Error('The sales file has no rows.');
  const mapping = mapColumns(Object.keys(rows[0]), SALES_ALIASES);
  const missing = ['date', 'sku', 'units'].filter((f) => !mapping[f]);
  if (missing.length) {
    throw new Error(
      `Could not find the ${missing.join(', ')} column(s). Expected headers such as "date", "sku", "units". Found: ${Object.keys(rows[0]).join(', ')}`,
    );
  }
  const dateOrder = detectDateOrder(rows.slice(0, 2000).map((r) => r[mapping.date]));
  const records = [];
  const skuInfo = new Map();
  let badDate = 0;
  let badUnits = 0;
  let negative = 0;
  for (const r of rows) {
    const day = parseDate(r[mapping.date], dateOrder);
    if (day === null) {
      badDate++;
      continue;
    }
    const units = toNumber(r[mapping.units]);
    if (!Number.isFinite(units)) {
      badUnits++;
      continue;
    }
    if (units < 0) negative++;
    const sku = String(r[mapping.sku]).trim();
    if (!sku) continue;
    records.push({ day, sku, units });
    if (!skuInfo.has(sku)) skuInfo.set(sku, { name: '', category: '' });
    const info = skuInfo.get(sku);
    if (mapping.name && !info.name && r[mapping.name]) info.name = String(r[mapping.name]).trim();
    if (mapping.category && !info.category && r[mapping.category]) info.category = String(r[mapping.category]).trim();
  }
  if (badDate) warnings.push(`${badDate} row(s) skipped: date not recognised.`);
  if (badUnits) warnings.push(`${badUnits} row(s) skipped: units not a number.`);
  if (negative) warnings.push(`${negative} row(s) with negative units (returns) were netted off against sales.`);
  if (!records.length) throw new Error('No usable sales rows were found.');
  return { records, skuInfo, warnings, mapping, dateOrder };
}

/** Clean the optional product settings file. Returns Map sku -> settings. */
export function normalizeProducts(rows) {
  const out = new Map();
  if (!rows.length) return out;
  const mapping = mapColumns(Object.keys(rows[0]), PRODUCT_ALIASES);
  if (!mapping.sku) throw new Error('The product file needs a "sku" column.');
  for (const r of rows) {
    const sku = String(r[mapping.sku]).trim();
    if (!sku) continue;
    const num = (f) => (mapping[f] ? toNumber(r[mapping[f]]) : NaN);
    out.set(sku, {
      name: mapping.name ? String(r[mapping.name] || '').trim() : '',
      category: mapping.category ? String(r[mapping.category] || '').trim() : '',
      onHand: num('onHand'),
      onOrder: num('onOrder'),
      leadTimeDays: num('leadTimeDays'),
      unitCost: num('unitCost'),
      casePack: num('casePack'),
    });
  }
  return out;
}

/**
 * Sum daily records into Monday-to-Sunday weeks on one shared calendar.
 * Each product's series starts at the week of its first sale (we cannot tell
 * "zero sales" from "not stocked yet" before that). Weeks with no rows count
 * as zero sales. If the file ends part-way through a week, that last partial
 * week is dropped so it does not look like a sudden drop in demand.
 */
export function buildWeekly(records, skuInfo = new Map()) {
  let minDay = Infinity;
  let maxDay = -Infinity;
  for (const r of records) {
    if (r.day < minDay) minDay = r.day;
    if (r.day > maxDay) maxDay = r.day;
  }
  const firstWeek = weekStart(minDay);
  let lastWeek = weekStart(maxDay);
  const droppedPartialWeek = dayOfWeek(maxDay) !== 6;
  if (droppedPartialWeek) lastWeek -= 7;
  const nWeeks = Math.floor((lastWeek - firstWeek) / 7) + 1;
  if (nWeeks < 1) throw new Error('Need at least one complete week of sales.');
  const weeks = Array.from({ length: nWeeks }, (_, i) => firstWeek + 7 * i);
  const bySku = new Map();
  for (const r of records) {
    const w = Math.floor((weekStart(r.day) - firstWeek) / 7);
    if (w < 0 || w >= nWeeks) continue;
    if (!bySku.has(r.sku)) bySku.set(r.sku, { totals: new Float64Array(nWeeks), first: w });
    const e = bySku.get(r.sku);
    e.totals[w] += r.units;
    if (w < e.first) e.first = w;
  }
  const skus = [];
  for (const [sku, e] of bySku) {
    const series = Array.from(e.totals.slice(e.first), (v) => Math.max(0, v));
    const info = skuInfo.get(sku) || {};
    skus.push({ sku, name: info.name || sku, category: info.category || '', startWeek: e.first, series });
  }
  skus.sort((a, b) => a.sku.localeCompare(b.sku, undefined, { numeric: true }));
  return { weeks, skus, droppedPartialWeek };
}
