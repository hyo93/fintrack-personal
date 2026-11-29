import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshVault } from '../helpers.js';
import { openDb, metaAccessor, reqP } from '../../src/database/db.js';
import { Repo } from '../../src/database/repo.js';
import { DATA_STORES } from '../../src/database/schema.js';
import { unlock } from '../../src/security/vault.js';
import { runMigrations, DATA_VERSION, MigrationError } from '../../src/database/migrations/index.js';
import { listSnapshots, restoreSnapshot } from '../../src/database/snapshots.js';
import { createBackup, readBackup } from '../../src/security/backup.js';
import { canonicalize } from '../../src/core/canonical.js';

async function reopen(v) {
  v.db.close();
  const db = await openDb({ idb: v.idb });
  const meta = metaAccessor(db);
  const key = await unlock(meta, { type: 'passphrase', value: v.passphrase });
  const repo = new Repo(db, key);
  await repo.load();
  return { ...v, db, meta, key, repo };
}

test('new vault is seeded by migration 001', async () => {
  const { repo, meta } = await freshVault();
  assert.equal(await meta.get('dataVersion'), DATA_VERSION);
  assert.equal(repo.get('settings', 'settings').baseCurrency, 'MYR');
  assert.ok(repo.get('currencies', 'MYR'));
  assert.ok(repo.all('categories').some((c) => c.name === 'Offshore Contract Income'));
  assert.ok(repo.all('categories').some((c) => c.name === 'Opening Balance Equity' && c.system));
});

test('records persist across closing and reopening the database (AC-2.1)', async () => {
  const v = await freshVault();
  const acc = await v.repo.put('accounts', { name: 'Maybank Savings', type: 'bank', currency: 'MYR' });
  const v2 = await reopen(v);
  assert.equal(v2.repo.get('accounts', acc.id).name, 'Maybank Savings');
  assert.equal(v2.repo.get('accounts', acc.id).version, 1);
});

test('raw IndexedDB rows contain no plaintext financial data (SEC-04 / AC-2.6)', async () => {
  const v = await freshVault();
  await v.repo.put('accounts', { name: 'SECRET-BANK-NAME', type: 'bank', currency: 'MYR', notes: 'SECRET-NOTE' });
  await v.repo.put('transactions', { date: '2026-11-15', description: 'SECRET-PAYEE', postings: [{ amountMinor: 987654 }] });
  const tx = v.db.transaction(DATA_STORES);
  const all = await Promise.all(DATA_STORES.map((s) => reqP(tx.objectStore(s).getAll())));
  const dump = JSON.stringify(all, (k, val) => (val instanceof Uint8Array ? '<bytes>' : val));
  // Record ids are plaintext keys by design (seeded ones like "MYR" are public); contents are not.
  for (const secret of ['SECRET-BANK-NAME', 'SECRET-NOTE', 'SECRET-PAYEE', '987654', 'Offshore Contract', 'Malaysian Ringgit']) {
    assert.ok(!dump.includes(secret), `found plaintext: ${secret}`);
  }
  // Only the documented index field is plaintext.
  assert.ok(dump.includes('2026-11-15'));
});

test('soft delete keeps the record, writes audit entries, and can be undone', async () => {
  const { repo } = await freshVault();
  const a = await repo.put('accounts', { name: 'Cash', type: 'cash', currency: 'MYR' });
  await repo.put('accounts', { ...a, name: 'Wallet cash' });
  await repo.remove('accounts', a.id);
  assert.equal(repo.all('accounts').length, 0);
  assert.equal(repo.all('accounts', { includeDeleted: true }).length, 1);
  await repo.undelete('accounts', a.id);
  assert.equal(repo.get('accounts', a.id).version, 4);
  const actions = repo.all('auditLog').filter((e) => e.recordId === a.id).map((e) => e.action);
  assert.deepEqual(actions, ['create', 'update', 'delete', 'restore']);
});

