// Phase 04 accounting cases: TC-02, TC-03, TC-07, TC-11, net worth.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPostings, validatePostings } from '../../src/core/ledger.js';
import { accountBalances } from '../../src/core/balances.js';
import { monthlySummary } from '../../src/core/summary.js';
import { computeHoldings, valueHoldings, heldQuantity } from '../../src/core/holdings.js';
import { balanceSheet, valuationValue } from '../../src/core/networth.js';
import { estimateInterest, payoffProjection, instalmentNumber } from '../../src/core/loans.js';
import { parseDecimal, formatDecimal, lineValue } from '../../src/core/decimal.js';
import { makeToBase } from '../../src/core/fx.js';
import { CURRENCIES, defaultCategories } from '../../src/database/seed.js';

const currencies = new Map(CURRENCIES.map((c) => [c.code, c]));
const categories = new Map(defaultCategories().map((c) => [c.id, c]));
const acc = (id, type, cls, mode = 'ledger', currency = 'MYR') => ({ id, type, class: cls, valuationMode: mode, currency, liquid: type === 'bank' });
const accounts = new Map([
  ['bank', acc('bank', 'bank', 'asset')],
  ['broker', acc('broker', 'brokerage', 'asset', 'holdings')],
  ['epf', acc('epf', 'epf', 'asset', 'valuation')],
  ['mortgage', acc('mortgage', 'housing_loan', 'liability')],
  ['card', acc('card', 'credit_card', 'liability')]
]);
const toBase = makeToBase({ fxRates: [], currencies });
let n = 0;
const ctx = { accounts, toBase, uuid: () => `p${++n}` };
const tx = (entry) => {
  const postings = buildPostings(entry, ctx);
  validatePostings(postings, accounts);
  return { id: `t${++n}`, type: entry.type, date: entry.date, entry, postings, status: 'posted', createdAt: `2026-11-01T00:00:${String(n).padStart(2, '0')}Z` };
};
const open = (id, amountMinor) => tx({ type: 'opening', date: '2026-11-01', accountId: id, amountMinor });
const base = [open('bank', 1_000_000), open('epf', 10_000_000), open('mortgage', -30_000_000)];

function sheet(txs, { valuations = [], prices = [], instruments = new Map() } = {}) {
  const holdings = computeHoldings(txs);
  const rows = valueHoldings(holdings, { prices, instruments, currencies, asOf: '2026-12-31' });
  const hv = new Map();
  for (const r of rows) hv.set(r.accountId, (hv.get(r.accountId) || 0) + r.marketValue);
  return balanceSheet({ accounts: [...accounts.values()], transactions: txs, valuations, balances: accountBalances(txs), holdingsValueByAccount: hv, toBase, asOf: '2026-12-31' });
}

test('starting balance sheet', () => {
  const s = sheet(base);
  assert.equal(s.assets, 11_000_000);
  assert.equal(s.liabilities, 30_000_000);
  assert.equal(s.netWorth, -19_000_000);
});

test('TC-03 mortgage RM2,000 = 800 principal + 1,200 interest', () => {
  const pay = tx({ type: 'loan_payment', date: '2026-11-25', accountId: 'bank', toAccountId: 'mortgage', amountMinor: 200_000, interestMinor: 120_000 });
  const txs = [...base, pay];
  const b = accountBalances(txs);
  assert.equal(b.get('bank'), 800_000);
  assert.equal(-b.get('mortgage'), 29_920_000);
  assert.equal(monthlySummary(txs, categories, '2026-11').expenses, 120_000);
  assert.equal(sheet(txs).netWorth - sheet(base).netWorth, -120_000);
});

test('loan payment validation', () => {
  assert.throws(() => buildPostings({ type: 'loan_payment', date: '2026-11-25', accountId: 'bank', toAccountId: 'mortgage', amountMinor: 100, interestMinor: 101 }, ctx), /Interest/);
  assert.throws(() => buildPostings({ type: 'loan_payment', date: '2026-11-25', accountId: 'bank', toAccountId: 'card', amountMinor: 100 }, ctx), /loan account/);
});

const instruments = new Map([['maybank', { id: 'maybank', symbol: '1155.KL', currency: 'MYR' }]]);
const trade = (side, quantity, price, feesMinor, date = '2026-11-10') =>
  tx({ type: 'trade', date, accountId: 'broker', instrumentId: 'maybank', side, quantity, price, feesMinor, grossMinor: lineValue(parseDecimal(quantity), price) + (side === 'buy' ? feesMinor : -feesMinor) });

test('TC-11 weighted average cost and realised gain', () => {
  const fund = tx({ type: 'transfer', date: '2026-11-05', accountId: 'bank', toAccountId: 'broker', amountMinor: 500_000 });
  const txs = [...base, fund, trade('buy', '100', '10', 1000), trade('buy', '100', '12', 1000), trade('sell', '50', '15', 500, '2026-11-20')];
  const h = computeHoldings(txs).get('broker|maybank');
  assert.equal(formatDecimal(h.qty), '150');
  assert.equal(h.cost, 166_500); // 2,220 − 555
  assert.equal(h.realised, 19_000); // 745 − 555
  // Trades are not income or expense.
  const s = monthlySummary(txs, categories, '2026-11');
  assert.equal(s.income, 0);
  assert.equal(s.expenses, 0);
  // Broker cash = 5,000 − 1,010 − 1,210 + 745
  assert.equal(accountBalances(txs).get('broker'), 352_500);
  assert.equal(heldQuantity(txs, 'broker', 'maybank'), parseDecimal('150'));
});

