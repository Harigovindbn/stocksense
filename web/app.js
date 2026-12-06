// StockSense web page. All calculations come from ../src/engine.js, the same
// code the tests and evaluation scripts run.

import {
  parseCSV,
  toCSV,
  loadDataset,
  planAll,
  backtest,
  finalize,
  mergeAcc,
  emptyAcc,
  simulatePolicy,
  summarizeSims,
  MODELS,
  MODEL_LABELS,
  formatDay,
} from '../src/engine.js';

const $ = (s) => document.querySelector(s);
const STATUS = {
  stockout_risk: 'Stock-out risk',
  reorder: 'Reorder now',
  overstock: 'Overstock',
  ok: 'OK',
};
const SHORT = { naive: 'Naive', seasonal_naive: 'Seasonal naive', moving_avg_8: 'Moving avg', ses: 'Smoothing', holt_damped: 'Damped trend', seasonal: 'Seasonal', croston_sba: 'Croston' };
const ORDER = { stockout_risk: 0, reorder: 1, overstock: 2, ok: 3 };

const state = { dataset: null, rows: [], filter: 'all', search: '', selected: null, bt: new Map(), btSummary: null, runId: 0, source: '' };

const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const int = (v) => (Number.isFinite(v) ? nf0.format(Math.round(v)) : '∞');
const one = (v) => (Number.isFinite(v) ? nf1.format(v) : '∞');
const pct = (v) => (v === null || v === undefined ? 'n/a' : (100 * v).toFixed(1) + '%');
const aed = (v) => 'AED ' + nf0.format(Math.round(v));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function settings() {
  return {
    serviceLevel: Number($('#service').value),
    leadTimeDays: Math.max(1, Number($('#lead').value) || 14),
    overstockWeeks: Math.max(2, Number($('#overstock').value) || 16),
    reviewWeeks: 1,
  };
}

// ---------- loading files ----------

async function readRows(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.csv') || name.endsWith('.txt')) return parseCSV(await file.text());
  if (!window.XLSX) throw new Error('The Excel reader did not load (offline?). Save the sheet as CSV and upload that instead.');
  const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array' });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  return window.XLSX.utils.sheet_to_json(sheet, { raw: true, defval: '' });
}

async function loadSample() {
  const [s, p] = await Promise.all([fetch('data/sample_sales.csv').then((r) => r.text()), fetch('data/sample_products.csv').then((r) => r.text())]);
  state.salesRows = parseCSV(s);
  state.productRows = parseCSV(p);
  state.source = 'Sample store: fictional Dubai grocery (synthetic data)';
  $('#sales-file').value = '';
  $('#products-file').value = '';
  run();
}

function showMessages(list, error) {
  const ul = $('#warnings');
  ul.innerHTML = '';
  if (error) ul.insertAdjacentHTML('beforeend', `<li class="err">${esc(error)}</li>`);
  for (const w of list || []) ul.insertAdjacentHTML('beforeend', `<li>${esc(w)}</li>`);
}

// ---------- main run ----------

function run() {
  try {
    state.dataset = loadDataset(state.salesRows, state.productRows || []);
  } catch (e) {
    showMessages([], e.message);
    return;
  }
  const ds = state.dataset;
  state.rows = planAll(ds, settings());
  const w = ds.weekly.weeks;
  $('#data-source').textContent = `${state.source} · ${state.rows.length} products · ${w.length} complete weeks (${formatDay(w[0])} to ${formatDay(w[w.length - 1] + 6)})`;
  const msgs = [...ds.warnings];
  if (!state.productRows || !state.productRows.length) msgs.push('No product file: stock on hand is taken as 0, so every product shows what to order from empty. Add on_hand and lead_time_days for a real plan.');
  showMessages(msgs);
  if (!state.selected || !state.rows.find((r) => r.sku === state.selected)) {
    const first = [...state.rows].sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.orderValue - a.orderValue)[0];
    state.selected = first ? first.sku : null;
  }
  renderKpis();
  renderChips();
  renderTable();
  renderDetail();
  runBacktest();
}

