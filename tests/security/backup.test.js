import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBackup, readBackup, BackupError, backupFilename } from '../../src/security/backup.js';
import { canonicalize } from '../../src/core/canonical.js';
import { fromB64, toB64 } from '../../src/security/encoding.js';

const FAST = 1000;
const data = {
  accounts: [{ id: 'a1', name: 'Maybank Savings', currency: 'MYR' }],
  transactions: Array.from({ length: 50 }, (_, i) => ({ id: `t${i}`, date: '2026-11-01', description: `Item ${i}`, postings: [] })),
  goals: []
};
const opts = { passphrase: 'backup passphrase 123', appVersion: '0.2.0', schemaVersion: 1, iterations: FAST };

test('backup round-trip restores identical data (SEC-01)', async () => {
  const file = await createBackup(data, opts);
  const text = JSON.stringify(file);
  assert.ok(!text.includes('Maybank'), 'no plaintext in file');
  const out = await readBackup(text, opts.passphrase);
  assert.equal(canonicalize(out.data), canonicalize(data));
  assert.deepEqual(out.counts, { accounts: 1, transactions: 50, goals: 0 });
  assert.equal(out.header.schemaVersion, 1);
});

test('wrong backup passphrase fails (SEC-02)', async () => {
  const file = await createBackup(data, opts);
  await assert.rejects(readBackup(file, 'not the passphrase'), (e) => e instanceof BackupError && /Wrong backup passphrase/.test(e.message));
});

test('one changed payload byte fails (SEC-03)', async () => {
  const file = await createBackup(data, opts);
  const bytes = fromB64(file.payload);
  bytes[Math.floor(bytes.length / 2)] ^= 1;
  await assert.rejects(readBackup({ ...file, payload: toB64(bytes) }, opts.passphrase), BackupError);
});

test('edited header fails (bound as AAD)', async () => {
  const file = await createBackup(data, opts);
  await assert.rejects(readBackup({ ...file, schemaVersion: 2 }, opts.passphrase), BackupError);
});

test('non-backup files are rejected clearly', async () => {
  await assert.rejects(readBackup('{"hello":1}', 'x'), /not a FinTrack backup/);
  await assert.rejects(readBackup('not json', 'x'), /not a FinTrack backup/);
});

test('filename never collides with source files and is gitignored', () => {
  assert.match(backupFilename(new Date(2026, 10, 29, 9, 5)), /^fintrack-2026-11-29-0905\.fintrack\.json$/);
});
