// Reports (UI_SPECIFICATION §3.12, ACCOUNTING_RULES §10.3). Pure; same rules as the screens.
import { monthlySummary } from './summary.js';
import { addMonths, monthOf, daysInMonth } from './dates.js';

export const PERIODS = {
  this_month: 'This month',
  last_month: 'Last month',
  last_3: 'Last 3 months',
  last_6: 'Last 6 months',
  last_12: 'Last 12 months',
  ytd: 'Year to date'
};

// Inclusive list of months for a preset, ending in the current month (or last month).
export function periodMonths(preset, today) {
  const cur = monthOf(today);
  switch (preset) {
    case 'last_month': return [addMonths(cur, -1)];
    case 'last_3': return range(addMonths(cur, -2), cur);
    case 'last_6': return range(addMonths(cur, -5), cur);
    case 'last_12': return range(addMonths(cur, -11), cur);
    case 'ytd': return range(`${cur.slice(0, 4)}-01`, cur);
    default: return [cur];
  }
}

export function range(fromMonth, toMonth) {
  const out = [];
  for (let m = fromMonth; m <= toMonth && out.length < 240; m = addMonths(m, 1)) out.push(m);
  return out;
}

export const monthEnd = (month) => `${month}-${String(daysInMonth(...month.split('-').map(Number))).padStart(2, '0')}`;

export function cashflowByMonth(transactions, categories, months, opts) {
  return months.map((month) => {
    const s = monthlySummary(transactions, categories, month, opts);
    return { month, income: s.income, expenses: s.expenses, net: s.net, savingsRate: s.savingsRate };
  });
}

// Spending by category over months, ranked, with everything past `top` folded into "Other" (never more hues).
export function spendingByCategory(transactions, categories, months, { top = 8, basis } = {}) {
  const totals = new Map();
  for (const m of months) {
    for (const [id, v] of monthlySummary(transactions, categories, m, { basis }).byCategory) {
      if (categories.get(id)?.kind !== 'expense') continue;
      // Roll children up into their parent for the overview.
      const key = categories.get(id)?.parentId || id;
      totals.set(key, (totals.get(key) || 0) + v);
    }
  }
  const ranked = [...totals].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])
    .map(([id, amount]) => ({ id, name: categories.get(id)?.name || 'Uncategorised', amount }));
  const total = ranked.reduce((s, r) => s + r.amount, 0);
  if (ranked.length > top) {
    const rest = ranked.splice(top - 1);
    ranked.push({ id: 'other', name: `Other (${rest.length})`, amount: rest.reduce((s, r) => s + r.amount, 0), items: rest });
  }
  return { rows: ranked.map((r) => ({ ...r, share: total ? r.amount / total : 0 })), total };
}

// AR-10.3. Explained parts come from the ledger (cash basis, so earned-unpaid income, which is outside
// headline net worth, isn't counted); price, valuation and FX moves are the remainder, so the bridge
// always reconciles to the sen.
export function netWorthBridge({ transactions, categories, months, openingNetWorth, closingNetWorth, asOf }) {
  let income = 0;
  let expenses = 0;
  const other = new Map();
  // Closing net worth is as of `asOf`; later-dated entries in the current month belong to the future.
  const upTo = asOf ? transactions.filter((t) => t.date <= asOf) : transactions;
  for (const m of months) {
    const s = monthlySummary(upTo, categories, m);
    income += s.income;
    expenses += s.expenses;
    for (const [id, v] of s.other) other.set(id, (other.get(id) || 0) + v);
  }
  const otherRows = [...other].filter(([, v]) => v).map(([id, amount]) => ({ id, name: categories.get(id)?.name || id, amount }));
  const explained = income - expenses + otherRows.reduce((s, r) => s + r.amount, 0);
  const market = closingNetWorth - openingNetWorth - explained;
  return { opening: openingNetWorth, income, expenses, other: otherRows, market, closing: closingNetWorth };
}

// CSV with a header row; values are already-formatted strings or numbers. Quotes fields that need it.
export function toCsv(rows, columns) {
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    // Leading = + - @ would run as a formula in a spreadsheet; prefix with ' to keep it text.
    const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [columns.map((c) => esc(c.label)).join(','), ...rows.map((r) => columns.map((c) => esc(c.value(r))).join(','))].join('\n');
}
