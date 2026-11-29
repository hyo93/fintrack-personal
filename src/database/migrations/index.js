// Data migrations (SYSTEM_ARCHITECTURE §6). Each migration is pure:
// up(data, ctx) receives the whole decrypted dataset and returns the new one.
import { DATA_STORES } from '../schema.js';
import { takeSnapshot } from '../snapshots.js';
import m001 from './001-initial-seed.js';
import m002 from './002-holdings-accounts.js';
import m003 from './003-personal-categories.js';

export const MIGRATIONS = [m001, m002, m003];
export const DATA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

export class MigrationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MigrationError';
  }
}

// Every record that existed before must still exist afterwards, either in its
// store or in migrationArchive with fromStore set.
export function verifyNoLoss(before, after) {
  const archived = new Set((after.migrationArchive || []).map((r) => `${r.fromStore}|${r.originalId}`));
  for (const s of DATA_STORES) {
    const ids = new Set((after[s] || []).map((r) => r.id));
    for (const r of before[s] || []) {
      if (!ids.has(r.id) && !archived.has(`${s}|${r.id}`)) {
        throw new MigrationError(`Migration would lose ${s} record ${r.id}`);
      }
    }
  }
}

export async function runMigrations({ db, repo, meta, migrations = MIGRATIONS, now = () => new Date() }) {
  const current = (await meta.get('dataVersion')) || 0;
  const pending = migrations.filter((m) => m.version > current).sort((a, b) => a.version - b.version);
  if (!pending.length) return { from: current, to: current, ran: [] };

  const hasData = DATA_STORES.some((s) => repo.all(s, { includeDeleted: true }).length);
  if (hasData) await takeSnapshot(db, `Before upgrade from data v${current}`, { now });

  const before = repo.exportData();
  let data = structuredClone(before);
  const ctx = { now, uuid: repo.uuid };
  for (const m of pending) {
    data = await m.up(data, ctx);
    for (const s of DATA_STORES) data[s] = data[s] || [];
  }
  verifyNoLoss(before, data);

  const to = pending[pending.length - 1].version;
  await repo.replaceAll(data, { meta: { dataVersion: to } });
  return { from: current, to, ran: pending.map((m) => m.version) };
}
