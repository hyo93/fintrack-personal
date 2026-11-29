// Phase 05 services: contract lifecycle on the encrypted repo (AC-5.1–5.9).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshVault } from '../helpers.js';
import {
  saveAccount, saveContract, moveContract, recordContractPayment, contractState, deleteContract,
  cashPosition, netWorthAt, forecast, runwayFor, addFxRate, saveTemplate, setBudget, LedgerError, lookups
} from '../../src/modules/finance.js';
import { monthlySummary } from '../../src/core/summary.js';
import { todayISO, addDays, addMonths, monthOf } from '../../src/core/dates.js';

const today = todayISO();
async function setup() {
  const v = await freshVault();
  const bank = await saveAccount(v.repo, { name: 'Maybank', type: 'bank', currency: 'MYR', openingMinor: 3_000_000 });
  return { ...v, bank };
}
const newContract = (repo, extra = {}) => saveContract(repo, { title: 'FPSO hitch', client: 'Agency', netMinor: 2_000_000, currency: 'MYR', expectedPayDate: addDays(today, 40), ...extra });

test('AC-5.1 expected/confirmed change nothing in cash, net worth or income', async () => {
  const { repo } = await setup();
  const before = netWorthAt(repo).netWorth;
  const c = await newContract(repo);
  await moveContract(repo, c.id, 'confirmed');
  assert.equal(cashPosition(repo).total, 3_000_000);
  assert.equal(netWorthAt(repo).netWorth, before);
  assert.equal(repo.all('transactions').filter((t) => t.contractId).length, 0);
});

test('AC-5.2/5.3 earned → owed to you; received → bank up, receivable 0, no double income', async () => {
  const { repo, bank } = await setup();
  const c = await newContract(repo, { status: 'confirmed' });
  await moveContract(repo, c.id, 'earned', { date: today });
  assert.equal(cashPosition(repo).total, 3_000_000);
  const nw = netWorthAt(repo);
  assert.equal(nw.receivables, 2_000_000);
  assert.equal(nw.netWorthInclReceivables - nw.netWorth, 2_000_000);
  await recordContractPayment(repo, c.id, { date: today, accountId: bank.id, amountMinor: 2_000_000 });
  assert.equal(repo.get('contracts', c.id).status, 'received');
  assert.equal(cashPosition(repo).total, 5_000_000);
  assert.equal(netWorthAt(repo).receivables, 0);
  const { categories } = lookups(repo);
  const accrual = monthlySummary(repo.all('transactions'), categories, monthOf(today), { basis: 'accrual' });
  const cash = monthlySummary(repo.all('transactions'), categories, monthOf(today));
  assert.equal(accrual.income, 2_000_000);
  assert.equal(cash.income, 2_000_000);
});

test('AR-6.4 paid straight from confirmed: earned and received together', async () => {
  const { repo, bank } = await setup();
  const c = await newContract(repo, { status: 'confirmed' });
  await recordContractPayment(repo, c.id, { date: today, accountId: bank.id, amountMinor: 1_950_000, differenceCategoryId: 'cat-fees-charges' });
  assert.equal(repo.get('contracts', c.id).status, 'received');
  assert.equal(contractState(repo, repo.get('contracts', c.id)).ledger.outstanding, 0);
  const { categories } = lookups(repo);
  assert.equal(monthlySummary(repo.all('transactions'), categories, monthOf(today), { basis: 'accrual' }).expenses, 50_000);
});

