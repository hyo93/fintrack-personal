// Home: the owner's command centre (PERSONALIZATION.md §3), plus the More menu.
import { h, mount, icon } from '../components/dom.js';
import { formatDateTime } from '../core/format.js';
import { backupStatus } from '../core/backup-status.js';
import { exportFlow } from './backup/dialogs.js';
import { SECONDARY } from './shell.js';
import { lookups, positionFor, netWorthAt } from './finance.js';
import { monthEnd } from '../core/reports.js';
import { runwayText } from './forecast/view.js';
import { money, txRow, progress } from './ui.js';
import { monthlySummary } from '../core/summary.js';
import { dueItems } from '../core/recurring.js';
import { todayISO, monthOf, formatMonth, formatDate, addMonths, diffDays } from '../core/dates.js';

const RESERVE_TEXT = {
  short: { cls: 'alert-danger', title: 'Below your minimum reserve' },
  minimum: { cls: 'alert-warning', title: 'Minimum reserve covered' },
  comfortable: { cls: 'alert-ok', title: 'Comfortable reserve' }
};

export async function renderHome(main, ctx) {
  const repo = ctx.repo;
  const settings = repo.get('settings', 'settings');
  const lastBackupAt = await ctx.meta.get('lastBackupAt');
  const status = backupStatus({ lastBackupAt, changesSinceBackup: repo.changesSinceBackup, reminderDays: settings.backupReminderDays });
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
  const lk = lookups(repo);
  const today = todayISO();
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
        h('p', { class: 'muted', text: 'Add your bank accounts, loans (with their monthly instalment), EPF, properties and investments with today’s figures. FinTrack then shows how long your cash lasts without a contract.' }),
        h('ol', { class: 'steps-list' },
          h('li', { text: 'Add bank accounts, cards and loans' }),
          h('li', { text: 'Add EPF, properties and investments' }),
          h('li', { text: 'Add recurring bills, a monthly budget and your contracts' })),
        h('div', {}, h('a', { class: 'btn btn-primary', href: '#/accounts/new' }, icon('plus'), 'Add your first account')))));
  }

  const p = positionFor(repo, today);
  const txs = repo.all('transactions');
  const month = monthOf(today);
  const summary = monthlySummary(txs, lk.categories, month);
  const due = dueItems(repo.all('recurringTemplates'), txs, today, { aheadDays: 3 });
  const recent = txs.filter((t) => !t.deleted).sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, 5);
  const dueOf = new Map(p.runway.input.contracts.map((x) => [x.contract.id, x]));
  const owedToYou = p.runway.input.contracts.filter((x) => x.contract.status === 'earned').reduce((s, x) => s + x.dueBase, 0);
  const upcomingPay = repo.all('contracts').filter((c) => ['confirmed', 'earned'].includes(c.status))
    .sort((a, b) => a.expectedPayDate.localeCompare(b.expectedPayDate)).slice(0, 3);

  mount(main, h('div', { class: 'stack' },
    ...alerts,
    statusLine(p.work, today),
    runwayCard(p, fmt),
    reserveCard(p, fmt),
    owedToYou > 0 && h('p', { class: 'small' }, h('span', { class: 'muted', text: 'Owed to you (earned, unpaid): ' }), h('strong', { class: 'amount', text: fmt(owedToYou) })),
    upcomingPay.length > 0 && h('section', { class: 'stack-sm' },
      h('div', { class: 'group-head' }, h('h2', { text: 'Contract payments coming' }), h('a', { class: 'btn btn-text', href: '#/contracts', text: 'Contracts' })),
      h('ul', { class: 'list' }, upcomingPay.map((c) => h('li', {},
        h('a', { class: 'list-item', href: `#/contracts/${c.id}` },
          h('div', { class: 'grow' }, h('div', { class: 'tx-title', text: c.title }),
            h('div', { class: `tx-sub ${c.expectedPayDate < today ? 'tone-warning' : ''}`, text: `${c.status === 'earned' ? 'Earned' : 'Confirmed'} · ${c.expectedPayDate < today ? 'overdue since' : 'expected'} ${formatDate(c.expectedPayDate)}` })),
          h('span', { class: `amount ${dueOf.get(c.id)?.missingFx ? 'tone-warning' : ''}`, text: dueOf.get(c.id)?.missingFx ? `${c.currency}: no FX rate` : fmt(dueOf.get(c.id)?.dueBase || 0) })))))),
    babyCard(p, fmt, today),
    commitmentsLine(p, fmt),
    netWorthCard(repo, p, fmt, today),
    h('section', { class: 'stack-sm' },
      h('div', { class: 'group-head' }, h('h2', { text: formatMonth(month) }), h('a', { class: 'btn btn-text', href: `#/transactions?month=${month}`, text: 'All transactions' })),
      h('dl', { class: 'summary-bar' },
        h('div', {}, h('dt', { text: 'Income' }), h('dd', { class: 'amount tone-positive', text: fmt(summary.income) })),
        h('div', {}, h('dt', { text: 'Spent' }), h('dd', { class: 'amount', text: fmt(summary.expenses) })),
        h('div', {}, h('dt', { text: 'Saved (12 mo)' }), h('dd', { class: 'amount', text: p.trailing.savingsRate == null ? '—' : `${Math.round(p.trailing.savingsRate * 100)}%` })))),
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
        : h('div', { class: 'card stack-sm' }, h('p', { class: 'muted', text: 'No transactions yet.' }),
          h('div', {}, h('a', { class: 'btn btn-primary btn-sm', href: '#/transactions/new' }, icon('plus'), 'Add transaction')))),
    h('p', { class: 'small muted footnote' }, icon('shield'), ` Encrypted on this device · Last backup ${lastBackupAt ? formatDateTime(lastBackupAt) : 'never'}`)));
}

