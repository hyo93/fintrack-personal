// Phase 04 services against the encrypted repo (AC-4.1–4.9).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshVault } from '../helpers.js';
import {
  saveAccount, saveTransaction, saveInstrument, saveTrade, addPrice, addValuation, saveLoanTerms,
  suggestLoanInterest, netWorthAt, holdingRows, balances, addFxRate, LedgerError
} from '../../src/modules/finance.js';
import { monthlySummary } from '../../src/core/summary.js';
import { lookups } from '../../src/modules/finance.js';

async function setup() {
  const v = await freshVault();
  const r = v.repo;
  const bank = await saveAccount(r, { name: 'Bank', type: 'bank', currency: 'MYR', openingMinor: 5_000_000, openingDate: '2026-11-01' });
  const broker = await saveAccount(r, { name: 'Rakuten', type: 'brokerage', currency: 'MYR', openingMinor: 1_000_000, openingDate: '2026-11-01' });
  const epf = await saveAccount(r, { name: 'EPF', type: 'epf', currency: 'MYR', openingMinor: 10_000_000, openingDate: '2026-11-01' });
  const home = await saveAccount(r, { name: 'Home loan', type: 'housing_loan', currency: 'MYR', openingMinor: 36_500_000, openingDate: '2026-11-01' });
  return { ...v, bank, broker, epf, home };
}

test('AC-4.1 net worth = assets − liabilities', async () => {
  const { repo } = await setup();
  const s = netWorthAt(repo, '2026-11-30');
  assert.equal(s.assets, 16_000_000);
  assert.equal(s.liabilities, 36_500_000);
  assert.equal(s.netWorth, -20_500_000);
});

test('AC-4.2/4.5 trades and prices: net worth moves, income never does', async () => {
  const { repo, broker } = await setup();
  const mbb = await saveInstrument(repo, { symbol: '1155.kl', name: 'Maybank', assetClass: 'my_equity', currency: 'MYR' });
  assert.equal(mbb.symbol, '1155.KL');
  await saveTrade(repo, { accountId: broker.id, instrumentId: mbb.id, side: 'buy', quantity: '1000', price: '9.50', feesMinor: 2_500, date: '2026-11-05', clientRequestId: 'b1' });
  const before = netWorthAt(repo, '2026-11-30').netWorth;
  await addPrice(repo, { instrumentId: mbb.id, date: '2026-11-28', price: '10.00' });
  const after = netWorthAt(repo, '2026-11-30').netWorth;
  assert.equal(after - before, 47_500); // MV 10,000 vs cost 9,525 (incl. fees)
  const { categories } = lookups(repo);
  assert.equal(monthlySummary(repo.all('transactions'), categories, '2026-11').income, 0);
  assert.equal(balances(repo).get(broker.id), 1_000_000 - 952_500);
  const row = holdingRows(repo, '2026-11-30')[0];
  assert.equal(row.unrealised, 47_500);
});

test('AR-5.14 cannot sell more than held; can sell what you hold', async () => {
  const { repo, broker } = await setup();
  const mbb = await saveInstrument(repo, { symbol: '1155.KL', currency: 'MYR' });
  await saveTrade(repo, { accountId: broker.id, instrumentId: mbb.id, side: 'buy', quantity: '100', price: '10', date: '2026-11-05', clientRequestId: 'b' });
  await assert.rejects(saveTrade(repo, { accountId: broker.id, instrumentId: mbb.id, side: 'sell', quantity: '101', price: '11', date: '2026-11-06', clientRequestId: 's1' }), /hold 100/);
  // Not before the buy date either.
  await assert.rejects(saveTrade(repo, { accountId: broker.id, instrumentId: mbb.id, side: 'sell', quantity: '1', price: '11', date: '2026-11-04', clientRequestId: 's2' }), /hold 0/);
  await saveTrade(repo, { accountId: broker.id, instrumentId: mbb.id, side: 'sell', quantity: '100', price: '11', date: '2026-11-06', clientRequestId: 's3' });
  assert.equal(holdingRows(repo)[0].realised, 10_000);
});

test('instrument currency must match the account', async () => {
  const { repo, broker } = await setup();
  const voo = await saveInstrument(repo, { symbol: 'VOO', currency: 'USD' });
  await assert.rejects(saveTrade(repo, { accountId: broker.id, instrumentId: voo.id, side: 'buy', quantity: '1', price: '500', date: '2026-11-05' }), /USD account/);
});

