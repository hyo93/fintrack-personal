// Recurring: due items to confirm, upcoming, and templates (D6: never auto-posted).
import { h, mount, icon, field, busy } from '../../components/dom.js';
import { toast, confirmDialog } from '../../components/feedback.js';
import { todayISO, formatDate, addMonths, monthOf } from '../../core/dates.js';
import { dueItems, FREQUENCIES } from '../../core/recurring.js';
import { TX_TYPES } from '../../core/ledger.js';
import { lookups, skipDue, saveTemplate, commitmentsFor, planFutureCost, LedgerError } from '../finance.js';
import { money, emptyState, select, accountSelect, categoryOptions } from '../ui.js';
import { parseAmount, MoneyError } from '../../core/money.js';
import { COMMITMENT_GROUPS } from '../../core/commitments.js';

const amountOf = (t) => {
  const e = t.transactionTemplate;
  return e.amountMinor ?? (e.lines || []).reduce((s, l) => s + (l.amountMinor || 0), 0);
};

export function renderRecurring(main, ctx) {
  if (ctx.params.path[0] === 'plan') return renderPlanForm(main, ctx);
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
      action: h('div', { class: 'btn-row' },
        h('a', { class: 'btn btn-primary', href: '#/transactions/new?repeat=1' }, icon('plus'), 'New recurring item'),
        h('a', { class: 'btn btn-secondary', href: '#/recurring/plan' }, icon('plus'), 'Plan future cost'))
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
      h('div', { class: 'group-head' }, h('h2', { text: 'All recurring' }),
        h('div', { class: 'btn-row' }, h('a', { class: 'btn btn-text', href: '#/recurring/plan' }, icon('plus'), 'Plan future cost'), h('a', { class: 'btn btn-text', href: '#/transactions/new?repeat=1' }, icon('plus'), 'New'))),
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
    h('div', { class: 'row-between' }, h('h2', { text: 'Monthly commitments' }), h('a', { class: 'amount amount-lg', href: '#/commitments', text: fmt(c.total) })),
    ...c.groups.map((g) => h('details', { class: 'more commit-group' },
      h('summary', {}, h('span', { class: 'grow', text: `${COMMITMENT_GROUPS[g.kind]} (${g.items.length})` }), h('span', { class: 'amount', text: fmt(g.total) })),
      h('ul', { class: 'commit-items' }, g.items.map((i) => {
        const href = SOURCE_LINK[i.source.type]?.(i.source.id);
        const label = h('span', { class: 'grow' }, i.label, i.note && h('span', { class: 'tx-sub', text: ` · ${i.note}` }));
        return h('li', {}, href ? h('a', { href }, label, h('span', { class: 'amount', text: fmt(i.amount) })) : h('span', { class: 'commit-row' }, label, h('span', { class: 'amount', text: fmt(i.amount) })));
      })))),
    h('p', { class: 'field-hint', text: 'Budgets show what you plan to spend; bills already listed aren’t counted again in budgets. Non-monthly bills are shown as a monthly equivalent.' }));
}

// Costs that start later (baby monthly costs from May 2027, delivery) go into the forecast only.
function renderPlanForm(main, ctx) {
  const repo = ctx.repo;
  const lk = lookups(repo);
  ctx.setTitle('Plan a future cost');
  const name = h('input', { class: 'input', maxlength: 60, placeholder: 'e.g. Baby monthly costs' });
  const cat = select(categoryOptions(lk.categories, 'expense', 'cat-pregnancy-baby-care'), 'cat-pregnancy-baby-care', { 'aria-label': 'Category' });
  const acc = accountSelect(lk.accounts, [...lk.accounts.values()].find((a) => a.liquid && !a.archived)?.id || '', { filter: (a) => a.class === 'asset' || a.type === 'credit_card' });
  const amount = h('input', { class: 'input', inputmode: 'decimal', placeholder: '0.00' });
  // Default: the baby's due month if there's a Baby Fund with a date, else the 1st of next month.
  const due = repo.all('goals').find((g) => g.type === 'baby' && g.targetDate && !g.archived)?.targetDate;
  const start = h('input', { class: 'input', type: 'date', value: due ? `${due.slice(0, 7)}-01` : `${addMonths(monthOf(todayISO()), 1)}-01` });
  const monthly = h('input', { type: 'checkbox', checked: true });
  const err = h('div', { class: 'form-error', role: 'alert' });
  const save = h('button', { class: 'btn btn-primary btn-block', type: 'submit', text: 'Add to forecast' });
  const form = h('form', { class: 'tx-form', novalidate: true },
    h('p', { class: 'muted small', text: 'Nothing is recorded now. The cost appears in the forecast and runway from its start date, and is due to confirm under Recurring when it arrives.' }),
    field({ label: 'Name', input: name }).el,
    h('div', { class: 'grid-2' }, field({ label: 'Amount', input: amount }).el, field({ label: 'Starts on', input: start }).el),
    h('label', { class: 'check' }, monthly, h('span', { text: 'Every month from then on (untick for a one-off cost)' })),
    field({ label: 'Category', input: cat }).el,
    field({ label: 'Paid from', input: acc }).el,
    err, h('div', { class: 'form-actions' }, save));
  form.onsubmit = busy(save, async (e) => {
    e.preventDefault();
    err.textContent = '';
    try {
      await planFutureCost(repo, { name: name.value, categoryId: cat.value, accountId: acc.value, amountMinor: parseAmount(amount.value), startDate: start.value, monthly: monthly.checked });
      ctx.navigate('#/recurring');
    } catch (ex) {
      if (ex instanceof LedgerError || ex instanceof MoneyError) err.textContent = ex.message; else throw ex;
    }
  });
  mount(main, form);
  name.focus();
}
