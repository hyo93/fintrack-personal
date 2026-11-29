// Deterministic JSON: object keys sorted at every level, so the same data
// always serialises to the same string (used for checksums and AAD).
export function canonicalize(value) {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value).sort()) {
      if (value[k] !== undefined) out[k] = sortKeys(value[k]);
    }
    return out;
  }
  return value;
}

// Number of records per store, counting soft-deleted ones (they are still data).
export function countRecords(data) {
  const counts = {};
  for (const [store, records] of Object.entries(data)) counts[store] = records.length;
  return counts;
}