async function runBacktest() {
  const id = ++state.runId;
  state.bt = new Map();
  state.btSummary = null;
  $('#bt-status').textContent = 'Running backtest…';
  $('#bt-table tbody').innerHTML = '';
  $('#sim').innerHTML = '';
  const s = settings();
  const models = [...Object.keys(MODELS), 'auto'];
  const total = Object.fromEntries(models.map((m) => [m, emptyAcc()]));
  const better = Object.fromEntries(models.map((m) => [m, 0]));
  const sims = { stocksense: [], rule_of_thumb: [] };
  let done = 0;
  for (const item of state.dataset.weekly.skus) {
    await new Promise((r) => setTimeout(r, 0)); // keep the page responsive
    if (id !== state.runId) return;
    if (item.series.length < 40) {
      done++;
      continue;
    }
    const bt = backtest(item.series);
    state.bt.set(item.sku, bt);
    const naive = finalize(bt.acc.naive).wape;
    for (const m of models) {
      total[m] = mergeAcc(total[m], bt.acc[m]);
      const w = finalize(bt.acc[m]).wape;
      if (w !== null && naive !== null && w < naive - 1e-12) better[m]++;
    }
    const row = state.rows.find((r) => r.sku === item.sku);
    for (const pol of Object.keys(sims)) {
      sims[pol].push(simulatePolicy(item.series, bt, { policy: pol, leadTimeDays: row.leadTimeDays, serviceLevel: s.serviceLevel, casePack: row.casePack }));
    }
    done++;
    $('#bt-status').textContent = `Running backtest… ${done}/${state.dataset.weekly.skus.length}`;
    if (item.sku === state.selected) renderDetail();
  }
  const tested = state.bt.size;
  state.btSummary = {
    tested,
    models: Object.fromEntries(models.map((m) => [m, { ...finalize(total[m]), better: better[m] }])),
    sims: Object.fromEntries(Object.entries(sims).map(([k, v]) => [k, summarizeSims(v)])),
  };
  $('#bt-status').textContent = tested ? `${tested} product(s) with at least 40 weeks of history tested` : 'Not enough history to backtest (needs 40+ weeks)';
  renderBacktest();
  renderKpis();
  renderDetail();
}

// ---------- rendering ----------

function renderKpis() {
  const r = state.rows;
  const count = (st) => r.filter((x) => x.status === st).length;
  const excess = r.reduce((s, x) => s + x.excessValue, 0);
  const orderValue = r.reduce((s, x) => s + x.orderValue, 0);
  const bt = state.btSummary;
  const acc = bt && bt.tested ? pct(bt.models.auto.wape) : '…';
  const accL = bt && bt.tested ? `forecast error (WAPE, backtest) vs ${pct(bt.models.naive.wape)} for the naive benchmark` : 'forecast error (backtest running)';
  $('#kpis').innerHTML = `
    <div class="kpi"><div class="v">${r.length}</div><div class="l">products planned</div></div>
    <div class="kpi red"><div class="v">${count('stockout_risk')}</div><div class="l">at risk of running out before a new order arrives</div></div>
    <div class="kpi amber"><div class="v">${count('reorder')}</div><div class="l">at or below their reorder point</div></div>
    <div class="kpi blue"><div class="v">${count('overstock')}</div><div class="l">overstocked · ${aed(excess)} above target</div></div>
    <div class="kpi green"><div class="v">${aed(orderValue)}</div><div class="l">suggested orders this week</div></div>
    <div class="kpi"><div class="v">${acc}</div><div class="l">${accL}</div></div>`;
}

