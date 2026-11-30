// Owner request 2026-11-30: survival budget, sign-off simulator, baby plan in forecast, what-if, contract history, monthly review.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshVault } from '../helpers.js';
import {
  saveAccount, saveTransaction, saveTemplate, setBudget, saveGoal, allocateToGoal, positionFor, forecast, goalsState,
  saveContract, moveContract, recordContractPayment, contractHistoryFor, monthlyReview, upcomingLarge
} from '../../src/modules/finance.js';
import { whatIf } from '../../src/modules/whatif/view.js';
import { todayISO, monthOf, addMonths, addDays } from '../../src/core/dates.js';

const today = todayISO();

async function setup() {
  const v = await freshVault();
  const bank = await saveAccount(v.repo, { name: 'Maybank', type: 'bank', currency: 'MYR', openingMinor: 6_000_000, openingDate: addDays(today, -100) });
  // Fixed bill RM 2,000 + essential groceries RM 1,000 and discretionary dining RM 1,000 last month.
  await saveTemplate(v.repo, { name: 'Household', entry: { type: 'expense', accountId: bank.id, lines: [{ categoryId: 'cat-family-support', amountMinor: 500_000 }] }, schedule: { freq: 'monthly', interval: 1, dayOfMonth: 1, startDate: addMonths(monthOf(today), 1) + '-01' } });
  const last = addMonths(monthOf(today), -1);
  await saveTransaction(v.repo, { type: 'expense', date: `${last}-10`, accountId: bank.id, lines: [{ categoryId: 'cat-groceries', amountMinor: 100_000 }], clientRequestId: 'g' });
  await saveTransaction(v.repo, { type: 'expense', date: `${last}-11`, accountId: bank.id, lines: [{ categoryId: 'cat-food-dining', amountMinor: 100_000 }], clientRequestId: 'd' });
  return { ...v, bank };
}

test('survival budget lasts longer than spending as usual; simulator covers 1–12 months', async () => {
  const { repo } = await setup();
  const p = positionFor(repo);
  assert.ok(p.survivalPerMonth < p.spendPerMonth, `${p.survivalPerMonth} < ${p.spendPerMonth}`);
  assert.ok((p.survivalRunway.obligations ?? 99) > (p.runway.obligations ?? 99));
  assert.deepEqual(p.simulator.map((s) => s.months), [1, 3, 6, 9, 12]);
  assert.equal(p.simulator[0].status, 'safe');
  assert.equal(p.simulator.at(-1).status, 'action'); // RM 60k doesn't last 12 months at ~RM 6k
});

test('reserve: survival spending; baby fund savings are not emergency cash', async () => {
  const { repo, bank } = await setup();
  const before = positionFor(repo).reserve;
  const baby = await saveGoal(repo, { name: 'Baby fund', type: 'baby', targetMinor: 2_000_000 });
  await allocateToGoal(repo, { goalId: baby.id, accountId: bank.id, amountMinor: 1_000_000 });
  const after = positionFor(repo).reserve;
  assert.equal(after.earmarked, 1_000_000);
  assert.equal(after.emergencyCash, before.emergencyCash - 1_000_000);
  assert.equal(after.minimum, before.minimum); // the baby fund doesn't raise the emergency target
});

test('baby cost plan: dated unpaid items enter the forecast; paid items count toward the goal', async () => {
  const { repo } = await setup();
  const due = addDays(today, 70);
  const g = await saveGoal(repo, { name: 'Baby fund', type: 'baby', costPlan: [
    { label: 'Delivery', amountMinor: 800_000, date: due },
    { label: 'Check-ups', amountMinor: 200_000, actualMinor: 150_000, date: addDays(today, -10) },
    { label: 'Equipment', amountMinor: 300_000 } // no date: not in the forecast
  ] });
  const lines = forecast(repo).lines.filter((l) => l.kind === 'planned');
  assert.deepEqual(lines.map((l) => [l.label, l.amount]), [['Baby fund: Delivery', -800_000], ['Baby fund: Check-ups', -50_000]]);
  assert.equal(lines[0].month, monthOf(due));
  const r = goalsState(repo).rows.find((x) => x.goal.id === g.id);
  assert.equal(r.target, 1_300_000);
  assert.equal(r.paid, 150_000);
  assert.equal(r.remaining, 1_150_000);
  assert.equal(r.funded, 150_000);
  assert.equal(upcomingLarge(repo).some((l) => l.label === 'Baby fund: Delivery'), due <= addDays(today, 60));
});