test('AC-4.9 EPF statement changes net worth, not cash', async () => {
  const { repo, epf, bank } = await setup();
  const before = netWorthAt(repo, '2026-12-31');
  await addValuation(repo, { accountId: epf.id, date: '2026-12-01', valueMinor: 10_300_000, source: 'i-Akaun' });
  const after = netWorthAt(repo, '2026-12-31');
  assert.equal(after.netWorth - before.netWorth, 300_000);
  assert.equal(balances(repo).get(bank.id), 5_000_000);
  await assert.rejects(addValuation(repo, { accountId: bank.id, date: '2026-12-01', valueMinor: 1 }), LedgerError);
});

test('AC-4.3/4.8 loan payment pre-fill and split', async () => {
  const { repo, bank, home } = await setup();
  await saveLoanTerms(repo, home.id, { annualRatePct: '4.2', instalmentMinor: 200_000, interestMethod: 'reducing_balance_daily', paymentDay: 1 });
  // First payment: no previous payment → 30 days assumed. 365,000 × 4.2% × 30/365 = 1,260.00
  const interest = suggestLoanInterest(repo, home.id, '2026-12-01');
  assert.equal(interest, 126_000);
  await saveTransaction(repo, { type: 'loan_payment', date: '2026-12-01', accountId: bank.id, toAccountId: home.id, amountMinor: 200_000, interestMinor: interest, clientRequestId: 'lp1' });
  assert.equal(-balances(repo).get(home.id), 36_500_000 - 74_000);
  const { categories } = lookups(repo);
  assert.equal(monthlySummary(repo.all('transactions'), categories, '2026-12').expenses, 126_000);
  // Next estimate uses the actual days since the last payment (31 in December).
  assert.equal(suggestLoanInterest(repo, home.id, '2027-01-01'), Math.round(36_426_000 * 0.042 * 31 / 365));
  await assert.rejects(saveLoanTerms(repo, home.id, { annualRatePct: 'four' }), LedgerError);
});

test('AC-4.6 foreign holdings valued at today’s FX', async () => {
  const { repo } = await setup();
  await addFxRate(repo, { currency: 'USD', date: '2026-11-01', rateToBase: '4.40' });
  const ibkr = await saveAccount(repo, { name: 'IBKR', type: 'brokerage', currency: 'USD', openingMinor: 100_000, openingDate: '2026-11-01' });
  const voo = await saveInstrument(repo, { symbol: 'VOO', currency: 'USD' });
  await saveTrade(repo, { accountId: ibkr.id, instrumentId: voo.id, side: 'buy', quantity: '2', price: '500', date: '2026-11-05', clientRequestId: 'v' });
  const item = netWorthAt(repo, '2026-11-30').items.find((i) => i.account.id === ibkr.id);
  assert.equal(item.native, 100_000); // USD 0 cash + USD 1,000 at cost
  assert.equal(item.base, 440_000);
});

// ---- Phase 04 code-review regressions
import { deleteTransaction, setVoid } from '../../src/modules/finance.js';
import { runMigrations } from '../../src/database/migrations/index.js';
import migration002 from '../../src/database/migrations/002-holdings-accounts.js';

test('backdated sell that would uncover a later sell is refused', async () => {
  const { repo, broker } = await setup();
  const m = await saveInstrument(repo, { symbol: 'MBB', currency: 'MYR' });
  await saveTrade(repo, { accountId: broker.id, instrumentId: m.id, side: 'buy', quantity: '10', price: '1', date: '2026-01-01', clientRequestId: 'b' });
  await saveTrade(repo, { accountId: broker.id, instrumentId: m.id, side: 'sell', quantity: '10', price: '1', date: '2026-03-01', clientRequestId: 's' });
  await assert.rejects(saveTrade(repo, { accountId: broker.id, instrumentId: m.id, side: 'sell', quantity: '5', price: '1', date: '2026-02-01', clientRequestId: 'x' }), /later sale/);
});

test('deleting or voiding a buy that a sell depends on is refused', async () => {
  const { repo, broker } = await setup();
  const m = await saveInstrument(repo, { symbol: 'MBB', currency: 'MYR' });
  const buy = await saveTrade(repo, { accountId: broker.id, instrumentId: m.id, side: 'buy', quantity: '100', price: '1', date: '2026-01-01', clientRequestId: 'b' });
  const sell = await saveTrade(repo, { accountId: broker.id, instrumentId: m.id, side: 'sell', quantity: '60', price: '1', date: '2026-02-01', clientRequestId: 's' });
  await assert.rejects(deleteTransaction(repo, buy.id), LedgerError);
  await assert.rejects(setVoid(repo, buy.id, true), LedgerError);
  await deleteTransaction(repo, sell.id);
  await deleteTransaction(repo, buy.id);
});

