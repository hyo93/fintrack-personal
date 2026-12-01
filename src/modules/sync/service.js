// Sync between devices through the owner's private GitHub repo (owner request, 2026-12-01).
// The file there is an encrypted backup made with the app passphrase, so GitHub only ever sees ciphertext.
// Each sync: download, merge record by record (newer wins, deletes carry over), upload if this device had anything newer.
import { createBackup, readBackup } from '../../security/backup.js';
import { mergeData } from '../../core/sync-merge.js';
import { takeSnapshot } from '../../database/snapshots.js';
import { DATA_VERSION } from '../../database/migrations/index.js';

export const SYNC_ID = 'sync-device';
export const SYNC_PATH = 'sync/fintrack-sync.json';
const API = 'https://api.github.com';

export class SyncError extends Error {
  constructor(message, { auth = false } = {}) {
    super(message);
    this.name = 'SyncError';
    this.auth = auth;
  }
}
class Conflict extends Error {}

// This device's sync settings (token, repo) never leave the device through sync.
const skip = (store, r) => (store === 'settings' && r.id === SYNC_ID) || (store === 'auditLog' && r.recordId === SYNC_ID);
const strip = (data) => Object.fromEntries(Object.entries(data).map(([s, rows]) => [s, rows.filter((r) => !skip(s, r))]));

export const syncConfig = (repo) => {
  const c = repo.get('settings', SYNC_ID);
  return c && !c.deleted && c.token ? c : null;
};

export async function saveSyncConfig(repo, { token, repoName }) {
  const t = (token || '').trim();
  const name = (repoName || '').trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
  if (!t) throw new SyncError('Paste your GitHub token.');
  if (!/^[\w.-]+\/[\w.-]+$/.test(name)) throw new SyncError('Repository looks like owner/name, e.g. hyo93/fintrack-backups.');
  return repo.put('settings', { id: SYNC_ID, token: t, repoName: name });
}

export async function turnOffSync(repo) {
  const c = repo.get('settings', SYNC_ID);
  if (c) await repo.put('settings', { id: SYNC_ID, token: '', repoName: c.repoName, deleted: true });
}

const headers = (cfg, accept = 'application/vnd.github+json') => ({
  Authorization: `Bearer ${cfg.token}`, Accept: accept, 'X-GitHub-Api-Version': '2022-11-28'
});
const url = (cfg) => `${API}/repos/${cfg.repoName}/contents/${SYNC_PATH}`;

async function check(res) {
  if (res.status === 401) throw new SyncError('GitHub didn’t accept the token. It may have expired: make a new one and paste it in Settings → Sync.', { auth: true });
  if (res.status === 403 || res.status === 404) throw new SyncError('The token can’t reach that repository. Check the repository name and that the token has Contents: Read and write on it.', { auth: true });
  if (res.status === 409 || res.status === 422) throw new Conflict();
  if (!res.ok) throw new SyncError(`GitHub error ${res.status}. Try again later.`);
  return res;
}

async function download(cfg, fetchImpl) {
  const res = await fetchImpl(url(cfg), { headers: headers(cfg), cache: 'no-store' });
  if (res.status === 404) {
    // Missing file is fine (first sync), but a missing repo isn't.
    const repoRes = await fetchImpl(`${API}/repos/${cfg.repoName}`, { headers: headers(cfg), cache: 'no-store' });
    await check(repoRes);
    return null;
  }
  const meta = await (await check(res)).json();
  let text = meta.content ? atob(meta.content.replace(/\s/g, '')) : '';
  if (!text && meta.size) text = await (await check(await fetchImpl(url(cfg), { headers: headers(cfg, 'application/vnd.github.raw+json'), cache: 'no-store' }))).text();
  return { sha: meta.sha, text };
}

async function upload(cfg, text, sha, fetchImpl) {
  const body = JSON.stringify({ message: 'FinTrack sync', content: btoa(text), ...(sha ? { sha } : {}) });
  const res = await check(await fetchImpl(url(cfg), { method: 'PUT', headers: { ...headers(cfg), 'Content-Type': 'application/json' }, body }));
  return (await res.json().catch(() => null))?.content?.sha || null;
}

let running = null;
export const syncRunning = () => Boolean(running);

