// Recurring schedules, duplicates, budgets, dates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { occurrences, dueItems } from '../../src/core/recurring.js';
import { findPossibleDuplicates } from '../../src/core/duplicates.js';
import { budgetVsActual } from '../../src/core/budget.js';
import { monthlySummary } from '../../src/core/summary.js';
import { addMonths, dayInMonth, diffDays, addDays, todayISO } from '../../src/core/dates.js';
import { defaultCategories } from '../../src/database/seed.js';

test('TC-18 monthly on the 31st clamps to month end', () => {
  const s = { freq: 'monthly', interval: 1, dayOfMonth: 31, startDate: '2026-10-31' };
  assert.deepEqual(occurrences(s, '2026-11-01', '2027-03-31'), ['2026-11-30', '2026-12-31', '2027-01-31', '2027-02-28', '2027-03-31']);
  assert.equal(dayInMonth('2028-02', 31), '2028-02-29');
});

test('weekly, yearly, every N months, count and end date', () => {
  assert.deepEqual(occurrences({ freq: 'weekly', interval: 2, startDate: '2026-11-02' }, '2026-11-01', '2026-11-30'), ['2026-11-02', '2026-11-16', '2026-11-30']);
  assert.deepEqual(occurrences({ freq: 'yearly', interval: 1, startDate: '2024-02-29' }, '2025-01-01', '2028-12-31'), ['2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29']);
  assert.deepEqual(occurrences({ freq: 'every_n_months', interval: 3, startDate: '2026-01-15' }, '2026-01-01', '2026-12-31'), ['2026-01-15', '2026-04-15', '2026-07-15', '2026-10-15']);
  assert.deepEqual(occurrences({ freq: 'monthly', interval: 1, startDate: '2026-01-05', count: 2 }, '2026-01-01', '2026-12-31'), ['2026-01-05', '2026-02-05']);
  assert.deepEqual(occurrences({ freq: 'monthly', interval: 1, startDate: '2026-01-05', endDate: '2026-03-01' }, '2026-01-01', '2026-12-31'), ['2026-01-05', '2026-02-05']);
});

test('TC-15 confirmed or skipped due items disappear', () => {
  const t = { id: 'rent', active: true, schedule: { freq: 'monthly', interval: 1, dayOfMonth: 1, startDate: '2026-09-01' }, skippedDates: ['2026-10-01'] };
  const confirmed = { id: 'x', status: 'posted', date: '2026-11-01', recurringTemplateId: 'rent', recurringDueDate: '2026-11-01', postings: [] };
  const items = dueItems([t], [confirmed], '2026-11-29');
  assert.deepEqual(items.map((i) => i.dueDate), ['2026-09-01', '2026-12-01']);
  assert.equal(items[0].overdueDays, 89);
  assert.equal(dueItems([{ ...t, active: false }], [], '2026-11-29').length, 0);
});

test('possible duplicates: same type/account/amount within 3 days', () => {
  const mk = (id, date, amount, type = 'expense', accountId = 'bank') =>
    ({ id, type, date, status: 'posted', postings: [{ accountId, amountMinor: -amount }, { categoryId: 'c', amountMinor: amount }] });
  const existing = [mk('a', '2026-11-27', 5000), mk('b', '2026-11-20', 5000), mk('c', '2026-11-28', 4999), mk('d', '2026-11-28', 5000, 'income'), mk('e', '2026-11-28', 5000, 'expense', 'cash')];
  const found = findPossibleDuplicates(mk('new', '2026-11-29', 5000), existing, 3);
  assert.deepEqual(found.map((t) => t.id), ['a']);
  // Editing a transaction never flags itself.
  assert.equal(findPossibleDuplicates(mk('a', '2026-11-27', 5000), existing).length, 0);
});

test('budget vs actual with near/over status and unbudgeted spend', () => {
  const categories = new Map(defaultCategories().map((c) => [c.id, c]));
  const exp = (cat, amount) => ({ id: cat + amount, type: 'expense', date: '2026-11-10', status: 'posted', postings: [{ accountId: 'bank', amountMinor: -amount, baseAmountMinor: -amount }, { categoryId: cat, amountMinor: amount, baseAmountMinor: amount }] });
  const s = monthlySummary([exp('cat-groceries', 95_000), exp('cat-transport', 30_000), exp('cat-travel', 10_000)], categories, '2026-11');
  const r = budgetVsActual([
    { categoryId: 'cat-groceries', amountMinor: 100_000 },
    { categoryId: 'cat-transport', amountMinor: 25_000 },
    { categoryId: 'cat-housing', amountMinor: 200_000 }
  ], s, categories);
  const status = Object.fromEntries(r.rows.map((x) => [x.categoryId, x.status]));
  assert.deepEqual(status, { 'cat-groceries': 'near', 'cat-transport': 'over', 'cat-housing': 'ok' });
  assert.deepEqual(r.unbudgeted.map((u) => u.categoryId), ['cat-travel']);
  assert.equal(r.totals.actual, 135_000);
  assert.equal(r.totals.budgetedActual, 125_000);
  assert.equal(r.totals.unbudgetedActual, 10_000);
});

test('date helpers', () => {
  assert.equal(addMonths('2026-11', 2), '2027-01');
  assert.equal(addMonths('2026-01', -1), '2025-12');
  assert.equal(addDays('2026-02-28', 1), '2026-03-01');
  assert.equal(diffDays('2026-11-27', '2026-11-29'), 2);
  assert.equal(todayISO(new Date('2026-11-29T17:30:00Z')), '2026-11-30'); // already the 30th in KL
});
