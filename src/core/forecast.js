// 12-month cashflow projection and emergency runway (ACCOUNTING_RULES §11). Pure.
// Every amount is a line with a source, so each month cell can be explained (AR-11.5).
import { addMonths, monthOf, addDays, daysInMonth, dayInMonth } from './dates.js';
import { occurrences } from './recurring.js';
import { isLive } from './ledger.js';

export const SCENARIOS = { conservative: 'Conservative', base: 'Base', optimistic: 'Optimistic' };

const pctOf = (minor, pct) => Math.round((minor * pct) / 100);

/*
 input: {
   today, months = 12, scenario, includeContracts = true,
   openingCash,                         // base minor (available cash today)
   contracts: [{ contract, dueBase, foreign }],  // dueBase: still-due amount in MYR at today's FX
   templates, transactions, accounts (Map), toBase(minor, currency) -> base minor | null,
   loans: [{ account, terms, outstanding, months }],  // months: instalments left (null = unknown)
   cardOwedBase, variableMonthly,
   adjustments: [{ date, amount, label, monthly, kind }],  // planned costs (goal cost plans) and what-ifs; amount = outflow
   assumptions: { conservativePayDelayMonths, conservativeVariableUpliftPct, conservativeFxHaircutPct, optimisticIncludeExpected, optimisticUseProbability }
 }
*/
export function projectCashflow(input) {
  const { today, months = 12, scenario = 'base', includeContracts = true } = input;
  const a = input.assumptions || {};
  const first = monthOf(today);
  const last = addMonths(first, months - 1);
  const horizonEnd = dayInMonth(last, 31); // last day of the horizon month
  const lines = [];
  const add = (month, kind, label, amount, source, extra = {}) => {
    if (!amount || month < first || month > last) return;
    lines.push({ month, kind, label, amount, source, ...extra });
  };

  // --- Contracts (AR-11.3)
  if (includeContracts) {
    for (const { contract: c, dueBase, foreign } of input.contracts || []) {
      if (!dueBase || c.status === 'cancelled' || c.status === 'received') continue;
      let amount = dueBase;
      if (c.status === 'expected') {
        if (scenario !== 'optimistic' || a.optimisticIncludeExpected === false) continue; // never in base/conservative
        if (a.optimisticUseProbability !== false) amount = pctOf(amount, c.probabilityPct ?? 100);
      }
      if (scenario === 'conservative' && foreign && a.conservativeFxHaircutPct) amount -= pctOf(amount, a.conservativeFxHaircutPct);
      const overdue = c.expectedPayDate < today;
      let month = overdue ? first : monthOf(c.expectedPayDate);
      if (scenario === 'conservative') month = addMonths(overdue ? first : month, a.conservativePayDelayMonths ?? 1);
      add(month, 'contract', c.title, amount, { type: 'contract', id: c.id }, { overdue, status: c.status, inflow: true });
    }
  }

  // --- Recurring templates (AR-11.4). Unconfirmed past-due items land in the current month.
  const confirmed = new Set((input.transactions || [])
    .filter((t) => isLive(t) && t.recurringTemplateId).map((t) => `${t.recurringTemplateId}|${t.recurringDueDate}`));
  const loansCoveredByTemplate = new Set();
  const liquid = (id) => Boolean(input.accounts.get(id)?.liquid);
  for (const t of input.templates || []) {
    if (!t.active || t.deleted || t.forecastInclude === false) continue;
    const e = t.transactionTemplate;
    const acc = input.accounts.get(e.accountId);
    if (!acc) continue;
    const amountNative = e.amountMinor ?? (e.lines || []).reduce((s, l) => s + (l.amountMinor || 0), 0);
    const base = input.toBase(amountNative, acc.currency);
    if (base == null) continue;
    let sign = 0;
    let kind = 'fixed';
    if (e.type === 'income') { sign = liquid(e.accountId) ? 1 : 0; kind = 'income'; }
    else if (e.type === 'expense') sign = acc.class === 'asset' && !acc.liquid ? 0 : -1; // card spending is paid in cash later
    else if (e.type === 'transfer') sign = liquid(e.accountId) === liquid(e.toAccountId) ? 0 : liquid(e.accountId) ? -1 : 1;
    else if (e.type === 'loan_payment') { sign = -1; kind = 'loan'; loansCoveredByTemplate.add(e.toAccountId); }
    // card_payment templates are skipped: the spending itself is already an outflow.
    if (!sign) continue;
    for (const date of occurrences(t.schedule, addDays(today, -31), horizonEnd)) {
      if (confirmed.has(`${t.id}|${date}`) || (t.skippedDates || []).includes(date)) continue;
      const month = date < today ? first : monthOf(date);
      add(month, kind, t.name, sign * base, { type: 'template', id: t.id }, { date, inflow: sign > 0, overdue: date < today });
    }
  }

  // --- Loan instalments from loan terms (when no recurring template already covers the loan)
  const paidThisMonth = new Set((input.transactions || [])
    .filter((t) => isLive(t) && t.type === 'loan_payment' && monthOf(t.date) === first).map((t) => t.entry?.toAccountId));
  for (const { account, terms, months: left } of input.loans || []) {
    if (!terms?.instalmentMinor || loansCoveredByTemplate.has(account.id)) continue;
    const base = input.toBase(terms.instalmentMinor, account.currency);
    if (base == null) continue;
    let n = 0;
    for (let i = 0; i < months; i++) {
      if (left != null && n >= left) break;
      const month = addMonths(first, i);
      if (i === 0 && paidThisMonth.has(account.id)) continue;
      add(month, 'loan', account.name, -base, { type: 'loan', id: account.id });
      n++;
    }
  }

  // --- Credit card balances: assume paid in full next month
  if (input.cardOwedBase > 0) add(addMonths(first, 1), 'card', 'Credit card balances', -input.cardOwedBase, { type: 'cards' });

  // --- Variable spending baseline, prorated for the rest of this month
  const uplift = scenario === 'conservative' ? (a.conservativeVariableUpliftPct ?? 10) : 0;
  const variable = (input.variableMonthly || 0) + pctOf(input.variableMonthly || 0, uplift);
  if (variable > 0) {
    const [y, m] = first.split('-').map(Number);
    const dim = daysInMonth(y, m);
    const remaining = dim - Number(today.slice(8, 10)) + 1;
    for (let i = 0; i < months; i++) {
      const amt = i === 0 ? Math.round((variable * remaining) / dim) : variable;
      add(addMonths(first, i), 'variable', 'Day-to-day spending', -amt, { type: 'variable' });
    }
  }

  // --- Planned costs with a date (baby cost plan) and what-if spending. Past-due unpaid ones land this month.
  for (const adj of input.adjustments || []) {
    if (!adj.amount || !adj.date) continue;
    const start = adj.date < today ? first : monthOf(adj.date);
    for (let month = start; month <= last; month = addMonths(month, 1)) {
      add(month, adj.kind || 'planned', adj.label, -adj.amount, { type: adj.kind || 'planned' }, { date: adj.date < today ? null : adj.date });
      if (!adj.monthly) break;
    }
  }

  // --- Roll forward
  const out = [];
  let cash = input.openingCash;
  for (let i = 0; i < months; i++) {
    const month = addMonths(first, i);
    const ml = lines.filter((l) => l.month === month);
    const inflow = ml.filter((l) => l.amount > 0).reduce((s, l) => s + l.amount, 0);
    const outflow = -ml.filter((l) => l.amount < 0).reduce((s, l) => s + l.amount, 0);
    const byKind = {};
    for (const l of ml) byKind[l.kind] = (byKind[l.kind] || 0) + l.amount;
    const opening = cash;
    cash = opening + inflow - outflow;
    out.push({ month, opening, inflow, outflow, closing: cash, byKind, lines: ml });
  }
  const [fy, fm] = first.split('-').map(Number);
  const dimFirst = daysInMonth(fy, fm);
  // Share of the current month still ahead (runway is measured from today, not from the 1st).
  const firstMonthFraction = (dimFirst - Number(today.slice(8, 10)) + 1) / dimFirst;
  return { months: out, lines, firstMonthFraction };
}

// AR-11.6. `noIncome` is a projection run with includeContracts=false over a long horizon.
export function runway({ availableCash, essentialMonthly, noIncome }) {
  const simple = essentialMonthly > 0 ? availableCash / essentialMonthly : null;
  let obligations = null;
  const frac = noIncome.firstMonthFraction ?? 1;
  for (let i = 0; i < noIncome.months.length; i++) {
    const m = noIncome.months[i];
    if (m.closing < 0) {
      const burn = m.outflow - m.inflow;
      const share = burn > 0 ? Math.max(0, m.opening) / burn : 0;
      // Months before this one (the first counts only for the days left), plus the part of this month covered.
      obligations = (i === 0 ? 0 : frac + (i - 1)) + share * (i === 0 ? frac : 1);
      break;
    }
  }
  return { simple, obligations, beyondHorizon: obligations == null, horizonMonths: noIncome.months.length, firstMonthFraction: frac };
}
