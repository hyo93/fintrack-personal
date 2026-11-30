// Personalisation metrics (PERSONALIZATION.md §2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liquidityTier, monthlyBurn, signOffReserve, spentOver, signOffScenario, noIncomeTable, workStatus, trailing12, debtRatios } from '../../src/core/position.js';

test('liquidity tiers (D4: EPF Fleksibel accessible, not runway)', () => {
  const t = (type, cls = 'asset') => liquidityTier({ type, class: cls });
  assert.deepEqual([t('bank'), t('ewallet'), t('brokerage'), t('epf_flexible'), t('epf'), t('property'), t('car_loan', 'liability'), t('receivable')], [1, 1, 2, 2, 3, 3, null, null]);
});

test('monthly burn = loan instalments + fixed bills + essential day-to-day', () => {
  const commitments = { groups: [{ kind: 'loan', total: 624_200 }, { kind: 'bill', total: 152_900 }, { kind: 'budget', total: 400_000 }, { kind: 'saving', total: 30_000 }] };
  const b = monthlyBurn({ commitments, essentialVariable: 400_000 });
  assert.equal(b.total, 1_177_100);
});

test('emergency reserve: 3 months minimum, 6 comfortable, on survival spending', () => {
  const base = { needMin: 3_000_000, needTarget: 6_000_000 };
  assert.equal(signOffReserve({ ...base, cash: 2_900_000 }).status, 'short');
  const mid = signOffReserve({ ...base, cash: 4_000_000 });
  assert.equal(mid.status, 'minimum');
  assert.equal(mid.toTarget, 2_000_000);
  const ok = signOffReserve({ ...base, cash: 7_000_000 });
  assert.equal(ok.status, 'comfortable');
  assert.equal(ok.aboveTarget, 1_000_000);
});

test('reserve is separate from the baby fund: earmarked money is not emergency cash', () => {
  const r = signOffReserve({ cash: 7_000_000, earmarked: 1_500_000, needMin: 3_000_000, needTarget: 6_000_000 });
  assert.equal(r.emergencyCash, 5_500_000);
  assert.equal(r.status, 'minimum');
});

const proj = (opening, burns) => {
  let cash = opening;
  return { firstMonthFraction: 1, months: burns.map((b, i) => { const o = cash; cash -= b; return { month: `m${i}`, opening: o, inflow: 0, outflow: b, closing: cash }; }) };
};

test('spentOver adds up the projection over n months', () => {
  const p = proj(100, [10, 20, 30, 40, 50]);
  assert.equal(spentOver(p, 3), 10 + 20 + 30); // n=3 → months 0..2 when the first month is whole
  assert.equal(spentOver({ ...p, firstMonthFraction: 0.5 }, 3), 60 + 20); // half of month 3 still to come
});

test('sign-off simulator: safe, attention (thin cushion), action (runs out); no contract assumed', () => {
  const normal = proj(10_000, Array(20).fill(1_000));
  const survival = proj(10_000, Array(20).fill(600));
  const at = (n) => signOffScenario({ normal, survival, months: n, minMonths: 3 });
  assert.equal(at(3).status, 'safe'); // 6,000 left, cushion 1,800
  assert.equal(at(3).normalCash, 6_000);
  assert.equal(at(3).survivalCash, 7_600);
  assert.equal(at(8).status, 'attention'); // 1,000 left < 1,800 cushion
  assert.equal(at(8).advice, 'cut'); // survival leaves 4,600 ≥ cushion
  const r12 = at(12);
  assert.equal(r12.status, 'action');
  assert.equal(r12.advice, 'cut'); // survival still has 2,200
  assert.equal(r12.runsOutNormal, 'm10'); // m9 ends at exactly 0
  assert.equal(signOffScenario({ normal, survival: proj(10_000, Array(20).fill(900)), months: 12 }).advice, 'contract');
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
