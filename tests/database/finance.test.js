// Service-level tests against the encrypted repo (AC-3.1, AC-3.3, AC-3.5, AC-3.8).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshVault } from '../helpers.js';
import {
  saveAccount, saveTransaction, prepareTransaction, duplicatesFor, deleteTransaction, undeleteTransaction,
  setVoid, reconcile, balances, cashPosition, saveTemplate, setBudget, addFxRate, setAccountArchived, LedgerError
} from '../../src/modules/finance.js';
import { monthlySummary } from '../../src/core/summary.js';
import { lookups } from '../../src/modules/finance.js';

async function setup() {
  const v = await freshVault();
  const bank = await saveAccount(v.repo, { name: 'Maybank', type: 'bank', currency: 'MYR', openingMinor: 500_000, openingDate: '2026-11-01' });
  const card = await saveAccount(v.repo, { name: 'Visa', type: 'credit_card', currency: 'MYR', openingMinor: 20_000, openingDate: '2026-11-01' });
  return { ...v, bank, card };
}

const expense = (accountId, amountMinor, extra = {}) => ({
  type: 'expense', date: '2026-11-10', accountId, lines: [{ categoryId: 'cat-groceries', amountMinor }],
  clientRequestId: globalThis.crypto.randomUUID(), ...extra
});

test('opening balances: bank holds, card owes (AC-3.3)', async () => {
  const { repo, bank, card } = await setup();
  const b = balances(repo);
  assert.equal(b.get(bank.id), 500_000);
  assert.equal(b.get(card.id), -20_000);
  assert.equal(cashPosition(repo, '2026-11-30').total, 500_000);
});

test('TC-14 double submit with the same clientRequestId creates one transaction', async () => {
  const { repo, bank } = await setup();
  const entry = expense(bank.id, 1_000);
  await Promise.all([saveTransaction(repo, entry), saveTransaction(repo, entry)].map((p) => p.catch(() => {})));
  await saveTransaction(repo, entry);
  const matches = repo.all('transactions').filter((t) => t.clientRequestId === entry.clientRequestId);
  assert.equal(matches.length, 1);
  assert.equal(balances(repo).get(bank.id), 499_000);
});

test('TC-15 confirming the same recurring due date twice creates one transaction', async () => {
  const { repo, bank } = await setup();
  const base = { recurringTemplateId: 'rent', recurringDueDate: '2026-11-01' };
  await saveTransaction(repo, expense(bank.id, 100_000, base));
  await saveTransaction(repo, expense(bank.id, 100_000, base));
  assert.equal(repo.all('transactions').filter((t) => t.recurringTemplateId === 'rent').length, 1);
});

test('edit, void, delete and undo keep balances right (AC-3.1)', async () => {
  const { repo, bank } = await setup();
  const t = await saveTransaction(repo, expense(bank.id, 10_000));
  await saveTransaction(repo, { ...t.entry, id: t.id, lines: [{ categoryId: 'cat-groceries', amountMinor: 12_000 }] });
  assert.equal(balances(repo).get(bank.id), 488_000);
  assert.equal(repo.all('transactions').length, 3); // 2 openings + 1
  await setVoid(repo, t.id, true);
  assert.equal(balances(repo).get(bank.id), 500_000);
  await setVoid(repo, t.id, false);
  await deleteTransaction(repo, t.id);
  assert.equal(balances(repo).get(bank.id), 500_000);
  await undeleteTransaction(repo, t.id);
  assert.equal(balances(repo).get(bank.id), 488_000);
});

test('AC-3.4 monthly summary equals the sum of its transactions', async () => {
  const { repo, bank, card } = await setup();
  await saveTransaction(repo, expense(bank.id, 10_000));
  await saveTransaction(repo, expense(card.id, 5_000));
  await saveTransaction(repo, { type: 'income', date: '2026-11-25', accountId: bank.id, lines: [{ categoryId: 'cat-salary', amountMinor: 300_000 }], clientRequestId: 'inc' });
  await saveTransaction(repo, { type: 'card_payment', date: '2026-11-26', accountId: bank.id, toAccountId: card.id, amountMinor: 25_000, clientRequestId: 'pay' });
  const { categories } = lookups(repo);
  const s = monthlySummary(repo.all('transactions'), categories, '2026-11');
  assert.equal(s.expenses, 15_000);
  assert.equal(s.income, 300_000);
  const listed = repo.all('transactions').filter((t) => s.transactionIds.includes(t.id));
  const fromList = listed.flatMap((t) => t.postings).filter((p) => p.categoryId === 'cat-groceries').reduce((a, p) => a + p.baseAmountMinor, 0);
  assert.equal(fromList, s.expenses);
  assert.equal(balances(repo).get(card.id), 0);
});