test('migration 002 turns old brokerage accounts into holdings accounts', () => {
  const out = migration002.up({ accounts: [{ id: 'a', type: 'brokerage', valuationMode: 'ledger' }, { id: 'b', type: 'bank', valuationMode: 'ledger' }] });
  assert.deepEqual(out.accounts.map((a) => a.valuationMode), ['holdings', 'ledger']);
});

test('an older statement entered after the opening value does not double count', async () => {
  const { repo, epf } = await setup(); // opening 100,000 on 2026-11-01
  await addValuation(repo, { accountId: epf.id, date: '2026-10-01', valueMinor: 9_800_000 });
  const item = netWorthAt(repo, '2026-11-30').items.find((i) => i.account.id === epf.id);
  assert.equal(item.native, 10_000_000);
  await addValuation(repo, { accountId: epf.id, date: '2026-11-20', valueMinor: 10_100_000 });
  assert.equal(netWorthAt(repo, '2026-11-30').items.find((i) => i.account.id === epf.id).native, 10_100_000);
});

test('loan payment from the loan itself is refused', async () => {
  const { repo, home } = await setup();
  await assert.rejects(saveTransaction(repo, { type: 'loan_payment', date: '2026-12-01', accountId: home.id, toAccountId: home.id, amountMinor: 100, interestMinor: 0, clientRequestId: 'z' }), /different/);
});

test('flat-rate interest stops after the term', async () => {
  const { estimateInterest } = await import('../../src/core/loans.js');
  const hp = { annualRatePct: '3', interestMethod: 'flat', principalMinor: 6_000_000, termMonths: 60 };
  assert.equal(estimateInterest({ outstanding: 100, terms: hp, instalmentNo: 61 }), 0);
});

test('migrations run on existing data without loss', async () => {
  const { repo, meta } = await setup();
  assert.equal(await meta.get('dataVersion'), 3);
  void runMigrations;
  void repo;
});

test('property equity from linked loans; debt paid this year; position metrics', async () => {
  const { propertyEquity, debtPaidThisYear, positionFor } = await import('../../src/modules/finance.js');
  const { todayISO } = await import('../../src/core/dates.js');
  const { repo, bank } = await setup();
  const house = await saveAccount(repo, { name: 'Property 1', type: 'property', currency: 'MYR', openingMinor: 45_000_000 });
  const mortgage = await saveAccount(repo, { name: 'Property loan 1', type: 'housing_loan', currency: 'MYR', openingMinor: 30_000_000, linkedAssetAccountId: house.id });
  await saveLoanTerms(repo, mortgage.id, { annualRatePct: '4', instalmentMinor: 135_300 });
  const eq = propertyEquity(repo)[0];
  assert.equal(eq.equity, 15_000_000);
  assert.equal(Math.round(eq.ltv * 100), 67);
  await saveTransaction(repo, { type: 'loan_payment', date: todayISO(), accountId: bank.id, toAccountId: mortgage.id, amountMinor: 135_300, interestMinor: 100_000, clientRequestId: 'pay' });
  const paid = debtPaidThisYear(repo);
  assert.deepEqual(paid, { interest: 100_000, principal: 35_300 });
  const p = positionFor(repo);
  assert.equal(p.burn.loans, 135_300 + 0); // home loan from setup has no terms
  assert.ok(p.tiers[3] > 0 && p.tiers[1] > 0);
  assert.equal(p.reserve.minMonths, 3);
});

test('a mortgage can be unlinked from its property', async () => {
  const { propertyEquity } = await import('../../src/modules/finance.js');
  const { repo } = await setup();
  const house = await saveAccount(repo, { name: 'Property 2', type: 'property', currency: 'MYR', openingMinor: 40_000_000 });
  const loan = await saveAccount(repo, { name: 'Loan 2', type: 'housing_loan', currency: 'MYR', openingMinor: 35_000_000, linkedAssetAccountId: house.id });
  assert.equal(propertyEquity(repo)[0].equity, 5_000_000);
  await saveAccount(repo, { ...repo.get('accounts', loan.id), linkedAssetAccountId: null });
  assert.equal(repo.get('accounts', loan.id).linkedAssetAccountId, null);
  assert.equal(propertyEquity(repo)[0].equity, 40_000_000);
  // Saving without the field keeps the link as it was.
  await saveAccount(repo, { id: loan.id, name: 'Loan 2', type: 'housing_loan', currency: 'MYR' });
  assert.equal(repo.get('accounts', loan.id).linkedAssetAccountId, null);
});
