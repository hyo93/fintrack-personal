// Data v1: settings, currencies and default categories for a new vault.
// Only fills what's missing, so it's safe on restored data too.
import { DEFAULT_SETTINGS, CURRENCIES, defaultCategories } from '../seed.js';

export default {
  version: 1,
  description: 'Seed settings, currencies and default categories',
  up(data, { now }) {
    const ts = now().toISOString();
    const stamp = (r) => ({ ...r, createdAt: ts, updatedAt: ts, version: 1, deleted: false });
    const addMissing = (store, records) => {
      const have = new Set(data[store].map((r) => r.id));
      data[store].push(...records.filter((r) => !have.has(r.id)).map(stamp));
    };
    addMissing('settings', [DEFAULT_SETTINGS]);
    addMissing('currencies', CURRENCIES);
    addMissing('categories', defaultCategories());
    return data;
  }
};
