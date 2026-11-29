// Phase 03 accounting cases from TEST_PLAN (TC-01, TC-04, TC-05, TC-16, cross-currency).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPostings, validatePostings, LedgerError, SYSTEM_CATEGORY } from '../../src/core/ledger.js';
import { accountBalances, displayBalance, registerRows, availableCash } from '../../src/core/balances.js';
import { monthlySummary } from '../../src/core/summary.js';
import { makeToBase } from '../../src/core/fx.js';
import { CURRENCIES, defaultCategories } from '../../src/database/seed.js';

const accounts = new Map([
  ['bank', { id: 'bank', type: 'bank', class: 'asset', currency: 'MYR', liquid: true }],
  ['broker', { id: 'broker', type: 'brokerage', class: 'asset', currency: 'MYR', liquid: false }],
  ['card', { id: 'card', type: 'credit_card', class: 'liability', currency: 'MYR', liquid: false }],
  ['usd', { id: 'usd', type: 'brokerage', class: 'asset', currency: 'USD', liquid: false }]
]);
const categories = new Map(defaultCategories().map((c) => [c.id, c]));
const fxRates = [{ currency: 'USD', date: '2026-11-01', rateToBase: '4.4000' }];
const toBase = makeToBase({ fxRates, currencies: new Map(CURRENCIES.map((c) => [c.code, c])) });
let n = 0;
const ctx = { accounts, toBase, uuid: () => `p${++n}` };

const tx = (entry, id = `t${++n}`) => {
  const postings = buildPostings(entry, ctx);
  validatePostings(postings, accounts);
  return { id, type: entry.type, date: entry.date, postings, status: 'posted' };
};
const opening = tx({ type: 'opening', date: '2026-11-01', accountId: 'bank', amountMinor: 1_000_000 });
const bal = (txs) => accountBalances(txs);
const totalAssets = (b) => (b.get('bank') || 0) + (b.get('broker') || 0);

test('TC-01 transfer RM1,000 bank → broker: assets unchanged, no income/expense', () => {
  const t = tx({ type: 'transfer', date: '2026-11-05', accountId: 'bank', toAccountId: 'broker', amountMinor: 100_000 });
  const before = bal([opening]);
  const after = bal([opening, t]);
  assert.equal(after.get('bank'), 900_000);
  assert.equal(after.get('broker'), 100_000);
  assert.equal(totalAssets(after), totalAssets(before));
  const s = monthlySummary([opening, t], categories, '2026-11');
  assert.equal(s.income, 0);
  assert.equal(s.expenses, 0);
});

test('TC-04 card purchase RM300: expense +300, card owes 300, bank unchanged', () => {
  const t = tx({ type: 'expense', date: '2026-11-06', accountId: 'card', lines: [{ categoryId: 'cat-groceries', amountMinor: 30_000 }] });
  const b = bal([opening, t]);
  assert.equal(displayBalance(accounts.get('card'), b.get('card')), 30_000);
  assert.equal(b.get('bank'), 1_000_000);
  assert.equal(monthlySummary([opening, t], categories, '2026-11').expenses, 30_000);
});

test('TC-05 card repayment RM300: bank −300, card 0, no second expense', () => {
  const buy = tx({ type: 'expense', date: '2026-11-06', accountId: 'card', lines: [{ categoryId: 'cat-groceries', amountMinor: 30_000 }] });
  const pay = tx({ type: 'card_payment', date: '2026-11-20', accountId: 'bank', toAccountId: 'card', amountMinor: 30_000 });
  const b = bal([opening, buy, pay]);
  assert.equal(b.get('bank'), 970_000);
  assert.equal(b.get('card'), 0);
  assert.equal(monthlySummary([opening, buy, pay], categories, '2026-11').expenses, 30_000);
});

test('card payment must target a credit card', () => {
  assert.throws(() => buildPostings({ type: 'card_payment', date: '2026-11-20', accountId: 'bank', toAccountId: 'broker', amountMinor: 1 }, ctx), LedgerError);
});

test('TC-16 refund RM50 reduces Groceries expense, not income', () => {
  const buy = tx({ type: 'expense', date: '2026-11-06', accountId: 'bank', lines: [{ categoryId: 'cat-groceries', amountMinor: 20_000 }] });
  const refund = tx({ type: 'refund', date: '2026-11-08', accountId: 'bank', lines: [{ categoryId: 'cat-groceries', amountMinor: 5_000 }] });
  const s = monthlySummary([opening, buy, refund], categories, '2026-11');
  assert.equal(s.expenses, 15_000);
  assert.equal(s.income, 0);
  assert.equal(s.byCategory.get('cat-groceries'), 15_000);
});

test('split expense: one account posting, many category postings, balanced', () => {
  const t = tx({
    type: 'expense', date: '2026-11-07', accountId: 'bank',
    lines: [{ categoryId: 'cat-groceries', amountMinor: 12_000 }, { categoryId: 'cat-baby-children', amountMinor: 8_000, memo: 'diapers' }]
  });
  assert.equal(t.postings.length, 3);
  assert.equal(bal([opening, t]).get('bank'), 980_000);
  const s = monthlySummary([opening, t], categories, '2026-11');
  assert.equal(s.byCategory.get('cat-baby-children'), 8_000);
});

