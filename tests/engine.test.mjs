import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../src/engine.js';

const close = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);

// ---------- dates and parsing ----------

test('parseDate handles ISO, day-first, month-first and Excel serials', () => {
  const d = E.dayFromYMD(2025, 4, 3);
  assert.equal(E.parseDate('2025-04-03'), d);
  assert.equal(E.parseDate('2025/04/03'), d);
  assert.equal(E.parseDate('2025-04-03T10:15:00'), d);
  assert.equal(E.parseDate('03/04/2025'), d); // day first by default (UAE convention)
  assert.equal(E.parseDate('04/03/2025', 'MDY'), d);
  assert.equal(E.parseDate(45750), d); // Excel serial for 2025-04-03
  assert.equal(E.parseDate('31/02/2025'), null); // no 31 February
  assert.equal(E.parseDate('hello'), null);
  assert.equal(E.formatDay(d), '2025-04-03');
});

test('detectDateOrder spots month-first files', () => {
  assert.equal(E.detectDateOrder(['01/02/2025', '25/02/2025']), 'DMY');
  assert.equal(E.detectDateOrder(['02/01/2025', '02/25/2025']), 'MDY');
});

test('weeks start on Monday', () => {
  const sun = E.dayFromYMD(2026, 11, 29);
  const mon = E.dayFromYMD(2026, 11, 23);
  assert.equal(E.dayOfWeek(mon), 0);
  assert.equal(E.dayOfWeek(sun), 6);
  assert.equal(E.weekStart(sun), mon);
});

test('CSV parser handles quotes, embedded commas, CRLF, BOM and semicolons', () => {
  const rows = E.parseCSV('﻿date,sku,name,units\r\n2025-01-01,A1,"Rice, 5 kg",3\r\n2025-01-02,A1,"Say ""hi""",4\r\n');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].name, 'Rice, 5 kg');
  assert.equal(rows[1].name, 'Say "hi"');
  const semi = E.parseCSV('date;sku;units\n2025-01-01;B2;7\n');
  assert.equal(semi[0].units, '7');
  const back = E.parseCSV(E.toCSV([{ a: 'x,y', b: 2 }]));
  assert.deepEqual(back, [{ a: 'x,y', b: '2' }]);
});

test('column names are matched flexibly and missing columns give a clear error', () => {
  const ds = E.normalizeSales([{ 'Sale Date': '2025-01-06', 'Item Code': 'X', 'Qty Sold': '5' }]);
  assert.equal(ds.records[0].units, 5);
  assert.throws(() => E.normalizeSales([{ date: '2025-01-01', sku: 'X' }]), /units/);
});

test('buildWeekly sums days into weeks, fills gaps with zero and drops a partial last week', () => {
  const mon = E.dayFromYMD(2025, 1, 6);
  const recs = [
    { day: mon, sku: 'A', units: 2 },
    { day: mon + 3, sku: 'A', units: 3 }, // week 1 total 5
    // week 2: nothing sold -> 0
    { day: mon + 14, sku: 'A', units: 4 }, // week 3
    { day: mon + 15, sku: 'B', units: 1 }, // B starts in week 3
    { day: mon + 22, sku: 'A', units: 9 }, // week 4 is incomplete (ends Tuesday) -> dropped
  ];
  const w = E.buildWeekly(recs);
  assert.equal(w.droppedPartialWeek, true);
  assert.equal(w.weeks.length, 3);
  const A = w.skus.find((s) => s.sku === 'A');
  const B = w.skus.find((s) => s.sku === 'B');
  assert.deepEqual(A.series, [5, 0, 4]);
  assert.equal(B.startWeek, 2);
  assert.deepEqual(B.series, [1]);
});

test('returns (negative units) are netted and a week never goes below zero', () => {
  const mon = E.dayFromYMD(2025, 1, 6);
  const w = E.buildWeekly([
    { day: mon, sku: 'A', units: 3 },
    { day: mon + 1, sku: 'A', units: -5 },
    { day: mon + 6, sku: 'A', units: 0 },
  ]);
  assert.deepEqual(w.skus[0].series, [0]);
});

// ---------- models ----------

test('every model forecasts a constant series exactly', () => {
  const y = Array(120).fill(10);
  for (const [name, fit] of Object.entries(E.MODELS)) {
    const f = fit(y).predict(6);
    assert.equal(f.length, 6);
    // Croston SBA deliberately shades its forecast down by alpha/2 (here 5%).
    const expected = name === 'croston_sba' ? 9.5 : 10;
    f.forEach((v) => close(v, expected, 1e-6));
  }
});

test('naive, seasonal naive and moving average follow their definitions', () => {
  const y = Array.from({ length: 60 }, (_, i) => i);
  assert.deepEqual(E.fitNaive(y).predict(2), [59, 59]);
  assert.deepEqual(E.fitSeasonalNaive(y).predict(2), [8, 9]); // 52 weeks before the next two weeks
  close(E.fitMovingAverage(y, 8).predict(1)[0], (52 + 59) / 2);
});