test('AC-3.6 duplicate warning for same account/amount within 3 days', async () => {
  const { repo, bank } = await setup();
  await saveTransaction(repo, expense(bank.id, 4_250));
  const candidate = prepareTransaction(repo, expense(bank.id, 4_250, { date: '2026-11-12' }));
  assert.equal(duplicatesFor(repo, candidate).length, 1);
  const far = prepareTransaction(repo, expense(bank.id, 4_250, { date: '2026-11-20' }));
  assert.equal(duplicatesFor(repo, far).length, 0);
});

test('AC-3.8 reconcile posts a separate adjustment to match the statement', async () => {
  const { repo, bank, card } = await setup();
  await reconcile(repo, bank.id, 498_765, '2026-11-30');
  assert.equal(balances(repo).get(bank.id), 498_765);
  await reconcile(repo, card.id, 21_000, '2026-11-30'); // statement says RM210 owed
  assert.equal(balances(repo).get(card.id), -21_000);
  assert.equal(await reconcile(repo, bank.id, 498_765, '2026-11-30'), null);
  const adj = repo.all('transactions').filter((t) => t.type === 'adjustment');
  assert.equal(adj.length, 2);
});

test('archived account cannot be used for new transactions', async () => {
  const { repo, bank } = await setup();
  await setAccountArchived(repo, bank.id, true);
  assert.throws(() => prepareTransaction(repo, expense(bank.id, 100)), LedgerError);
});

test('foreign account: FX rate required, then converts (AC-3.9)', async () => {
  const { repo, bank } = await setup();
  const usd = await saveAccount(repo, { name: 'IBKR', type: 'brokerage', currency: 'USD' });
  const move = { type: 'transfer', date: '2026-11-15', accountId: bank.id, toAccountId: usd.id, amountMinor: 44_650, toAmountMinor: 10_000, clientRequestId: 'fx1' };
  await assert.rejects(saveTransaction(repo, move), /exchange rate/);
  await addFxRate(repo, { currency: 'USD', date: '2026-11-01', rateToBase: '4.4650' });
  const t = await saveTransaction(repo, move);
  assert.equal(t.postings.length, 2); // exact rate, no FX difference
  assert.equal(balances(repo).get(usd.id), 10_000);
});

test('budgets: set, update, clear', async () => {
  const { repo } = await setup();
  await setBudget(repo, '2026-11', 'cat-groceries', 80_000);
  await setBudget(repo, '2026-11', 'cat-groceries', 90_000);
  assert.equal(repo.all('budgets').length, 1);
  assert.equal(repo.all('budgets')[0].amountMinor, 90_000);
  await setBudget(repo, '2026-11', 'cat-groceries', 0);
  assert.equal(repo.all('budgets').length, 0);
});

test('recurring template stores entry and schedule', async () => {
  const { repo, bank } = await setup();
  const t = await saveTemplate(repo, { name: 'Rent', entry: expense(bank.id, 150_000), schedule: { freq: 'monthly', interval: 1, dayOfMonth: 1, startDate: '2026-12-01' } });
  assert.equal(repo.get('recurringTemplates', t.id).schedule.dayOfMonth, 1);
});

test('monthly commitments from real records on the encrypted repo', async () => {
  const { commitmentsFor, saveLoanTerms, saveGoal } = await import('../../src/modules/finance.js');
  const { todayISO, monthOf } = await import('../../src/core/dates.js');
  const { repo, bank } = await setup();
  const loan = await saveAccount(repo, { name: 'Car loan', type: 'car_loan', currency: 'MYR', openingMinor: 6_000_000 });
  await saveLoanTerms(repo, loan.id, { annualRatePct: '2.8', instalmentMinor: 175_000 });
  await saveTemplate(repo, { name: 'Parents', entry: { type: 'expense', accountId: bank.id, lines: [{ categoryId: 'cat-family-support', amountMinor: 80_000 }] }, schedule: { freq: 'monthly', interval: 1, dayOfMonth: 1, startDate: todayISO() } });
  await setBudget(repo, monthOf(todayISO()), 'cat-groceries', 200_000);
  await saveGoal(repo, { name: 'Car emergency', type: 'general', targetMinor: 1_000_000, plannedMonthlyMinor: 30_000 });
  const c = commitmentsFor(repo);
  assert.equal(c.total, 485_000);
  assert.deepEqual(c.groups.map((g) => g.kind), ['loan', 'bill', 'budget', 'saving']);
});

