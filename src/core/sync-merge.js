// Two-device sync: merge two full datasets record by record. Pure.
// Every record carries an id and updatedAt, and deletes are soft (deleted: true), so for each id
// the newer copy wins and a delete on one device reaches the other. Ties keep the local copy.

// skip(store, record): records that stay on each device (e.g. its own sync settings).
export function mergeData(local, remote, { skip = () => false } = {}) {
  const merged = {};
  const toLocal = {};
  let remoteChanged = false;
  for (const store of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    const mine = new Map((local[store] || []).filter((r) => !skip(store, r)).map((r) => [r.id, r]));
    const theirs = new Map((remote[store] || []).filter((r) => !skip(store, r)).map((r) => [r.id, r]));
    const out = [];
    const take = [];
    for (const id of new Set([...mine.keys(), ...theirs.keys()])) {
      const a = mine.get(id);
      const b = theirs.get(id);
      if (a && b) {
        if ((b.updatedAt || '') > (a.updatedAt || '')) { out.push(b); take.push(b); }
        else { out.push(a); if ((a.updatedAt || '') > (b.updatedAt || '')) remoteChanged = true; }
      } else if (b) { out.push(b); take.push(b); }
      else { out.push(a); remoteChanged = true; }
    }
    merged[store] = out.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
    if (take.length) toLocal[store] = take;
  }
  return { merged, toLocal, remoteChanged };
}