test('income and savings rate; TC-17 blank savings rate with no income', () => {
  const pay = tx({ type: 'income', date: '2026-11-25', accountId: 'bank', lines: [{ categoryId: 'cat-offshore-contract-income', amountMinor: 2_000_000 }] });
  const spend = tx({ type: 'expense', date: '2026-11-26', accountId: 'bank', lines: [{ categoryId: 'cat-housing', amountMinor: 500_000 }] });
  const s = monthlySummary([opening, pay, spend], categories, '2026-11');
  assert.equal(s.income, 2_000_000);
  assert.equal(s.net, 1_500_000);
  assert.equal(s.savingsRate, 0.75);
  assert.equal(monthlySummary([opening, spend], categories, '2026-11').savingsRate, null);
});

test('opening balance and adjustment stay out of income/expense (AR-3.7, AR-3.10)', () => {
  const adj = tx({ type: 'adjustment', date: '2026-11-30', accountId: 'bank', amountMinor: -1_234 });
  const s = monthlySummary([opening, adj], categories, '2026-11');
  assert.equal(s.income, 0);
  assert.equal(s.expenses, 0);
  assert.equal(s.other.get(SYSTEM_CATEGORY.adjustment), -1_234);
  assert.equal(bal([opening, adj]).get('bank'), 998_766);
});

test('AC-3.9 cross-currency transfer stores rates and balances to 0 sen via FX posting', () => {
  // RM 4,500 buys USD 1,000; at the book rate 4.40, USD 1,000 = RM 4,400 → RM 100 FX loss.
  const t = tx({ type: 'transfer', date: '2026-11-10', accountId: 'bank', toAccountId: 'usd', amountMinor: 450_000, toAmountMinor: 100_000 });
  const usd = t.postings.find((p) => p.accountId === 'usd');
  assert.equal(usd.fxRate, '4.4000');
  assert.equal(usd.baseAmountMinor, 440_000);
  const fx = t.postings.find((p) => p.categoryId === SYSTEM_CATEGORY.fx);
  assert.equal(fx.baseAmountMinor, 10_000);
  assert.equal(t.postings.reduce((s, p) => s + p.baseAmountMinor, 0), 0);
  // FX difference is non-operating.
  assert.equal(monthlySummary([t], categories, '2026-11').expenses, 0);
});

test('foreign transaction without a rate is refused (AR-7.4)', () => {
  assert.throws(() => buildPostings({ type: 'expense', date: '2026-10-01', accountId: 'usd', lines: [{ categoryId: 'cat-other', amountMinor: 100 }] }, ctx), /exchange rate/);
});

test('validation rejects unbalanced or malformed postings', () => {
  assert.throws(() => validatePostings([{ accountId: 'bank', currency: 'MYR', amountMinor: 1, baseAmountMinor: 1 }]), LedgerError);
  assert.throws(() => validatePostings([
    { accountId: 'bank', currency: 'MYR', amountMinor: 1, baseAmountMinor: 1 },
    { categoryId: 'x', currency: 'MYR', amountMinor: 2, baseAmountMinor: 2 }]), /balance/);
  assert.throws(() => buildPostings({ type: 'expense', date: '2026-11-01', accountId: 'bank', lines: [{ categoryId: 'cat-other', amountMinor: -5 }] }, ctx), LedgerError);
});

test('void and deleted transactions do not count (AR-2.6)', () => {
  const t = tx({ type: 'expense', date: '2026-11-06', accountId: 'bank', lines: [{ categoryId: 'cat-groceries', amountMinor: 30_000 }] });
  assert.equal(bal([opening, { ...t, status: 'void' }]).get('bank'), 1_000_000);
  assert.equal(bal([opening, { ...t, deleted: true }]).get('bank'), 1_000_000);
});

test('register running balance and available cash', () => {
  const t1 = tx({ type: 'expense', date: '2026-11-03', accountId: 'bank', lines: [{ categoryId: 'cat-groceries', amountMinor: 10_000 }] });
  const t2 = tx({ type: 'income', date: '2026-11-02', accountId: 'bank', lines: [{ categoryId: 'cat-salary', amountMinor: 50_000 }] });
  const rows = registerRows([t1, opening, t2], 'bank');
  assert.deepEqual(rows.map((r) => r.balance), [1_000_000, 1_050_000, 1_040_000]);
  const cash = availableCash([...accounts.values()], bal([opening, t1, t2]), toBase, '2026-11-30');
  assert.equal(cash.total, 1_040_000); // broker and card are not liquid
  assert.equal(cash.missingFx.length, 0);
});

test('balances respect asOf', () => {
  const t = tx({ type: 'expense', date: '2026-12-01', accountId: 'bank', lines: [{ categoryId: 'cat-other', amountMinor: 1 }] });
  assert.equal(accountBalances([opening, t], { asOf: '2026-11-30' }).get('bank'), 1_000_000);
});