test('commitments status: paid, due, budget spent; inline edits', async () => {
  const fin = await import('../../src/modules/finance.js');
  const { todayISO, monthOf } = await import('../../src/core/dates.js');
  const { repo, bank } = await setup();
  const loan = await saveAccount(repo, { name: 'Car loan', type: 'car_loan', currency: 'MYR', openingMinor: 6_000_000 });
  await fin.saveLoanTerms(repo, loan.id, { annualRatePct: '2.8', instalmentMinor: 175_000, paymentDay: 28 });
  const bill = await saveTemplate(repo, { name: 'Parents', entry: { type: 'expense', accountId: bank.id, lines: [{ categoryId: 'cat-parents', amountMinor: 80_000 }] }, schedule: { freq: 'monthly', interval: 1, dayOfMonth: 1, startDate: `${monthOf(todayISO())}-01` } });
  await setBudget(repo, monthOf(todayISO()), 'cat-groceries', 200_000);
  let st = fin.commitmentsStatus(repo);
  assert.equal(st.payableCount, 2);
  assert.equal(st.paidCount, 0);
  assert.equal(st.stillToPay, 255_000);
  await saveTransaction(repo, { type: 'loan_payment', date: todayISO(), accountId: bank.id, toAccountId: loan.id, amountMinor: 175_000, interestMinor: 14_000, clientRequestId: 'lp' });
  await saveTransaction(repo, { type: 'expense', date: todayISO(), accountId: bank.id, lines: [{ categoryId: 'cat-groceries', amountMinor: 30_000 }], clientRequestId: 'g' });
  st = fin.commitmentsStatus(repo);
  assert.equal(st.items.find((i) => i.source.type === 'loan').state, 'paid');
  assert.equal(st.items.find((i) => i.source.type === 'budget').paid, 30_000);
  assert.equal(st.stillToPay, 80_000);
  // Paid shows what was actually confirmed, not the planned amount.
  await saveTransaction(repo, { type: 'expense', date: todayISO(), accountId: bank.id, lines: [{ categoryId: 'cat-parents', amountMinor: 85_000 }], recurringTemplateId: bill.id, recurringDueDate: `${monthOf(todayISO())}-01`, clientRequestId: 'pp' });
  st = fin.commitmentsStatus(repo);
  assert.equal(st.items.find((i) => i.source.type === 'loan').paid, 175_000);
  assert.equal(st.items.find((i) => i.source.type === 'template').state, 'paid');
  assert.equal(st.items.find((i) => i.source.type === 'template').paid, 85_000);
  assert.equal(st.paidCount, 2);
  assert.equal(st.paidTotal, 260_000);
  assert.equal(st.stillToPay, 0);
  await fin.setLoanInstalment(repo, loan.id, 180_000);
  await fin.setTemplateAmount(repo, bill.id, 90_000);
  assert.equal(fin.commitmentsFor(repo).total, 180_000 + 90_000 + 200_000);
});

test('commitments status respects skipped dates and real bill amounts; edits keep forecast choice', async () => {
  const fin = await import('../../src/modules/finance.js');
  const { todayISO, monthOf } = await import('../../src/core/dates.js');
  const { repo, bank } = await setup();
  const m = monthOf(todayISO());
  const yearly = await saveTemplate(repo, { name: 'Insurance', entry: { type: 'expense', accountId: bank.id, lines: [{ categoryId: 'cat-insurance', amountMinor: 120_000 }] }, schedule: { freq: 'yearly', interval: 1, dayOfMonth: 1, startDate: `${m}-01` } });
  const skipped = await saveTemplate(repo, { name: 'Gym', entry: { type: 'expense', accountId: bank.id, lines: [{ categoryId: 'cat-personal', amountMinor: 10_000 }] }, schedule: { freq: 'monthly', interval: 1, dayOfMonth: 1, startDate: `${m}-01` } });
  await fin.skipDue(repo, skipped.id, `${m}-01`);
  const st = fin.commitmentsStatus(repo);
  assert.equal(st.items.find((i) => i.label === 'Gym').state, 'none');
  assert.equal(st.stillToPay, 120_000); // the full yearly bill, not 1/12
  await repo.put('recurringTemplates', { ...repo.get('recurringTemplates', yearly.id), forecastInclude: false });
  await fin.setTemplateAmount(repo, yearly.id, 130_000);
  assert.equal(repo.get('recurringTemplates', yearly.id).forecastInclude, false);
});

