// Backup export / restore orchestration (SYSTEM_ARCHITECTURE §5.3).
import { createBackup, readBackup, backupFilename, BackupError } from '../../security/backup.js';
import { takeSnapshot } from '../../database/snapshots.js';
import { runMigrations, DATA_VERSION } from '../../database/migrations/index.js';

export async function exportBackup(ctx, passphrase) {
  const now = new Date();
  const file = await createBackup(ctx.repo.exportData(), {
    passphrase, appVersion: ctx.appVersion, schemaVersion: DATA_VERSION, now: () => now
  });
  const name = backupFilename(now);
  download(name, JSON.stringify(file));
  await ctx.meta.set({ lastBackupAt: now.toISOString(), changesSinceBackup: 0 });
  ctx.repo.changesSinceBackup = 0;
  return name;
}

// Decrypts and verifies only. Nothing is written.
export async function previewRestore(text, passphrase) {
  const result = await readBackup(text, passphrase);
  if (result.header.schemaVersion > DATA_VERSION) {
    throw new BackupError('This backup is from a newer version of FinTrack. Update the app first.');
  }
  return result;
}

// Replace-only (AR-9.4). Local data is snapshotted first so this can be undone.
export async function applyRestore(ctx, { header, data }) {
  await takeSnapshot(ctx.db, 'Before restoring a backup');
  await ctx.repo.replaceAll(data, {
    meta: { dataVersion: header.schemaVersion, changesSinceBackup: 0, lastBackupAt: header.createdAt }
  });
  await runMigrations({ db: ctx.db, repo: ctx.repo, meta: ctx.meta });
}

function download(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
