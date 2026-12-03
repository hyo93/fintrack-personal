// Home: the owner's command centre (PERSONALIZATION.md §3), plus the More menu.
import { h, mount, icon } from '../components/dom.js';
import { formatDateTime } from '../core/format.js';
import { backupStatus } from '../core/backup-status.js';
import { exportFlow } from './backup/dialogs.js';
import { SECONDARY } from './shell.js';
import { lookups, positionFor, netWorthAt, commitmentsStatus, splitContext, incomeToSplit } from './finance.js';
import { projectCashflow } from '../core/forecast.js';
import { runwayGauge, reserveMeter, cashCurve, workTimeline } from '../components/viz.js';
import { compact, stackedBar } from '../components/chart.js';
import { monthEnd } from '../core/reports.js';
import { runwayText } from './forecast/view.js';
import { money, txRow, progress } from './ui.js';
import { monthlySummary } from '../core/summary.js';
import { dueItems } from '../core/recurring.js';
import { todayISO, monthOf, formatMonth, formatDate, addMonths, diffDays } from '../core/dates.js';

export async function renderHome(main, ctx) {
  const repo = ctx.repo;
  const settings = repo.get('settings', 'settings');
  const lastBackupAt = await ctx.meta.get('lastBackupAt');
  const status = backupStatus({ lastBackupAt, changesSinceBackup: repo.changesSinceBackup, reminderDays: settings.backupReminderDays });
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
  const storageNoticeSeen = await ctx.meta.get('storageNoticeSeen');
  const lk = lookups(repo);
  const today = todayISO();
  const fmt = (v) => money(v, 'MYR', lk.currencies);

  const alerts = [];
  if (status.due) {
    alerts.push(h('div', { class: 'alert alert-warning', role: 'status' }, icon('alert'),
      h('p', { class: 'grow', text: `${status.reason} Back up to keep your data safe.` }),
      h('button', { class: 'btn btn-text', type: 'button', text: 'Back up', onClick: async () => { if (await exportFlow(ctx)) ctx.rerender(); } })));
  }
  // Shown once: regular backups are the real protection, and the backup reminder covers that.
  if (!persisted && !storageNoticeSeen) {
    alerts.push(h('div', { class: 'alert alert-warning', role: 'status' }, icon('alert'),
      h('p', { class: 'grow', text: 'This browser may clear FinTrack’s storage when space runs low. Open it from your home-screen icon and keep regular backups.' }),
      h('button', { class: 'btn btn-text', type: 'button', text: 'Got it', onClick: async () => { await ctx.meta.set({ storageNoticeSeen: true }); ctx.rerender(); } })));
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

  const base = projectCashflow({ ...p.runway.input, scenario: 'base' });
  const commit = commitmentsStatus(repo, today, p.commitments);

  mount(main, h('div', { class: 'stack' },
    ...alerts,
    h('div', { class: 'dash' },
      statusTile(p, fmt, base),
      freeCashTile(repo, p, fmt, today),
      runwayTile(p, fmt),
      reserveTile(p, fmt),
      timelineTile(repo, p, today, dueOf),
      curveTile(base, fmt),
      commitmentsTile(commit, fmt),
      netWorthTile(repo, p, fmt, today),
      babyTile(p, fmt, today),
      goalsTile(p, fmt),
      monthTile(summary, p, fmt, month, owedToYou),
      due.length > 0 && dueTile(due, today)),
    h('section', { class: 'stack-sm' },
      h('div', { class: 'group-head' }, h('h2', { text: 'Recent' }), h('a', { class: 'btn btn-text', href: '#/transactions', text: 'All' })),
      recent.length
        ? h('ul', { class: 'list' }, recent.map((t) => txRow(t, lk)))
        : h('div', { class: 'card stack-sm' }, h('p', { class: 'muted', text: 'No transactions yet.' }),
          h('div', {}, h('a', { class: 'btn btn-primary btn-sm', href: '#/transactions/new' }, icon('plus'), 'Add transaction')))),
    h('p', { class: 'small muted footnote' }, icon('shield'), ` Encrypted on this device · Last backup ${lastBackupAt ? formatDateTime(lastBackupAt) : 'never'}`)));
}

// ---- Dashboard tiles: a picture first, the exact number beside it.
const tile = (cls, href, title, ...body) => h(href ? 'a' : 'section', { class: `tile ${cls}`, ...(href ? { href } : {}) },
  h('div', { class: 'tile-head' }, h('span', { text: title }), href && icon('chevron')), ...body);

// The headline: safe / needs attention / action needed, why, and what to do. Based on the emergency reserve
// (survival spending, baby fund kept separate); cash running short in the base forecast also needs action.
export function securityStatus(p, base) {
  const rs = p.reserve;
  const perMonth = rs.target && rs.targetMonths ? rs.target / rs.targetMonths : 0;
  const covers = perMonth > 0 ? rs.emergencyCash / perMonth : null;
  const short = base?.months.find((m) => m.closing < 0);
  if (!rs.target) return { level: 'none', covers };
  if (rs.status === 'short' || short) return { level: 'action', covers, shortMonth: short?.month };
  if (rs.status === 'minimum') return { level: 'attention', covers };
  return { level: 'safe', covers };
}

function statusTile(p, fmt, base) {
  const st = securityStatus(p, base);
  const rs = p.reserve;
  const m = (v) => `${v.toFixed(1)} months`;
  const text = {
    none: ['Getting started', 'Add your loans, bills and a budget for food and household, and FinTrack will tell you how safe your cash is.'],
    safe: ['You’re safe', `Your emergency cash covers ${m(st.covers)} of essentials with no contract, above your ${rs.targetMonths}-month target. The baby fund is kept separate.`],
    attention: ['Doing fine, keep building', `Emergency cash covers ${m(st.covers)} of essentials: above the ${rs.minMonths}-month minimum. ${fmt(rs.toTarget)} more reaches ${rs.targetMonths} months; nothing to do right now.`],
    action: st.shortMonth && rs.status !== 'short'
      ? ['Action needed', `Cash runs short in ${formatMonth(st.shortMonth)} on current plans. Check the forecast: move a big cost, cut back, or line up the next contract.`]
      : ['Action needed', `Emergency cash covers ${st.covers != null ? m(st.covers) : 'less than you need'} of essentials, below your ${rs.minMonths}-month minimum (${fmt(rs.shortBy)} short). Hold off big spending and line up the next contract${p.tiers[2] > 0 ? `; ${fmt(p.tiers[2])} in savings and investments could be drawn on` : ''}.`]
  }[st.level];
  return h('section', { class: `tile t-status st-${st.level}` },
    h('div', { class: 'st-head' }, h('span', { class: 'st-dot' }), h('strong', { class: 'st-title', text: text[0] })),
    h('p', { class: 'st-body', text: text[1] }),
    h('div', { class: 'btn-row' },
      h('a', { class: 'btn btn-secondary btn-sm', href: '#/forecast' }, 'Can I sign off?'),
      h('a', { class: 'btn btn-secondary btn-sm', href: '#/whatif' }, 'What if I spend…')));
}

// Total cash isn't free-to-spend cash: some is set aside for goals, some is needed until the next payment.
function freeCashTile(repo, p, fmt, today) {
  const c = splitContext(repo, today, { p });
  const pending = incomeToSplit(repo, today);
  const setAside = Math.max(0, c.cash - c.freeNow);
  const living = Math.min(c.gapNeed, Math.max(0, c.freeNow));
  const free = Math.max(0, c.freeNow - c.gapNeed);
  const gapLabel = c.gap.date ? `until ${formatDate(c.gap.date, { day: 'numeric', month: 'short' })}` : `${c.gap.months} months`;
  return tile('t-free', pending.length ? `#/allocate/new?tx=${pending[0].tx.id}` : '#/allocate', 'Cash ≠ free to spend',
    h('div', { class: 'tile-big-row' },
      h('span', { class: 'tile-big amount', text: fmt(free) }), h('span', { class: 'tx-sub', text: `free of ${fmt(c.cash)}` })),
    c.cash > 0 && stackedBar({
      segments: [
        { label: 'Set aside', value: setAside, color: 'var(--series-1)' },
        { label: 'Living', value: living, color: 'var(--series-2)' },
        { label: 'Free', value: free, color: 'var(--series-4)' }],
      format: fmt, ariaLabel: `Cash ${fmt(c.cash)}: ${fmt(setAside)} set aside for goals, ${fmt(living)} for living costs ${gapLabel}, ${fmt(free)} free to spend`
    }),
    h('div', { class: 'tile-stats' },
      stat('Set aside for goals', fmt(setAside)),
      stat(`Living costs ${gapLabel}`, fmt(living), living < c.gapNeed ? 'neg' : '')),
    living < c.gapNeed && h('p', { class: 'tx-sub tone-warning', text: `${fmt(c.gapNeed - living)} short of living costs ${gapLabel}` }),
    pending.length > 0 && h('p', { class: 'tx-sub' }, h('strong', { text: `${fmt(pending[0].amountMinor)} received ${formatDate(pending[0].tx.date, { day: 'numeric', month: 'short' })} isn’t split yet` }), pending.length > 1 ? ` (+${pending.length - 1} more)` : '', ' · tap to split'));
}

function runwayTile(p, fmt) {
  const r = p.runway;
  return tile('t-runway', '#/forecast', 'No-contract runway',
    runwayGauge({ value: r.obligations, beyond: r.beyondHorizon, min: p.reserve.minMonths, target: p.reserve.targetMonths, label: `If no new contract comes, cash lasts ${runwayText(r)}` }),
    h('div', { class: 'tile-stats' },
      stat('Cash today', fmt(p.cash.total)),
      stat('Survival budget', runwayText(p.survivalRunway)),
      p.tiers[2] > 0 && stat('Could sell', fmt(p.tiers[2]), 'muted')),
    p.cash.missingFx.length > 0 && h('p', { class: 'tx-sub tone-warning', text: `Not counted (no exchange rate): ${p.cash.missingFx.map((a) => a.name).join(', ')}` }));
}

function reserveTile(p, fmt) {
  const rs = p.reserve;
  const word = { short: 'Short', minimum: 'Minimum', comfortable: 'Comfortable' }[rs.status];
  return tile(`t-reserve rs-${rs.status}`, '#/forecast', 'Emergency reserve',
    h('div', { class: 'tile-big' }, h('span', { class: `rs-word rs-${rs.status}`, text: rs.target ? word : '—' })),
    rs.target ? reserveMeter({ cash: rs.emergencyCash, minimum: rs.minimum, target: rs.target, fmt, minMonths: rs.minMonths, targetMonths: rs.targetMonths }) : h('p', { class: 'tx-sub', text: 'Add loans, bills or a budget to size your reserve.' }),
    rs.target > 0 && h('p', { class: 'tx-sub', text: rs.status === 'short' ? `${fmt(rs.shortBy)} short of ${rs.minMonths} months of essentials` : rs.status === 'minimum' ? `${fmt(rs.toTarget)} more for ${rs.targetMonths} months` : `${fmt(rs.aboveTarget)} above ${rs.targetMonths} months` }),
    rs.earmarked > 0 && h('p', { class: 'tx-sub muted', text: `${fmt(rs.earmarked)} for the baby fund and other goals is kept separate` }));
}

function timelineTile(repo, p, today, dueOf) {
  const start = monthOf(today);
  const contracts = repo.all('contracts').filter((c) => c.status !== 'cancelled' && c.startDate && c.endDate);
  const open = repo.all('contracts').filter((c) => ['confirmed', 'earned'].includes(c.status));
  // A foreign contract with no exchange rate can't be valued: flag it instead of plotting "0".
  const noFx = open.filter((c) => dueOf.get(c.id)?.missingFx);
  const payments = open.filter((c) => !dueOf.get(c.id)?.missingFx)
    .map((c) => ({ date: c.expectedPayDate < today ? today : c.expectedPayDate, amount: dueOf.get(c.id)?.dueBase || 0, overdue: c.expectedPayDate < today }));
  const w = p.work;
  const status = w.onboard ? `Onboard until ${formatDate(w.onboard.endDate, { day: 'numeric', month: 'short' })}`
    : w.leaveSince ? `On leave ${diffDays(w.leaveSince, today)} days` : 'Work status';
  return tile('t-timeline', '#/contracts', `${status}${w.next ? ` · next starts ${formatDate(w.next.startDate, { day: 'numeric', month: 'short' })}` : ''}`,
    // Show at least 6 months, stretching up to 9 so the baby's due date is on the timeline.
    workTimeline({ start, months: timelineMonths(today, p.baby?.goal.targetDate), contracts, payments, babyDate: p.baby?.goal.targetDate, today, monthLabel: (m) => formatMonth(m, 'short').split(' ')[0],
      label: `Next 6 months: ${contracts.length} contract periods, ${payments.length} expected payments${p.baby?.goal.targetDate ? ', baby due ' + formatDate(p.baby.goal.targetDate) : ''}` }),
    h('ul', { class: 'chart-legend tl-legend' },
      h('li', {}, h('span', { class: 'key-swatch tl-k-work' }), 'Working'),
      h('li', {}, h('span', { class: 'key-dot tl-k-pay' }), 'Payment due'),
      p.baby?.goal.targetDate && h('li', {}, h('span', { class: 'key-line tl-k-baby' }), 'Baby due'),
      h('li', {}, h('span', { class: 'key-line tl-k-today' }), 'Today')),
    noFx.length > 0 && h('p', { class: 'tx-sub tone-warning', text: `Not shown (no exchange rate): ${noFx.map((c) => `${c.title} (${c.currency})`).join(', ')}` }));
}

function timelineMonths(today, babyDate) {
  if (!babyDate || babyDate < today) return 6;
  const span = (Number(babyDate.slice(0, 4)) - Number(today.slice(0, 4))) * 12 + Number(babyDate.slice(5, 7)) - Number(today.slice(5, 7)) + 1;
  return Math.min(9, Math.max(6, span));
}

function curveTile(base, fmt) {
  const points = [{ label: 'Now', value: base.months[0].opening }, ...base.months.map((m) => ({ label: formatMonth(m.month, 'short'), value: m.closing }))];
  const low = base.months.reduce((a, m) => (m.closing < a.closing ? m : a), base.months[0]);
  return tile('t-curve', '#/forecast', 'Cash, next 12 months',
    cashCurve({ points, fmt, label: `Projected cash over 12 months (base case). Lowest ${fmt(low.closing)} in ${formatMonth(low.month)}.` }),
    h('div', { class: 'tile-stats' },
      stat('In 12 months', fmt(base.months.at(-1).closing), base.months.at(-1).closing < 0 ? 'neg' : ''),
      stat(`Lowest · ${formatMonth(low.month, 'short')}`, fmt(low.closing), low.closing < 0 ? 'neg' : '')));
}

function commitmentsTile(st, fmt) {
  const COLORS = { loan: 'var(--series-1)', bill: 'var(--series-2)', budget: 'var(--series-3)', saving: 'var(--series-4)' };
  return tile('t-commit', '#/commitments', 'Monthly commitments',
    h('div', { class: 'tile-big amount', text: st.total ? fmt(st.total) : '—' }),
    st.total > 0 && stackedBar({ segments: st.groups.map((g) => ({ label: g.label.split(' ')[0], value: g.total, color: COLORS[g.kind] })), format: fmt, ariaLabel: `Monthly commitments ${fmt(st.total)}: ${st.groups.map((g) => `${g.label} ${fmt(g.total)}`).join(', ')}` }),
    st.payableCount > 0 && h('p', { class: 'tx-sub', text: `${st.paidCount}/${st.payableCount} paid this month${st.stillToPay ? ` · ${fmt(st.stillToPay)} to go` : ''}` }));
}

function netWorthTile(repo, p, fmt, today) {
  // Trend over up to 6 months, starting from the first month that has data.
  const firstDate = repo.all('transactions').reduce((m, t) => (!t.deleted && (!m || t.date < m) ? t.date : m), null);
  const months = [5, 4, 3, 2, 1].map((n) => addMonths(monthOf(today), -n)).filter((m) => firstDate && monthEnd(m) >= firstDate);
  const series = [...months.map((m) => ({ label: formatMonth(m, 'short'), value: netWorthAt(repo, monthEnd(m)).netWorth })), { label: 'Now', value: p.sheet.netWorth }];
  const hasHistory = series.length >= 2;
  const change = hasHistory ? p.sheet.netWorth - series.at(-2).value : 0;
  const total = p.tiers[1] + p.tiers[2] + p.tiers[3];
  const seg = (v, cls) => { const sp = h('span', { class: cls }); sp.style.flexGrow = String(total ? v / total : 0); return sp; };
  const pct = (v) => (total ? `${Math.round((v / total) * 100)}%` : '—');
  return tile('t-networth', '#/wealth', 'Net worth',
    h('div', { class: 'tile-big-row' },
      h('span', { class: 'tile-big amount', text: fmt(p.sheet.netWorth) }),
      change !== 0 && hasHistory && h('span', { class: `delta ${change > 0 ? 'up' : 'down'}`, text: `${change > 0 ? '+' : '−'}${compact(Math.abs(change) / 100)} this month` })),
    hasHistory && cashCurve({ points: series, fmt, zero: false, label: `Net worth over the last 6 months, now ${fmt(p.sheet.netWorth)}` }),
    total > 0 && h('div', { class: 'tier-bar', role: 'img', 'aria-label': `What you own: cash ${pct(p.tiers[1])}, sellable ${pct(p.tiers[2])}, locked ${pct(p.tiers[3])}` }, seg(p.tiers[1], 'tier-1'), seg(p.tiers[2], 'tier-2'), seg(p.tiers[3], 'tier-3')),
    total > 0 && h('ul', { class: 'chart-legend' },
      h('li', {}, h('span', { class: 'key-swatch tier-1' }), `Cash ${pct(p.tiers[1])}`),
      h('li', {}, h('span', { class: 'key-swatch tier-2' }), `Sellable ${pct(p.tiers[2])}`),
      h('li', {}, h('span', { class: 'key-swatch tier-3' }), `Locked ${pct(p.tiers[3])}`)));
}

function babyTile(p, fmt, today) {
  const b = p.baby;
  if (!b) return tile('t-baby', '#/goals/new?type=baby', 'Baby', h('p', { class: 'tx-sub', text: 'Set up the Baby Fund with a cost plan and due date.' }));
  const months = b.goal.targetDate ? Math.max(0, Math.round(diffDays(today, b.goal.targetDate) / 30.4)) : null;
  return tile('t-baby', `#/goals/${b.goal.id}`, `Baby${b.goal.targetDate ? ` · ${formatMonth(monthOf(b.goal.targetDate), 'short')}` : ''}`,
    h('div', { class: 'tile-big-row' },
      h('span', { class: 'tile-big', text: months != null ? `${months}` : '—' }), h('span', { class: 'tx-sub', text: months === 1 ? 'month to go' : 'months to go' })),
    progress(b.pct, b.onTrack === false ? 'near' : 'ok'),
    h('p', { class: 'tx-sub', text: `${fmt(b.funded)} of ${fmt(b.target)}${b.requiredMonthly ? ` · ${fmt(b.requiredMonthly)}/month` : ''}` }));
}

// Every goal's progress at a glance.
function goalsTile(p, fmt) {
  const rows = p.goals.rows.filter((r) => !r.goal.archived).sort((a, b) => (a.goal.priority ?? 0) - (b.goal.priority ?? 0));
  if (!rows.length) return tile('t-goals', '#/goals/new', 'Goals', h('p', { class: 'tx-sub', text: 'Add an emergency fund or another goal to track it here.' }));
  return tile('t-goals', '#/goals', 'Goals',
    h('ul', { class: 'goal-bars' }, rows.slice(0, 5).map((r) => h('li', {},
      h('div', { class: 'row-between' },
        h('span', { class: 'goal-name', text: r.goal.name }),
        h('span', { class: 'amount tx-sub', text: `${Math.round(r.pct * 100)}%` })),
      progress(r.pct, r.onTrack === false ? 'near' : 'ok'),
      h('span', { class: 'tx-sub amount', text: `${fmt(r.funded)} of ${fmt(r.target)}` })))),
    rows.length > 5 && h('p', { class: 'tx-sub', text: `+${rows.length - 5} more` }));
}

function monthTile(summary, p, fmt, month, owedToYou) {
  const max = Math.max(summary.income, summary.expenses, 1);
  const bar = (v, cls) => { const b = h('span', { class: `mbar ${cls}` }); b.style.width = `${(v / max) * 100}%`; return b; };
  return tile('t-month', `#/review?month=${month}`, formatMonth(month),
    h('div', { class: 'mbars' },
      h('span', { class: 'mlabel', text: 'In' }), h('span', { class: 'mtrack' }, bar(summary.income, 'in')), h('span', { class: 'amount', text: fmt(summary.income) }),
      h('span', { class: 'mlabel', text: 'Out' }), h('span', { class: 'mtrack' }, bar(summary.expenses, 'out')), h('span', { class: 'amount', text: fmt(summary.expenses) })),
    h('div', { class: 'tile-stats' },
      stat('Saved (12 mo)', p.trailing.savingsRate == null ? '—' : `${Math.round(p.trailing.savingsRate * 100)}%`),
      stat('Avg income (12 mo)', p.trailing.avgMonthlyIncome ? fmt(p.trailing.avgMonthlyIncome) : '—'),
      owedToYou > 0 && stat('Owed to you', fmt(owedToYou))));
}

// Bills to confirm in one tap (due now, or coming within 3 days).
function dueTile(due, today) {
  return tile('t-due', '#/recurring', 'Bills to confirm',
    h('ul', { class: 'due-list' }, due.slice(0, 5).map(({ template: t, dueDate }) => h('li', {},
      h('a', { href: `#/transactions/new?template=${t.id}&due=${dueDate}&return=home` },
        h('span', { class: 'grow', text: t.name }),
        h('span', { class: `chip-state ${dueDate < today ? 'bad' : ''}`, text: dueDate <= today ? `Due ${formatDate(dueDate, { day: 'numeric', month: 'short' })}` : `Upcoming ${formatDate(dueDate, { day: 'numeric', month: 'short' })}` }),
        h('span', { class: 'btn btn-text', text: 'Confirm' }))))));
}

const stat = (label, value, cls = '') => h('div', { class: 'stat' }, h('span', { class: 'stat-label', text: label }), h('span', { class: `stat-value amount ${cls}`, text: value }));

export function renderMore(main) {
  mount(main, h('ul', { class: 'list' },
    SECONDARY.map(([id, label, ic]) => h('li', {},
      h('a', { class: 'list-item', href: `#/${id}` }, icon(ic), h('span', { class: 'grow', text: label }), icon('chevron'))))));
}