test('AC-5.8 partial payments and FX difference leave receivable at exactly 0', async () => {
  const { repo, bank } = await setup();
  await addFxRate(repo, { currency: 'USD', date: addDays(today, -30), rateToBase: '4.40' });
  const c = await newContract(repo, { netMinor: 1_000_000, currency: 'USD', status: 'confirmed' });
  await moveContract(repo, c.id, 'earned', { date: addDays(today, -20) });
  // USD 4,000 of 10,000 arrives as RM 17,800; rest later at a better rate.
  await recordContractPayment(repo, c.id, { date: addDays(today, -10), accountId: bank.id, amountMinor: 1_780_000, coveredMinor: 400_000, settle: false });
  let st = contractState(repo, repo.get('contracts', c.id));
  assert.equal(st.ledger.outstanding, 600_000);
  assert.equal(repo.get('contracts', c.id).status, 'earned');
  await addFxRate(repo, { currency: 'USD', date: addDays(today, -5), rateToBase: '4.50' });
  await recordContractPayment(repo, c.id, { date: today, accountId: bank.id, amountMinor: 2_700_000 });
  st = contractState(repo, repo.get('contracts', c.id));
  assert.equal(st.ledger.outstanding, 0);
  assert.equal(st.ledger.outstandingBase, 0);
  const recv = repo.all('accounts').find((a) => a.type === 'receivable' && a.currency === 'USD');
  const raw = repo.all('transactions').flatMap((t) => t.postings).filter((p) => p.accountId === recv.id);
  assert.equal(raw.reduce((s, p) => s + p.amountMinor, 0), 0);
  assert.equal(raw.reduce((s, p) => s + p.baseAmountMinor, 0), 0);
});

test('cancel: unearned just cancels; earned writes off; delete only before earning', async () => {
  const { repo } = await setup();
  const a = await newContract(repo);
  await moveContract(repo, a.id, 'cancelled');
  assert.equal(repo.all('transactions').filter((t) => t.contractId).length, 0);
  const b = await newContract(repo, { status: 'confirmed' });
  await moveContract(repo, b.id, 'earned');
  await assert.rejects(deleteContract(repo, b.id), LedgerError);
  await moveContract(repo, b.id, 'cancelled');
  assert.equal(netWorthAt(repo).receivables, 0);
  assert.equal(repo.all('transactions').filter((t) => t.type === 'contract_writeoff').length, 1);
});

test('undo earned removes the earned entry; not allowed after a payment', async () => {
  const { repo, bank } = await setup();
  const c = await newContract(repo, { status: 'confirmed' });
  await moveContract(repo, c.id, 'earned');
  await moveContract(repo, c.id, 'confirmed');
  assert.equal(netWorthAt(repo).receivables, 0);
  await moveContract(repo, c.id, 'earned');
  await recordContractPayment(repo, c.id, { date: today, accountId: bank.id, amountMinor: 500_000, settle: false });
  await assert.rejects(moveContract(repo, c.id, 'confirmed'), /Payments/);
});

test('AC-5.4 forecast: base ignores expected; earned/confirmed counted; runway responds', async () => {
  const { repo, bank } = await setup();
  await newContract(repo, { title: 'Maybe', probabilityPct: 50 });
  const conf = await newContract(repo, { title: 'Signed', status: 'confirmed', expectedPayDate: addDays(today, 40) });
  await saveTemplate(repo, { name: 'Rent', entry: { type: 'expense', accountId: bank.id, lines: [{ categoryId: 'cat-housing', amountMinor: 150_000 }] }, schedule: { freq: 'monthly', interval: 1, dayOfMonth: 1, startDate: addDays(today, 1) } });
  const base = forecast(repo, 'base');
  const opt = forecast(repo, 'optimistic');
  const totalIn = (f) => f.months.reduce((s, m) => s + m.inflow, 0);
  assert.equal(totalIn(base), 2_000_000);
  assert.equal(totalIn(opt), 3_000_000);
  assert.ok(base.months.some((m) => m.lines.some((l) => l.source.id === conf.id)));
  await setBudget(repo, monthOf(today), 'cat-groceries', 200_000);
  const r = runwayFor(repo);
  assert.ok(r.obligations > 0 && r.obligations < 60);
  // every month cell equals the sum of its lines (AC-5.5)
  for (const m of base.months) assert.equal(m.closing - m.opening, m.lines.reduce((s, l) => s + l.amount, 0));
});

test('validation: amount, pay date, probability, currency lock', async () => {
  const { repo } = await setup();
  await assert.rejects(newContract(repo, { netMinor: 0 }), LedgerError);
  await assert.rejects(newContract(repo, { expectedPayDate: '' }), LedgerError);
  await assert.rejects(newContract(repo, { probabilityPct: 150 }), LedgerError);
  await assert.rejects(newContract(repo, { grossMinor: 1000, deductionsMinor: 2000 }), LedgerError);
  const c = await newContract(repo, { grossMinor: 2_200_000, deductionsMinor: 200_000 });
  assert.equal(c.netMinor, 2_000_000);
  void addMonths;
});

