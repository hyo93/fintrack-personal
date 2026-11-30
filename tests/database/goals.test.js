// Phase 06 services (AC-6.1–6.5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshVault } from '../helpers.js';
import {
  saveAccount, saveTransaction, saveGoal, allocateToGoal, releaseFromGoal, goalsState, resolveOverAllocation,
  deleteGoal, netWorthAt, setBudget, LedgerError
} from '../../src/modules/finance.js';
import { todayISO, monthOf } from '../../src/core/dates.js';

async function setup() {
  const v = await freshVault();
  const bank = await saveAccount(v.repo, { name: 'Maybank', type: 'bank', currency: 'MYR', openingMinor: 1_000_000 });
  const savings = await saveAccount(v.repo, { name: 'ASB', type: 'fixed_deposit', currency: 'MYR', openingMinor: 0 });
  const baby = await saveGoal(v.repo, { name: 'Baby fund', type: 'baby', targetMinor: 2_000_000 });
  return { ...v, bank, savings, baby };
}

test('AC-6.1 allocating leaves net worth and assets unchanged', async () => {
  const { repo, bank, baby } = await setup();
  const before = netWorthAt(repo);
  await allocateToGoal(repo, { goalId: baby.id, accountId: bank.id, amountMinor: 500_000 });
  const after = netWorthAt(repo);
  assert.equal(after.assets, before.assets);
  assert.equal(after.netWorth, before.netWorth);
  const st = goalsState(repo);
  assert.equal(st.rows[0].covered, 500_000);
  assert.equal(st.free, 500_000);
});

test('AC-6.2 can’t allocate more than the account holds; later shortfall warns', async () => {
  const { repo, bank, baby } = await setup();
  await assert.rejects(allocateToGoal(repo, { goalId: baby.id, accountId: bank.id, amountMinor: 1_000_001 }), /not yet set aside/);
  await allocateToGoal(repo, { goalId: baby.id, accountId: bank.id, amountMinor: 800_000 });
  await saveTransaction(repo, { type: 'expense', date: todayISO(), accountId: bank.id, lines: [{ categoryId: 'cat-medical', amountMinor: 500_000 }], clientRequestId: 'x' });
  const st = goalsState(repo);
  assert.equal(st.overAllocated[0].short, 300_000);
  assert.equal(st.rows[0].saved, 800_000);
  assert.equal(st.rows[0].covered, 500_000);
  await resolveOverAllocation(repo, bank.id, 'prorata');
  assert.equal(goalsState(repo).overAllocated.length, 0);
  assert.equal(goalsState(repo).rows[0].saved, 500_000);
});

test('allocate with transfer moves money then earmarks it (AR-8.6)', async () => {
  const { repo, bank, savings, baby } = await setup();
  await allocateToGoal(repo, { goalId: baby.id, accountId: savings.id, amountMinor: 300_000, transferFromAccountId: bank.id });
  const st = goalsState(repo);
  assert.equal(st.accountValues.get(savings.id), 300_000);
  assert.equal(st.rows[0].covered, 300_000);
  assert.equal(st.free, 700_000); // fixed deposit isn't liquid; bank has 700k free
});

test('release and delete give the money back to free-to-allocate', async () => {
  const { repo, bank, baby } = await setup();
  await allocateToGoal(repo, { goalId: baby.id, accountId: bank.id, amountMinor: 400_000 });
  await assert.rejects(releaseFromGoal(repo, { goalId: baby.id, accountId: bank.id, amountMinor: 500_000 }), LedgerError);
  await releaseFromGoal(repo, { goalId: baby.id, accountId: bank.id, amountMinor: 100_000 });
  assert.equal(goalsState(repo).free, 700_000);
  await deleteGoal(repo, baby.id);
  assert.equal(goalsState(repo).free, 1_000_000);
  assert.equal(goalsState(repo).rows.length, 0);
});

test('AC-6.3/6.5 emergency target from essentials; editing recalculates', async () => {
  const { repo, bank } = await setup();
  await setBudget(repo, monthOf(todayISO()), 'cat-groceries', 200_000);
  const e = await saveGoal(repo, { name: 'Emergency', type: 'emergency', targetMonthsOfExpenses: 6 });
  await allocateToGoal(repo, { goalId: e.id, accountId: bank.id, amountMinor: 600_000 });
  let r = goalsState(repo).rows.find((x) => x.goal.id === e.id);
  assert.equal(r.target, 1_200_000);
  assert.equal(r.monthsCovered, 3);
  await saveGoal(repo, { ...e, targetMonthsOfExpenses: 3 });
  r = goalsState(repo).rows.find((x) => x.goal.id === e.id);
  assert.equal(r.target, 600_000);
  assert.equal(r.estCompletion, 'done');
});

test('validation', async () => {
  const { repo } = await setup();
  await assert.rejects(saveGoal(repo, { name: '', type: 'baby', targetMinor: 1 }), LedgerError);
  await assert.rejects(saveGoal(repo, { name: 'X', type: 'baby', targetMinor: 0 }), LedgerError);
  await assert.rejects(saveGoal(repo, { name: 'X', type: 'nope', targetMinor: 1 }), LedgerError);
});

