// Phase 06: goals as earmarks (TC-12, TC-13, AR-8.x).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goalsOverview, freeToAllocate, allocationTotals } from '../../src/core/goals.js';

const accounts = new Map([
  ['bank', { id: 'bank', currency: 'MYR', liquid: true }],
  ['save', { id: 'save', currency: 'MYR', liquid: true }],
  ['fd', { id: 'fd', currency: 'MYR', liquid: false }]
]);
const toBase = (m) => m;
const today = '2026-11-29';
const alloc = (goalId, accountId, amountMinor, effectiveDate = '2026-11-01') => ({ goalId, accountId, amountMinor, effectiveDate });

test('TC-12 allocating RM5,000 to Baby Fund: assets unchanged, free-to-allocate −5,000', () => {
  const values = new Map([['bank', 1_000_000], ['save', 0], ['fd', 0]]);
  const before = freeToAllocate({ accounts, accountValues: values, byAccount: new Map(), toBase });
  const allocations = [alloc('baby', 'bank', 500_000)];
  const { byAccount } = allocationTotals(allocations);
  const after = freeToAllocate({ accounts, accountValues: values, byAccount, toBase });
  assert.equal(before - after, 500_000);
  // The account value itself is untouched: goals never add or remove money.
  assert.equal(values.get('bank'), 1_000_000);
  const o = goalsOverview({ goals: [{ id: 'baby', type: 'baby', targetMinor: 2_000_000 }], allocations, accounts, accountValues: values, toBase, today });
  assert.equal(o.rows[0].covered, 500_000);
  assert.equal(o.rows[0].pct, 0.25);
});

test('TC-13 balance falls below allocations: warning, allocations unchanged, coverage pro-rata', () => {
  const values = new Map([['bank', 300_000]]);
  const allocations = [alloc('baby', 'bank', 400_000), alloc('reno', 'bank', 100_000)];
  const o = goalsOverview({ goals: [{ id: 'baby', targetMinor: 1_000_000 }, { id: 'reno', targetMinor: 1_000_000 }], allocations, accounts, accountValues: values, toBase, today });
  assert.equal(o.overAllocated.length, 1);
  assert.equal(o.overAllocated[0].short, 200_000);
  assert.equal(o.rows[0].saved, 400_000); // as entered
  assert.equal(o.rows[0].covered, 240_000); // 400k × 300/500
  assert.equal(o.rows[1].covered, 60_000);
});

test('release events reduce the allocation; future-dated ones are ignored', () => {
  const allocations = [alloc('g', 'bank', 300_000), alloc('g', 'bank', -100_000, '2026-11-10'), alloc('g', 'bank', 999_999, '2026-12-31')];
  const { byGoalAccount } = allocationTotals(allocations, { asOf: today });
  assert.equal(byGoalAccount.get('g|bank'), 200_000);
});

test('required monthly, estimated completion and on-track', () => {
  const values = new Map([['bank', 10_000_000]]);
  const goals = [
    { id: 'a', targetMinor: 1_200_000, targetDate: '2027-11-30', plannedMonthlyMinor: 100_000 },
    { id: 'b', targetMinor: 1_200_000, targetDate: '2027-05-31', plannedMonthlyMinor: 100_000 },
    { id: 'c', targetMinor: 1_200_000 }
  ];
  const o = goalsOverview({ goals, allocations: [alloc('a', 'bank', 0)], accounts, accountValues: values, toBase, today });
  const [a, b, c] = o.rows;
  assert.equal(a.requiredMonthly, 100_000); // 12 months to go
  assert.equal(a.estCompletion, '2027-11');
  assert.equal(a.onTrack, true);
  assert.equal(b.requiredMonthly, 200_000);
  assert.equal(b.onTrack, false);
  assert.equal(c.estCompletion, null); // no plan, no recent allocations
  assert.equal(c.onTrack, false);
});

test('recent pace is used when there is no plan', () => {
  const values = new Map([['bank', 10_000_000]]);
  const allocations = [alloc('g', 'bank', 300_000, '2026-09-15'), alloc('g', 'bank', 300_000, '2026-10-15'), alloc('g', 'bank', 300_000, '2026-11-15')];
  const o = goalsOverview({ goals: [{ id: 'g', targetMinor: 1_800_000 }], allocations, accounts, accountValues: values, toBase, today });
  assert.equal(o.rows[0].pace, 300_000);
  assert.equal(o.rows[0].estCompletion, '2027-02');
});

test('a cost plan adds up to the target', () => {
  const values = new Map([['bank', 10_000_000]]);
  const plan = [{ label: 'Delivery', amountMinor: 800_000 }, { label: 'Equipment', amountMinor: 300_000 }, { label: 'Unknown yet', amountMinor: 0 }];
  const o = goalsOverview({ goals: [{ id: 'b', type: 'baby', costPlan: plan, targetMinor: 1 }], allocations: [], accounts, accountValues: values, toBase, today });
  assert.equal(o.rows[0].target, 1_100_000);
});

test('emergency auto target and months covered; non-liquid warning', () => {
  const values = new Map([['bank', 5_000_000], ['fd', 5_000_000]]);
  const allocations = [alloc('e', 'bank', 3_000_000), alloc('e', 'fd', 1_500_000)];
  const o = goalsOverview({ goals: [{ id: 'e', type: 'emergency', targetMonthsOfExpenses: 6 }], allocations, accounts, accountValues: values, toBase, today, essentialMonthly: 750_000 });
  assert.equal(o.rows[0].target, 4_500_000);
  assert.equal(o.rows[0].pct, 1);
  assert.equal(o.rows[0].estCompletion, 'done');
  assert.equal(o.rows[0].monthsCovered, 6);
  assert.equal(o.rows[0].nonLiquid, true);
});
