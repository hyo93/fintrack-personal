// Shared test setup: a fresh fake IndexedDB per test and a fast KDF.
import { IDBFactory } from 'fake-indexeddb';
import 'fake-indexeddb/auto';
import { openDb, metaAccessor } from '../src/database/db.js';
import { createVault } from '../src/security/vault.js';
import { generateRecoveryKey } from '../src/security/crypto.js';
import { Repo } from '../src/database/repo.js';
import { runMigrations } from '../src/database/migrations/index.js';

export const FAST = 1000; // PBKDF2 iterations for tests only

export async function freshVault({ passphrase = 'correct horse battery staple' } = {}) {
  const idb = new IDBFactory();
  const db = await openDb({ idb });
  const meta = metaAccessor(db);
  const recovery = generateRecoveryKey();
  const key = await createVault(meta, passphrase, recovery, { iterations: FAST });
  const repo = new Repo(db, key);
  await repo.load();
  await runMigrations({ db, repo, meta });
  return { idb, db, meta, key, repo, recovery, passphrase };
}
