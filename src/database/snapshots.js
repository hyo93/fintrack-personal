// Automatic local snapshots: raw encrypted rows copied into the `backups` store
// before a migration or restore. No decryption needed, so they're cheap and safe.
import { DATA_STORES } from './schema.js';
import { reqP, txDone } from './db.js';

const KEEP = 5;

export async function takeSnapshot(db, reason, { now = () => new Date(), uuid = () => globalThis.crypto.randomUUID() } = {}) {
  const tx = db.transaction([...DATA_STORES, 'meta']);
  const [dv, ...lists] = await Promise.all([
    reqP(tx.objectStore('meta').get('dataVersion')),
    ...DATA_STORES.map((s) => reqP(tx.objectStore(s).getAll()))
  ]);
  const rows = Object.fromEntries(DATA_STORES.map((s, i) => [s, lists[i]]));
  const snap = { id: uuid(), createdAt: now().toISOString(), reason, dataVersion: dv ? dv.value : 0, rows };

  const wtx = db.transaction('backups', 'readwrite');
  const os = wtx.objectStore('backups');
  os.put(snap);
  // Prune inside the request callback so the transaction is still active.
  os.getAll().onsuccess = (e) => {
    const existing = e.target.result.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    for (const old of existing.slice(KEEP)) os.delete(old.id);
  };
  await txDone(wtx);
  return snap.id;
}

export async function listSnapshots(db) {
  const all = await reqP(db.transaction('backups').objectStore('backups').getAll());
  return all
    .map(({ id, createdAt, reason, dataVersion, rows }) => ({
      id, createdAt, reason, dataVersion,
      records: Object.values(rows).reduce((n, r) => n + r.length, 0)
    }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

// Writes the snapshot's rows back. They were encrypted with this device's key,
// so the caller must reload the repo afterwards.
export async function restoreSnapshot(db, id) {
  const snap = await reqP(db.transaction('backups').objectStore('backups').get(id));
  if (!snap) throw new Error('Snapshot not found');
  const tx = db.transaction([...DATA_STORES, 'meta'], 'readwrite');
  for (const s of DATA_STORES) {
    const os = tx.objectStore(s);
    os.clear();
    for (const row of snap.rows[s] || []) os.put(row);
  }
  tx.objectStore('meta').put({ key: 'dataVersion', value: snap.dataVersion });
  await txDone(tx);
}