test('damped trend follows a rising series and never goes negative', () => {
  const up = Array.from({ length: 60 }, (_, i) => 20 + 2 * i);
  const f = E.fitHoltDamped(up).predict(4);
  assert.ok(f[0] > 130 && f[0] < 145, `got ${f[0]}`);
  assert.ok(f[3] > f[0]);
  const down = Array.from({ length: 60 }, (_, i) => Math.max(0, 100 - 3 * i));
  E.fitHoltDamped(down).predict(20).forEach((v) => assert.ok(v >= 0));
});

test('seasonal baseline recovers a known yearly pattern', () => {
  const pattern = Array.from({ length: 52 }, (_, s) => (s >= 10 && s < 14 ? 3 : 1)); // a 4-week peak
  const y = Array.from({ length: 156 }, (_, t) => 20 * pattern[t % 52]);
  const fit = E.fitSeasonal(y);
  const idx = fit.index;
  assert.ok(idx[11] > 1.8 && idx[30] < 1.0, `peak ${idx[11]} trough ${idx[30]}`);
  const f = fit.predict(52); // t = 156.. -> slots 0..51
  assert.ok(f[11] > 2 * f[30]);
  close(idx.reduce((a, b) => a + b, 0) / 52, 1, 1e-9);
});

test('Croston SBA estimates demand rate for lumpy sales', () => {
  const y = [];
  for (let i = 0; i < 100; i++) y.push(i % 4 === 0 ? 8 : 0); // 8 units every 4 weeks = 2/week
  close(E.fitCroston(y).predict(1)[0], 0.95 * 2, 1e-9);
});

// ---------- metrics and selection ----------

test('WAPE, MAPE and bias match hand calculations', () => {
  const acc = E.emptyAcc();
  E.addPair(acc, 10, 12); // error +2
  E.addPair(acc, 20, 15); // error -5
  E.addPair(acc, 0, 1); // error +1, excluded from MAPE
  const r = E.finalize(acc);
  close(r.wape, 8 / 30);
  close(r.mape, (0.2 + 0.25) / 2);
  close(r.bias, -2 / 30);
});

test('benchmarks are never selected and seasonal needs two years', () => {
  const short = Array.from({ length: 80 }, (_, i) => 10 + (i % 3));
  assert.ok(!E.candidatesFor(short).includes('seasonal'));
  assert.ok(!E.candidatesFor(short).includes('naive'));
  const long = Array.from({ length: 110 }, (_, i) => 10 + (i % 3));
  assert.ok(E.candidatesFor(long).includes('seasonal'));
  const lumpy = Array.from({ length: 60 }, (_, i) => (i % 3 === 0 ? 5 : 0));
  assert.ok(E.candidatesFor(lumpy).includes('croston_sba'));
});

test('selectModel picks seasonal for strongly seasonal data and returns a sensible sigma', () => {
  const y = Array.from({ length: 156 }, (_, t) => Math.round(30 + 20 * Math.sin((2 * Math.PI * t) / 52)));
  const sel = E.selectModel(y);
  assert.equal(sel.model, 'seasonal');
  const recentMean = y.slice(-13).reduce((a, b) => a + b, 0) / 13;
  assert.ok(sel.sigma1 >= Math.sqrt(recentMean) - 1e-9);
  const tiny = E.selectModel([3, 4, 5]);
  assert.equal(tiny.shortHistory, true);
  assert.ok(tiny.sigma1 > 0);
});

test('backtest never looks at the future', () => {
  const y = Array.from({ length: 120 }, (_, t) => 10 + (t % 7) + (t > 100 ? 5 : 0));
  const a = E.backtest(y, { models: ['ses', 'auto'] });
  const changed = y.slice();
  for (let t = 110; t < 120; t++) changed[t] = 999; // tamper with the last 10 weeks
  const b = E.backtest(changed, { models: ['ses', 'auto'] });
  for (let o = a.start; o <= 110; o++) {
    assert.deepEqual(a.forecasts.auto[o], b.forecasts.auto[o], `origin ${o}`);
    assert.deepEqual(a.forecasts.ses[o], b.forecasts.ses[o]);
  }
  assert.notDeepEqual(a.forecasts.ses[111], b.forecasts.ses[111]);
  assert.equal(a.start, 94);
});

// ---------- inventory ----------

test('normInv matches standard z-values', () => {
  close(E.normInv(0.5), 0, 1e-9);
  close(E.normInv(0.95), 1.6448536, 1e-6);
  close(E.normInv(0.99), 2.3263479, 1e-6);
  close(E.normInv(0.01), -2.3263479, 1e-6);
});

