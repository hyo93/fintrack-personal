// Reports (UI_SPECIFICATION §3.12). Every chart has its numbers in a table and a CSV export.
import { h, mount, icon } from '../../components/dom.js';
import { confirmDialog, toast } from '../../components/feedback.js';
import { toInputString } from '../../core/money.js';
import { todayISO, formatMonth, monthOf, addMonths } from '../../core/dates.js';
import { ACCOUNT_GROUPS, groupOf, isLoan } from '../../core/accounts.js';
import { PERIODS, periodMonths, cashflowByMonth, spendingByCategory, netWorthBridge, monthEnd, toCsv } from '../../core/reports.js';
import { payoffProjection } from '../../core/loans.js';
import { lineChart, columnChart, rankedBars, stackedBar } from '../../components/chart.js';
import { lookups, netWorthAt, loanTermsFor, balances } from '../finance.js';
import { money, select, segmented, emptyState } from '../ui.js';

const REPORTS = [['cashflow', 'Cashflow'], ['spending', 'Spending'], ['networth', 'Net worth'], ['allocation', 'Allocation'], ['debt', 'Debt']];
const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)', 'var(--series-6)', 'var(--series-7)', 'var(--series-8)'];

export function renderReports(main, ctx) {
  const repo = ctx.repo;
  const lk = lookups(repo);
  const q = ctx.params.query;
  const report = REPORTS.some(([k]) => k === ctx.params.path[0]) ? ctx.params.path[0] : 'cashflow';
  const period = Object.hasOwn(PERIODS, q.get('p') || '') ? q.get('p') : 'last_6';
  const basis = q.get('basis') === 'accrual' ? 'accrual' : 'cash';
  const today = todayISO();
  const months = periodMonths(period, today);
  const fmt = (v) => money(v, 'MYR', lk.currencies);
  const go = (r, patch = {}) => {
    const p = new URLSearchParams({ p: period, ...(basis === 'accrual' ? { basis } : {}), ...patch });
    ctx.navigate(`#/reports/${r}?${p}`);
  };

  if (!lk.accounts.size) return mount(main, emptyState({ ic: 'file', title: 'Reports need data', body: 'Add accounts and transactions first.', action: h('a', { class: 'btn btn-primary', href: '#/accounts/new' }, icon('plus'), 'Add account') }));

  const periodPick = select(Object.entries(PERIODS), period, { 'aria-label': 'Period' });
  periodPick.addEventListener('change', () => go(report, { p: periodPick.value }));
  const tabs = h('nav', { class: 'report-tabs', 'aria-label': 'Reports' },
    REPORTS.map(([k, label]) => h('a', { href: `#/reports/${k}?p=${period}${basis === 'accrual' ? '&basis=accrual' : ''}`, 'aria-current': k === report ? 'page' : null, text: label })));
  const showsPeriod = ['cashflow', 'spending', 'networth'].includes(report);

  const body = {
    cashflow: () => cashflowReport(repo, lk, months, basis, fmt, (b) => go(report, { basis: b })),
    spending: () => spendingReport(repo, lk, months, fmt),
    networth: () => networthReport(repo, lk, months, fmt),
    allocation: () => allocationReport(repo, lk, today, fmt),
    debt: () => debtReport(repo, lk, today, fmt)
  }[report]();

  mount(main, h('div', { class: 'stack' },
    tabs,
    showsPeriod && h('div', { class: 'filters filters-2' }, periodPick,
      h('span', { class: 'small muted', text: months.length > 1 ? `${formatMonth(months[0], 'short')} – ${formatMonth(months.at(-1), 'short')}` : formatMonth(months[0]) })),
    body));
}