function statusLine(w, today) {
  const parts = [];
  if (w.onboard) parts.push(`Onboard: ${w.onboard.title}, until ${formatDate(w.onboard.endDate)} (${diffDays(today, w.onboard.endDate)} days)`);
  else if (w.leaveSince) parts.push(`On leave since ${formatDate(w.leaveSince)} (${diffDays(w.leaveSince, today)} days)`);
  if (w.next) parts.push(`Next: ${w.next.title} (${w.next.status}), starts ${formatDate(w.next.startDate)}`);
  else if (!w.onboard && (w.leaveSince)) parts.push('No next contract yet');
  return h('a', { class: 'status-line', href: '#/contracts' }, icon('briefcase'), h('span', { text: parts.join(' · ') || 'Add your contracts (with work dates) to see your work status' }));
}

function runwayCard(p, fmt) {
  const r = p.runway;
  return h('a', { class: 'card runway runway-link', href: '#/forecast' },
    h('p', { class: 'muted small', text: 'If no new contract comes, you can last' }),
    h('p', { class: 'amount-xl', text: runwayText(r) }),
    h('dl', { class: 'kv' },
      h('dt', { text: 'Cash available today' }), h('dd', { text: fmt(p.cash.total) }),
      h('dt', { text: 'Monthly burn' }), h('dd', { text: p.burn.total ? fmt(p.burn.total) : 'Add loans, bills or a budget' }),
      p.tiers[2] > 0 && h('dt', { text: 'Could also sell or withdraw' }), p.tiers[2] > 0 && h('dd', { class: 'muted', text: fmt(p.tiers[2]) })),
    p.cash.missingFx.length > 0 && h('p', { class: 'small tone-warning', text: `Excludes ${p.cash.missingFx.length} account${p.cash.missingFx.length > 1 ? 's' : ''} without an exchange rate` }));
}

// D2: cash to hold before signing off = 3–6 months of burn + baby costs still to save.
function reserveCard(p, fmt) {
  const rs = p.reserve;
  if (!p.burn.total) return null;
  const t = RESERVE_TEXT[rs.status];
  const detail = rs.status === 'short'
    ? `Short by ${fmt(rs.shortBy)} to reach ${rs.minMonths} months.`
    : rs.status === 'minimum'
      ? `${fmt(rs.toTarget)} more for a comfortable ${rs.targetMonths} months.`
      : `${fmt(rs.aboveTarget)} above ${rs.targetMonths} months: free for saving, investing or prepaying debt.`;
  return h('a', { class: `alert reserve ${t.cls}`, href: '#/forecast' },
    icon(rs.status === 'comfortable' ? 'check' : 'alert'),
    h('div', { class: 'grow' },
      h('p', {}, h('strong', { text: `Before signing off: ${t.title}` })),
      h('p', { class: 'small', text: `Keep ${fmt(rs.minimum)} (${rs.minMonths} mo) to ${fmt(rs.target)} (${rs.targetMonths} mo)${rs.babyToSave ? `, incl. ${fmt(rs.babyToSave)} still to save for the baby` : ''}. ${detail}` })));
}

