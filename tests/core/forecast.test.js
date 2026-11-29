// Phase 05: contract postings, cash vs accrual, forecast scenarios, runway (TC-06, TC-08, TC-09, TC-10, TC-20, TC-22).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPostings, validatePostings } from '../../src/core/ledger.js';
import { accountBalances } from '../../src/core/balances.js';
import { monthlySummary } from '../../src/core/summary.js';
import { contractLedger, amountStillDue, canMove } from '../../src/core/contracts.js';
import { projectCashflow, runway } from '../../src/core/forecast.js';
import { makeToBase } from '../../src/core/fx.js';
import { CURRENCIES, defaultCategories } from '../../src/database/seed.js';

const currencies = new Map(CURRENCIES.map((c) => [c.code, c]));
const categories = new Map(defaultCategories().map((c) => [c.id, c]));
const accounts = new Map([
  ['bank', { id: 'bank', type: 'bank', class: 'asset', currency: 'MYR', liquid: true }],
  ['recv', { id: 'recv', type: 'receivable', class: 'asset', currency: 'MYR', liquid: false }],
  ['recvUSD', { id: 'recvUSD', type: 'receivable', class: 'asset', currency: 'USD', liquid: false }],
  ['broker', { id: 'broker', type: 'brokerage', class: 'asset', currency: 'MYR', liquid: false }],
  ['loan', { id: 'loan', type: 'car_loan', class: 'liability', currency: 'MYR', liquid: false, name: 'Car loan' }]
]);
const fxRates = [{ currency: 'USD', date: '2026-01-01', rateToBase: '4.40' }, { currency: 'USD', date: '2026-12-10', rateToBase: '4.50' }];
const toBaseFull = makeToBase({ fxRates, currencies });
let n = 0;
const tx = (entry, extra = {}) => {
  const postings = buildPostings(entry, { accounts, toBase: toBaseFull, uuid: () => `p${++n}` });
  validatePostings(postings, accounts);
  return { id: `t${++n}`, type: entry.type, date: entry.date, entry, postings, status: 'posted', ...extra };
};
const opening = tx({ type: 'opening', date: '2026-11-01', accountId: 'bank', amountMinor: 1_000_000 });

test('TC-06 earned RM20,000 unpaid: cash unchanged, receivable up, income in accrual only', () => {
  const earned = tx({ type: 'contract_earned', date: '2026-11-20', accountId: 'recv', amountMinor: 2_000_000 }, { contractId: 'c1' });
  const b = accountBalances([opening, earned]);
  assert.equal(b.get('bank'), 1_000_000);
  assert.equal(b.get('recv'), 2_000_000);
  assert.equal(monthlySummary([opening, earned], categories, '2026-11', { basis: 'accrual' }).income, 2_000_000);
  assert.equal(monthlySummary([opening, earned], categories, '2026-11').income, 0);
});

test('TC-08 received later: bank up, receivable cleared, income not double counted', () => {
  const earned = tx({ type: 'contract_earned', date: '2026-11-20', accountId: 'recv', amountMinor: 2_000_000 }, { contractId: 'c1' });
  const paid = tx({ type: 'contract_receipt', date: '2026-12-05', accountId: 'bank', toAccountId: 'recv', amountMinor: 2_000_000, toAmountMinor: 2_000_000 }, { contractId: 'c1' });
  const txs = [opening, earned, paid];
  const b = accountBalances(txs);
  assert.equal(b.get('bank'), 3_000_000);
  assert.equal(b.get('recv'), 0);
  assert.equal(monthlySummary(txs, categories, '2026-12').income, 2_000_000); // cash basis: when received
  assert.equal(monthlySummary(txs, categories, '2026-12', { basis: 'accrual' }).income, 0); // accrual: already counted in Nov
  const l = contractLedger({ id: 'c1' }, txs, 'recv');
  assert.equal(l.outstanding, 0);
  assert.equal(l.receivedBase, 2_000_000);
});

