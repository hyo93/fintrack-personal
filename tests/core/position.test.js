// Personalisation metrics (PERSONALIZATION.md §2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liquidityTier, monthlyBurn, signOffReserve, noIncomeTable, workStatus, trailing12, debtRatios } from '../../src/core/position.js';

test('liquidity tiers (D4: EPF Fleksibel accessible, not runway)', () => {
  const t = (type, cls = 'asset') => liquidityTier({ type, class: cls });
  assert.deepEqual([t('bank'), t('ewallet'), t('brokerage'), t('epf_flexible'), t('epf'), t('property'), t('car_loan', 'liability'), t('receivable')], [1, 1, 2, 2, 3, 3, null, null]);
});

test('monthly burn = loan instalments + fixed bills + essential day-to-day', () => {
  const commitments = { groups: [{ kind: 'loan', total: 624_200 }, { kind: 'bill', total: 152_900 }, { kind: 'budget', total: 400_000 }, { kind: 'saving', total: 30_000 }] };
  const b = monthlyBurn({ commitments, essentialVariable: 400_000 });
  assert.equal(b.total, 1_177_100);
});

test('D2 sign-off reserve: 3 months minimum, 6 comfortable, plus baby still to save', () => {
  const base = { burn: 1_000_000, babyToSave: 500_000 };
  assert.equal(signOffReserve({ ...base, cash: 3_000_000 }).status, 'short');
  const mid = signOffReserve({ ...base, cash: 4_000_000 });
  assert.equal(mid.status, 'minimum');
  assert.equal(mid.minimum, 3_500_000);
  assert.equal(mid.toTarget, 2_500_000);
  const ok = signOffReserve({ ...base, cash: 7_000_000 });
  assert.equal(ok.status, 'comfortable');
  assert.equal(ok.aboveTarget, 500_000);
});

test('reserve from the projection agrees with the runway', () => {
  // Spending RM 16,800/month: 6 months need 100,800 even though the essential burn is lower.
  const r = signOffReserve({ burn: 1_078_300, cash: 9_542_600, needMin: 5_040_000, needTarget: 10_080_000, babyToSave: 900_000 });
  assert.equal(r.status, 'minimum');
  assert.equal(r.target, 10_980_000);
});

test('no-income table picks the month 3/6/12 ahead', () => {
  const months = Array.from({ length: 13 }, (_, i) => ({ month: `m${i}`, closing: 100 - i * 10 }));
  assert.deepEqual(noIncomeTable({ months }).map((r) => [r.endMonth, r.cash]), [['m3', 70], ['m6', 40], ['m12', -20]]);
});

test('work status: onboard, on leave since, next contract', () => {
  const cs = [
    { id: 'a', status: 'received', startDate: '2026-08-01', endDate: '2026-10-31' },
    { id: 'b', status: 'confirmed', startDate: '2027-01-05', endDate: '2027-02-28' },
    { id: 'c', status: 'expected', startDate: '2027-04-01', endDate: '2027-05-30' }
  ];
  const leave = workStatus(cs, '2026-11-29');
  assert.equal(leave.onboard, null);
  assert.equal(leave.leaveSince, '2026-10-31');
  assert.equal(leave.next.id, 'b');
  const on = workStatus(cs, '2027-01-20');
  assert.equal(on.onboard.id, 'b');
  assert.equal(on.next.id, 'c');
});

test('trailing-12 average income and savings rate; debt ratios', () => {
  const monthsData = Array.from({ length: 12 }, (_, i) => ({ income: i % 3 === 0 ? 4_200_000 : 0, expenses: 1_100_000 }));
  const t = trailing12({ monthsData });
  assert.equal(t.avgMonthlyIncome, 1_400_000);
  const fresh = trailing12({ monthsData: [...Array(10).fill({ income: 0, expenses: 0 }), { income: 2_000_000, expenses: 500_000 }, { income: 2_000_000, expenses: 500_000 }] });
  assert.equal(fresh.avgMonthlyIncome, 2_000_000);
  assert.equal(Math.round(t.savingsRate * 100), 21);
  const r = debtRatios({ totalOwed: 50_000_000, totalAssets: 100_000_000, monthlyInstalments: 624_200, avgMonthlyIncome: 1_400_000 });
  assert.equal(r.debtToAsset, 0.5);
  assert.equal(Math.round(r.debtService * 100), 45);
});