test('what-if: a one-off spend lowers cash, runway and reserve; nothing is saved', async () => {
  const { repo } = await setup();
  const count = repo.all('transactions').length;
  const { before, after } = whatIf(repo, { amountMinor: 500_000 });
  assert.equal(before.cashNow - after.cashNow, 500_000);
  assert.ok((after.p.runway.obligations ?? 99) < (before.p.runway.obligations ?? 99));
  assert.equal(before.p.reserve.emergencyCash - after.p.reserve.emergencyCash, 500_000);
  assert.equal(before.in12 - after.in12, 500_000);
  const monthly = whatIf(repo, { amountMinor: 50_000, monthly: true });
  assert.equal(monthly.before.in12 - monthly.after.in12, 50_000 * 12);
  assert.equal(repo.all('transactions').length, count);
});

test('contract history: days, gaps, received money, per year', async () => {
  const { repo, bank } = await setup();
  const a = await saveContract(repo, { title: 'Hitch 1', netMinor: 3_000_000, currency: 'MYR', startDate: '2026-01-01', endDate: '2026-02-28', expectedPayDate: '2026-03-15', status: 'confirmed' });
  await moveContract(repo, a.id, 'earned', { date: '2026-02-28' });
  await recordContractPayment(repo, a.id, { date: '2026-03-15', accountId: bank.id, amountMinor: 3_000_000 });
  const b = await saveContract(repo, { title: 'Hitch 2', netMinor: 2_500_000, currency: 'MYR', startDate: '2026-05-01', endDate: '2026-06-09', workDays: 35, expectedPayDate: '2026-07-01', status: 'confirmed' });
  const h = contractHistoryFor(repo, '2026-11-30');
  assert.equal(h.list.length, 2);
  const [second, first] = h.list;
  assert.equal(first.days, 59);
  assert.equal(second.days, 35); // actual working days override
  assert.equal(second.gapBefore, 61); // 1 Mar – 30 Apr
  assert.equal(first.receivedBase, 3_000_000);
  assert.equal(first.paidOn, '2026-03-15');
  assert.equal(h.avgPerContract, 3_000_000); // only paid contracts
  assert.equal(h.received12, 3_000_000);
  assert.deepEqual(h.years.map((y) => [y.year, y.contracts, y.days, y.received]), [['2026', 2, 94, 3_000_000]]);
  void b;
});

test('monthly review: cash and net worth change, trend', async () => {
  const { repo, bank } = await setup();
  await saveTransaction(repo, { type: 'income', date: today, accountId: bank.id, lines: [{ categoryId: 'cat-other-income', amountMinor: 300_000 }], clientRequestId: 'i' });
  const r = monthlyReview(repo, monthOf(today));
  assert.equal(r.income, 300_000);
  assert.equal(r.cashChange, 300_000);
  assert.equal(r.trend, 'better');
  const prev = monthlyReview(repo, addMonths(monthOf(today), -1));
  assert.equal(prev.expenses, 200_000);
  assert.equal(prev.trend, 'worse');
  // A new account opened this month isn't counted as money gained.
  await saveAccount(repo, { name: 'New FD', type: 'fixed_deposit', currency: 'MYR', openingMinor: 5_000_000, openingDate: today });
  assert.equal(monthlyReview(repo, monthOf(today)).netWorthChange, 300_000);
});
