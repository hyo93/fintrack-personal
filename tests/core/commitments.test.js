// Monthly commitments, using the owner's own sheet as the example (total RM 10,971).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthlyCommitments, perMonth } from '../../src/core/commitments.js';
import { defaultCategories } from '../../src/database/seed.js';

const categories = new Map(defaultCategories().map((c) => [c.id, c]));
const acc = (id, extra = {}) => ({ id, name: id, currency: 'MYR', liquid: true, ...extra });
const accounts = new Map([
  ['bank', acc('bank')], ['save', acc('save', { liquid: false })],
  ...['Car loan', 'Home loan', 'Home loan 2', 'Education loan', 'Solar UOB'].map((n) => [n, acc(n, { class: 'liability', liquid: false })])
]);
const monthly = { freq: 'monthly', interval: 1, dayOfMonth: 1, startDate: '2026-01-01' };
const bill = (id, name, cat, amount, schedule = monthly) => ({ id, name, active: true, schedule, transactionTemplate: { type: 'expense', accountId: 'bank', lines: [{ categoryId: cat, amountMinor: amount }] } });
const loan = (name, instalment) => ({ account: accounts.get(name), terms: { instalmentMinor: instalment }, outstanding: 1_000_000 });

const sheet = {
  templates: [bill('t1', 'Water & electricity', 'cat-utilities', 13_300), bill('t2', 'Life insurance', 'cat-insurance', 59_600), bill('t3', 'Parents', 'cat-family-support', 80_000)],
  loans: [loan('Car loan', 175_000), loan('Home loan', 135_300), loan('Home loan 2', 168_000), loan('Education loan', 15_500), loan('Solar UOB', 20_400)],
  budgets: [{ categoryId: 'cat-groceries', amountMinor: 200_000 }, { categoryId: 'cat-baby-children', amountMinor: 200_000 }],
  goals: [{ id: 'g', name: 'Car emergency', plannedMonthlyMinor: 30_000 }],
  accounts, categories, toBase: (m) => m
};

test('the owner’s sheet adds up to RM 10,971', () => {
  const r = monthlyCommitments(sheet);
  assert.equal(r.total, 1_097_100);
  const by = Object.fromEntries(r.groups.map((g) => [g.kind, g.total]));
  assert.deepEqual(by, { loan: 514_200, bill: 152_900, budget: 400_000, saving: 30_000 });
});

test('nothing counted twice', () => {
  // A budget for a category a bill covers, and a loan paid by a recurring template.
  const r = monthlyCommitments({
    ...sheet,
    budgets: [...sheet.budgets, { categoryId: 'cat-utilities', amountMinor: 20_000 }],
    templates: [...sheet.templates, { id: 't4', name: 'Car loan (auto)', active: true, schedule: monthly, transactionTemplate: { type: 'loan_payment', accountId: 'bank', toAccountId: 'Car loan', amountMinor: 175_000 } }]
  });
  assert.equal(r.total, 1_097_100);
});

test('paid-off, paused and archived items drop out', () => {
  const r = monthlyCommitments({
    ...sheet,
    loans: sheet.loans.map((l, i) => (i === 0 ? { ...l, outstanding: 0 } : l)),
    templates: sheet.templates.map((t, i) => (i === 0 ? { ...t, active: false } : t)),
    goals: [{ ...sheet.goals[0], archived: true }]
  });
  assert.equal(r.total, 1_097_100 - 175_000 - 13_300 - 30_000);
});

test('future plans and one-offs are not current commitments', () => {
  const r = monthlyCommitments({
    ...sheet, today: '2026-11-29',
    templates: [...sheet.templates,
      bill('f', 'Baby monthly costs', 'cat-pregnancy-baby-care', 150_000, { freq: 'monthly', interval: 1, startDate: '2027-05-01' }),
      bill('o', 'Delivery', 'cat-delivery-hospital', 800_000, { freq: 'monthly', interval: 1, startDate: '2027-05-10', count: 1 })]
  });
  assert.equal(r.total, 1_097_100);
});

test('non-monthly bills become monthly equivalents; savings transfers count', () => {
  assert.equal(perMonth(120_000, { freq: 'yearly', interval: 1 }), 10_000);
  assert.equal(perMonth(30_000, { freq: 'every_n_months', interval: 3 }), 10_000);
  assert.equal(perMonth(10_000, { freq: 'weekly', interval: 1 }), 43_333);
  const r = monthlyCommitments({
    ...sheet, loans: [], budgets: [], goals: [],
    templates: [bill('y', 'Road tax', 'cat-transport', 120_000, { freq: 'yearly', interval: 1, startDate: '2026-03-01' }),
      { id: 's', name: 'To ASB', active: true, schedule: monthly, transactionTemplate: { type: 'transfer', accountId: 'bank', toAccountId: 'save', amountMinor: 50_000 } }]
  });
  assert.equal(r.groups.find((g) => g.kind === 'bill').items[0].note, 'monthly equivalent');
  assert.equal(r.groups.find((g) => g.kind === 'saving').total, 50_000);
  assert.equal(r.total, 60_000);
});
