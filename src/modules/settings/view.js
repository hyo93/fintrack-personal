// Settings (UI_SPECIFICATION §3.13): security, backup & restore, data, about.
import { h, mount, icon, field, busy } from '../../components/dom.js';
import { modal, confirmDialog, toast } from '../../components/feedback.js';
import { passphraseStrength, generateRecoveryKey } from '../../security/crypto.js';
import { changePassphrase, resetRecoveryKey } from '../../security/vault.js';
import { listSnapshots, restoreSnapshot } from '../../database/snapshots.js';
import { DB_VERSION } from '../../database/schema.js';
import { formatDateTime, formatBytes } from '../../core/format.js';
import { exportFlow, restoreFlow } from '../backup/dialogs.js';
import { syncConfig, saveSyncConfig, turnOffSync, syncNow } from '../sync/service.js';

const AUTO_LOCK_OPTIONS = [1, 5, 10, 15, 30, 60];
const STORE_LABELS = {
  settings: 'Settings', currencies: 'Currencies', fxRates: 'FX rates', accounts: 'Accounts',
  categories: 'Categories', transactions: 'Transactions', recurringTemplates: 'Recurring templates',
  budgets: 'Budgets', instruments: 'Instruments', trades: 'Trades', prices: 'Prices',
  valuations: 'Valuations', loanTerms: 'Loan terms', contracts: 'Contracts', goals: 'Goals',
  goalAllocations: 'Goal allocations', snapshots: 'Month-end snapshots', auditLog: 'Change history',
  migrationArchive: 'Migration archive'
};

export async function renderSettings(main, ctx) {
  const settings = ctx.repo.get('settings', 'settings');
  const lastBackupAt = await ctx.meta.get('lastBackupAt');
  const dataVersion = await ctx.meta.get('dataVersion');
  const snaps = await listSnapshots(ctx.db);
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
  const estimate = navigator.storage?.estimate ? await navigator.storage.estimate() : {};
  const counts = ctx.repo.counts();

  // Security
  const autoLock = h('select', { class: 'input', 'aria-label': 'Auto-lock after' },
    AUTO_LOCK_OPTIONS.map((m) => h('option', { value: m, selected: m === settings.autoLockMinutes, text: `${m} minute${m > 1 ? 's' : ''}` })));
  autoLock.addEventListener('change', async () => {
    await ctx.repo.put('settings', { ...ctx.repo.get('settings', 'settings'), autoLockMinutes: Number(autoLock.value) });
    toast('Auto-lock updated');
  });

  const security = h('section', { class: 'card stack' },
    h('h2', { text: 'Security' }),
    h('div', { class: 'field' }, h('label', { text: 'Auto-lock after inactivity' }), autoLock),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn btn-secondary', type: 'button', text: 'Change passphrase', onClick: () => changePassphraseFlow(ctx) }),
      h('button', { class: 'btn btn-secondary', type: 'button', text: 'New recovery key', onClick: () => recoveryKeyFlow(ctx) }),
      h('button', { class: 'btn btn-secondary', type: 'button', onClick: ctx.lock }, icon('lock'), 'Lock now')));

  // Backup
  const backup = h('section', { class: 'card stack', id: 'backup' },
    h('h2', { text: 'Backup & restore' }),
    h('dl', { class: 'kv' },
      h('dt', { text: 'Last backup' }), h('dd', { text: lastBackupAt ? formatDateTime(lastBackupAt) : 'Never' }),
      h('dt', { text: 'Changes since' }), h('dd', { text: String(ctx.repo.changesSinceBackup) })),
    h('p', { class: 'small muted', text: 'Backups are encrypted files. Keep copies in your private fintrack-backups repo or a cloud drive. Restoring replaces everything on this device.' }),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn btn-primary', type: 'button', onClick: async () => { if (await exportFlow(ctx)) ctx.rerender(); } }, icon('download'), 'Export backup'),
      h('button', { class: 'btn btn-secondary', type: 'button', onClick: async () => { if (await restoreFlow(ctx)) ctx.rerender(); } }, icon('upload'), 'Restore')));

  // Sync between devices
  const sync = await syncSection(ctx);

  // Data
  const rows = Object.entries(counts).filter(([, n]) => n > 0)
    .map(([s, n]) => h('tr', {}, h('td', { text: STORE_LABELS[s] || s }), h('td', { class: 'num', text: n.toLocaleString('en-MY') })));

  const snapList = snaps.length
    ? h('ul', { class: 'list' }, snaps.map((s) => h('li', {},
      h('div', { class: 'list-item' },
        h('div', { class: 'grow' },
          h('div', { class: 'small', text: s.reason }),
          h('div', { class: 'small muted', text: `${formatDateTime(s.createdAt)} · ${s.records.toLocaleString('en-MY')} records` })),
        h('button', { class: 'btn btn-text', type: 'button', text: 'Restore', onClick: () => restoreSnapshotFlow(ctx, s) })))))
    : h('p', { class: 'small muted', text: 'None yet. One is taken automatically before every upgrade or restore.' });

  const data = h('section', { class: 'card stack' },
    h('h2', { text: 'Data on this device' }),
    h('table', { class: 'table' }, h('tbody', {}, rows)),
    h('dl', { class: 'kv' },
      h('dt', { text: 'Storage used' }), h('dd', { text: `${formatBytes(estimate.usage)} of ${formatBytes(estimate.quota)}` }),
      h('dt', { text: 'Persistent storage' }), h('dd', { text: persisted ? 'Granted' : 'Not granted' })),
    !persisted && h('button', {
      class: 'btn btn-secondary', type: 'button', text: 'Request persistent storage',
      onClick: async () => {
        const ok = await navigator.storage?.persist?.();
        toast(ok ? 'Persistent storage granted.' : 'The browser declined. Installing the app to your home screen usually allows it.');
        ctx.rerender();
      }
    }),
    h('h3', { class: 'section-title', text: 'Local snapshots' }),
    snapList);

  const danger = h('section', { class: 'card stack' },
    h('h2', { text: 'Danger zone' }),
    h('p', { class: 'small muted', text: 'Permanently erase all FinTrack data in this browser. Make a backup first.' }),
    h('button', { class: 'btn btn-danger', type: 'button', text: 'Delete all data on this device', onClick: () => wipeFlow(ctx) }));

  const about = h('section', { class: 'card' },
    h('h2', { text: 'About' }),
    h('dl', { class: 'kv' },
      h('dt', { text: 'App version' }), h('dd', { text: ctx.appVersion }),
      h('dt', { text: 'Data version' }), h('dd', { text: String(dataVersion) }),
      h('dt', { text: 'Database version' }), h('dd', { text: String(DB_VERSION) }),
      h('dt', { text: 'Accounting rules' }), h('dd', { text: 'v1' })));

  const reference = h('ul', { class: 'list' },
    h('li', {}, h('a', { class: 'list-item', href: '#/categories' }, icon('tag'), h('span', { class: 'grow', text: 'Categories' }), icon('chevron'))),
    h('li', {}, h('a', { class: 'list-item', href: '#/fx' }, icon('globe'), h('span', { class: 'grow', text: 'FX rates' }), icon('chevron'))));

  mount(main, h('div', { class: 'stack' }, reference, security, sync, backup, data, danger, about));
}

