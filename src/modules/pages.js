// Home (Phase 02 version), More menu and placeholders for later phases.
import { h, mount, icon } from '../components/dom.js';
import { formatDateTime } from '../core/format.js';
import { backupStatus } from '../core/backup-status.js';
import { exportFlow } from './backup/dialogs.js';
import { SECONDARY } from './shell.js';
import { lookups, cashPosition, runwayFor, netWorthAt, goalsState, commitmentsFor } from './finance.js';
import { monthEnd } from '../core/reports.js';
import { addMonths } from '../core/dates.js';
import { runwayText } from './forecast/view.js';
import { money, txRow, progress } from './ui.js';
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
  const r = runwayFor(repo, today);
  const sheetNow = netWorthAt(repo, today); // shared by the net worth line and goals
  const dueOf = new Map(r.input.contracts.map((x) => [x.contract.id, x]));
  const owedToYou = r.input.contracts.filter((x) => x.contract.status === 'earned').reduce((s, x) => s + x.dueBase, 0);
  const upcomingPay = repo.all('contracts').filter((c) => ['confirmed', 'earned'].includes(c.status))
    .sort((a, b) => a.expectedPayDate.localeCompare(b.expectedPayDate)).slice(0, 3);

  mount(main, h('div', { class: 'stack' },
    ...alerts,
    h('a', { class: 'card runway runway-link', href: '#/forecast' },
      h('p', { class: 'muted small', text: 'If no new contract comes, you can last' }),
      h('p', { class: 'amount-xl', text: runwayText(r) }),
      h('p', { class: 'small muted', text: `Available cash ${fmt(cash.total)}${r.input.essentialMonthly ? ` · essentials ${fmt(r.input.essentialMonthly)}/month` : ''}` }),
      cash.missingFx.length > 0 && h('p', { class: 'small tone-warning', text: `Excludes ${cash.missingFx.length} account${cash.missingFx.length > 1 ? 's' : ''} without an exchange rate` })),
    netWorthLine(repo, lk, today, sheetNow),
    commitmentsLine(repo, lk, today),
    goalsStrip(repo, lk, today, sheetNow, r.input.essentialMonthly),
    owedToYou > 0 && h('p', { class: 'small' }, h('span', { class: 'muted', text: 'Owed to you (earned, unpaid): ' }), h('strong', { class: 'amount', text: fmt(owedToYou) })),
    upcomingPay.length > 0 && h('section', { class: 'stack-sm' },
      h('div', { class: 'group-head' }, h('h2', { text: 'Contract payments coming' }), h('a', { class: 'btn btn-text', href: '#/contracts', text: 'Contracts' })),
      h('ul', { class: 'list' }, upcomingPay.map((c) => h('li', {},
        h('a', { class: 'list-item', href: `#/contracts/${c.id}` },
          h('div', { class: 'grow' }, h('div', { class: 'tx-title', text: c.title }),
            h('div', { class: `tx-sub ${c.expectedPayDate < today ? 'tone-warning' : ''}`, text: `${c.status === 'earned' ? 'Earned' : 'Confirmed'} · ${c.expectedPayDate < today ? 'overdue since' : 'expected'} ${formatDate(c.expectedPayDate)}` })),
          h('span', { class: `amount ${dueOf.get(c.id)?.missingFx ? 'tone-warning' : ''}`, text: dueOf.get(c.id)?.missingFx ? `${c.currency}: no FX rate` : money(dueOf.get(c.id)?.dueBase || 0, 'MYR', lk.currencies) })))))),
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

// "Net worth is up RM 1,343 since October" (idea from the reference app), linking to the report.
function netWorthLine(repo, lk, today, now) {
  const prevMonth = addMonths(monthOf(today), -1);
  const before = netWorthAt(repo, monthEnd(prevMonth));
  const change = now.netWorth - before.netWorth;
  const hasHistory = repo.all('transactions').some((t) => t.date <= monthEnd(prevMonth));
  return h('a', { class: 'list-item card nw-line', href: '#/reports/networth?p=last_6' },
    h('div', { class: 'grow' },
      h('div', { class: 'tx-sub', text: 'Net worth' }),
      h('div', { class: 'amount tx-title', text: money(now.netWorth, 'MYR', lk.currencies) })),
    hasHistory && change !== 0 && h('span', { class: `small ${change > 0 ? 'tone-positive' : 'tone-negative'}`, text: `${change > 0 ? 'Up' : 'Down'} ${money(Math.abs(change), 'MYR', lk.currencies)} since ${formatMonth(prevMonth, 'long').split(' ')[0]}` }),
    icon('chevron'));
}

function commitmentsLine(repo, lk, today) {
  const c = commitmentsFor(repo, today);
  if (!c.total) return null;
  return h('a', { class: 'list-item card nw-line', href: '#/recurring' },
    h('div', { class: 'grow' },
      h('div', { class: 'tx-sub', text: 'Monthly commitments' }),
      h('div', { class: 'amount tx-title', text: money(c.total, 'MYR', lk.currencies) })),
    h('span', { class: 'small muted', text: c.groups.map((g) => g.label.split(' ')[0]).join(' · ') }),
    icon('chevron'));
}

function goalsStrip(repo, lk, today, sheet, essentialMonthly) {
  const st = goalsState(repo, today, { sheet, essentialMonthly });
  const shown = st.rows.filter((r) => ['emergency', 'baby'].includes(r.goal.type)).slice(0, 2);
  if (!shown.length) return null;
  return h('section', { class: 'stack-sm' },
    h('div', { class: 'group-head' }, h('h2', { text: 'Goals' }), h('a', { class: 'btn btn-text', href: '#/goals', text: `Free to set aside ${money(st.free, 'MYR', lk.currencies)}` })),
    h('ul', { class: 'list' }, shown.map((r) => h('li', {},
      h('a', { class: 'list-item goal-mini', href: `#/goals/${r.goal.id}` },
        h('div', { class: 'grow stack-sm' },
          h('div', { class: 'row-between' }, h('span', { class: 'tx-title', text: r.goal.name }), h('span', { class: 'amount small', text: `${Math.round(r.pct * 100)}%` })),
          progress(r.pct, r.onTrack === false ? 'near' : 'ok'),
          h('span', { class: 'tx-sub', text: r.monthsCovered != null ? `${money(r.covered, 'MYR', lk.currencies)} · covers ${r.monthsCovered.toFixed(1)} months` : `${money(r.covered, 'MYR', lk.currencies)} of ${money(r.target, 'MYR', lk.currencies)}` })))))));
}

export function renderMore(main) {
  mount(main, h('ul', { class: 'list' },
    SECONDARY.map(([id, label, ic]) => h('li', {},
      h('a', { class: 'list-item', href: `#/${id}` }, icon(ic), h('span', { class: 'grow', text: label }), icon('chevron'))))));
}