test('commitments show when each falls due: day of month, or next date for yearly bills', async () => {
  const fin = await import('../../src/modules/finance.js');
  const { dueText, nextDueItem } = await import('../../src/modules/commitments/view.js');
  const { todayISO, monthOf } = await import('../../src/core/dates.js');
  const { repo, bank } = await setup();
  const loan = await saveAccount(repo, { name: 'Car loan', type: 'car_loan', currency: 'MYR', openingMinor: 6_000_000, openingDate: '2026-11-01' });
  await fin.saveLoanTerms(repo, loan.id, { annualRatePct: '2.8', instalmentMinor: 175_000, paymentDay: 3 });
  await saveTemplate(repo, { name: 'Wifi', entry: { type: 'expense', accountId: bank.id, lines: [{ categoryId: 'cat-utilities', amountMinor: 15_000 }] }, schedule: { freq: 'monthly', interval: 1, dayOfMonth: 22, startDate: '2026-11-22' } });
  await saveTemplate(repo, { name: 'Insurance', entry: { type: 'expense', accountId: bank.id, lines: [{ categoryId: 'cat-insurance', amountMinor: 120_000 }] }, schedule: { freq: 'yearly', interval: 1, dayOfMonth: 1, startDate: '2027-03-01' } });
  const st = fin.commitmentsStatus(repo, '2026-11-30');
  const by = (l) => st.items.find((i) => i.label === l);
  assert.equal(by('Car loan').dueDay, 3);
  assert.equal(by('Car loan').nextDue, '2026-12-03');
  assert.equal(by('Wifi').dueDay, 22);
  assert.equal(by('Wifi').nextDue, '2026-12-22');
  assert.equal(dueText(by('Car loan')), 'Due 3rd');
  assert.equal(dueText(by('Wifi')), 'Due 22nd');
  assert.equal(nextDueItem(st.items).label, 'Car loan');
});

test('pay all: every unpaid loan and bill this month from one account, once', async () => {
  const fin = await import('../../src/modules/finance.js');
  const { todayISO, monthOf } = await import('../../src/core/dates.js');
  const { repo, bank } = await setup();
  const m = monthOf(todayISO());
  const loan = await saveAccount(repo, { name: 'Car loan', type: 'car_loan', currency: 'MYR', openingMinor: 6_000_000, openingDate: `${m}-01` });
  await fin.saveLoanTerms(repo, loan.id, { annualRatePct: '2.8', instalmentMinor: 175_000, paymentDay: 28 });
  await saveTemplate(repo, { name: 'Parents', entry: { type: 'expense', accountId: bank.id, lines: [{ categoryId: 'cat-parents', amountMinor: 80_000 }] }, schedule: { freq: 'monthly', interval: 1, dayOfMonth: 1, startDate: `${m}-01` } });
  const other = await saveAccount(repo, { name: 'Cash', type: 'cash', currency: 'MYR', openingMinor: 0, openingDate: `${m}-01` });
  assert.equal(fin.payAllPlan(repo, other.id, undefined, { only: 'template' }).total, 80_000);
  assert.equal(fin.payAllPlan(repo, other.id, undefined, { only: 'loan' }).total, 175_000);
  const plan = fin.payAllPlan(repo, other.id);
  assert.equal(plan.count, 2);
  assert.equal(plan.total, 255_000);
  const r = await fin.payAllCommitments(repo, other.id);
  assert.equal(r.paid, 2);
  assert.deepEqual(r.failed, []);
  const st = fin.commitmentsStatus(repo);
  assert.equal(st.paidCount, 2);
  assert.equal(st.stillToPay, 0);
  assert.equal(st.paidTotal, 255_000);
  // Paid from the chosen account, and nothing left to pay a second time.
  assert.ok(repo.all('transactions').filter((t) => t.recurringTemplateId || t.type === 'loan_payment').every((t) => t.entry.accountId === other.id));
  assert.equal(fin.payAllPlan(repo, other.id).count, 0);
});
