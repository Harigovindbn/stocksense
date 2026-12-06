// Turns forecasts into reorder decisions.

/**
 * Inverse of the standard normal distribution (Acklam's approximation,
 * accurate to about 1e-9). normInv(0.95) = 1.645: to be 95% sure of not
 * running out, hold 1.645 "typical errors" of extra stock.
 */
export function normInv(p) {
  if (!(p > 0 && p < 1)) throw new Error('p must be between 0 and 1');
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  let q;
  let r;
  if (p < pl) {
    q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > 1 - pl) {
    q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  q = p - 0.5;
  r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/** Total forecast demand over `weeks` weeks (fractions allowed; repeats the last week if needed). */
export function sumForecast(forecast, weeks) {
  if (weeks <= 0 || !forecast.length) return 0;
  let total = 0;
  const whole = Math.floor(weeks);
  for (let i = 0; i < whole; i++) total += forecast[Math.min(i, forecast.length - 1)];
  const frac = weeks - whole;
  if (frac > 0) total += frac * forecast[Math.min(whole, forecast.length - 1)];
  return total;
}

export const PLAN_DEFAULTS = Object.freeze({
  serviceLevel: 0.95,
  reviewWeeks: 1,
  leadTimeDays: 14,
  overstockWeeks: 16,
});

const roundUpTo = (q, pack) => (pack > 1 ? Math.ceil(q / pack - 1e-9) * pack : Math.ceil(q - 1e-9));

/**
 * Reorder plan for one product (periodic review, order-up-to policy).
 *
 *   L  = lead time in weeks, R = review period (how often you order)
 *   Safety stock  = z x sigma1 x sqrt(L + R)
 *   Reorder point = forecast demand over L + z x sigma1 x sqrt(L)
 *   Order-up-to   = forecast demand over L + R + safety stock
 *   Order qty     = order-up-to - (on hand + on order), rounded up to the case pack
 *
 * Status (first that applies):
 *   stockout_risk - stock on hand will not last until a new order could arrive
 *   reorder       - stock position is at or below the reorder point
 *   overstock     - more than `overstockWeeks` weeks of cover (and above the order-up-to
 *                   level), or stock on hand with no sales in the last 13 weeks
 *   ok            - the order quantity (if any) is the routine weekly top-up
 */
export function planSku(input) {
  const o = { ...PLAN_DEFAULTS, ...input };
  const f = o.forecast;
  const L = Math.max(0, (Number.isFinite(o.leadTimeDays) ? o.leadTimeDays : PLAN_DEFAULTS.leadTimeDays) / 7);
  const R = o.reviewWeeks;
  const P = L + R;
  const z = normInv(o.serviceLevel);
  const sigma = Math.max(0, o.sigma1 || 0);
  const onHand = Number.isFinite(o.onHand) ? o.onHand : 0;
  const onOrder = Number.isFinite(o.onOrder) ? o.onOrder : 0;
  const casePack = Number.isFinite(o.casePack) && o.casePack > 1 ? o.casePack : 1;
  const unitCost = Number.isFinite(o.unitCost) ? o.unitCost : 0;

  const demandL = sumForecast(f, L);
  const demandP = sumForecast(f, P);
  const safetyStock = z * sigma * Math.sqrt(P);
  const reorderPoint = demandL + z * sigma * Math.sqrt(L);
  const orderUpTo = demandP + safetyStock;
  const position = onHand + onOrder;
  const raw = orderUpTo - position;
  const orderQty = raw > 0 ? roundUpTo(raw, casePack) : 0;
  const weeklyRate = sumForecast(f, Math.min(4, f.length)) / Math.min(4, f.length || 1);
  const weeksOfCover = weeklyRate > 0 ? onHand / weeklyRate : onHand > 0 ? Infinity : 0;
  const recent = o.recentSales13;
  const deadStock = onHand > 0 && recent === 0;

  let status = 'ok';
  const reasons = [];
  if (onHand < demandL && demandL > 0) {
    status = 'stockout_risk';
    reasons.push(`On hand (${fmt(onHand)}) is below expected sales during the ${fmt(L * 7)}-day lead time (${fmt(demandL)}).`);
  } else if (position <= reorderPoint && orderQty > 0) {
    status = 'reorder';
    reasons.push(`Stock position (${fmt(position)}) is at or below the reorder point (${fmt(reorderPoint)}).`);
  } else if (deadStock) {
    status = 'overstock';
    reasons.push('No sales in the last 13 weeks but stock is on hand.');
  } else if (weeksOfCover > o.overstockWeeks && onHand > orderUpTo) {
    status = 'overstock';
    reasons.push(`${fmt(weeksOfCover)} weeks of cover is more than the ${o.overstockWeeks}-week limit.`);
  }
  const excessUnits = status === 'overstock' ? Math.max(0, onHand - orderUpTo) : 0;
  return {
    leadWeeks: L,
    protectionWeeks: P,
    z,
    sigma1: sigma,
    weeklyRate,
    demandLeadTime: demandL,
    demandProtection: demandP,
    safetyStock,
    reorderPoint,
    orderUpTo,
    position,
    orderQty,
    orderValue: orderQty * unitCost,
    weeksOfCover,
    excessUnits,
    excessValue: excessUnits * unitCost,
    status,
    reasons,
  };
}

function fmt(v) {
  if (!Number.isFinite(v)) return '∞';
  return Math.abs(v) >= 10 ? Math.round(v).toString() : (Math.round(v * 10) / 10).toString();
}