test('TC-01 again with holdings: buying shares leaves net worth unchanged', () => {
  const fund = tx({ type: 'transfer', date: '2026-11-05', accountId: 'bank', toAccountId: 'broker', amountMinor: 500_000 });
  const before = sheet([...base, fund], { instruments });
  const after = sheet([...base, fund, trade('buy', '100', '10', 0)], { instruments });
  assert.equal(after.netWorth, before.netWorth); // valued at cost without a price
});

test('TC-02 stock price rises RM500: net worth +500, income unchanged', () => {
  const fund = tx({ type: 'transfer', date: '2026-11-05', accountId: 'bank', toAccountId: 'broker', amountMinor: 500_000 });
  const txs = [...base, fund, trade('buy', '100', '10', 0)];
  const p1 = [{ instrumentId: 'maybank', date: '2026-11-10', price: '10' }];
  const p2 = [...p1, { instrumentId: 'maybank', date: '2026-12-01', price: '15' }];
  assert.equal(sheet(txs, { prices: p2, instruments }).netWorth - sheet(txs, { prices: p1, instruments }).netWorth, 50_000);
  assert.equal(monthlySummary(txs, categories, '2026-12').income, 0);
});

test('missing or old price is flagged, never zero', () => {
  const txs = [...base, trade('buy', '10', '10', 0)];
  const rows = valueHoldings(computeHoldings(txs), { prices: [], instruments, currencies, asOf: '2026-12-31' });
  assert.equal(rows[0].stale, 'no-price');
  assert.equal(rows[0].marketValue, 10_000);
  const old = valueHoldings(computeHoldings(txs), { prices: [{ instrumentId: 'maybank', date: '2026-10-01', price: '9' }], instruments, currencies, asOf: '2026-12-31' });
  assert.equal(old[0].stale, 'old');
});

test('TC-07 EPF valuation 100,000 → 103,000: net worth +3,000, cash unchanged', () => {
  const vals = [{ accountId: 'epf', date: '2026-12-01', valueMinor: 10_300_000 }];
  const s0 = sheet(base);
  const s1 = sheet(base, { valuations: vals });
  assert.equal(s1.netWorth - s0.netWorth, 300_000);
  assert.equal(accountBalances(base).get('bank'), 1_000_000);
  // Contributions after the valuation date add on top (AR-5.2).
  const contrib = tx({ type: 'transfer', date: '2026-12-15', accountId: 'bank', toAccountId: 'epf', amountMinor: 50_000 });
  assert.equal(valuationValue(accounts.get('epf'), [...base, contrib], vals, '2026-12-31').value, 10_350_000);
});

test('loan interest estimates', () => {
  const terms = { annualRatePct: '4.2', interestMethod: 'reducing_balance_monthly', instalmentMinor: 150_000 };
  assert.equal(estimateInterest({ outstanding: 30_000_000, terms }), 105_000); // 300k × 4.2% / 12
  assert.equal(estimateInterest({ outstanding: 36_500_000, terms: { ...terms, interestMethod: 'reducing_balance_daily' }, date: '2026-12-01', lastPaymentDate: '2026-11-01' }), 126_000); // 365k × 4.2% × 30/365
  // Flat (Rule of 78): RM 60,000 at 3% for 60 months → total interest RM 9,000; first instalment carries the most.
  const hp = { annualRatePct: '3', interestMethod: 'flat', principalMinor: 6_000_000, termMonths: 60, startDate: '2026-01-15' };
  const first = estimateInterest({ outstanding: 1, terms: hp, instalmentNo: 1 });
  const last = estimateInterest({ outstanding: 1, terms: hp, instalmentNo: 60 });
  assert.equal(first, 29_508); // 9,000 × 60 / 1,830
  assert.equal(last, 492);
  assert.equal(instalmentNumber(hp, '2026-11-15'), 11);
});

test('payoff projection', () => {
  const p = payoffProjection({ outstanding: 1_200_000, terms: { annualRatePct: '0', instalmentMinor: 100_000 }, fromMonth: '2026-12' });
  assert.equal(p.months, 12);
  assert.equal(p.payoffMonth, '2027-11');
  const never = payoffProjection({ outstanding: 30_000_000, terms: { annualRatePct: '10', instalmentMinor: 100_000 }, fromMonth: '2026-12' });
  assert.equal(never.neverPaysOff, true);
});

test('decimal helpers', () => {
  assert.equal(formatDecimal(parseDecimal('0.00012345')), '0.00012345');
  assert.equal(formatDecimal(parseDecimal('1234.5')), '1,234.5');
  assert.equal(lineValue(parseDecimal('0.5'), '400000.00', 2), 20_000_000);
  assert.throws(() => parseDecimal('1.123456789'));
});
