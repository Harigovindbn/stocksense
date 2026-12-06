// Forecasting models. Each `fit*` function takes a weekly history (array of
// numbers, oldest first) and returns { name, params, predict(h) } where
// predict(h) gives the next h weekly forecasts. Forecasts are never negative.

export const SEASON = 52; // weeks in a year (close enough: 52.18)

const clamp0 = (a) => a.map((v) => (v > 0 ? v : 0));
const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);

/** Naive: next week will be the same as last week. The benchmark every model must beat. */
export function fitNaive(y) {
  const last = y.length ? y[y.length - 1] : 0;
  return { name: 'naive', params: {}, predict: (h) => Array(h).fill(last) };
}

/** Seasonal naive: next week will be the same as the same week last year. */
export function fitSeasonalNaive(y) {
  if (y.length < SEASON) return { ...fitNaive(y), name: 'seasonal_naive' };
  const n = y.length;
  return {
    name: 'seasonal_naive',
    params: {},
    predict: (h) => Array.from({ length: h }, (_, i) => y[n - SEASON + (i % SEASON)]),
  };
}

/** Moving average of the last k weeks. */
export function fitMovingAverage(y, k = 8) {
  const m = mean(y.slice(-k));
  return { name: 'moving_avg_8', params: { k }, predict: (h) => Array(h).fill(m) };
}

// ---- Simple exponential smoothing (SES) ----------------------------------

function sesRun(y, alpha) {
  let level = mean(y.slice(0, Math.min(4, y.length)));
  let sse = 0;
  for (let t = 0; t < y.length; t++) {
    const e = y[t] - level;
    if (t >= 1) sse += e * e;
    level += alpha * e;
  }
  return { level, sse };
}

const SES_ALPHAS = [0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 0.7];

/**
 * Simple exponential smoothing: a weighted average where recent weeks count
 * more. The weight (alpha) is picked from a small grid by the lowest
 * one-step-ahead squared error on the history itself.
 */
export function fitSES(y) {
  if (!y.length) return { name: 'ses', params: {}, predict: (h) => Array(h).fill(0) };
  let best = null;
  for (const a of SES_ALPHAS) {
    const r = sesRun(y, a);
    if (!best || r.sse < best.sse - 1e-9) best = { ...r, alpha: a };
  }
  const level = Math.max(0, best.level);
  return { name: 'ses', params: { alpha: best.alpha }, predict: (h) => Array(h).fill(level) };
}

// ---- Holt's linear trend, damped -----------------------------------------

const PHI = 0.9;

function holtRun(y, alpha, beta) {
  let level = y[0];
  let trend = y.length > 4 ? (y[4] - y[0]) / 4 : 0;
  let sse = 0;
  for (let t = 1; t < y.length; t++) {
    const f = level + PHI * trend;
    const e = y[t] - f;
    sse += e * e;
    const newLevel = f + alpha * e;
    trend = PHI * trend + alpha * beta * e;
    level = newLevel;
  }
  return { level, trend, sse };
}

/**
 * Damped trend (Holt): follows a level plus a trend, but the trend fades out
 * (multiplied by 0.9 each week) so long-range forecasts do not explode.
 */
export function fitHoltDamped(y) {
  if (y.length < 6) return { ...fitSES(y), name: 'holt_damped' };
  let best = null;
  for (const a of [0.1, 0.2, 0.3, 0.5]) {
    for (const b of [0.05, 0.1, 0.2]) {
      const r = holtRun(y, a, b);
      if (!best || r.sse < best.sse - 1e-9) best = { ...r, alpha: a, beta: b };
    }
  }
  const { level, trend } = best;
  return {
    name: 'holt_damped',
    params: { alpha: best.alpha, beta: best.beta, phi: PHI },
    predict: (h) => {
      const out = [];
      let damp = 0;
      let p = 1;
      for (let i = 1; i <= h; i++) {
        p *= PHI;
        damp += p;
        out.push(level + damp * trend);
      }
      return clamp0(out);
    },
  };
}

// ---- Seasonal baseline (week-of-year index x smoothed level) --------------

