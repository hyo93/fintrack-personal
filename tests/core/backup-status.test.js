import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backupStatus } from '../../src/core/backup-status.js';

const now = new Date('2026-11-29T10:00:00+08:00');

test('no data and no backup: no reminder', () => {
  assert.equal(backupStatus({ changesSinceBackup: 0, now }).due, false);
});

test('changes but never backed up: reminder', () => {
  assert.equal(backupStatus({ changesSinceBackup: 1, now }).due, true);
});

test('older than reminder days with changes: reminder', () => {
  assert.equal(backupStatus({ lastBackupAt: '2026-11-10T10:00:00+08:00', changesSinceBackup: 3, reminderDays: 14, now }).due, true);
});

test('old backup but nothing changed: no reminder', () => {
  assert.equal(backupStatus({ lastBackupAt: '2026-10-01T10:00:00+08:00', changesSinceBackup: 0, now }).due, false);
});

test('recent backup but over 50 changes: reminder', () => {
  assert.equal(backupStatus({ lastBackupAt: '2026-11-28T10:00:00+08:00', changesSinceBackup: 51, now }).due, true);
});
