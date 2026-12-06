// Dates are handled as whole "day numbers": days since 1970-01-01 (UTC).
// Using plain integers avoids every time-zone and daylight-saving surprise.

const MS_PER_DAY = 86400000;

/** Day number for a calendar date (month is 1-12). */
export function dayFromYMD(y, m, d) {
  return Math.round(Date.UTC(y, m - 1, d) / MS_PER_DAY);
}

/** ISO string (YYYY-MM-DD) for a day number. */
export function formatDay(day) {
  return new Date(day * MS_PER_DAY).toISOString().slice(0, 10);
}

/** 0 = Monday ... 6 = Sunday. Day 0 (1970-01-01) was a Thursday. */
export function dayOfWeek(day) {
  return (((day + 3) % 7) + 7) % 7;
}

/** Day number of the Monday that starts the week containing `day`. */
export function weekStart(day) {
  return day - dayOfWeek(day);
}

function validYMD(y, m, d) {
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1900 || y > 2100) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Look at a column of date strings and decide whether "03/04/2025" means
 * 3 April (day first, the UAE / UK / Malaysia convention) or 4 March (month first, US).
 * If any value has a first part above 12 it must be day first; if any has a
 * second part above 12 it must be month first. Otherwise default to day first.
 */
export function detectDateOrder(values) {
  let dayFirstEvidence = 0;
  let monthFirstEvidence = 0;
  for (const v of values) {
    if (typeof v !== 'string') continue;
    const m = v.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
    if (!m) continue;
    if (+m[1] > 12) dayFirstEvidence++;
    if (+m[2] > 12) monthFirstEvidence++;
  }
  return monthFirstEvidence > dayFirstEvidence ? 'MDY' : 'DMY';
}

/**
 * Parse one date value into a day number, or null if it is not a date.
 * Accepts: 2025-03-04, 2025/03/04, 2025-03-04T10:00, 04/03/2025, 04-03-2025,
 * 04.03.2025 (day first unless order === 'MDY'), JavaScript Date objects
 * and Excel serial numbers (e.g. 45720).
 */
export function parseDate(value, order = 'DMY') {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    if (isNaN(value)) return null;
    return dayFromYMD(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
  }
  if (typeof value === 'number') {
    // Excel stores dates as days since 1899-12-30.
    if (value > 20000 && value < 80000) return Math.floor(value) + dayFromYMD(1899, 12, 30);
    return null;
  }
  const s = String(value).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/);
  if (m) {
    const [y, mo, d] = [+m[1], +m[2], +m[3]];
    return validYMD(y, mo, d) ? dayFromYMD(y, mo, d) : null;
  }
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[T ].*)?$/);
  if (m) {
    const a = +m[1];
    const b = +m[2];
    const y = +m[3];
    const [d, mo] = order === 'MDY' ? [b, a] : [a, b];
    return validYMD(y, mo, d) ? dayFromYMD(y, mo, d) : null;
  }
  if (/^\d{5}(\.\d+)?$/.test(s)) return parseDate(Number(s), order);
  return null;
}