// ---- Phase 06 code-review regressions
test('rejected allocation with transfer leaves no stray transfer', async () => {
  const { repo, bank, savings, baby } = await setup();
  await allocateToGoal(repo, { goalId: baby.id, accountId: bank.id, amountMinor: 900_000 }); // bank: 100k free
  const before = repo.all('transactions').length;
  await assert.rejects(allocateToGoal(repo, { goalId: baby.id, accountId: savings.id, amountMinor: 300_000, transferFromAccountId: bank.id }), /isn’t already set aside/);
  assert.equal(repo.all('transactions').length, before);
});

test('pro-rata fix never over-releases a tiny goal', async () => {
  const { repo, bank, baby } = await setup();
  const g2 = await saveGoal(repo, { name: 'Tiny', type: 'general', targetMinor: 100 });
  await allocateToGoal(repo, { goalId: baby.id, accountId: bank.id, amountMinor: 999_997 });
  await allocateToGoal(repo, { goalId: g2.id, accountId: bank.id, amountMinor: 3 });
  await saveTransaction(repo, { type: 'expense', date: todayISO(), accountId: bank.id, lines: [{ categoryId: 'cat-medical', amountMinor: 999_999 }], clientRequestId: 'big' });
  await resolveOverAllocation(repo, bank.id, 'prorata');
  assert.equal(goalsState(repo).overAllocated.length, 0);
});

test('editing a goal keeps its archived flag', async () => {
  const { repo, baby } = await setup();
  await repo.put('goals', { ...repo.get('goals', baby.id), archived: true });
  await saveGoal(repo, { ...repo.get('goals', baby.id), targetMinor: 3_000_000 });
  assert.equal(repo.get('goals', baby.id).archived, true);
});

test('future-dated earmarks count against free balance; release checks existence', async () => {
  const { repo, bank, baby } = await setup();
  const next = await import('../../src/core/dates.js').then((d) => d.addDays(todayISO(), 30));
  await allocateToGoal(repo, { goalId: baby.id, accountId: bank.id, amountMinor: 800_000, effectiveDate: next });
  await assert.rejects(allocateToGoal(repo, { goalId: baby.id, accountId: bank.id, amountMinor: 1_000_000 }), /not yet set aside/);
  await assert.rejects(releaseFromGoal(repo, { goalId: 'nope', accountId: bank.id, amountMinor: 1 }), LedgerError);
});

test('baby goal from a cost plan; future costs reach the forecast but not today’s commitments', async () => {
  const { planFutureCost, commitmentsFor, forecast } = await import('../../src/modules/finance.js');
  const { repo, bank } = await setup();
  const g = await saveGoal(repo, { name: 'Baby', type: 'baby', targetDate: '2027-05-15', costPlan: [{ label: 'Delivery', amountMinor: 800_000 }, { label: 'Equipment', amountMinor: 300_000 }, { label: '', amountMinor: 5 }] });
  assert.equal(g.targetMinor, 1_100_000);
  assert.equal(g.costPlan.length, 2);
  await planFutureCost(repo, { name: 'Baby monthly costs', categoryId: 'cat-pregnancy-baby-care', accountId: bank.id, amountMinor: 150_000, startDate: '2027-05-01', monthly: true });
  await planFutureCost(repo, { name: 'Delivery', categoryId: 'cat-delivery-hospital', accountId: bank.id, amountMinor: 800_000, startDate: '2027-05-10' });
  assert.equal(commitmentsFor(repo).total, 0);
  const f = forecast(repo, 'base', { today: '2026-11-29' });
  const may = f.months.find((m) => m.month === '2027-05');
  assert.equal(may.byKind.fixed, -950_000);
  assert.equal(f.months.find((m) => m.month === '2027-06').byKind.fixed, -150_000);
  assert.equal(repo.all('transactions').filter((t) => t.recurringTemplateId).length, 0);
});

test('saved so far typed by hand: adds on top of account earmarks, kept across edits', async () => {
  const { setGoalSaved } = await import('../../src/modules/finance.js');
  const { repo, bank, baby } = await setup();
  await setGoalSaved(repo, baby.id, 300_000);
  let r = goalsState(repo).rows.find((x) => x.goal.id === baby.id);
  assert.equal(r.covered, 300_000);
  assert.equal(r.remaining, 1_700_000);
  await allocateToGoal(repo, { goalId: baby.id, accountId: bank.id, amountMinor: 200_000 });
  r = goalsState(repo).rows.find((x) => x.goal.id === baby.id);
  assert.equal(r.covered, 500_000);
  // Typing a total sets only the hand-entered part; it can't go below what accounts hold.
  await setGoalSaved(repo, baby.id, 900_000);
  assert.equal(repo.get('goals', baby.id).savedManualMinor, 700_000);
  await assert.rejects(setGoalSaved(repo, baby.id, 100_000), /set aside in your accounts/);
  await saveGoal(repo, { ...repo.get('goals', baby.id), name: 'Baby' });
  assert.equal(repo.get('goals', baby.id).savedManualMinor, 700_000);
});