// Returns { pulled, pushed }. Only one sync runs at a time; a second call waits for the first.
export function syncNow(ctx, opts = {}) {
  running ||= doSync(ctx, opts).finally(() => { running = null; });
  return running;
}

async function doSync(ctx, { fetchImpl = globalThis.fetch.bind(globalThis), now = () => new Date(), iterations, ifChanged = false } = {}) {
  const cfg = syncConfig(ctx.repo);
  if (!cfg) throw new SyncError('Sync is off.');
  const passphrase = ctx.sessionPassphrase;
  if (!passphrase) throw new SyncError('Lock the app and unlock it once, then sync.');
  try {
    for (let attempt = 0; ; attempt++) {
      const remote = await download(cfg, fetchImpl);
      // Periodic check with nothing new here: skip the decrypt/merge when the file hasn't changed either.
      if (ifChanged && remote && remote.sha === await ctx.meta.get('lastSyncSha')) return { pulled: 0, pushed: false };
      let pulled = 0;
      let sha = remote?.sha || null;
      let push = !remote;
      if (remote) {
        let r;
        try { r = await readBackup(remote.text, passphrase); } catch {
          throw new SyncError('The synced data uses a different passphrase. Use the same passphrase on every device.');
        }
        if (r.header.schemaVersion > DATA_VERSION) throw new SyncError('Another device has a newer version of FinTrack. Reload the app to update, then sync.');
        if (!(await ctx.meta.get('lastSyncedAt'))) await takeSnapshot(ctx.db, 'Before first sync');
        const m = mergeData(ctx.repo.exportData(), r.data, { skip });
        const pairs = Object.entries(m.toLocal).flatMap(([s, rows]) => rows.map((row) => [s, row]));
        if (pairs.length) await ctx.repo.write(pairs, 0); // kept as-is: their updatedAt must not change
        pulled = pairs.length;
        push = m.remoteChanged;
      }
      if (push) {
        const file = await createBackup(strip(ctx.repo.exportData()), { passphrase, appVersion: ctx.appVersion, schemaVersion: DATA_VERSION, now, ...(iterations ? { iterations } : {}) });
        try { sha = await upload(cfg, JSON.stringify(file), remote?.sha, fetchImpl); } catch (e) {
          if (e instanceof Conflict && attempt < 2) continue; // the other device synced in between: merge again
          throw e;
        }
      }
      await ctx.meta.set({ lastSyncedAt: now().toISOString(), syncError: null, lastSyncSha: sha });
      return { pulled, pushed: push };
    }
  } catch (e) {
    const err = e instanceof SyncError ? e : new SyncError(e instanceof Conflict ? 'Another device kept syncing at the same time. Try again.' : navigator.onLine === false ? 'You’re offline. It will sync when you’re back online.' : 'Couldn’t reach GitHub. Try again later.');
    await ctx.meta.set({ syncError: err.message });
    throw err;
  }
}

// Syncs on unlock, a few seconds after changes, when the app comes back to the front, when back online,
// and every minute while it's on screen (so a computer left open picks up phone entries).
export function startAutoSync(ctx, { delayMs = 8000, pollMs = 60_000, onPulled = () => {} } = {}) {
  const repo = ctx.repo;
  let timer = null;
  let dirty = true;
  const run = async () => {
    timer = null;
    if (ctx.repo !== repo || !syncConfig(repo) || navigator.onLine === false) return;
    const wasDirty = dirty;
    dirty = false;
    try {
      const r = await syncNow(ctx, { ifChanged: !wasDirty });
      if (r.pulled && ctx.repo === repo) onPulled(r);
    } catch { dirty ||= wasDirty; /* error shown in Settings → Sync */ }
  };
  const soon = (ms = delayMs) => { clearTimeout(timer); timer = setTimeout(run, ms); };
  const offChange = repo.on(() => { if (!running) { dirty = true; soon(); } });
  const poll = setInterval(() => { if (document.visibilityState === 'visible' && !timer) run(); }, pollMs);
  const onVisible = () => { if (document.visibilityState === 'visible') soon(500); };
  const onOnline = () => soon(500);
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', onOnline);
  soon(300);
  return () => {
    clearTimeout(timer);
    clearInterval(poll);
    offChange();
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('online', onOnline);
  };
}
