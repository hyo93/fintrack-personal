// Home (Phase 02 version), More menu and placeholders for later phases.
import { h, mount, icon } from '../components/dom.js';
import { formatDateTime } from '../core/format.js';
import { backupStatus } from '../core/backup-status.js';
import { exportFlow } from './backup/dialogs.js';
import { SECONDARY } from './shell.js';

export function placeholder(title, ic, phase, blurb) {
  return (main) => mount(main, h('div', { class: 'empty' },
    icon(ic), h('h2', { text: title }), h('p', { text: blurb }),
    h('span', { class: 'badge', text: `Coming in Phase ${String(phase).padStart(2, '0')}` })));
}

export async function renderHome(main, ctx) {
  const settings = ctx.repo.get('settings', 'settings');
  const lastBackupAt = await ctx.meta.get('lastBackupAt');
  const status = backupStatus({
    lastBackupAt, changesSinceBackup: ctx.repo.changesSinceBackup, reminderDays: settings.backupReminderDays
  });
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
  const counts = ctx.repo.counts();
  const userRecords = Object.entries(counts).filter(([s]) => s !== 'auditLog').reduce((n, [, c]) => n + c, 0);
  const offline = Boolean(navigator.serviceWorker?.controller);

  const alerts = [];
  if (status.due) {
    alerts.push(h('div', { class: 'alert alert-warning', role: 'status' }, icon('alert'),
      h('p', { class: 'grow', text: `${status.reason} Back up to keep your data safe.` }),
      h('button', { class: 'btn btn-text', type: 'button', text: 'Back up', onClick: async () => { if (await exportFlow(ctx)) ctx.rerender(); } })));
  }
  if (!persisted) {
    alerts.push(h('div', { class: 'alert alert-warning', role: 'status' }, icon('alert'),
      h('p', { class: 'grow', text: 'The browser may clear this app\'s storage when space is low. Install FinTrack to your home screen, or allow persistent storage in Settings → Data.' })));
  }

  const yes = (ok, text) => h('span', { class: `badge ${ok ? 'badge-ok' : 'badge-warn'}` }, icon(ok ? 'check' : 'alert'), text);

  mount(main, h('div', { class: 'stack' },
    ...alerts,
    h('section', { class: 'card stack-sm' },
      h('h2', { text: 'Foundation ready' }),
      h('p', { class: 'small muted', text: 'Accounts and transactions arrive in Phase 03. For now you can check security, back up and restore.' })),
    h('section', { class: 'card' },
      h('dl', { class: 'kv' },
        h('dt', { text: 'Encryption' }), h('dd', {}, yes(true, 'AES-256 on')),
        h('dt', { text: 'Auto-lock' }), h('dd', { text: `${settings.autoLockMinutes} min idle` }),
        h('dt', { text: 'Works offline' }), h('dd', {}, yes(offline, offline ? 'Yes' : 'After reload')),
        h('dt', { text: 'Persistent storage' }), h('dd', {}, yes(persisted, persisted ? 'Granted' : 'Not granted')),
        h('dt', { text: 'Records stored' }), h('dd', { text: userRecords.toLocaleString('en-MY') }),
        h('dt', { text: 'Last backup' }), h('dd', { text: lastBackupAt ? formatDateTime(lastBackupAt) : 'Never' }))),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn btn-primary', type: 'button', onClick: async () => { if (await exportFlow(ctx)) ctx.rerender(); } }, icon('download'), 'Back up now'),
      h('a', { class: 'btn btn-secondary', href: '#/settings' }, icon('settings'), 'Settings'))
  ));
}

export function renderMore(main) {
  mount(main, h('ul', { class: 'list' },
    SECONDARY.map(([id, label, ic]) => h('li', {},
      h('a', { class: 'list-item', href: `#/${id}` }, icon(ic), h('span', { class: 'grow', text: label }), icon('chevron'))))));
}