/**
 * Weekly seasonal index from classical decomposition: divide each week by a
 * centred 52-week moving average, average those ratios for each week of the
 * year, smooth across neighbouring weeks (holidays like Ramadan move ~11 days
 * a year) and scale so the 52 indices average to 1.
 * Needs at least two years of history.
 */
export function seasonalIndex(y) {
  const n = y.length;
  const half = SEASON / 2;
  const sums = new Float64Array(SEASON);
  const counts = new Float64Array(SEASON);
  // prefix sums for a fast 2x52 centred moving average
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + y[i];
  for (let t = half; t < n - half; t++) {
    const a = (pre[t + half] - pre[t - half]) / SEASON;
    const b = (pre[t + half + 1] - pre[t - half + 1]) / SEASON;
    const ma = (a + b) / 2;
    if (ma <= 0) continue;
    const slot = t % SEASON;
    sums[slot] += y[t] / ma;
    counts[slot] += 1;
  }
  const raw = Array.from({ length: SEASON }, (_, s) => (counts[s] ? sums[s] / counts[s] : 1));
  const w = [1, 2, 3, 2, 1]; // triangular smoothing over 5 weeks
  const smooth = raw.map((_, s) => {
    let acc = 0;
    let ws = 0;
    for (let k = -2; k <= 2; k++) {
      acc += w[k + 2] * raw[(s + k + SEASON) % SEASON];
      ws += w[k + 2];
    }
    return acc / ws;
  });
  const m = mean(smooth) || 1;
  return smooth.map((v) => Math.min(5, Math.max(0.05, v / m)));
}

export function fitSeasonal(y) {
  if (y.length < 2 * SEASON) return { ...fitSES(y), name: 'seasonal' };
  const idx = seasonalIndex(y);
  const n = y.length;
  const deseason = y.map((v, t) => v / idx[t % SEASON]);
  const ses = fitSES(deseason);
  const level = ses.predict(1)[0];
  return {
    name: 'seasonal',
    params: { alpha: ses.params.alpha },
    index: idx,
    predict: (h) => Array.from({ length: h }, (_, i) => level * idx[(n + i) % SEASON]),
  };
}

// ---- Croston (SBA) for slow, lumpy items ---------------------------------

/**
 * Croston's method with the Syntetos-Boylan correction, for items that sell
 * in some weeks and not at all in others. It smooths the size of non-zero
 * sales and the gap between them separately; forecast = size / gap.
 */
export function fitCroston(y, alpha = 0.1) {
  // Start from the average sale size and average gap over the whole history,
  // then smooth week by week so recent behaviour counts more.
  const sizes = [];
  const gaps = [];
  let g = 1;
  for (const v of y) {
    if (v > 0) {
      sizes.push(v);
      gaps.push(g);
      g = 1;
    } else g++;
  }
  if (!sizes.length) return { name: 'croston_sba', params: { alpha }, predict: (h) => Array(h).fill(0) };
  let z = mean(sizes);
  let p = mean(gaps.slice(1).length ? gaps.slice(1) : gaps);
  for (let i = 0; i < sizes.length; i++) {
    z += alpha * (sizes[i] - z);
    if (i > 0) p += alpha * (gaps[i] - p); // the first gap only counts weeks before the first sale
  }
  const f = (1 - alpha / 2) * (z / p);
  return { name: 'croston_sba', params: { alpha }, predict: (h) => Array(h).fill(f) };
}

export const MODELS = {
  naive: fitNaive,
  seasonal_naive: fitSeasonalNaive,
  moving_avg_8: fitMovingAverage,
  ses: fitSES,
  holt_damped: fitHoltDamped,
  seasonal: fitSeasonal,
  croston_sba: fitCroston,
};

export const MODEL_LABELS = {
  naive: 'Naive (last week)',
  seasonal_naive: 'Seasonal naive (same week last year)',
  moving_avg_8: '8-week moving average',
  ses: 'Exponential smoothing',
  holt_damped: 'Damped trend (Holt)',
  seasonal: 'Seasonal baseline',
  croston_sba: 'Croston SBA (slow movers)',
  auto: 'StockSense auto-select',
};