// ---- Phase 05 code-review regressions
import { deleteTransaction, forecastInputs } from '../../src/modules/finance.js';

test('USD contract paid into a USD account: rate move is FX, not fees', async () => {
  const { repo } = await setup();
  await addFxRate(repo, { currency: 'USD', date: addDays(today, -30), rateToBase: '4.70' });
  const usdBank = await saveAccount(repo, { name: 'Wise USD', type: 'bank', currency: 'USD' });
  const c = await newContract(repo, { netMinor: 1_000_000, currency: 'USD', status: 'confirmed' });
  await moveContract(repo, c.id, 'earned', { date: addDays(today, -20) });
  await addFxRate(repo, { currency: 'USD', date: addDays(today, -1), rateToBase: '4.50' });
  await recordContractPayment(repo, c.id, { date: today, accountId: usdBank.id, amountMinor: 990_000 }); // USD 100 short
  const t = repo.all('transactions').find((x) => x.type === 'contract_receipt');
  const fees = t.postings.find((p) => p.categoryId === 'cat-fees-charges');
  const fx = t.postings.find((p) => p.categoryId === 'cat-fx-gain-loss');
  assert.equal(fees.baseAmountMinor, 47_000);        // USD 100 at the 4.70 book rate
  assert.equal(fx.baseAmountMinor, 198_000);         // USD 9,900 × (4.70 − 4.50)
  assert.equal(t.postings.reduce((s, p) => s + p.baseAmountMinor, 0), 0);
});

test('a rejected payment does not mark the contract earned', async () => {
  const { repo, bank } = await setup();
  const c = await newContract(repo, { status: 'confirmed' });
  await assert.rejects(recordContractPayment(repo, c.id, { date: today, accountId: bank.id, amountMinor: 3_000_000, settle: false }), /more than is still owed/);
  assert.equal(repo.get('contracts', c.id).status, 'confirmed');
  assert.equal(repo.all('transactions').filter((t) => t.contractId).length, 0);
});

test('write-off of a foreign contract clears at the book rate', async () => {
  const { repo } = await setup();
  await addFxRate(repo, { currency: 'USD', date: addDays(today, -30), rateToBase: '4.70' });
  const c = await newContract(repo, { netMinor: 100_000, currency: 'USD', status: 'confirmed' });
  await moveContract(repo, c.id, 'earned', { date: addDays(today, -20) });
  await addFxRate(repo, { currency: 'USD', date: addDays(today, -1), rateToBase: '4.40' });
  await moveContract(repo, c.id, 'cancelled');
  const st = contractState(repo, repo.get('contracts', c.id));
  assert.equal(st.ledger.outstandingBase, 0);
  const off = repo.all('transactions').find((t) => t.type === 'contract_writeoff');
  assert.equal(off.postings.find((p) => p.categoryId === 'cat-bad-debt').baseAmountMinor, 470_000);
});

test('contract entries can only change through the contract', async () => {
  const { repo } = await setup();
  const c = await newContract(repo, { status: 'confirmed' });
  await moveContract(repo, c.id, 'earned');
  const earned = repo.all('transactions').find((t) => t.contractId === c.id);
  await assert.rejects(deleteTransaction(repo, earned.id), /belongs to a contract/);
});

test('write-offs are not projected as day-to-day spending', async () => {
  const { repo } = await setup();
  const c = await newContract(repo, { status: 'confirmed' });
  await moveContract(repo, c.id, 'earned', { date: addDays(today, -40) });
  await moveContract(repo, c.id, 'cancelled', { date: addDays(today, -35) });
  const input = forecastInputs(repo, today);
  assert.notEqual(input.variableSource, 'history');
});

test('undo earned on an expected contract returns it to expected, not confirmed', async () => {
  const { repo } = await setup();
  const c = await newContract(repo, { probabilityPct: 30 });
  await moveContract(repo, c.id, 'earned');
  await moveContract(repo, c.id, 'expected');
  assert.equal(repo.get('contracts', c.id).status, 'expected');
  assert.equal(forecast(repo, 'base').months.reduce((s, m) => s + m.inflow, 0), 0);
});
