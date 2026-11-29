// Home (Phase 02 version), More menu and placeholders for later phases.
import { h, mount, icon } from '../components/dom.js';
import { formatDateTime } from '../core/format.js';
import { backupStatus } from '../core/backup-status.js';
import { exportFlow } from './backup/dialogs.js';
import { SECONDARY } from './shell.js';
import { lookups, cashPosition } from './finance.js';
import { money, txRow } from './ui.js';
import { monthlySummary } from '../core/summary.js';
import { dueItems } from '../core/recurring.js';
import { todayISO, monthOf, formatMonth, formatDate } from '../core/dates.js';

export function placeholder(title, ic, phase, blurb) {
  return (main) => mount(main, h('div', { class: 'empty' },
    icon(ic), h('h2', { text: title }), h('p', { text: blurb }),
    h('span', { class: 'badge', text: `Coming in Phase ${String(phase).padStart(2, '0')}` })));
}

export async function renderHome(main, ctx) {
  const repo = ctx.repo;
  const settings = repo.get('settings', 'settings');
  const lastBackupAt = await ctx.meta.get('lastBackupAt');
  const status = backupStatus({ lastBackupAt, changesSinceBackup: repo.changesSinceBackup, reminderDays: settings.backupReminderDays });
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
  const lk = lookups(repo);
  const today = todayISO();
  const month = monthOf(today);
  const fmt = (v) => money(v, 'MYR', lk.currencies);

  const alerts = [];
  if (status.due) {
    alerts.push(h('div', { class: 'alert alert-warning', role: 'status' }, icon('alert'),
      h('p', { class: 'grow', text: `${status.reason} Back up to keep your data safe.` }),
      h('button', { class: 'btn btn-text', type: 'button', text: 'Back up', onClick: async () => { if (await exportFlow(ctx)) ctx.rerender(); } })));
  }
  if (!persisted) {
    alerts.push(h('div', { class: 'alert alert-warning', role: 'status' }, icon('alert'),
      h('p', { class: 'grow', text: 'This browser may clear FinTrack’s storage when space runs low. Open it from your home-screen icon and keep regular backups.' }),
      h('a', { class: 'btn btn-text', href: '#/settings', text: 'Details' })));
  }

  if (!lk.accounts.size) {
    return mount(main, h('div', { class: 'stack' }, ...alerts,
      h('section', { class: 'card stack onboard' },
        h('h2', { text: 'Start with your accounts' }),
        h('p', { class: 'muted', text: 'Add each place you keep money (bank, cash, Touch ’n Go, credit cards) with today’s balance. Then record spending as it happens.' }),
        h('ol', { class: 'steps-list' },
          h('li', { text: 'Add your accounts and their balances' }),
          h('li', { text: 'Record income, spending and transfers' }),
          h('li', { text: 'Set a monthly budget and your recurring bills' })),
        h('div', {}, h('a', { class: 'btn btn-primary', href: '#/accounts/new' }, icon('plus'), 'Add your first account')))));
  }

  const txs = repo.all('transactions');
  const summary = monthlySummary(txs, lk.categories, month);
  const cash = cashPosition(repo, today);
  const due = dueItems(repo.all('recurringTemplates'), txs, today, { aheadDays: 3 });
  const recent = txs.filter((t) => !t.deleted).sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, 6);
  const rate = summary.savingsRate;

  mount(main, h('div', { class: 'stack' },
    ...alerts,
    h('section', { class: 'home-cash' },
      h('div', {},
        h('p', { class: 'muted small', text: 'Available cash' }),
        h('p', { class: 'amount amount-xl', text: fmt(cash.total) }),
        cash.missingFx.length > 0 && h('p', { class: 'small tone-warning', text: `Excludes ${cash.missingFx.length} account${cash.missingFx.length > 1 ? 's' : ''} without an exchange rate` })),
      h('a', { class: 'btn btn-secondary btn-sm', href: '#/accounts' }, icon('wallet'), 'Accounts')),
    h('section', { class: 'stack-sm' },
      h('div', { class: 'group-head' }, h('h2', { text: formatMonth(month) }), h('a', { class: 'btn btn-text', href: `#/transactions?month=${month}`, text: 'All transactions' })),
      h('dl', { class: 'summary-bar' },
        h('div', {}, h('dt', { text: 'Income' }), h('dd', { class: 'amount tone-positive', text: fmt(summary.income) })),
        h('div', {}, h('dt', { text: 'Spent' }), h('dd', { class: 'amount', text: fmt(summary.expenses) })),
        h('div', {}, h('dt', { text: 'Saved' }), h('dd', { class: `amount ${summary.net < 0 ? 'tone-negative' : ''}`, text: rate == null ? fmt(summary.net) : `${Math.round(rate * 100)}%` })))),
    due.length > 0 && h('section', { class: 'stack-sm' },
      h('div', { class: 'group-head' }, h('h2', { text: 'Due' }), h('a', { class: 'btn btn-text', href: '#/recurring', text: 'Recurring' })),
      h('ul', { class: 'list' }, due.slice(0, 4).map(({ template: t, dueDate }) => h('li', {},
        h('a', { class: 'list-item', href: `#/transactions/new?template=${t.id}&due=${dueDate}&return=home` },
          h('div', { class: 'grow' }, h('div', { class: 'tx-title', text: t.name }), h('div', { class: 'tx-sub', text: dueDate <= today ? `Due ${formatDate(dueDate)}` : `Due ${formatDate(dueDate)} · upcoming` })),
          h('span', { class: 'btn btn-text', text: 'Confirm' })))))),
    h('section', { class: 'stack-sm' },
      h('div', { class: 'group-head' }, h('h2', { text: 'Recent' })),
      recent.length
        ? h('ul', { class: 'list' }, recent.map((t) => txRow(t, lk)))
        : h('div', { class: 'card stack-sm' },
          h('p', { class: 'muted', text: 'No transactions yet.' }),
          h('div', {}, h('a', { class: 'btn btn-primary btn-sm', href: '#/transactions/new' }, icon('plus'), 'Add transaction')))),
    h('p', { class: 'small muted footnote' },
      icon('shield'), ` Encrypted on this device · Last backup ${lastBackupAt ? formatDateTime(lastBackupAt) : 'never'}`)));
}

export function renderMore(main) {
  mount(main, h('ul', { class: 'list' },
    SECONDARY.map(([id, label, ic]) => h('li', {},
      h('a', { class: 'list-item', href: `#/${id}` }, icon(ic), h('span', { class: 'grow', text: label }), icon('chevron'))))));
}