function dataTable(columns, rows, filename) {
  const table = h('table', { class: 'table' },
    h('thead', {}, h('tr', {}, columns.map((c) => h('th', { class: c.num ? 'num' : '', text: c.label })))),
    h('tbody', {}, rows.map((r) => h('tr', {}, columns.map((c) => h('td', { class: c.num ? 'num' : '', text: c.show ? c.show(r) : c.value(r) }))))));
  const exportBtn = h('button', { class: 'btn btn-text', type: 'button', onClick: async () => {
    const ok = await confirmDialog({ title: 'Export unencrypted CSV?', body: 'The file is plain text that anyone can read. Keep it somewhere private and delete it when done.', confirmLabel: 'Export CSV' });
    if (!ok) return;
    const url = URL.createObjectURL(new Blob([toCsv(rows, columns)], { type: 'text/csv' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: filename });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(`Saved ${filename}`);
  } }, icon('download'), 'CSV');
  return h('details', { class: 'more' }, h('summary', { text: 'Show data' }), table, exportBtn);
}

const plain = (minor) => toInputString(minor); // CSV numbers only; display uses money()

const missingFxNote = (names) => names.length > 0 && h('div', { class: 'alert alert-warning' }, icon('alert'),
  h('p', { class: 'grow', text: `Not included (no exchange rate): ${names.join(', ')}.` }),
  h('a', { class: 'btn btn-text', href: '#/fx', text: 'Add rate' }));

function cashflowReport(repo, lk, months, basis, fmt, setBasis) {
  const rows = cashflowByMonth(repo.all('transactions'), lk.categories, months, { basis });
  const totIn = rows.reduce((s, r) => s + r.income, 0);
  const totOut = rows.reduce((s, r) => s + r.expenses, 0);
  return h('div', { class: 'stack' },
    h('div', { class: 'row-between' },
      segmented([['cash', 'Cash received'], ['accrual', 'Earned']], basis, setBasis, 'Income basis'),
      h('span', { class: 'small muted', text: basis === 'cash' ? 'Contract income when paid' : 'Contract income when earned' })),
    h('dl', { class: 'summary-bar' },
      h('div', {}, h('dt', { text: 'Income' }), h('dd', { class: 'amount', text: fmt(totIn) })),
      h('div', {}, h('dt', { text: 'Spending' }), h('dd', { class: 'amount', text: fmt(totOut) })),
      h('div', {}, h('dt', { text: 'Saved' }), h('dd', { class: 'amount', text: totIn > 0 ? `${Math.round(((totIn - totOut) / totIn) * 100)}%` : fmt(totIn - totOut) }))),
    columnChart({
      labels: rows.map((r) => formatMonth(r.month, 'short').split(' ')[0]),
      tooltipLabels: rows.map((r) => formatMonth(r.month)),
      series: [{ name: 'Income', color: 'var(--series-3)', values: rows.map((r) => r.income / 100) }, { name: 'Spending', color: 'var(--series-2)', values: rows.map((r) => r.expenses / 100) }],
      format: (v) => fmt(Math.round(v * 100)),
      ariaLabel: `Income and spending per month. Total income ${fmt(totIn)}, spending ${fmt(totOut)}.`
    }),
    dataTable([
      { label: 'Month', value: (r) => r.month, show: (r) => formatMonth(r.month) },
      { label: 'Income', num: true, value: (r) => plain(r.income), show: (r) => fmt(r.income) },
      { label: 'Spending', num: true, value: (r) => plain(r.expenses), show: (r) => fmt(r.expenses) },
      { label: 'Net', num: true, value: (r) => plain(r.net), show: (r) => fmt(r.net) }
    ], rows, `fintrack-cashflow-${months[0]}-${months.at(-1)}.csv`));
}

function spendingReport(repo, lk, months, fmt) {
  const s = spendingByCategory(repo.all('transactions'), lk.categories, months);
  if (!s.rows.length) return emptyState({ ic: 'chart', title: 'No spending in this period' });
  return h('div', { class: 'stack' },
    h('p', {}, h('span', { class: 'muted', text: 'Total spending ' }), h('strong', { class: 'amount', text: fmt(s.total) }),
      months.length > 1 && h('span', { class: 'muted', text: ` · ${fmt(Math.round(s.total / months.length))}/month` })),
    rankedBars({
      rows: s.rows.map((r) => ({ label: r.name, value: r.amount, note: `${Math.round(r.share * 100)}%` })),
      format: fmt, ariaLabel: `Spending by category, largest first. ${s.rows.map((r) => `${r.name} ${fmt(r.amount)}`).join(', ')}.`
    }),
    dataTable([
      { label: 'Category', value: (r) => r.name },
      { label: 'Amount', num: true, value: (r) => plain(r.amount), show: (r) => fmt(r.amount) },
      { label: 'Share', num: true, value: (r) => `${(r.share * 100).toFixed(1)}%` }
    ], s.rows, `fintrack-spending-${months[0]}-${months.at(-1)}.csv`));
}

function networthReport(repo, lk, months, fmt) {
  const history = [addMonths(months[0], -1), ...months].map((m) => {
    const asOf = m === monthOf(todayISO()) ? todayISO() : monthEnd(m);
    const s = netWorthAt(repo, asOf);
    return { month: m, netWorth: s.netWorth, assets: s.assets, liabilities: s.liabilities };
  });
  const b = netWorthBridge({ transactions: repo.all('transactions'), categories: lk.categories, months, openingNetWorth: history[0].netWorth, closingNetWorth: history.at(-1).netWorth, asOf: todayISO() });
  const change = b.closing - b.opening;
  const signed = (v) => money(v, 'MYR', lk.currencies, { sign: 'always' });
  const shown = history.slice(1);
  return h('div', { class: 'stack' },
    h('p', {}, h('span', { class: 'muted', text: 'Change in this period ' }), h('strong', { class: `amount ${change < 0 ? 'tone-negative' : 'tone-positive'}`, text: signed(change) })),
    lineChart({
      labels: shown.map((r) => formatMonth(r.month, 'short').split(' ')[0]),
      tooltipLabels: shown.map((r) => `End of ${formatMonth(r.month)}`),
      series: [{ name: 'Net worth', color: 'var(--series-1)', values: shown.map((r) => r.netWorth / 100) }],
      format: (v) => fmt(Math.round(v * 100)),
      ariaLabel: `Net worth at each month end, from ${fmt(shown[0].netWorth)} to ${fmt(shown.at(-1).netWorth)}.`
    }),
    h('section', { class: 'card' },
      h('h2', { class: 'label', text: 'What changed it' }),
      h('dl', { class: 'kv bridge' },
        h('dt', { text: `Net worth at end of ${formatMonth(history[0].month, 'short')}` }), h('dd', { text: fmt(b.opening) }),
        h('dt', { text: 'Income (cash received)' }), h('dd', { text: signed(b.income) }),
        h('dt', { text: 'Spending' }), h('dd', { text: signed(-b.expenses) }),
        ...b.other.flatMap((o) => [h('dt', { text: o.name }), h('dd', { text: signed(o.amount) })]),
        h('dt', { text: 'Market, valuation & exchange-rate changes' }), h('dd', { text: signed(b.market) }),
        h('dt', {}, h('strong', { text: 'Now' })), h('dd', {}, h('strong', { text: fmt(b.closing) })))),
    h('p', { class: 'small muted', text: 'Paying off loan principal or moving money between accounts doesn’t change net worth, so it doesn’t appear here.' }),
    dataTable([
      { label: 'Month end', value: (r) => r.month, show: (r) => formatMonth(r.month) },
      { label: 'Assets', num: true, value: (r) => plain(r.assets), show: (r) => fmt(r.assets) },
      { label: 'Liabilities', num: true, value: (r) => plain(r.liabilities), show: (r) => fmt(r.liabilities) },
      { label: 'Net worth', num: true, value: (r) => plain(r.netWorth), show: (r) => fmt(r.netWorth) }
    ], shown, `fintrack-networth-${months[0]}-${months.at(-1)}.csv`));
}

function allocationReport(repo, lk, today, fmt) {
  const sheet = netWorthAt(repo, today);
  const assets = sheet.items.filter((i) => i.account.class === 'asset' && i.account.type !== 'receivable' && !i.account.archived && i.base > 0);
  const groups = ACCOUNT_GROUPS.filter(([g]) => !['card', 'loan'].includes(g))
    .map(([g, label]) => ({ label, value: assets.filter((i) => groupOf(i.account) === g).reduce((s, i) => s + i.base, 0) }))
    .filter((x) => x.value > 0);
  if (!groups.length) return emptyState({ ic: 'wealth', title: 'No assets yet' });
  // Colour follows the group (fixed order), never its rank.
  const colorOf = Object.fromEntries(ACCOUNT_GROUPS.map(([, label], i) => [label, SERIES[i]]));
  const segments = groups.map((g) => ({ ...g, color: colorOf[g.label] }));
  const total = groups.reduce((s, g) => s + g.value, 0);
  const priced = sheet.holdings.filter((r) => r.qty > 0n).map((r) => ({ label: r.instrument.symbol, value: lk.toBase(r.marketValue, r.currency, today)?.baseMinor ?? null }));
  const unpriced = priced.filter((x) => x.value == null).map((x) => x.label);
  const holdings = priced.filter((x) => x.value != null).sort((a, b) => b.value - a.value);
  const topHoldings = holdings.length > 5 ? [...holdings.slice(0, 4), { label: `Others (${holdings.length - 4})`, value: holdings.slice(4).reduce((s, x) => s + x.value, 0) }] : holdings;
  return h('div', { class: 'stack' },
    h('p', {}, h('span', { class: 'muted', text: 'Total assets ' }), h('strong', { class: 'amount', text: fmt(total) })),
    missingFxNote(sheet.missing.filter((a) => a.class === 'asset').map((a) => a.name).concat(unpriced)),
    stackedBar({ segments, format: fmt, ariaLabel: `Assets by type: ${segments.map((s) => `${s.label} ${fmt(s.value)}`).join(', ')}.` }),
    topHoldings.length > 0 && h('section', { class: 'stack-sm' }, h('h2', { class: 'label', text: 'Largest investments' }),
      rankedBars({ rows: topHoldings, format: fmt, ariaLabel: 'Largest investment holdings by market value.' })),
    dataTable([
      { label: 'Type', value: (r) => r.label },
      { label: 'Value', num: true, value: (r) => plain(r.value), show: (r) => fmt(r.value) },
      { label: 'Share', num: true, value: (r) => `${((r.value / total) * 100).toFixed(1)}%` }
    ], groups, `fintrack-allocation-${today}.csv`));
}

function debtReport(repo, lk, today, fmt) {
  const owed = balances(repo, today);
  const missing = [];
  const rows = repo.all('accounts').filter((a) => a.class === 'liability' && !a.archived).map((a) => {
    const native = -(owed.get(a.id) || 0);
    const base = lk.toBase(native, a.currency, today)?.baseMinor ?? null;
    if (base == null && native > 0) missing.push(a.name); // never hide a debt just because a rate is missing
    const terms = isLoan(a) ? loanTermsFor(repo, a.id) : null;
    const p = terms && native > 0 ? payoffProjection({ outstanding: native, terms, fromMonth: monthOf(today) }) : null;
    return { account: a, owed: base, terms, payoff: p };
  }).filter((r) => r.owed > 0).sort((a, b) => b.owed - a.owed);
  if (!rows.length && missing.length) return missingFxNote(missing);
  if (!rows.length) return emptyState({ ic: 'wealth', title: 'Nothing owed', body: 'Loans and card balances you add appear here with their payoff dates.' });
  const total = rows.reduce((s, r) => s + r.owed, 0);
  const monthly = rows.reduce((s, r) => s + (r.terms?.instalmentMinor || 0), 0);
  return h('div', { class: 'stack' },
    missingFxNote(missing),
    h('dl', { class: 'summary-bar' },
      h('div', {}, h('dt', { text: 'Total owed' }), h('dd', { class: 'amount', text: fmt(total) })),
      h('div', {}, h('dt', { text: 'Monthly instalments' }), h('dd', { class: 'amount', text: fmt(monthly) })),
      h('div', {}, h('dt', { text: 'Interest to come' }), h('dd', { class: 'amount', text: fmt(rows.reduce((s, r) => s + (r.payoff && !r.payoff.neverPaysOff ? r.payoff.totalInterest : 0), 0)) }))),
    rankedBars({
      rows: rows.map((r) => ({ label: r.account.name, value: r.owed, note: r.payoff?.payoffMonth ? `paid off ${formatMonth(r.payoff.payoffMonth, 'short')}` : r.account.type === 'credit_card' ? 'card' : 'no terms' })),
      color: 'var(--series-2)', format: fmt, ariaLabel: `Debts by amount owed. Total ${fmt(total)}.`
    }),
    dataTable([
      { label: 'Debt', value: (r) => r.account.name },
      { label: 'Owed', num: true, value: (r) => plain(r.owed), show: (r) => fmt(r.owed) },
      { label: 'Rate %', num: true, value: (r) => r.terms?.annualRatePct ?? '' },
      { label: 'Instalment', num: true, value: (r) => (r.terms?.instalmentMinor ? plain(r.terms.instalmentMinor) : ''), show: (r) => (r.terms?.instalmentMinor ? fmt(r.terms.instalmentMinor) : '—') },
      { label: 'Paid off', value: (r) => r.payoff?.payoffMonth || '', show: (r) => (r.payoff?.payoffMonth ? formatMonth(r.payoff.payoffMonth) : '—') }
    ], rows, `fintrack-debt-${today}.csv`));
}