test('sumForecast handles fractional weeks and runs past the horizon', () => {
  assert.equal(E.sumForecast([10, 20], 1.5), 20);
  assert.equal(E.sumForecast([10, 20], 4), 70);
  assert.equal(E.sumForecast([10], 0), 0);
});

test('planSku: reorder point, safety stock, order-up-to and case-pack rounding by hand', () => {
  const p = E.planSku({
    forecast: Array(12).fill(70), // 70 units a week = 10 a day
    sigma1: 20,
    leadTimeDays: 14,
    reviewWeeks: 1,
    serviceLevel: 0.95,
    onHand: 150,
    onOrder: 0,
    casePack: 12,
    unitCost: 5,
  });
  const z = 1.6448536;
  close(p.leadWeeks, 2);
  close(p.safetyStock, z * 20 * Math.sqrt(3), 1e-4); // 56.99
  close(p.reorderPoint, 140 + z * 20 * Math.sqrt(2), 1e-4); // 186.5
  close(p.orderUpTo, 210 + z * 20 * Math.sqrt(3), 1e-4); // 266.99
  assert.equal(p.orderQty, 120); // 116.99 rounded up to cases of 12
  assert.equal(p.orderValue, 600);
  assert.equal(p.status, 'reorder');
});

test('planSku status rules', () => {
  const base = { forecast: Array(12).fill(10), sigma1: 3, leadTimeDays: 14, recentSales13: 130 };
  assert.equal(E.planSku({ ...base, onHand: 15 }).status, 'stockout_risk'); // 15 < 20 needed during lead time
  assert.equal(E.planSku({ ...base, onHand: 26 }).status, 'reorder');
  assert.equal(E.planSku({ ...base, onHand: 40 }).status, 'ok');
  const over = E.planSku({ ...base, onHand: 300 });
  assert.equal(over.status, 'overstock');
  assert.equal(over.orderQty, 0);
  assert.ok(over.excessUnits > 250);
  assert.equal(E.planSku({ ...base, forecast: Array(12).fill(0), sigma1: 0, onHand: 5, recentSales13: 0 }).status, 'overstock');
  // an incoming order counts toward the stock position
  assert.equal(E.planSku({ ...base, onHand: 26, onOrder: 30 }).status, 'ok');
});

test('higher service level means more safety stock', () => {
  const base = { forecast: Array(12).fill(50), sigma1: 10, leadTimeDays: 7, onHand: 0 };
  const lo = E.planSku({ ...base, serviceLevel: 0.9 }).safetyStock;
  const hi = E.planSku({ ...base, serviceLevel: 0.99 }).safetyStock;
  assert.ok(hi > lo * 1.7);
});

// ---------- simulation ----------

test('simulation: perfect constant demand is fully served', () => {
  const y = Array(80).fill(20);
  const bt = E.backtest(y, { models: ['naive', 'auto'] });
  const s = E.simulatePolicy(y, bt, { policy: 'stocksense', leadTimeDays: 14 });
  assert.equal(s.weeks, 26);
  assert.equal(s.demand, 520);
  assert.equal(s.lost, 0);
  const r = E.simulatePolicy(y, bt, { policy: 'rule_of_thumb', leadTimeDays: 14 });
  assert.equal(r.lost, 0);
  const sum = E.summarizeSims([s, r]);
  assert.equal(sum.fillRate, 1);
});

test('simulation: a sudden demand jump causes lost sales that are counted', () => {
  const y = Array.from({ length: 80 }, (_, t) => (t >= 60 ? 60 : 20));
  const bt = E.backtest(y, { models: ['naive', 'auto'] });
  const s = E.simulatePolicy(y, bt, { policy: 'stocksense', leadTimeDays: 21 });
  assert.ok(s.lost > 0);
  assert.ok(s.stockoutWeeks >= 1);
  close(s.sold + s.lost, s.demand);
});

// ---------- end to end ----------

test('planAll runs end to end on a small dataset with a product file', () => {
  const sales = [];
  for (let d = 0; d < 7 * 60; d++) {
    const day = E.formatDay(E.dayFromYMD(2025, 1, 6) + d);
    sales.push({ date: day, sku: 'A', units: String(3 + (d % 3)) });
    if (d % 5 === 0) sales.push({ date: day, sku: 'B', units: '1' });
  }
  const ds = E.loadDataset(sales, [{ sku: 'A', on_hand: '10', lead_time_days: '7', unit_cost: '2', case_pack: '6' }]);
  const rows = E.planAll(ds, { serviceLevel: 0.95 });
  assert.equal(rows.length, 2);
  const A = rows.find((r) => r.sku === 'A');
  assert.equal(A.status, 'stockout_risk');
  assert.equal(A.orderQty % 6, 0);
  assert.equal(A.forecast.length, E.FORECAST_WEEKS);
  assert.ok(ds.warnings.some((w) => /no row in the product file/.test(w)));
});
