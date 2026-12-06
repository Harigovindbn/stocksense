// Model selection, accuracy metrics and the walk-forward backtest.

import { MODELS, SEASON, fitSES } from './models.js';

/** Running totals for accuracy metrics, so results can be added across products. */
export function emptyAcc() {
  return { n: 0, absErr: 0, actual: 0, signedErr: 0, apeSum: 0, apeN: 0, sqErr: 0 };
}

export function addPair(acc, actual, forecast) {
  const e = forecast - actual;
  acc.n++;
  acc.absErr += Math.abs(e);
  acc.actual += actual;
  acc.signedErr += e;
  acc.sqErr += e * e;
  if (actual > 0) {
    acc.apeSum += Math.abs(e) / actual;
    acc.apeN++;
  }
  return acc;
}

export function mergeAcc(a, b) {
  const out = emptyAcc();
  for (const k of Object.keys(out)) out[k] = a[k] + b[k];
  return out;
}

/**
 * WAPE: total absolute error / total actual sales (lower is better).
 * MAPE: average of |error| / actual, only over weeks with sales (it is
 *       undefined when actual = 0, which is common for slow movers).
 * Bias: total (forecast - actual) / total actual. Positive = forecasts too high.
 */
export function finalize(acc) {
  return {
    n: acc.n,
    wape: acc.actual > 0 ? acc.absErr / acc.actual : null,
    mape: acc.apeN > 0 ? acc.apeSum / acc.apeN : null,
    bias: acc.actual > 0 ? acc.signedErr / acc.actual : null,
    rmse: acc.n > 0 ? Math.sqrt(acc.sqErr / acc.n) : null,
  };
}

const zeroShare = (a) => (a.length ? a.filter((v) => v === 0).length / a.length : 0);

/** Which models are allowed for this history (seasonal ones need enough years). */
export function candidatesFor(y) {
  // naive and seasonal naive are kept as benchmarks only: on noisy weekly
  // data they win short validation windows by luck more often than by skill.
  const c = ['moving_avg_8', 'ses', 'holt_damped'];
  if (y.length >= 2 * SEASON) c.push('seasonal');
  if (zeroShare(y.slice(-26)) >= 0.3) c.push('croston_sba');
  return c;
}

export const SELECTION = Object.freeze({ validationWeeks: 26, horizon: 4, minHistory: 39 });

/**
 * Pick the best model for one product: for each of the last 26 weeks of the
 * history, refit each candidate on the weeks before it and forecast 1-4 weeks
 * ahead. The candidate with the lowest WAPE wins (ties go to the simpler
 * model, listed first). Also returns sigma1, the typical size of a one-week
 * forecast error, used later for safety stock.
 */
export function selectModel(y, opts = {}) {
  const { validationWeeks, horizon, minHistory } = { ...SELECTION, ...opts };
  const n = y.length;
  if (n < minHistory) {
    // Too short to test models fairly: use smoothing and its in-sample error.
    const fit = n >= 2 ? fitSES(y) : MODELS.moving_avg_8(y);
    let sq = 0;
    let level = y[0] || 0;
    for (let t = 1; t < n; t++) {
      sq += (y[t] - level) ** 2;
      level += (fit.params.alpha || 0.3) * (y[t] - level);
    }
    const m = n ? y.reduce((s, v) => s + v, 0) / n : 0;
    const sigma1 = n >= 3 ? Math.sqrt(sq / (n - 1)) : Math.max(1, Math.sqrt(m));
    return { model: fit.name, fit, sigma1: Math.max(sigma1, Math.sqrt(m)), scores: {}, shortHistory: true };
  }
  const cands = candidatesFor(y);
  const scores = {};
  let best = null;
  for (const name of cands) {
    let abs = 0;
    let act = 0;
    let sq1 = 0;
    let n1 = 0;
    for (let o = n - validationWeeks; o < n; o++) {
      const f = MODELS[name](y.slice(0, o)).predict(Math.min(horizon, n - o));
      for (let j = 0; j < f.length; j++) {
        abs += Math.abs(f[j] - y[o + j]);
        act += y[o + j];
        if (j === 0) {
          sq1 += (f[0] - y[o]) ** 2;
          n1++;
        }
      }
    }
    const score = act > 0 ? abs / act : abs;
    scores[name] = score;
    if (!best || score < best.score - 1e-12) best = { name, score, sigma1: Math.sqrt(sq1 / n1) };
  }
  const fit = MODELS[best.name](y);
  const m = y.slice(-13).reduce((s, v) => s + v, 0) / Math.min(13, n);
  // Floor: count-like demand varies at least as much as a Poisson process.
  const sigma1 = Math.max(best.sigma1, Math.sqrt(m));
  return { model: best.name, fit, sigma1, scores, shortHistory: false };
}

/** Forecast the next `horizon` weeks with automatic model selection. */
export function forecastAuto(y, horizon = 12) {
  const sel = selectModel(y);
  return { ...sel, forecast: sel.fit.predict(horizon) };
}

export const BACKTEST = Object.freeze({ testWeeks: 26, horizon: 8, scoreHorizon: 4, minTrain: 26 });

/**
 * Walk-forward backtest. For every week in the last `testWeeks` weeks, pretend
 * it is that week: fit each model only on the weeks before it, forecast the
 * next `horizon` weeks, then compare with what really sold. Nothing from the
 * future is ever used to make a forecast.
 */
export function backtest(y, opts = {}) {
  const { testWeeks, horizon, scoreHorizon, minTrain, models } = {
    ...BACKTEST,
    models: [...Object.keys(MODELS), 'auto'],
    ...opts,
  };
  const n = y.length;
  const start = Math.max(minTrain, n - testWeeks);
  const forecasts = {};
  const acc = {};
  const accByH = {};
  for (const m of models) {
    forecasts[m] = {};
    acc[m] = emptyAcc();
    accByH[m] = Array.from({ length: horizon }, emptyAcc);
  }
  const sigma = {};
  const chosen = {};
  for (let o = start; o < n; o++) {
    const train = y.slice(0, o);
    for (const m of models) {
      let f;
      if (m === 'auto') {
        const sel = selectModel(train);
        f = sel.fit.predict(horizon);
        sigma[o] = sel.sigma1;
        chosen[o] = sel.model;
      } else {
        f = MODELS[m](train).predict(horizon);
      }
      forecasts[m][o] = f;
      for (let j = 0; j < horizon && o + j < n; j++) {
        addPair(accByH[m][j], y[o + j], f[j]);
        if (j < scoreHorizon) addPair(acc[m], y[o + j], f[j]);
      }
    }
  }
  return { start, n, horizon, scoreHorizon, forecasts, sigma, chosen, acc, accByH, models };
}
