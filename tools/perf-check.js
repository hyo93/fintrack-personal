// Rough performance check (AC-7.6 / NFR-06): 10,000 transactions through the real encrypted repo.
// Usage: node tools/perf-check.js   (Node is faster than a phone; treat results as a lower bound.)
import { IDBFactory } from 'fake-indexeddb';
import 'fake-indexeddb/auto';
import { openDb, metaAccessor } from '../src/database/db.js';
import { createVault, unlock } from '../src/security/vault.js';
import { generateRecoveryKey } from '../src/security/crypto.js';
import { Repo } from '../src/database/repo.js';
import { runMigrations } from '../src/database/migrations/index.js';
import { saveAccount, prepareTransaction, netWorthAt, forecastInputs, runwayFor, goalsState, lookups } from '../src/modules/finance.js';
import { monthlySummary } from '../src/core/summary.js';
import { addDays } from '../src/core/dates.js';

const N = 10_000;
const time = async (label, fn) => { const t = performance.now(); const r = await fn(); console.log(`${label.padEnd(34)} ${(performance.now() - t).toFixed(0).padStart(6)} ms`); return r; };

const idb = new IDBFactory();
const db = await openDb({ idb });
const meta = metaAccessor(db);
const key = await createVault(meta, 'perf test passphrase', generateRecoveryKey(), { iterations: 1000 });
let repo = new Repo(db, key);
await repo.load();
await runMigrations({ db, repo, meta });
const bank = await saveAccount(repo, { name: 'Bank', type: 'bank', currency: 'MYR', openingMinor: 10_000_000, openingDate: '2023-01-01' });
const card = await saveAccount(repo, { name: 'Card', type: 'credit_card', currency: 'MYR' });
const cats = ['cat-groceries', 'cat-food-dining', 'cat-transport', 'cat-utilities', 'cat-baby-children'];
const records = [];
for (let i = 0; i < N; i++) {
  const date = addDays('2023-01-01', Math.floor((i / N) * 1430));
  const r = prepareTransaction(repo, { type: 'expense', date, accountId: i % 3 ? bank.id : card.id, lines: [{ categoryId: cats[i % 5], amountMinor: 1000 + (i % 9000) }], description: `Shop ${i % 300}`, clientRequestId: `perf-${i}` });
  records.push({ ...r, id: `perf-${i}` });
}
await time(`write ${N} encrypted records`, () => repo.putMany('transactions', records));

db.close();
const db2 = await openDb({ idb });
const meta2 = metaAccessor(db2);
const key2 = await unlock(meta2, { type: 'passphrase', value: 'perf test passphrase' });
repo = new Repo(db2, key2);
await time('unlock: load + decrypt all', () => repo.load());
await time('net worth (balance sheet)', () => netWorthAt(repo));
await time('monthly summary', () => monthlySummary(repo.all('transactions'), lookups(repo).categories, '2026-11'));
await time('forecast inputs', () => forecastInputs(repo));
await time('runway (60-month projection)', () => runwayFor(repo));
await time('goals state', () => goalsState(repo));
