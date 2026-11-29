// Regression tests for the Phase 03 code-review findings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshVault } from '../helpers.js';
import {
  saveAccount, saveTransaction, setBudget, replaceBudgets, saveCategory, reconcile, LedgerError
} from '../../src/modules/finance.js';
import { dueItems } from '../../src/core/recurring.js';
import { isValidDate } from '../../src/core/ledger.js';

test('failed opening balance leaves no half-created account', async () => {
  const { repo } = await freshVault();
  await assert.rejects(saveAccount(repo, { name: 'USD bank', type: 'bank', currency: 'USD', openingMinor: 100_000 }), /exchange rate/);
  assert.equal(repo.all('accounts').length, 0);
});

test('invalid or empty dates are rejected', async () => {
  const { repo } = await freshVault();
  const bank = await saveAccount(repo, { name: 'Bank', type: 'bank', currency: 'MYR', openingMinor: 1000 });
  for (const date of ['', '2026-02-30', '29/11/2026']) {
    await assert.rejects(saveTransaction(repo, { type: 'expense', date, accountId: bank.id, lines: [{ categoryId: 'cat-other', amountMinor: 1 }], clientRequestId: date || 'empty' }), LedgerError);
  }
  await assert.rejects(reconcile(repo, bank.id, 500, ''), LedgerError);
  assert.equal(isValidDate('2028-02-29'), true);
});

test('categories stay two levels deep', async () => {
  const { repo } = await freshVault();
  const food = await saveCategory(repo, { name: 'Food', kind: 'expense' });
  await saveCategory(repo, { name: 'Snacks', kind: 'expense', parentId: food.id });
  const snacks = repo.all('categories').find((c) => c.name === 'Snacks');
  // A parent with children can't become a child, and a child can't be a parent.
  await assert.rejects(saveCategory(repo, { ...food, parentId: 'cat-groceries' }), /sub-categories/);
  await assert.rejects(saveCategory(repo, { name: 'Chips', kind: 'expense', parentId: snacks.id }), /top-level/);
});

test('copy/average replaces the month instead of merging', async () => {
  const { repo } = await freshVault();
  await setBudget(repo, '2026-12', 'cat-travel', 200_000);
  await replaceBudgets(repo, '2026-12', new Map([['cat-groceries', 80_000], ['cat-housing', 0]]));
  const live = repo.all('budgets').filter((b) => b.month === '2026-12');
  assert.deepEqual(live.map((b) => b.categoryId), ['cat-groceries']);
});

test('negative budgets are refused', async () => {
  const { repo } = await freshVault();
  await assert.rejects(setBudget(repo, '2026-12', 'cat-travel', -5_000), LedgerError);
});

test('account class can’t flip once it has transactions', async () => {
  const { repo } = await freshVault();
  const bank = await saveAccount(repo, { name: 'Bank', type: 'bank', currency: 'MYR', openingMinor: 300_000 });
  await assert.rejects(saveAccount(repo, { ...bank, type: 'credit_card' }), /flip sign/);
  // Same class is fine.
  await saveAccount(repo, { ...bank, type: 'ewallet' });
  assert.equal(repo.get('accounts', bank.id).type, 'ewallet');
});

test('upcoming list skips confirmed and skipped dates', () => {
  const t = { id: 'bill', active: true, schedule: { freq: 'weekly', interval: 1, startDate: '2026-11-30' }, skippedDates: ['2026-12-07'] };
  const done = { id: 'x', status: 'posted', date: '2026-11-30', recurringTemplateId: 'bill', recurringDueDate: '2026-11-30', postings: [] };
  const ahead = dueItems([t], [done], '2026-11-29', { aheadDays: 30, lookbackDays: 0 }).filter((i) => i.dueDate > '2026-11-29');
  assert.deepEqual(ahead.map((i) => i.dueDate), ['2026-12-14', '2026-12-21', '2026-12-28']);
});