test('backup → wipe → restore reproduces identical data (AC-2.3)', async () => {
  const v = await freshVault();
  await v.repo.putMany('transactions', Array.from({ length: 200 }, (_, i) => ({ date: '2026-11-01', description: `t${i}` })));
  const before = v.repo.exportData();
  const file = JSON.stringify(await createBackup(before, { passphrase: 'pw for backups', appVersion: '0.2.0', schemaVersion: DATA_VERSION, iterations: 1000 }));

  // Brand-new device with a different app passphrase.
  const w = await freshVault({ passphrase: 'other device passphrase' });
  const { data } = await readBackup(file, 'pw for backups');
  await w.repo.replaceAll(data, { meta: { dataVersion: DATA_VERSION } });
  const w2 = await reopen(w);
  assert.equal(canonicalize(w2.repo.exportData()), canonicalize(before));
});

test('failed migration writes nothing (AC-2.7)', async () => {
  const v = await freshVault();
  await v.repo.put('accounts', { name: 'Keep me', type: 'bank', currency: 'MYR' });
  const before = canonicalize(v.repo.exportData());
  const lossy = { version: 99, up: (d) => ({ ...d, accounts: [] }) };
  await assert.rejects(runMigrations({ ...v, migrations: [lossy] }), MigrationError);
  const v2 = await reopen(v);
  assert.equal(canonicalize(v2.repo.exportData()), before);
  assert.equal(await v2.meta.get('dataVersion'), 2);
});

test('migration that throws midway writes nothing', async () => {
  const v = await freshVault();
  await v.repo.put('accounts', { name: 'Keep me', type: 'bank', currency: 'MYR' });
  const before = canonicalize(v.repo.exportData());
  const boom = { version: 99, up: () => { throw new Error('bug'); } };
  await assert.rejects(runMigrations({ ...v, migrations: [boom] }), /bug/);
  const v2 = await reopen(v);
  assert.equal(canonicalize(v2.repo.exportData()), before);
});

test('successful v1 → v2 migration keeps every record and snapshots first (AC-2.7)', async () => {
  const v = await freshVault();
  const a = await v.repo.put('accounts', { name: 'Maybank', type: 'bank', currency: 'MYR' });
  const v2migration = {
    version: 99,
    up: (d) => ({ ...d, accounts: d.accounts.map((x) => ({ ...x, liquid: x.type === 'bank' })) })
  };
  const res = await runMigrations({ ...v, migrations: [v2migration] });
  assert.deepEqual(res.ran, [99]);
  const v2 = await reopen(v);
  assert.equal(v2.repo.get('accounts', a.id).liquid, true);
  assert.equal(await v2.meta.get('dataVersion'), 99);

  const snaps = await listSnapshots(v2.db);
  assert.equal(snaps.length, 1);
  // Rolling back to the snapshot restores the pre-migration state.
  await restoreSnapshot(v2.db, snaps[0].id);
  const v3 = await reopen(v2);
  assert.equal(v3.repo.get('accounts', a.id).liquid, undefined);
  assert.equal(await v3.meta.get('dataVersion'), 2);
});

test('records archived by a migration are not counted as lost', async () => {
  const v = await freshVault();
  const a = await v.repo.put('accounts', { name: 'Old', type: 'bank', currency: 'MYR' });
  const m = {
    version: 99,
    up: (d) => ({
      ...d,
      accounts: [],
      migrationArchive: [...d.migrationArchive, { id: 'arc1', fromStore: 'accounts', originalId: a.id, record: d.accounts[0] }]
    })
  };
  await runMigrations({ ...v, migrations: [m] });
  assert.equal(v.repo.all('migrationArchive')[0].originalId, a.id);
});

test('changes-since-backup counter persists', async () => {
  const v = await freshVault();
  const start = v.repo.changesSinceBackup;
  await v.repo.put('accounts', { name: 'A', type: 'cash', currency: 'MYR' });
  await v.repo.put('accounts', { name: 'B', type: 'cash', currency: 'MYR' });
  const v2 = await reopen(v);
  assert.equal(v2.repo.changesSinceBackup, start + 2);
});
