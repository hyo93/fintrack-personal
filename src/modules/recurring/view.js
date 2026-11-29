// Recurring: due items to confirm, upcoming, and templates (D6: never auto-posted).
import { h, mount, icon } from '../../components/dom.js';
import { toast, confirmDialog } from '../../components/feedback.js';
import { todayISO, formatDate } from '../../core/dates.js';
import { dueItems, FREQUENCIES } from '../../core/recurring.js';
import { TX_TYPES } from '../../core/ledger.js';
import { lookups, skipDue, saveTemplate, commitmentsFor } from '../finance.js';
import { money, emptyState } from '../ui.js';
import { COMMITMENT_GROUPS } from '../../core/commitments.js';

const amountOf = (t) => {
  const e = t.transactionTemplate;
  return e.amountMinor ?? (e.lines || []).reduce((s, l) => s + (l.amountMinor || 0), 0);
};

export function renderRecurring(main, ctx) {
  const repo = ctx.repo;
  const lk = lookups(repo);
  const today = todayISO();
  const templates = repo.all('recurringTemplates');
  const due = dueItems(templates, repo.all('transactions'), today, { aheadDays: 0 });
  // Same rules as "Due now" (skips confirmed and skipped dates), just looking ahead.
  const upcoming = dueItems(templates, repo.all('transactions'), today, { aheadDays: 30, lookbackDays: 0 })
    .filter((i) => i.dueDate > today);

  const currency = (t) => lk.accounts.get(t.transactionTemplate.accountId)?.currency || 'MYR';
  const amountText = (t) => money(amountOf(t), currency(t), lk.currencies);
  const describe = (t) => `${TX_TYPES[t.transactionTemplate.type]} · ${lk.accounts.get(t.transactionTemplate.accountId)?.name || 'No account'}`;

  const commitments = commitmentsCard(repo, lk);
  if (!templates.length) {
    return mount(main, h('div', { class: 'stack' }, commitments, emptyState({
      ic: 'repeat', title: 'No recurring bills yet',
      body: 'Utilities, insurance, allowances, subscriptions, salary. Add one with “Repeat this” on any new transaction, and FinTrack lists each due date here for you to confirm.',
      action: h('a', { class: 'btn btn-primary', href: '#/transactions/new?repeat=1' }, icon('plus'), 'New recurring item')
    })));
  }

  const dueList = due.length
    ? h('ul', { class: 'list' }, due.map(({ template: t, dueDate, overdueDays }) => h('li', {},
      h('div', { class: 'list-item' },
        h('div', { class: 'grow' },
          h('div', { class: 'tx-title', text: t.name }),
          h('div', { class: 'tx-sub', text: `${formatDate(dueDate)}${overdueDays ? ` · ${overdueDays} day${overdueDays > 1 ? 's' : ''} ago` : ' · today'} · ${amountText(t)}` })),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn btn-text', type: 'button', text: 'Skip', onClick: async () => { await skipDue(repo, t.id, dueDate); toast(`Skipped ${t.name} for ${formatDate(dueDate)}`); ctx.rerender(); } }),
          h('a', { class: 'btn btn-primary btn-sm', href: `#/transactions/new?template=${t.id}&due=${dueDate}&return=recurring`, text: 'Confirm' }))))))
    : h('p', { class: 'muted small', text: 'All caught up.' });

  const upList = upcoming.length
    ? h('ul', { class: 'list' }, upcoming.map(({ template: t, dueDate }) => h('li', {},
      h('div', { class: 'list-item' },
        h('div', { class: 'grow' }, h('div', { class: 'tx-title', text: t.name }), h('div', { class: 'tx-sub', text: formatDate(dueDate) })),
        h('span', { class: 'amount', text: amountText(t) })))))
    : h('p', { class: 'muted small', text: 'Nothing due in the next 30 days.' });

  const templateRow = (t) => {
    const s = t.schedule;
    const freq = s.freq === 'every_n_months' ? `Every ${s.interval} months` : FREQUENCIES[s.freq];
    return h('li', {},
      h('div', { class: `list-item ${t.active ? '' : 'is-void'}` },
        h('div', { class: 'grow' },
          h('div', { class: 'tx-title', text: t.name }),
          h('div', { class: 'tx-sub', text: `${freq} · ${describe(t)} · ${amountText(t)}${t.active ? '' : ' · Paused'}` })),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn btn-text', type: 'button', text: t.active ? 'Pause' : 'Resume',
            onClick: async () => { await saveTemplate(repo, { ...t, entry: t.transactionTemplate, active: !t.active }); ctx.rerender(); } }),
          h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Delete ${t.name}`, onClick: async () => {
            const ok = await confirmDialog({ title: `Delete “${t.name}”?`, body: 'Transactions already confirmed stay. Future due dates stop appearing.', confirmLabel: 'Delete', danger: true });
            if (ok) { await repo.remove('recurringTemplates', t.id); ctx.rerender(); }
          } }, icon('trash')))));
  };

  mount(main, h('div', { class: 'stack' },
    commitments,
    h('section', { class: 'stack-sm' }, h('div', { class: 'group-head' }, h('h2', { text: 'Due now' }), due.length > 0 && h('span', { class: 'badge badge-warn', text: String(due.length) })), dueList),
    h('section', { class: 'stack-sm' }, h('div', { class: 'group-head' }, h('h2', { text: 'Next 30 days' })), upList),
    h('section', { class: 'stack-sm' },
      h('div', { class: 'group-head' }, h('h2', { text: 'All recurring' }), h('a', { class: 'btn btn-text', href: '#/transactions/new?repeat=1' }, icon('plus'), 'New')),
      h('ul', { class: 'list' }, templates.map(templateRow)))));
}

// Every monthly commitment in one place: loans, fixed bills, budgets and savings plans.
const SOURCE_LINK = { loan: (id) => `#/accounts/${id}`, budget: () => '#/budget', goal: (id) => `#/goals/${id}`, template: () => null };

function commitmentsCard(repo, lk) {
  const c = commitmentsFor(repo);
  const fmt = (v) => money(v, 'MYR', lk.currencies);
  if (!c.groups.length) {
    return h('section', { class: 'card stack-sm', id: 'commitments' },
      h('h2', { text: 'Monthly commitments' }),
      h('p', { class: 'small muted', text: 'Add loans with their monthly instalment, recurring bills, a monthly budget or a goal plan, and the total you’re committed to each month appears here.' }));
  }
  return h('section', { class: 'card stack-sm commitments', id: 'commitments' },
    h('div', { class: 'row-between' }, h('h2', { text: 'Monthly commitments' }), h('strong', { class: 'amount amount-lg', text: fmt(c.total) })),
    ...c.groups.map((g) => h('details', { class: 'more commit-group' },
      h('summary', {}, h('span', { class: 'grow', text: `${COMMITMENT_GROUPS[g.kind]} (${g.items.length})` }), h('span', { class: 'amount', text: fmt(g.total) })),
      h('ul', { class: 'commit-items' }, g.items.map((i) => {
        const href = SOURCE_LINK[i.source.type]?.(i.source.id);
        const label = h('span', { class: 'grow' }, i.label, i.note && h('span', { class: 'tx-sub', text: ` · ${i.note}` }));
        return h('li', {}, href ? h('a', { href }, label, h('span', { class: 'amount', text: fmt(i.amount) })) : h('span', { class: 'commit-row' }, label, h('span', { class: 'amount', text: fmt(i.amount) })));
      })))),
    h('p', { class: 'field-hint', text: 'Budgets show what you plan to spend; bills already listed aren’t counted again in budgets. Non-monthly bills are shown as a monthly equivalent.' }));
}