function babyCard(p, fmt, today) {
  const b = p.baby;
  if (!b) {
    return h('a', { class: 'list-item card nw-line', href: '#/goals/new?type=baby' }, icon('target'),
      h('div', { class: 'grow' }, h('div', { class: 'tx-title', text: 'Baby Fund' }), h('div', { class: 'tx-sub', text: 'Plan delivery, equipment and the first months’ costs' })), icon('chevron'));
  }
  const months = b.goal.targetDate ? Math.max(0, Math.round(diffDays(today, b.goal.targetDate) / 30.4)) : null;
  return h('a', { class: 'list-item card goal-mini', href: `#/goals/${b.goal.id}` },
    h('div', { class: 'grow stack-sm' },
      h('div', { class: 'row-between' },
        h('span', { class: 'tx-title', text: `Baby${b.goal.targetDate ? ` · ${formatMonth(monthOf(b.goal.targetDate))}` : ''}` }),
        months != null && h('span', { class: 'small muted', text: `${months} month${months === 1 ? '' : 's'} to go` })),
      progress(b.pct, b.onTrack === false ? 'near' : 'ok'),
      h('span', { class: `tx-sub ${b.onTrack === false ? 'tone-warning' : ''}`, text: `${fmt(b.covered)} of ${fmt(b.target)}${b.requiredMonthly ? ` · needs ${fmt(b.requiredMonthly)}/month` : b.estCompletion === 'done' ? ' · fully saved' : ''}` })));
}

function commitmentsLine(p, fmt) {
  const c = p.commitments;
  if (!c.total) return null;
  const dsr = p.ratios.debtService;
  return h('a', { class: 'list-item card nw-line', href: '#/recurring' },
    h('div', { class: 'grow' },
      h('div', { class: 'tx-sub', text: 'Monthly commitments' }),
      h('div', { class: 'amount tx-title', text: fmt(c.total) })),
    dsr != null && h('span', { class: `small ${dsr > 0.5 ? 'tone-warning' : 'muted'}`, text: `Loans take ${Math.round(dsr * 100)}% of average income` }),
    icon('chevron'));
}

// Net worth with where it sits: cash / investments & Fleksibel / locked (EPF, property), and change since last month.
function netWorthCard(repo, p, fmt, today) {
  const prevMonth = addMonths(monthOf(today), -1);
  const before = netWorthAt(repo, monthEnd(prevMonth));
  const change = p.sheet.netWorth - before.netWorth;
  const hasHistory = repo.all('transactions').some((t) => t.date <= monthEnd(prevMonth));
  const total = p.tiers[1] + p.tiers[2] + p.tiers[3];
  const seg = (v, cls) => { const s = h('span', { class: cls }); s.style.flexGrow = String(total ? v / total : 0); return s; };
  const pct = (v) => (total ? `${Math.round((v / total) * 100)}%` : '—');
  return h('a', { class: 'card nw-card', href: '#/wealth' },
    h('div', { class: 'row-between' },
      h('div', {}, h('div', { class: 'tx-sub', text: 'Net worth' }), h('div', { class: 'amount tx-title', text: fmt(p.sheet.netWorth) })),
      hasHistory && change !== 0 && h('span', { class: `small ${change > 0 ? 'tone-positive' : 'tone-negative'}`, text: `${change > 0 ? 'Up' : 'Down'} ${fmt(Math.abs(change))} since ${formatMonth(prevMonth, 'long').split(' ')[0]}` })),
    total > 0 && h('div', { class: 'tier-bar', role: 'img', 'aria-label': `Assets: cash ${pct(p.tiers[1])}, sellable ${pct(p.tiers[2])}, locked ${pct(p.tiers[3])}` },
      seg(p.tiers[1], 'tier-1'), seg(p.tiers[2], 'tier-2'), seg(p.tiers[3], 'tier-3')),
    total > 0 && h('ul', { class: 'chart-legend' },
      h('li', {}, h('span', { class: 'key-swatch tier-1' }), `Cash ${pct(p.tiers[1])}`),
      h('li', {}, h('span', { class: 'key-swatch tier-2' }), `Investments & Fleksibel ${pct(p.tiers[2])}`),
      h('li', {}, h('span', { class: 'key-swatch tier-3' }), `EPF & property ${pct(p.tiers[3])}`)),
    h('p', { class: 'tx-sub', text: `Owe ${fmt(p.sheet.liabilities)}${p.ratios.debtToAsset != null ? ` · ${Math.round(p.ratios.debtToAsset * 100)}% of what you own` : ''}` }));
}

export function renderMore(main) {
  mount(main, h('ul', { class: 'list' },
    SECONDARY.map(([id, label, ic]) => h('li', {},
      h('a', { class: 'list-item', href: `#/${id}` }, icon(ic), h('span', { class: 'grow', text: label }), icon('chevron'))))));
}
