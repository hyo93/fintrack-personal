// IndexedDB connection and promise helpers.
import { DB_NAME, DB_VERSION, STORES, indexesOf } from './schema.js';

export const reqP = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

export const txDone = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
});

export function openDb({ idb = globalThis.indexedDB, name = DB_NAME, version = DB_VERSION } = {}) {
  return new Promise((resolve, reject) => {
    const req = idb.open(name, version);
    req.onupgradeneeded = () => {
      const db = req.result;
      const tx = req.transaction;
      // Additive only: create what is missing, never delete.
      for (const [store, def] of Object.entries(STORES)) {
        const os = db.objectStoreNames.contains(store)
          ? tx.objectStore(store)
          : db.createObjectStore(store, { keyPath: def.keyPath || 'id' });
        for (const field of indexesOf(store)) {
          if (!os.indexNames.contains(field)) os.createIndex(field, field);
        }
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // Another tab upgraded the schema: let it proceed, this tab must reload.
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Close other FinTrack tabs and reload.'));
  });
}

export function deleteDb({ idb = globalThis.indexedDB, name = DB_NAME } = {}) {
  return reqP(idb.deleteDatabase(name));
}

// Accessor over the plaintext meta store, shaped for security/vault.js.
export function metaAccessor(db) {
  return {
    async get(key) {
      const row = await reqP(db.transaction('meta').objectStore('meta').get(key));
      return row ? row.value : undefined;
    },
    async set(entries) {
      const tx = db.transaction('meta', 'readwrite');
      const os = tx.objectStore('meta');
      for (const [key, value] of Object.entries(entries)) os.put({ key, value });
      await txDone(tx);
    }
  };
}
