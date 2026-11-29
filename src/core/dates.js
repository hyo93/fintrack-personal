// Plain-string dates: 'YYYY-MM-DD' and months 'YYYY-MM', local to Asia/Kuala_Lumpur.

export const TZ = 'Asia/Kuala_Lumpur';

export function todayISO(now = new Date(), timeZone = TZ) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export const monthOf = (date) => date.slice(0, 7);

export const daysInMonth = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();

const pad = (n) => String(n).padStart(2, '0');
const parts = (date) => date.split('-').map(Number);

export function addMonths(month, n) {
  const [y, m] = parts(month);
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}`;
}

export function addDays(date, n) {
  const [y, m, d] = parts(date);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

// Day `day` of `month`, clamped to the month's last day (31 -> 30 Nov, 28/29 Feb).
export function dayInMonth(month, day) {
  const [y, m] = parts(month);
  return `${month}-${pad(Math.min(day, daysInMonth(y, m)))}`;
}

export function diffDays(a, b) {
  const [ay, am, ad] = parts(a);
  const [by, bm, bd] = parts(b);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

export function formatDate(date, opts = { day: 'numeric', month: 'short', year: 'numeric' }) {
  const [y, m, d] = parts(date);
  return new Intl.DateTimeFormat('en-MY', { ...opts, timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function formatMonth(month, style = 'long') {
  const [y, m] = parts(month);
  return new Intl.DateTimeFormat('en-MY', { month: style, year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
}

export function weekdayLabel(date) {
  const [y, m, d] = parts(date);
  return new Intl.DateTimeFormat('en-MY', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
}
