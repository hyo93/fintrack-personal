import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshVault } from '../helpers.js';
import m003 from '../../src/database/migrations/003-personal-categories.js';
import { saveCategory } from '../../src/modules/finance.js';

test('new vault gets spending types, owner categories and reserve settings', async () => {
  const { repo, meta } = await freshVault();
  assert.equal(await meta.get('dataVersion'), 3);
  const cat = (id) => repo.get('categories', id);
  assert.equal(cat('cat-groceries').spendingType, 'essential');
  assert.equal(cat('cat-household-support').spendingType, 'family'); // D5: bb家用
  assert.equal(cat('cat-household-support').essential, true);
  assert.equal(cat('cat-food-dining').essential, false);
  assert.equal(cat('cat-loan-interest').hidden, true);
  assert.deepEqual(repo.get('settings', 'settings').reserve, { minMonths: 3, targetMonths: 6 });
  assert.ok(repo.all('categories').every((c) => c.kind !== 'expense' || c.spendingType));
});

test('existing user categories keep their meaning; migration is idempotent', () => {
  const now = () => new Date('2026-11-29T00:00:00Z');
  const data = { settings: [{ id: 'settings' }], categories: [{ id: 'x', kind: 'expense', name: 'Kids tuition', essential: true, fixed: true }] };
  const once = m003.up(structuredClone(data), { now });
  assert.equal(once.categories.find((c) => c.id === 'x').spendingType, 'fixed');
  const twice = m003.up(structuredClone(once), { now });
  assert.equal(twice.categories.length, once.categories.length);
});

test('defaults the user edited keep their flags', () => {
  const now = () => new Date('2026-11-29T00:00:00Z');
  const data = { settings: [{ id: 'settings' }], categories: [{ id: 'cat-food-dining', kind: 'expense', name: 'Food & Dining', essential: true, fixed: false, version: 2 }] };
  const out = m003.up(data, { now });
  assert.equal(out.categories[0].spendingType, 'essential');
  assert.equal(out.categories[0].essential, true);
});

test('saving a category with a spending type sets the runway flags', async () => {
  const { repo } = await freshVault();
  const c = await saveCategory(repo, { name: 'Daycare', kind: 'expense', spendingType: 'family' });
  assert.equal(c.essential, true);
  assert.equal(c.fixed, false);
});
