// Income split rules (owner plan, 2026-12-03).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recommendSplit, onTrackShare, gapUntilNextPay, planStatus, unallocated } from '../../src/core/allocation.js';
import { nextDue } from '../../src/core/goals.js';

const base = {
  amount: 3_000_000, freeBefore: 2_000_000, gapNeed: 3_450_000, gapMonths: 3,
  emergency: { current: 0, minimum: 3_450_000, target: 6_900_000 },
  baby: { goalId: 'b', remaining: 1_200_000, monthsToDue: 6 }, sinking: [], investPct: 70
};
const by = (lines) => Object.fromEntries(lines.map((l) => [l.key, l]));

test('living costs first, then the emergency minimum; nothing to investing while reserves are short', () => {
  const l = by(recommendSplit(base));
  assert.equal(l.living.amount, 1_450_000); // 34,500 needed − 20,000 already free
  assert.equal(l.emergency.amount, 1_550_000);
  assert.equal(l.baby.amount, 0);
  assert.equal(l.baby.want, 600_000); // half of what's left: next payment in 3 of the 6 months
  assert.equal(l.invest.amount, 0);
  assert.equal(l.free.amount, 0);
});

test('the split always adds up to the payment', () => {
  for (const amount of [0, 1, 99_999, 3_000_000, 50_000_000]) {
    const total = recommendSplit({ ...base, amount }).reduce((s, x) => s + x.amount, 0);
    assert.equal(total, amount);
  }
});

test('baby before the emergency top-up; leftovers 70 / 30 once everything is covered', () => {
  const l = by(recommendSplit({ ...base, amount: 20_000_000, freeBefore: 5_000_000, emergency: { current: 3_450_000, minimum: 3_450_000, target: 6_900_000 } }));
  assert.equal(l.living.amount, 0);
  assert.equal(l.baby.amount, 600_000);
  assert.equal(l.emergency.amount, 3_450_000);
  const left = 20_000_000 - 600_000 - 3_450_000;
  assert.equal(l.invest.amount, Math.floor(left * 0.7));
  assert.equal(l.free.amount, left - Math.floor(left * 0.7));
});

test('baby is placed ahead of topping the emergency fund past the minimum', () => {
  const l = by(recommendSplit({ ...base, amount: 600_000, freeBefore: 5_000_000, emergency: { current: 3_450_000, minimum: 3_450_000, target: 6_900_000 } }));
  assert.equal(l.baby.amount, 600_000);
  assert.equal(l.emergency.amount, 0);
});

test('a dated cost due before the next payment is saved in full; no date for a sinking fund spreads over a year', () => {
  assert.equal(onTrackShare(500_000, 2, 3), 500_000);
  assert.equal(onTrackShare(1_200_000, 12, 3), 300_000);
  assert.equal(onTrackShare(0, 6, 3), 0);
  const l = recommendSplit({ ...base, amount: 50_000_000, freeBefore: 5_000_000, sinking: [{ goalId: 's', name: 'Road tax', remaining: 120_000, monthsToDue: null }] });
  assert.equal(l.find((x) => x.key === 'sinking').amount, 30_000);
});

test('gap: next confirmed or earned payment; expected contracts and no contract fall back to the default', () => {
  const today = '2026-12-03';
  const c = (status, expectedPayDate, dueBase = 1) => ({ contract: { status, expectedPayDate }, dueBase });
  assert.deepEqual(gapUntilNextPay([c('expected', '2027-01-03')], today, 3), { months: 3, date: null });
  assert.equal(gapUntilNextPay([c('confirmed', '2027-03-04'), c('earned', '2027-02-02')], today, 3).months, 2);
  assert.equal(gapUntilNextPay([c('confirmed', '2026-12-10')], today, 3).months, 1);
  assert.equal(gapUntilNextPay([c('confirmed', '2027-02-02', 0)], today, 3).months, 3); // already paid
});

test('plan status and what is left unsplit', () => {
  const plan = { amountMinor: 1000, lines: [{ key: 'living', amountMinor: 300 }, { key: 'emergency', amountMinor: 500, done: true }, { key: 'baby', amountMinor: 100, done: false }] };
  assert.equal(planStatus(plan), 'partial');
  assert.equal(unallocated(plan), 100);
  plan.lines[2].done = true;
  assert.equal(planStatus(plan), 'done');
});

test('a sinking fund rolls on to the same date next year', () => {
  assert.equal(nextDue('2026-03-15', '2026-12-03'), '2027-03-15');
  assert.equal(nextDue('2026-12-20', '2026-12-03'), '2026-12-20');
  assert.equal(nextDue('2024-02-29', '2026-12-03'), '2027-02-28');
});
