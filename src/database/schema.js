// Physical IndexedDB layout. See DATABASE_SCHEMA §2.
// Structural changes here are additive only (SYSTEM_ARCHITECTURE §6).

export const DB_NAME = 'fintrack';
export const DB_VERSION = 2;

// plain: fields copied unencrypted onto the row so they can be indexed.
export const STORES = {
  meta: { keyPath: 'key', system: true },
  backups: { indexes: ['createdAt'], system: true },
  settings: {},
  currencies: {},
  fxRates: { plain: ['date'] },
  accounts: {},
  categories: {},
  transactions: { plain: ['date'] },
  recurringTemplates: {},
  budgets: { plain: ['month'] },
  instruments: {},
  trades: { plain: ['date'] },
  prices: { plain: ['date'] },
  valuations: { plain: ['date'] },
  loanTerms: {},
  contracts: {},
  goals: {},
  goalAllocations: {},
  incomePlans: {},
  snapshots: { plain: ['month'] },
  auditLog: { plain: ['ts'] },
  migrationArchive: {}
};

// Encrypted stores holding user data: everything except meta and backups.
export const DATA_STORES = Object.keys(STORES).filter((s) => !STORES[s].system);

export const indexesOf = (store) => STORES[store].indexes || STORES[store].plain || [];