test('TC-09 USD 5,000 earned @4.40, received @4.50 → RM500 FX gain, receivable 0', () => {
  const earned = tx({ type: 'contract_earned', date: '2026-11-20', accountId: 'recvUSD', amountMinor: 500_000 }, { contractId: 'c2' });
  assert.equal(earned.postings[1].baseAmountMinor, -2_200_000);
  const paid = tx({ type: 'contract_receipt', date: '2026-12-15', accountId: 'bank', toAccountId: 'recvUSD', amountMinor: 2_250_000, toAmountMinor: 500_000, toBaseMinor: 2_200_000 }, { contractId: 'c2' });
  const fx = paid.postings.find((p) => p.categoryId === 'cat-fx-gain-loss');
  assert.equal(fx.baseAmountMinor, -50_000); // credit = gain
  assert.equal(accountBalances([earned, paid]).get('recvUSD'), 0);
  const l = contractLedger({ id: 'c2' }, [earned, paid], 'recvUSD');
  assert.equal(l.outstandingBase, 0); // no stranded MYR on the receivable
  // FX is non-operating in both bases.
  assert.equal(monthlySummary([earned, paid], categories, '2026-12', { basis: 'accrual' }).income, 0);
});

test('same-currency short payment books the deduction as an expense (accrual) and stays out of cash basis', () => {
  const earned = tx({ type: 'contract_earned', date: '2026-11-20', accountId: 'recv', amountMinor: 1_000_000 }, { contractId: 'c3' });
  const paid = tx({ type: 'contract_receipt', date: '2026-11-28', accountId: 'bank', toAccountId: 'recv', amountMinor: 950_000, toAmountMinor: 1_000_000 }, { contractId: 'c3' });
  const accr = monthlySummary([earned, paid], categories, '2026-11', { basis: 'accrual' });
  assert.equal(accr.income, 1_000_000);
  assert.equal(accr.expenses, 50_000);
  const cash = monthlySummary([earned, paid], categories, '2026-11');
  assert.equal(cash.income, 950_000);
  assert.equal(cash.expenses, 0);
});

test('TC-20 cancel earned RM4,000 → bad debt in cancellation month, receivable 0', () => {
  const earned = tx({ type: 'contract_earned', date: '2026-10-20', accountId: 'recv', amountMinor: 400_000 }, { contractId: 'c4' });
  const off = tx({ type: 'contract_writeoff', date: '2026-12-01', accountId: 'recv', amountMinor: 400_000 }, { contractId: 'c4' });
  assert.equal(accountBalances([earned, off]).get('recv'), 0);
  assert.equal(monthlySummary([earned, off], categories, '2026-12', { basis: 'accrual' }).expenses, 400_000);
  assert.equal(monthlySummary([earned, off], categories, '2026-10', { basis: 'accrual' }).income, 400_000); // earlier month untouched
  assert.equal(contractLedger({ id: 'c4' }, [earned, off], 'recv').outstanding, 0);
});

test('status transitions', () => {
  assert.equal(canMove('expected', 'confirmed'), true);
  assert.equal(canMove('earned', 'confirmed'), true);
  assert.equal(canMove('earned', 'expected'), true); // undo back to where it came from
  assert.equal(canMove('received', 'earned'), false);
  assert.equal(amountStillDue({ status: 'confirmed', netMinor: 1000 }, { cleared: 0 }), 1000);
  assert.equal(amountStillDue({ status: 'earned', netMinor: 1000 }, { outstanding: 400 }), 400);
});

// ---------------- forecast
const today = '2026-11-29';
const base = {
  today, openingCash: 6_000_000, accounts, toBase: (m) => m,
  templates: [], transactions: [], loans: [], cardOwedBase: 0, variableMonthly: 0,
  assumptions: { conservativePayDelayMonths: 1, conservativeVariableUpliftPct: 10, optimisticUseProbability: true }
};
const contract = (id, status, net, payDate, prob) => ({ contract: { id, title: id, status, netMinor: net, expectedPayDate: payDate, probabilityPct: prob }, dueBase: net });

test('TC-10 expected contract: excluded from base and conservative; optimistic uses probability', () => {
  const contracts = [contract('exp', 'expected', 3_000_000, '2027-01-15', 60)];
  const b = projectCashflow({ ...base, contracts, scenario: 'base' });
  const o = projectCashflow({ ...base, contracts, scenario: 'optimistic' });
  const c = projectCashflow({ ...base, contracts, scenario: 'conservative' });
  assert.equal(b.months.at(-1).closing, 6_000_000);
  assert.equal(c.months.at(-1).closing, 6_000_000);
  assert.equal(o.months.find((m) => m.month === '2027-01').inflow, 1_800_000);
});

