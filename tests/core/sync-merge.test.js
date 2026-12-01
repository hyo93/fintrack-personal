import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeData } from '../../src/core/sync-merge.js';

const r = (id, updatedAt, extra = {}) => ({ id, updatedAt, ...extra });

test('merge: newer copy wins per record, both sides keep their new records, deletes carry over', () => {
  const local = { transactions: [r('a', '2026-12-01T10:00Z', { amt: 1 }), r('b', '2026-12-01T09:00Z'), r('mine', '2026-12-01T11:00Z')] };
  const remote = { transactions: [r('a', '2026-12-01T09:00Z', { amt: 9 }), r('b', '2026-12-01T12:00Z', { deleted: true }), r('theirs', '2026-12-01T08:00Z')] };
  const m = mergeData(local, remote);
  const by = Object.fromEntries(m.merged.transactions.map((x) => [x.id, x]));
  assert.equal(by.a.amt, 1);
  assert.equal(by.b.deleted, true);
  assert.ok(by.mine && by.theirs);
  assert.deepEqual(m.toLocal.transactions.map((x) => x.id).sort(), ['b', 'theirs']);
  assert.equal(m.remoteChanged, true);
});

test('merge: identical data changes nothing; skipped records stay out', () => {
  const same = { goals: [r('g', '2026-12-01T10:00Z')], settings: [r('sync-device', '2026-12-01T10:00Z', { token: 'x' })] };
  const m = mergeData(same, { goals: [r('g', '2026-12-01T10:00Z')] }, { skip: (s, x) => x.id === 'sync-device' });
  assert.deepEqual(m.toLocal, {});
  assert.equal(m.remoteChanged, false);
  assert.deepEqual(m.merged.settings, []);
});
