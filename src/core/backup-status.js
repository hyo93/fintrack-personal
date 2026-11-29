// When to nag about backups (SYSTEM_ARCHITECTURE §5.4): no backup yet with data
// changed, or last backup older than `reminderDays`, or more than 50 changes since.
export const CHANGES_THRESHOLD = 50;

export function backupStatus({ lastBackupAt, changesSinceBackup = 0, reminderDays = 14, now = new Date() }) {
  if (!lastBackupAt) {
    return changesSinceBackup > 0
      ? { due: true, reason: 'You have never made a backup.' }
      : { due: false };
  }
  const days = Math.floor((now - new Date(lastBackupAt)) / 86_400_000);
  if (changesSinceBackup > 0 && days >= reminderDays) {
    return { due: true, reason: `Last backup was ${days} days ago.` };
  }
  if (changesSinceBackup > CHANGES_THRESHOLD) {
    return { due: true, reason: `${changesSinceBackup} changes since your last backup.` };
  }
  return { due: false, days };
}