test('confirmed and earned land on pay date (base) or later (conservative); overdue moves forward', () => {
  const contracts = [contract('conf', 'confirmed', 2_000_000, '2027-01-10'), contract('late', 'earned', 1_000_000, '2026-10-01')];
  const b = projectCashflow({ ...base, contracts, scenario: 'base' });
  assert.equal(b.months.find((m) => m.month === '2027-01').inflow, 2_000_000);
  assert.equal(b.months[0].inflow, 1_000_000);
  assert.equal(b.months[0].lines[0].overdue, true);
  const c = projectCashflow({ ...base, contracts, scenario: 'conservative' });
  assert.equal(c.months.find((m) => m.month === '2027-02').inflow, 2_000_000);
  assert.equal(c.months.find((m) => m.month === '2026-12').inflow, 1_000_000);
});

test('recurring templates, loans, cards and variable spending in the right months', () => {
  const rent = { id: 'rent', name: 'Rent', active: true, schedule: { freq: 'monthly', interval: 1, dayOfMonth: 1, startDate: '2026-01-01' }, transactionTemplate: { type: 'expense', accountId: 'bank', lines: [{ amountMinor: 150_000 }] } };
  const toBroker = { id: 'dca', name: 'Invest', active: true, schedule: { freq: 'monthly', interval: 1, dayOfMonth: 15, startDate: '2026-12-15' }, transactionTemplate: { type: 'transfer', accountId: 'bank', toAccountId: 'broker', amountMinor: 50_000 } };
  const confirmedNov = { id: 'x', status: 'posted', date: '2026-11-01', recurringTemplateId: 'rent', recurringDueDate: '2026-11-01', postings: [] };
  const p = projectCashflow({
    ...base, scenario: 'base', templates: [rent, toBroker], transactions: [confirmedNov],
    loans: [{ account: accounts.get('loan'), terms: { instalmentMinor: 175_000 }, months: 2 }],
    cardOwedBase: 30_000, variableMonthly: 300_000
  });
  const [nov, dec, jan, feb] = p.months;
  assert.equal(nov.byKind.fixed, undefined); // Nov rent already confirmed
  assert.equal(nov.byKind.loan, -175_000);
  assert.equal(nov.byKind.variable, -20_000); // 2 of 30 days left
  assert.equal(dec.byKind.fixed, -200_000);  // rent + transfer to broker
  assert.equal(dec.byKind.card, -30_000);
  assert.equal(dec.byKind.loan, -175_000);
  assert.equal(jan.byKind.loan, undefined);   // loan paid off after 2 instalments (Nov, Dec)
  assert.equal(feb.closing, feb.opening - 500_000); // rent + invest + day-to-day
  // conservative uplifts variable by 10%
  const c = projectCashflow({ ...base, scenario: 'conservative', variableMonthly: 300_000 });
  assert.equal(c.months[1].byKind.variable, -330_000);
});

test('runway counts only the days left in the current month', () => {
  // 2 of 30 days left in Nov; RM 7,103 a month of obligations from a full RM 60,000.
  const noIncome = projectCashflow({ ...base, months: 60, includeContracts: false, variableMonthly: 710_300, today: '2026-11-29' });
  const r = runway({ availableCash: 6_000_000, essentialMonthly: 710_300, noIncome });
  // 60,000 / 7,103 = 8.45 months
  assert.equal(Math.round(r.obligations * 100) / 100, 8.45);
});

test('TC-22 runway: RM60,000 cash, RM7,500 essential, no income → 8.0 months', () => {
  const noIncome = projectCashflow({ ...base, months: 60, includeContracts: false, variableMonthly: 750_000, today: '2026-12-01' });
  const r = runway({ availableCash: 6_000_000, essentialMonthly: 750_000, noIncome });
  assert.equal(r.simple, 8);
  assert.equal(Math.round(r.obligations * 10) / 10, 8);
  const rich = runway({ availableCash: 6_000_000, essentialMonthly: 750_000, noIncome: projectCashflow({ ...base, months: 60, includeContracts: false }) });
  assert.equal(rich.beyondHorizon, true);
});

test('conservative delay also applies to overdue contracts', () => {
  const contracts = [contract('late', 'earned', 1_000_000, '2026-10-01')];
  const c0 = projectCashflow({ ...base, contracts, scenario: 'conservative', assumptions: { ...base.assumptions, conservativePayDelayMonths: 0 } });
  assert.equal(c0.months[0].inflow, 1_000_000);
  const c3 = projectCashflow({ ...base, contracts, scenario: 'conservative', assumptions: { ...base.assumptions, conservativePayDelayMonths: 3 } });
  assert.equal(c3.months.find((m) => m.month === '2027-02').inflow, 1_000_000);
});
