// Phase 07 reports (TC-19 net worth bridge reconciles; AC-7.x).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { periodMonths, cashflowByMonth, spendingByCategory, netWorthBridge, toCsv, monthEnd } from '../../src/core/reports.js';
import { buildPostings } from '../../src/core/ledger.js';
import { accountBalances } from '../../src/core/balances.js';
import { balanceSheet } from '../../src/core/networth.js';
import { makeToBase } from '../../src/core/fx.js';
import { CURRENCIES, defaultCategories } from '../../src/database/seed.js';

const currencies = new Map(CURRENCIES.map((c) => [c.code, c]));
const categories = new Map(defaultCategories().map((c) => [c.id, c]));
const accounts = new Map([
  ['bank', { id: 'bank', type: 'bank', class: 'asset', currency: 'MYR', liquid: true, valuationMode: 'ledger' }],
  ['epf', { id: 'epf', type: 'epf', class: 'asset', currency: 'MYR', valuationMode: 'valuation' }],
  ['card', { id: 'card', type: 'credit_card', class: 'liability', currency: 'MYR', valuationMode: 'ledger' }]
]);
const toBase = makeToBase({ fxRates: [], currencies });
let n = 0;
const tx = (entry) => ({ id: `t${++n}`, type: entry.type, date: entry.date, entry, postings: buildPostings(entry, { accounts, toBase, uuid: () => `p${++n}` }), status: 'posted' });

const txs = [
  tx({ type: 'opening', date: '2026-08-01', accountId: 'bank', amountMinor: 5_000_000 }),
  tx({ type: 'opening', date: '2026-08-01', accountId: 'epf', amountMinor: 10_000_000 }),
  tx({ type: 'income', date: '2026-09-25', accountId: 'bank', lines: [{ categoryId: 'cat-offshore-contract-income', amountMinor: 2_000_000 }] }),
  tx({ type: 'expense', date: '2026-09-10', accountId: 'bank', lines: [{ categoryId: 'cat-groceries', amountMinor: 150_000 }] }),
  tx({ type: 'expense', date: '2026-10-10', accountId: 'card', lines: [{ categoryId: 'cat-housing', amountMinor: 300_000 }] }),
  tx({ type: 'expense', date: '2026-10-12', accountId: 'bank', lines: [{ categoryId: 'cat-travel', amountMinor: 50_000 }] }),
  tx({ type: 'adjustment', date: '2026-10-31', accountId: 'bank', amountMinor: -1_000 })
];
const valuations = [{ accountId: 'epf', date: '2026-10-15', valueMinor: 10_400_000 }];
const nwAt = (asOf) => balanceSheet({ accounts: [...accounts.values()], transactions: txs, valuations, balances: accountBalances(txs, { asOf }), holdingsValueByAccount: new Map(), toBase, asOf }).netWorth;

test('period presets', () => {
  assert.deepEqual(periodMonths('last_3', '2026-11-29'), ['2026-09', '2026-10', '2026-11']);
  assert.deepEqual(periodMonths('ytd', '2026-02-10'), ['2026-01', '2026-02']);
  assert.deepEqual(periodMonths('last_month', '2026-01-05'), ['2025-12']);
  assert.equal(monthEnd('2028-02'), '2028-02-29');
});

test('cashflow by month equals the monthly summaries', () => {
  const rows = cashflowByMonth(txs, categories, ['2026-09', '2026-10']);
  assert.deepEqual(rows.map((r) => [r.income, r.expenses]), [[2_000_000, 150_000], [0, 350_000]]);
});

test('spending ranked with Other fold and shares', () => {
  const s = spendingByCategory(txs, categories, ['2026-09', '2026-10'], { top: 2 });
  assert.deepEqual(s.rows.map((r) => r.name), ['Housing', 'Other (2)']);
  assert.equal(s.total, 500_000);
  assert.equal(s.rows[1].amount, 200_000);
  assert.equal(Math.round(s.rows[0].share * 100), 60);
});

test('TC-19 net worth bridge reconciles opening → closing to 0 sen', () => {
  const opening = nwAt('2026-08-31');
  const closing = nwAt('2026-10-31');
  const b = netWorthBridge({ transactions: txs, categories, months: ['2026-09', '2026-10'], openingNetWorth: opening, closingNetWorth: closing });
  assert.equal(b.income, 2_000_000);
  assert.equal(b.expenses, 500_000);
  assert.equal(b.market, 400_000); // EPF revaluation
  assert.equal(b.other.find((o) => o.id === 'cat-balance-adjustment').amount, -1_000);
  const sum = b.opening + b.income - b.expenses + b.other.reduce((s, o) => s + o.amount, 0) + b.market;
  assert.equal(sum, b.closing);
});

test('bridge ignores entries dated after the closing date', () => {
  const future = tx({ type: 'income', date: '2026-10-30', accountId: 'bank', lines: [{ categoryId: 'cat-salary', amountMinor: 500_000 }] });
  const all = [...txs, future];
  const opening = nwAt('2026-08-31');
  const closing = balanceSheet({ accounts: [...accounts.values()], transactions: all, valuations, balances: accountBalances(all, { asOf: '2026-10-20' }), holdingsValueByAccount: new Map(), toBase, asOf: '2026-10-20' }).netWorth;
  const b = netWorthBridge({ transactions: all, categories, months: ['2026-09', '2026-10'], openingNetWorth: opening, closingNetWorth: closing, asOf: '2026-10-20' });
  assert.equal(b.income, 2_000_000);
  assert.equal(b.market, 400_000);
});

test('CSV escapes quotes, commas and formula injection', () => {
  const csv = toCsv([{ a: 'Tesco, KL', b: '=HYPERLINK("x")', c: -12.5 }], [{ label: 'A', value: (r) => r.a }, { label: 'B', value: (r) => r.b }, { label: 'C', value: (r) => r.c }]);
  assert.equal(csv, 'A,B,C\n"Tesco, KL","\'=HYPERLINK(""x"")",-12.5');
});
