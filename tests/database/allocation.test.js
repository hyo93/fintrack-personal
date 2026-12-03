// Income splits: earmarks, never spending; edits and undo leave transactions alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshVault } from '../helpers.js';
import {
  saveAccount, saveTransaction, saveGoal, setBudget, goalsState, netWorthAt, positionFor, splitContext, recommendFor,
  saveIncomePlan, updateIncomePlan, completePlanLine, deleteIncomePlan, incomeToSplit, savePlanSettings
} from '../../src/modules/finance.js';
import { todayISO, monthOf, addDays } from '../../src/core/dates.js';

const today = todayISO();

async function setup() {
  const v = await freshVault();
  const bank = await saveAccount(v.repo, { name: 'Maybank', type: 'bank', currency: 'MYR', openingMinor: 500_000 });
  const reserve = await saveAccount(v.repo, { name: 'RYT', type: 'bank', currency: 'MYR', openingMinor: 0 });
  await setBudget(v.repo, monthOf(today), 'cat-groceries', 300_000); // RM 3,000 essentials a month
  const baby = await saveGoal(v.repo, { name: 'Baby fund', type: 'baby', targetMinor: 1_200_000, targetDate: addDays(today, 182) });
  await saveTransaction(v.repo, { type: 'income', date: today, accountId: bank.id, lines: [{ categoryId: 'cat-salary', amountMinor: 3_000_000 }], clientRequestId: 'pay' });
  const tx = v.repo.all('transactions').find((t) => t.clientRequestId === 'pay');
  return { ...v, bank, reserve, baby, tx };
}

const linesOf = (rec) => rec.map((l) => ({ key: l.key, goalId: l.goalId, amountMinor: l.amount, recommendedMinor: l.amount }));

test('a received payment waits to be split; the recommendation adds up and earmarks without spending', async () => {
  const { repo, bank, tx } = await setup();
  assert.deepEqual(incomeToSplit(repo).map((x) => x.tx.id), [tx.id]);
  const c = splitContext(repo, today, { amount: 3_000_000 });
  assert.equal(c.gap.months, 3); // no contract lined up
  const rec = recommendFor(c, 3_000_000);
  assert.equal(rec.reduce((s, l) => s + l.amount, 0), 3_000_000);
  const before = netWorthAt(repo);
  const plan = await saveIncomePlan(repo, { txId: tx.id, date: tx.date, accountId: bank.id, amountMinor: 3_000_000, lines: linesOf(rec) });
  assert.equal(netWorthAt(repo).netWorth, before.netWorth, 'allocations are not expenses');
  const earmarked = plan.lines.filter((l) => ['emergency', 'baby', 'sinking', 'invest'].includes(l.key)).reduce((s, l) => s + l.amountMinor, 0);
  assert.equal(goalsState(repo).free, 3_500_000 - earmarked);
  assert.ok(repo.all('goals').some((g) => g.type === 'emergency'), 'emergency fund created on first split');
  assert.equal(incomeToSplit(repo).length, 0);
  await assert.rejects(saveIncomePlan(repo, { txId: tx.id, accountId: bank.id, amountMinor: 3_000_000, lines: [] }), /already split/);
});

test('once splitting, emergency cash is the emergency fund, not all spare cash', async () => {
  const { repo, bank, tx } = await setup();
  const em = await saveGoal(repo, { name: 'Emergency fund', type: 'emergency', targetMonthsOfExpenses: 6, targetMinor: 0 });
  await saveIncomePlan(repo, { txId: tx.id, accountId: bank.id, amountMinor: 3_000_000, lines: [{ key: 'emergency', goalId: em.id, amountMinor: 1_000_000 }, { key: 'living', amountMinor: 2_000_000 }] });
  const p = positionFor(repo, today);
  assert.equal(p.reserve.emergencyCash, 1_000_000);
  // The emergency goal's target is the reserve target, so both screens agree.
  assert.equal(p.goals.rows.find((r) => r.goal.id === em.id).target, p.reserve.target);
});

test('can’t split more than the payment or set aside more than the account holds', async () => {
  const { repo, bank, tx } = await setup();
  await assert.rejects(saveIncomePlan(repo, { txId: tx.id, accountId: bank.id, amountMinor: 3_000_000, lines: [{ key: 'living', amountMinor: 3_000_001 }] }), /more than the payment/);
  await assert.rejects(saveIncomePlan(repo, { accountId: bank.id, amountMinor: 9_000_000, lines: [{ key: 'invest', amountMinor: 9_000_000 }] }), /not yet set aside/);
  assert.equal(repo.all('incomePlans').length, 0);
  assert.equal(repo.all('goalAllocations').length, 0, 'nothing half-saved');
});

test('edit moves only earmarks; move-to-account is a transfer; undo releases everything', async () => {
  const { repo, bank, reserve, baby, tx } = await setup();
  const plan = await saveIncomePlan(repo, { txId: tx.id, accountId: bank.id, amountMinor: 3_000_000, lines: [
    { key: 'living', amountMinor: 1_000_000 }, { key: 'baby', goalId: baby.id, amountMinor: 600_000 }, { key: 'invest', amountMinor: 0 }, { key: 'free', amountMinor: 0 }] });
  const txCount = repo.all('transactions').length;
  await updateIncomePlan(repo, plan.id, [1_000_000, 400_000, 500_000, 100_000]);
  let st = goalsState(repo);
  assert.equal(st.rows.find((r) => r.goal.id === baby.id).covered, 400_000);
  assert.equal(st.rows.find((r) => r.goal.type === 'investment').covered, 500_000);
  assert.equal(repo.all('transactions').length, txCount, 'edits never touch transactions');

  await completePlanLine(repo, plan.id, 1, { toAccountId: reserve.id });
  st = goalsState(repo);
  assert.equal(st.accountValues.get(reserve.id), 400_000);
  assert.equal(st.rows.find((r) => r.goal.id === baby.id).covered, 400_000, 'moving between own accounts isn’t counted twice');
  assert.equal(repo.get('incomePlans', plan.id).lines[1].done, true);
  assert.equal(repo.all('transactions').length, txCount + 1);

  await deleteIncomePlan(repo, plan.id);
  st = goalsState(repo);
  assert.equal(st.rows.find((r) => r.goal.id === baby.id).covered, 0);
  assert.equal(st.free, 3_500_000);
  assert.equal(repo.all('transactions').length, txCount + 1, 'undo leaves the transfer and payment alone');
});

test('plan settings: default gap and long-term share', async () => {
  const { repo } = await setup();
  await savePlanSettings(repo, { defaultGapMonths: 4, investPct: 60 });
  const c = splitContext(repo, today, { amount: 0 });
  assert.equal(c.gap.months, 4);
  assert.equal(c.plan.investPct, 60);
});