function renderChips() {
  const counts = { all: state.rows.length };
  for (const k of Object.keys(STATUS)) counts[k] = state.rows.filter((r) => r.status === k).length;
  const chips = [['all', 'All'], ...Object.entries(STATUS)];
  $('#chips').innerHTML = chips
    .map(([k, label]) => `<button type="button" class="chip" role="tab" data-f="${k}" aria-selected="${state.filter === k}">${label} (${counts[k]})</button>`)
    .join('');
}

function visibleRows() {
  const q = state.search.trim().toLowerCase();
  return state.rows
    .filter((r) => state.filter === 'all' || r.status === state.filter)
    .filter((r) => !q || r.name.toLowerCase().includes(q) || r.sku.toLowerCase().includes(q))
    .sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.orderValue - a.orderValue || a.sku.localeCompare(b.sku));
}

function renderTable() {
  const rows = visibleRows();
  $('#plan-table tbody').innerHTML = rows.length
    ? rows
        .map(
          (r) => `<tr data-sku="${esc(r.sku)}" class="${r.sku === state.selected ? 'sel' : ''}">
      <td><span class="badge b-${r.status}">${STATUS[r.status]}</span></td>
      <td><div class="pname">${esc(r.name)}</div><div class="psku">${esc(r.sku)}${r.category ? ' · ' + esc(r.category) : ''}</div></td>
      <td class="num strong">${int(r.orderQty)}</td>
      <td class="num">${int(r.onHand)}</td>
      <td class="num">${one(r.weeklyRate)}</td>
      <td class="num">${one(r.weeksOfCover)}</td>
      <td class="num">${int(r.leadTimeDays)}</td>
      <td class="num">${int(r.reorderPoint)}</td>
      <td class="num">${int(r.safetyStock)}</td>
      <td class="num">${r.orderValue ? aed(r.orderValue) : '–'}</td>
      <td>${esc(SHORT[r.model] || r.model)}</td>
    </tr>`,
        )
        .join('')
    : '<tr><td colspan="11" class="muted">No products match.</td></tr>';
}

function renderDetail() {
  const r = state.rows.find((x) => x.sku === state.selected);
  if (!r) {
    $('#chart').innerHTML = '';
    $('#explain').innerHTML = '';
    return;
  }
  const item = state.dataset.weekly.skus.find((s) => s.sku === r.sku);
  const bt = state.bt.get(r.sku);
  $('#detail-title').textContent = `3. ${r.name}`;
  $('#detail-sub').textContent = `${r.sku} · ${r.historyWeeks} weeks of history · model: ${MODEL_LABELS[r.model]}`;
  $('#chart').innerHTML = chartSVG(item, r, bt, state.dataset.weekly.weeks);
  let modelTable = '<p class="muted">Backtest for this product appears here when it finishes (needs 40+ weeks of history).</p>';
  if (bt) {
    const res = Object.keys(bt.acc).map((m) => ({ m, ...finalize(bt.acc[m]) }));
    const best = res.filter((x) => x.m !== 'auto' && x.wape !== null).sort((a, b) => a.wape - b.wape)[0];
    modelTable = `<h3>Backtest on this product (last 26 weeks)</h3>
      <div class="table-scroll"><table><thead><tr><th>Model</th><th class="num">WAPE</th><th class="num">Bias</th></tr></thead><tbody>
      ${res.map((x) => `<tr class="${x.m === 'auto' ? 'best' : ''}"><td>${esc(MODEL_LABELS[x.m])}${best && x.m === best.m ? ' (lowest)' : ''}</td><td class="num">${pct(x.wape)}</td><td class="num">${pct(x.bias)}</td></tr>`).join('')}
      </tbody></table></div>`;
  }
  const s = settings();
  $('#explain').innerHTML = `
    <h3>Why this recommendation</h3>
    <div class="reason">${r.reasons.length ? esc(r.reasons.join(' ')) : 'Stock is within the normal range. Order now is the routine weekly top-up to the target level.'}</div>
    <dl>
      <dt>Forecast, next 4 weeks</dt><dd>${one(r.weeklyRate)} / week</dd>
      <dt>Lead time</dt><dd>${int(r.leadTimeDays)} days</dd>
      <dt>Expected sales during lead time</dt><dd>${int(r.demandLeadTime)}</dd>
      <dt>Safety stock (z ${r.z.toFixed(2)} × σ ${one(r.sigma1)} × √${one(r.protectionWeeks)} wks)</dt><dd>${int(r.safetyStock)}</dd>
      <dt>Reorder point</dt><dd>${int(r.reorderPoint)}</dd>
      <dt>Target stock (order-up-to)</dt><dd>${int(r.orderUpTo)}</dd>
      <dt>Stock position (on hand + on order)</dt><dd>${int(r.position)}</dd>
      <dt>Order now (cases of ${int(r.casePack)})</dt><dd>${int(r.orderQty)}${r.orderValue ? ' · ' + aed(r.orderValue) : ''}</dd>
    </dl>
    <p class="muted note" style="margin:0 0 12px">Service level target ${(s.serviceLevel * 100).toFixed(1).replace('.0', '')}%: safety stock covers forecast errors in about ${(s.serviceLevel * 100).toFixed(1).replace('.0', '')}% of order cycles.</p>
    ${modelTable}`;
}