// Sync: phone and computer share data through the owner's private GitHub repo (encrypted).
async function syncSection(ctx) {
  const cfg = syncConfig(ctx.repo);
  const last = await ctx.meta.get('lastSyncedAt');
  const error = await ctx.meta.get('syncError');
  const run = async (btn, label) => {
    btn.disabled = true;
    btn.textContent = 'Syncing…';
    try {
      const r = await syncNow(ctx);
      toast(r.pulled ? `Synced · ${r.pulled} changes from your other device` : 'Synced');
    } catch (e) {
      toast(e.message, { type: 'error', timeout: 10000 });
      if (e.auth && !last) await turnOffSync(ctx.repo);
    }
    btn.textContent = label;
    btn.disabled = false;
    ctx.rerender();
  };

  if (cfg) {
    const now = h('button', { class: 'btn btn-primary', type: 'button', text: 'Sync now' });
    now.addEventListener('click', () => run(now, 'Sync now'));
    return h('section', { class: 'card stack', id: 'sync' },
      h('h2', { text: 'Sync between devices' }),
      h('dl', { class: 'kv' },
        h('dt', { text: 'Repository' }), h('dd', { text: cfg.repoName }),
        h('dt', { text: 'Last synced' }), h('dd', { text: last ? formatDateTime(last) : 'Not yet' })),
      error && h('p', { class: 'field-hint error', text: error }),
      h('p', { class: 'small muted', text: 'Syncs by itself when you open the app and a few seconds after each change. Use the same passphrase on every device.' }),
      h('div', { class: 'btn-row' }, now,
        h('button', {
          class: 'btn btn-secondary', type: 'button', text: 'Turn off',
          onClick: async () => { await turnOffSync(ctx.repo); toast('Sync turned off on this device'); ctx.rerender(); }
        })));
  }

  const repoIn = h('input', { class: 'input', value: 'hyo93/fintrack-backups', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false' });
  const tokenIn = h('input', { class: 'input mono', type: 'password', autocomplete: 'off', placeholder: 'github_pat_…' });
  const fr = field({ label: 'Private repository', input: repoIn });
  const ft = field({ label: 'GitHub token', input: tokenIn, hint: 'Fine-grained token with Contents: Read and write on this repository only. Stored encrypted on this device.' });
  const on = h('button', { class: 'btn btn-primary', type: 'button', text: 'Turn on sync' });
  on.addEventListener('click', async () => {
    try { await saveSyncConfig(ctx.repo, { token: tokenIn.value, repoName: repoIn.value }); } catch (e) {
      ft.hint.textContent = e.message;
      ft.hint.className = 'field-hint error';
      return;
    }
    await run(on, 'Turn on sync');
  });
  return h('section', { class: 'card stack', id: 'sync' },
    h('h2', { text: 'Sync between devices' }),
    h('p', { class: 'small muted', text: 'Use FinTrack on your phone and computer with the same data. Everything is encrypted with your passphrase before it goes to your private GitHub repo.' }),
    fr.el, ft.el, on);
}

async function changePassphraseFlow(ctx) {
  await modal({
    title: 'Change passphrase',
    build(close) {
      const cur = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
      const p1 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
      const p2 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
      const fc = field({ label: 'Current passphrase', input: cur });
      const f1 = field({ label: 'New passphrase', input: p1, hint: 'At least 12 characters, or 4+ words.' });
      const f2 = field({ label: 'Repeat new passphrase', input: p2 });
      const err = (f, m) => { f.hint.textContent = m; f.hint.className = 'field-hint error'; };
      const ok = h('button', { class: 'btn btn-primary', type: 'submit', text: 'Change' });
      const form = h('form', { class: 'stack', novalidate: true }, fc.el, f1.el, f2.el,
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn btn-secondary', type: 'button', text: 'Cancel', onClick: () => close() }), ok));
      form.addEventListener('submit', busy(ok, async (e) => {
        e.preventDefault();
        if (!passphraseStrength(p1.value).ok) return err(f1, 'At least 12 characters, or 4+ words.');
        if (p1.value !== p2.value) return err(f2, 'Passphrases do not match.');
        ok.textContent = 'Encrypting…';
        try {
          await changePassphrase(ctx.meta, { type: 'passphrase', value: cur.value }, p1.value);
          ctx.rememberPassphrase(p1.value);
          toast('Passphrase changed. Your recovery key still works.');
          close();
        } catch {
          ok.textContent = 'Change';
          err(fc, 'Current passphrase is wrong.');
        }
      }));
      return form;
    }
  });
}

// Optional: a fresh recovery key, e.g. after restoring on a new device. The old one stops working.
async function recoveryKeyFlow(ctx) {
  await modal({
    title: 'New recovery key',
    build(close) {
      const cur = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
      const fc = field({ label: 'Your passphrase', input: cur });
      const ok = h('button', { class: 'btn btn-primary', type: 'submit', text: 'Create key' });
      const body = h('div', { class: 'stack' });
      const form = h('form', { class: 'stack', novalidate: true },
        h('p', { class: 'small muted', text: 'Unlocks this device if you forget your passphrase. Any older recovery key stops working.' }), fc.el,
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-secondary', type: 'button', text: 'Cancel', onClick: () => close() }), ok));
      form.addEventListener('submit', busy(ok, async (e) => {
        e.preventDefault();
        const recovery = generateRecoveryKey();
        try {
          await resetRecoveryKey(ctx.meta, { type: 'passphrase', value: cur.value }, recovery);
        } catch {
          fc.hint.textContent = 'That isn’t your passphrase.';
          fc.hint.className = 'field-hint error';
          return;
        }
        mount(body, h('p', { class: 'small', text: 'Write this down and keep it safe. It is shown only once.' }),
          h('div', { class: 'recovery-code', text: recovery.code.replace(/-/g, ' ') }),
          h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-primary', type: 'button', text: 'Done', onClick: () => close() })));
      }));
      mount(body, form);
      return body;
    }
  });
}

async function restoreSnapshotFlow(ctx, snap) {
  const ok = await confirmDialog({
    title: 'Restore this snapshot?',
    body: [`"${snap.reason}" from ${formatDateTime(snap.createdAt)}.`, 'All current data on this device will be replaced by the snapshot. Consider exporting a backup first.'],
    confirmLabel: 'Restore snapshot', danger: true
  });
  if (!ok) return;
  await restoreSnapshot(ctx.db, snap.id);
  await ctx.reload();
  toast('Snapshot restored.');
}

async function wipeFlow(ctx) {
  const ok = await confirmDialog({
    title: 'Delete all data on this device?',
    body: 'Every account, transaction and setting in this browser will be erased. This cannot be undone.',
    confirmLabel: 'Delete everything', danger: true, requireText: 'DELETE'
  });
  if (ok) await ctx.wipe();
}
