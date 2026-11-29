// Encrypted repository. All reads come from an in-memory decrypted cache loaded
// after unlock; every write encrypts, updates the cache, logs to auditLog and
// emits a change event (SYSTEM_ARCHITECTURE §4, §6).
import { encryptJson, decryptJson } from '../security/crypto.js';
import { STORES, DATA_STORES } from './schema.js';
import { reqP, txDone } from './db.js';

const aadFor = (store, id) => `${store}|${id}`;

export class Repo {
  constructor(db, key, { now = () => new Date(), uuid = () => globalThis.crypto.randomUUID() } = {}) {
    this.db = db;
    this.key = key;
    this.now = now;
    this.uuid = uuid;
    this.cache = new Map(DATA_STORES.map((s) => [s, new Map()]));
    this.listeners = new Set();
    this.changesSinceBackup = 0;
  }

  async load() {
    const tx = this.db.transaction([...DATA_STORES, 'meta']);
    const [meta, ...rowsByStore] = await Promise.all([
      reqP(tx.objectStore('meta').get('changesSinceBackup')),
      ...DATA_STORES.map((s) => reqP(tx.objectStore(s).getAll()))
    ]);
    this.changesSinceBackup = meta ? meta.value : 0;
    await Promise.all(DATA_STORES.map(async (store, i) => {
      const map = this.cache.get(store);
      map.clear();
      const records = await Promise.all(rowsByStore[i].map((row) => decryptJson(this.key, row, aadFor(store, row.id))));
      for (const r of records) map.set(r.id, r);
    }));
  }

  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(store) {
    for (const fn of this.listeners) fn(store);
  }

  // Non-deleted records. Pass { includeDeleted: true } for everything.
  all(store, { includeDeleted = false } = {}) {
    const list = [...this.cache.get(store).values()];
    return includeDeleted ? list : list.filter((r) => !r.deleted);
  }

  get(store, id) {
    return this.cache.get(store).get(id);
  }

  counts() {
    const out = {};
    for (const s of DATA_STORES) out[s] = this.all(s).length;
    return out;
  }

  async toRow(store, record) {
    const { iv, data } = await encryptJson(this.key, record, aadFor(store, record.id));
    const row = { id: record.id, updatedAt: record.updatedAt, deleted: Boolean(record.deleted), iv, data };
    for (const f of STORES[store].plain || []) if (record[f] !== undefined) row[f] = record[f];
    return row;
  }

  stamp(record, prev) {
    const ts = this.now().toISOString();
    return {
      ...record,
      id: record.id || this.uuid(),
      createdAt: prev ? prev.createdAt : record.createdAt || ts,
      updatedAt: ts,
      version: prev ? (prev.version || 0) + 1 : 1,
      deleted: Boolean(record.deleted)
    };
  }

  // Create or update. Returns the stored record.
  async put(store, record, { action, reason } = {}) {
    const prev = record.id ? this.get(store, record.id) : undefined;
    const next = this.stamp(record, prev);
    const audit = this.stamp({
      ts: next.updatedAt, store, recordId: next.id,
      action: action || (prev ? 'update' : 'create'), before: prev, after: next, reason
    });
    await this.write([[store, next], ['auditLog', audit]], 1);
    return next;
  }

  // Soft delete (D8).
  async remove(store, id, { reason } = {}) {
    const prev = this.get(store, id);
    if (!prev || prev.deleted) return;
    return this.put(store, { ...prev, deleted: true }, { action: 'delete', reason });
  }

  async undelete(store, id) {
    const prev = this.get(store, id);
    if (!prev || !prev.deleted) return;
    return this.put(store, { ...prev, deleted: false }, { action: 'restore' });
  }

  // Bulk insert in one transaction with a single audit entry.
  async putMany(store, records, { reason } = {}) {
    const stamped = records.map((r) => this.stamp(r, r.id ? this.get(store, r.id) : undefined));
    const audit = this.stamp({ ts: this.now().toISOString(), store, action: 'bulk', count: stamped.length, reason });
    await this.write([...stamped.map((r) => [store, r]), ['auditLog', audit]], stamped.length);
    return stamped;
  }

  // Encrypt first: IndexedDB transactions can't wait on Web Crypto.
  async write(pairs, changeCount) {
    const rows = await Promise.all(pairs.map(([s, r]) => this.toRow(s, r)));
    const stores = [...new Set(pairs.map(([s]) => s)), 'meta'];
    const tx = this.db.transaction(stores, 'readwrite');
    pairs.forEach(([s], i) => tx.objectStore(s).put(rows[i]));
    const changes = this.changesSinceBackup + changeCount;
    tx.objectStore('meta').put({ key: 'changesSinceBackup', value: changes });
    await txDone(tx);
    this.changesSinceBackup = changes;
    for (const [s, r] of pairs) this.cache.get(s).set(r.id, r);
    for (const s of new Set(pairs.map(([s]) => s))) this.emit(s);
  }

  // Full plaintext dataset, including soft-deleted records and the audit log.
  // Sorted by id so the same data always exports identically.
  exportData() {
    const out = {};
    for (const s of DATA_STORES) {
      out[s] = structuredClone(this.all(s, { includeDeleted: true })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    }
    return out;
  }

  // Atomically replace every data store (restore, migrations). Either all of
  // `data` is written or nothing changes.
  async replaceAll(data, { meta = {} } = {}) {
    const rowsByStore = {};
    for (const s of DATA_STORES) {
      rowsByStore[s] = await Promise.all((data[s] || []).map((r) => this.toRow(s, r)));
    }
    const tx = this.db.transaction([...DATA_STORES, 'meta'], 'readwrite');
    for (const s of DATA_STORES) {
      const os = tx.objectStore(s);
      os.clear();
      for (const row of rowsByStore[s]) os.put(row);
    }
    for (const [key, value] of Object.entries(meta)) tx.objectStore('meta').put({ key, value });
    await txDone(tx);
    for (const s of DATA_STORES) {
      const map = this.cache.get(s);
      map.clear();
      for (const r of data[s] || []) map.set(r.id, r);
    }
    if ('changesSinceBackup' in meta) this.changesSinceBackup = meta.changesSinceBackup;
    for (const s of DATA_STORES) this.emit(s);
  }
}