function chartSVG(item, row, bt, weeks) {
  const W = 760;
  const H = 300;
  const m = { l: 46, r: 12, t: 14, b: 30 };
  const hist = item.series;
  const n = hist.length;
  const showFrom = Math.max(0, n - 104);
  const fc = row.forecast;
  const total = n - showFrom + fc.length;
  const band = 1.2816 * row.sigma1;
  const back = [];
  if (bt) for (let o = bt.start; o < bt.n; o++) back.push([o, bt.forecasts.auto[o][0]]);
  const maxY = Math.max(1, ...hist.slice(showFrom), ...fc.map((v) => v + band), ...back.map((b) => b[1])) * 1.08;
  const x = (i) => m.l + ((i - showFrom) / (total - 1)) * (W - m.l - m.r);
  const y = (v) => m.t + (1 - v / maxY) * (H - m.t - m.b);
  const path = (pts) => pts.map((p, k) => `${k ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join('');
  const actual = path(hist.slice(showFrom).map((v, k) => [showFrom + k, v]));
  const fpts = fc.map((v, k) => [n + k, v]);
  const fcLine = path([[n - 1, hist[n - 1]], ...fpts]);
  const bandPath =
    fpts.map((p, k) => `${k ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1] + band).toFixed(1)}`).join('') +
    fpts
      .slice()
      .reverse()
      .map((p) => `L${x(p[0]).toFixed(1)},${y(Math.max(0, p[1] - band)).toFixed(1)}`)
      .join('') +
    'Z';
  const backLine = back.length ? path(back) : '';
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * maxY);
  const label = (i) => {
    const gi = item.startWeek + i; // position on the shared weekly calendar
    const wk = gi < weeks.length ? weeks[gi] : weeks[weeks.length - 1] + 7 * (gi - weeks.length + 1);
    return new Date(wk * 86400000).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });
  };
  const xt = [];
  for (let i = showFrom; i < n + fc.length; i += 13) xt.push(i);
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Weekly sales and forecast for ${esc(row.name)}">
    ${ticks.map((t) => `<line x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}" stroke="#e6e9e7"/><text x="${m.l - 6}" y="${y(t) + 4}" font-size="11" fill="#5d6b66" text-anchor="end">${int(t)}</text>`).join('')}
    ${xt.map((i) => `<text x="${x(i)}" y="${H - 8}" font-size="11" fill="#5d6b66" text-anchor="middle">${label(i)}</text>`).join('')}
    <rect x="${x(n - 0.5)}" y="${m.t}" width="${W - m.r - x(n - 0.5)}" height="${H - m.t - m.b}" fill="#f2f7f5"/>
    <text x="${x(n) + 4}" y="${m.t + 12}" font-size="11" fill="#1f5f4f">forecast</text>
    <path d="${bandPath}" fill="#cfe3dc" stroke="none"/>
    <path d="${actual}" fill="none" stroke="#2b3a35" stroke-width="1.6"/>
    ${backLine ? `<path d="${backLine}" fill="none" stroke="#d97706" stroke-width="1.8" stroke-dasharray="5 3"/>` : ''}
    <path d="${fcLine}" fill="none" stroke="#1f5f4f" stroke-width="2.6"/>
  </svg>`;
}

function renderBacktest() {
  const b = state.btSummary;
  if (!b || !b.tested) return;
  const order = ['auto', 'seasonal', 'ses', 'holt_damped', 'moving_avg_8', 'croston_sba', 'seasonal_naive', 'naive'];
  $('#bt-table tbody').innerHTML = order
    .map((m) => {
      const r = b.models[m];
      return `<tr class="${m === 'auto' ? 'best' : ''}"><td>${esc(MODEL_LABELS[m])}</td><td class="num">${pct(r.wape)}</td><td class="num">${pct(r.mape)}</td><td class="num">${pct(r.bias)}</td><td class="num">${m === 'naive' ? '–' : `${r.better} / ${b.tested}`}</td></tr>`;
    })
    .join('');
  const ss = b.sims.stocksense;
  const rt = b.sims.rule_of_thumb;
  $('#sim').innerHTML = `<strong>Replay of the same 26 weeks</strong> <span class="muted">(each week: deliveries arrive, real customers buy, then an order is placed; lead times from your product file; lost sales when the shelf is empty)</span>
    <div class="table-scroll"><table><thead><tr><th>Stocking policy</th><th class="num">Fill rate</th><th class="num">Weeks with a stock-out</th><th class="num">Average stock (weeks of sales)</th></tr></thead><tbody>
      <tr class="best"><td>StockSense forecast + safety stock</td><td class="num">${pct(ss.fillRate)}</td><td class="num">${pct(ss.stockoutWeekShare)}</td><td class="num">${ss.avgWeeksOfCover.toFixed(2)}</td></tr>
      <tr><td>Rule of thumb: keep 4 weeks of recent average sales</td><td class="num">${pct(rt.fillRate)}</td><td class="num">${pct(rt.stockoutWeekShare)}</td><td class="num">${rt.avgWeeksOfCover.toFixed(2)}</td></tr>
    </tbody></table></div>`;
}

// ---------- export ----------

function planRecords() {
  const s = settings();
  return visibleRowsAll().map((r) => ({
    Status: STATUS[r.status],
    SKU: r.sku,
    Product: r.name,
    Category: r.category,
    'On hand': r.onHand,
    'On order': r.onOrder,
    'Forecast per week': +r.weeklyRate.toFixed(2),
    'Weeks of cover': Number.isFinite(r.weeksOfCover) ? +r.weeksOfCover.toFixed(1) : 'no sales',
    'Lead time (days)': r.leadTimeDays,
    'Expected sales in lead time': +r.demandLeadTime.toFixed(1),
    'Safety stock': Math.round(r.safetyStock),
    'Reorder point': Math.round(r.reorderPoint),
    'Order-up-to level': Math.round(r.orderUpTo),
    'Case pack': r.casePack,
    'Order now (units)': r.orderQty,
    'Unit cost': r.unitCost,
    'Order value': +r.orderValue.toFixed(2),
    'Excess value': +r.excessValue.toFixed(2),
    Model: MODEL_LABELS[r.model],
    'Service level': s.serviceLevel,
    Reason: r.reasons.join(' '),
  }));
}
function visibleRowsAll() {
  return [...state.rows].sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.orderValue - a.orderValue);
}

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 500);
}

function exportExcel() {
  if (!window.XLSX) {
    showMessages(['The Excel writer did not load (offline?). Use the CSV button instead.']);
    return;
  }
  const X = window.XLSX;
  const wb = X.utils.book_new();
  const plan = planRecords();
  const ws = X.utils.json_to_sheet(plan);
  ws['!cols'] = Object.keys(plan[0] || {}).map((k) => ({ wch: Math.max(10, Math.min(40, k.length + 2)) }));
  X.utils.book_append_sheet(wb, ws, 'Reorder plan');
  const lastWeek = state.dataset.weekly.weeks[state.dataset.weekly.weeks.length - 1];
  const fc = state.rows.map((r) => {
    const o = { SKU: r.sku, Product: r.name };
    r.forecast.forEach((v, i) => (o[`Week of ${formatDay(lastWeek + 7 * (i + 1))}`] = +v.toFixed(1)));
    return o;
  });
  X.utils.book_append_sheet(wb, X.utils.json_to_sheet(fc), 'Forecast 12 weeks');
  if (state.btSummary && state.btSummary.tested) {
    const bt = Object.entries(state.btSummary.models).map(([m, r]) => ({
      Model: MODEL_LABELS[m],
      WAPE: r.wape === null ? '' : +r.wape.toFixed(4),
      MAPE: r.mape === null ? '' : +r.mape.toFixed(4),
      Bias: r.bias === null ? '' : +r.bias.toFixed(4),
      'Products where it beats naive': m === 'naive' ? '' : r.better,
    }));
    X.utils.book_append_sheet(wb, X.utils.json_to_sheet(bt), 'Backtest');
  }
  const s = settings();
  const notes = [
    { Item: 'Data', Value: state.source },
    { Item: 'Service level target', Value: s.serviceLevel },
    { Item: 'Review period (weeks)', Value: s.reviewWeeks },
    { Item: 'Default lead time (days)', Value: s.leadTimeDays },
    { Item: 'Overstock limit (weeks of cover)', Value: s.overstockWeeks },
    { Item: 'Safety stock', Value: 'z x sigma (typical 1-week forecast error) x sqrt(lead time + review, in weeks)' },
    { Item: 'Order-up-to level', Value: 'forecast over lead time + review period + safety stock' },
    { Item: 'Generated by', Value: 'StockSense https://github.com/Harigovindbn/stocksense' },
  ];
  X.utils.book_append_sheet(wb, X.utils.json_to_sheet(notes), 'Settings & method');
  X.writeFile(wb, `stocksense-reorder-plan-${formatDay(lastWeek + 7)}.xlsx`);
}

function exportCSV() {
  const recs = planRecords();
  download(new Blob([toCSV(recs)], { type: 'text/csv' }), 'stocksense-reorder-plan.csv');
}

// ---------- events ----------

$('#chips').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (!b) return;
  state.filter = b.dataset.f;
  renderChips();
  renderTable();
});
$('#search').addEventListener('input', (e) => {
  state.search = e.target.value;
  renderTable();
});
$('#plan-table tbody').addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-sku]');
  if (!tr) return;
  state.selected = tr.dataset.sku;
  renderTable();
  renderDetail();
  if (window.innerWidth < 1050) $('#detail-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
});
for (const id of ['#service', '#lead', '#overstock']) $(id).addEventListener('change', () => state.dataset && run());
$('#sample-btn').addEventListener('click', loadSample);
$('#export-xlsx').addEventListener('click', exportExcel);
$('#export-csv').addEventListener('click', exportCSV);
$('#sales-file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    state.salesRows = await readRows(f);
    state.productRows = [];
    $('#products-file').value = '';
    state.source = f.name;
    state.selected = null;
    run();
  } catch (err) {
    showMessages([], err.message);
  }
});
$('#products-file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    state.productRows = await readRows(f);
    if (state.salesRows) run();
  } catch (err) {
    showMessages([], err.message);
  }
});

loadSample().catch((e) => showMessages([], 'Could not load the sample data: ' + e.message));
