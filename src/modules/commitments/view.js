// Commitments: every monthly commitment in one place — see, edit, add, when each falls due, and what's paid this month.
// Pay opens the transaction form pre-filled; the owner confirms the real amount, and that's what shows as paid.
// Values still live in their own records (loan terms, recurring bills, budgets, goals), so nothing is entered twice.
import { h, mount, icon } from '../../components/dom.js';
import { toast } from '../../components/feedback.js';
import { parseAmount, toInputString } from '../../core/money.js';
import { todayISO, formatDate, formatMonth, monthOf } from '../../core/dates.js';
import { COMMITMENT_GROUPS } from '../../core/commitments.js';
import { stackedBar } from '../../components/chart.js';
import {
  lookups, commitmentsStatus, setLoanInstalment, setTemplateAmount, setBudget, setGoalPlan, saveTemplate, loanTermsFor, payAllPlan, payAllCommitments
} from '../finance.js';
import { money, select, accountSelect, categoryOptions, progress, emptyState } from '../ui.js';

const GROUP_COLOR = { loan: 'var(--series-1)', bill: 'var(--series-2)', budget: 'var(--series-3)', saving: 'var(--series-4)' };
const ADD = {
  loan: ['#/accounts/new?type=housing_loan', 'Add loan'],
  bill: ['#/transactions/new?repeat=1&return=commitments', 'Add bill'],
  saving: ['#/goals/new', 'Add savings plan']
};

export function renderCommitments(main, ctx) {
  const repo = ctx.repo;
  const lk = lookups(repo);
  const today = todayISO();
  const st = commitmentsStatus(repo, today);
  const fmt = (v) => money(v, 'MYR', lk.currencies);

  const save = async (fn, msg = 'Updated') => {
    try { await fn(); toast(msg); ctx.rerender(); } catch (e) { toast(e.message, { type: 'error' }); }
  };

  const amountInput = (value, onSave, label) => {
    const input = h('input', { class: 'input commit-amount', inputmode: 'decimal', value: toInputString(value), 'aria-label': label });
    input.addEventListener('change', () => {
      let v;
      try { v = parseAmount(input.value); } catch (e) { toast(e.message, { type: 'error' }); return; }
      if (v == null) { input.value = toInputString(value); return; }
      save(() => onSave(v));
    });
    return input;
  };

  const stateChip = (i) => {
    switch (i.state) {
      case 'paid': return h('span', { class: 'chip-state ok', title: `Confirmed this month: ${fmt(i.paid)}` }, icon('check'), i.kind === 'saving' ? 'Set aside' : `Paid ${fmt(i.paid)}`);
      case 'overdue': return h('span', { class: 'chip-state bad' }, dueText({ nextDue: i.dueDate }));
      case 'due': return h('span', { class: 'chip-state' }, i.dueDate ? dueText({ nextDue: i.dueDate }) : 'This month');
      case 'over': return h('span', { class: 'chip-state bad' }, 'Over budget');
      default: return null;
    }
  };

  const row = (i) => {
    let edit;
    let action = null;
    let extra = null;
    // Inline edits are in MYR; foreign-currency items are edited on their own page so amounts aren't mixed up.
    const accCurrency = i.source.type === 'loan' ? lk.accounts.get(i.source.id)?.currency
      : i.source.type === 'template' ? lk.accounts.get(i.template?.transactionTemplate.accountId)?.currency : 'MYR';
    const fixedText = h('span', { class: 'amount', text: fmt(i.amount) });
    if (i.source.type === 'loan') {
      edit = accCurrency === 'MYR' ? amountInput(i.amount, (v) => setLoanInstalment(repo, i.source.id, v), `${i.label} instalment`) : fixedText;
      const payFrom = loanTermsFor(repo, i.source.id)?.paymentAccountId;
      if (i.state !== 'paid') action = h('a', { class: 'btn btn-text', href: `#/transactions/new?type=debt&to=${i.source.id}${payFrom ? `&account=${payFrom}` : ''}&amount=${i.amount}&return=commitments`, text: 'Pay' });
    } else if (i.source.type === 'template') {
      const single = (i.template?.transactionTemplate.lines || [null]).length <= 1;
      edit = single && !i.note && accCurrency === 'MYR' ? amountInput(i.amount, (v) => setTemplateAmount(repo, i.source.id, v), `${i.label} amount`) : fixedText;
      if (i.state === 'due' || i.state === 'overdue') action = h('a', { class: 'btn btn-text', href: `#/transactions/new?template=${i.source.id}&due=${i.dueDate}&return=commitments`, text: 'Pay' });
      extra = h('button', { class: 'icon-btn', type: 'button', title: 'Stop this bill', 'aria-label': `Stop ${i.label}`, onClick: () => save(() => saveTemplate(repo, { ...i.template, entry: i.template.transactionTemplate, active: false }), `${i.label} stopped`) }, icon('x'));
    } else if (i.source.type === 'budget') {
      edit = amountInput(i.amount, (v) => setBudget(repo, monthOf(today), i.source.id, v), `${i.label} budget`);
      extra = h('div', { class: 'commit-progress' }, progress(i.amount ? i.paid / i.amount : 0, i.state === 'over' ? 'over' : i.paid / i.amount >= 0.9 ? 'near' : 'ok'),
        h('span', { class: 'tx-sub', text: `${fmt(i.paid)} spent this month` }));
    } else if (i.source.type === 'goal') {
      edit = amountInput(i.amount, (v) => setGoalPlan(repo, i.source.id, v), `${i.label} monthly plan`);
      if (i.state !== 'paid') action = h('a', { class: 'btn btn-text', href: `#/goals/${i.source.id}`, text: 'Set aside' });
    }
    return h('li', { class: `commit-row-item state-${i.state || 'none'}` },
      h('div', { class: 'commit-main' },
        h('span', { class: 'grow commit-name' }, i.label, i.note && h('span', { class: 'tx-sub', text: ` · ${i.note}` })),
        h('span', { class: 'commit-status' }, stateChip(i), action), edit, i.source.type === 'template' ? extra : null),
      i.source.type === 'budget' ? extra : null);
  };

  const addBudget = () => {
    const used = new Set(st.items.filter((i) => i.source.type === 'budget').map((i) => i.source.id));
    const cat = select([['', 'Category…'], ...categoryOptions(lk.categories, 'expense').filter(([id]) => !used.has(id))], '', { 'aria-label': 'Budget category' });
    const amt = h('input', { class: 'input commit-amount', inputmode: 'decimal', placeholder: '0.00', 'aria-label': 'Budget amount' });
    const go = () => {
      if (!cat.value) return;
      let v;
      try { v = parseAmount(amt.value); } catch (e) { return toast(e.message, { type: 'error' }); }
      if (!v) return;
      save(() => setBudget(repo, monthOf(today), cat.value, v), 'Budget added');
    };
    amt.addEventListener('change', go);
    cat.addEventListener('change', () => amt.focus());
    return h('div', { class: 'commit-add-budget' }, cat, amt);
  };

  // Pay all: choose the account once, then tap a Pay all button (everything, loans, or bills) and tap again to confirm.
  const PAY_KEY = 'fintrack.payAllAccount';
  const redraws = [];
  const payFrom = (() => {
    if (!st.stillToPay) return null;
    let saved = null;
    try { saved = localStorage.getItem(PAY_KEY); } catch { /* storage may be blocked */ }
    const payFroms = st.items.filter((i) => i.source.type === 'loan').map((i) => loanTermsFor(repo, i.source.id)?.paymentAccountId).filter(Boolean);
    const usable = (a) => a && !a.archived && a.class === 'asset' && ['bank', 'cash', 'ewallet'].includes(a.type);
    const start = [saved, payFroms[0]].find((id) => usable(lk.accounts.get(id))) || '';
    const sel = accountSelect(lk.accounts, start, { filter: usable, placeholder: 'Pay from…', 'aria-label': 'Pay from account' });
    sel.addEventListener('change', () => { try { localStorage.setItem(PAY_KEY, sel.value); } catch { /* ignore */ } redraws.forEach((f) => f()); });
    return sel;
  })();
  const PAY_WORD = { loan: 'loans', template: 'bills' };
  const payAllButton = (only = null) => {
    if (!payFrom) return null;
    const btn = h('button', { class: only ? 'btn btn-secondary pay-group' : 'btn btn-primary', type: 'button' });
    let armed = false;
    const draw = () => {
      const plan = payFrom.value ? payAllPlan(repo, payFrom.value, today, { only }) : null;
      btn.hidden = Boolean(only) && !plan?.count;
      btn.disabled = !plan?.count;
      const what = only ? `Pay all ${PAY_WORD[only]}` : 'Pay all';
      btn.textContent = !payFrom.value ? (only ? `${what}: choose an account above` : 'Pay all') : armed ? `Confirm: pay ${fmt(plan.total)}` : `${what} · ${fmt(plan.total)}`;
    };
    redraws.push(() => { armed = false; draw(); });
    btn.addEventListener('click', async () => {
      if (!armed) { armed = true; draw(); return; }
      btn.disabled = true;
      try {
        const r = await payAllCommitments(repo, payFrom.value, today, { only });
        toast(r.failed.length ? `Paid ${r.paid}; ${r.failed.length} couldn’t be paid: ${r.failed[0]}` : `Paid ${r.paid} · ${fmt(r.total)}`, r.failed.length ? { type: 'error' } : {});
        ctx.rerender();
      } catch (e) { toast(e.message, { type: 'error' }); armed = false; draw(); }
    });
    draw();
    return btn;
  };
  const skippedNote = () => {
    const note = h('span', { class: 'tx-sub' });
    const draw = () => { const plan = payFrom.value ? payAllPlan(repo, payFrom.value, today) : null; note.textContent = plan?.skipped.length ? `Pay these one by one (other currency): ${plan.skipped.join(', ')}` : ''; };
    redraws.push(draw);
    draw();
    return note;
  };

  const group = (g) => h('section', { class: 'card commit-group-card' },
    h('div', { class: 'row-between' },
      h('h2', {}, h('span', { class: 'key-swatch' }), COMMITMENT_GROUPS[g.kind]),
      h('strong', { class: 'amount', text: fmt(g.total) })),
    h('ul', { class: 'commit-list' }, g.items.map((i) => row(st.items.find((x) => x.source.type === i.source.type && x.source.id === i.source.id) || i))),
    (g.kind === 'loan' || g.kind === 'bill') && payAllButton(g.kind === 'loan' ? 'loan' : 'template'),
    g.kind === 'budget' ? addBudget() : ADD[g.kind] && h('a', { class: 'btn btn-text', href: ADD[g.kind][0] }, icon('plus'), ADD[g.kind][1]));

  const groupsShown = ['loan', 'bill', 'budget', 'saving'].map((k) => st.groups.find((g) => g.kind === k) || { kind: k, items: [], total: 0 });
  // Swatch colour per group (fixed order, never by rank).
  const cards = groupsShown.map(group);
  cards.forEach((c, idx) => { c.querySelector('.key-swatch').style.background = GROUP_COLOR[groupsShown[idx].kind]; });

  const paidRatio = st.payableCount ? st.paidCount / st.payableCount : 0;

  mount(main, h('div', { class: 'stack' },
    h('section', { class: 'card commit-hero' },
      h('div', {},
        h('div', { class: 'row-between tx-sub' }, h('span', { text: 'Committed every month' }), h('span', { text: formatMonth(monthOf(today)) })),
        h('div', { class: 'amount amount-xl', text: fmt(st.total) }),
        h('div', { class: 'amount commit-left', text: st.stillToPay ? `${fmt(st.stillToPay)} still to pay` : st.payableCount ? 'All paid' : '' })),
      st.total > 0 && stackedBar({ segments: groupsShown.filter((g) => g.total).map((g) => ({ label: COMMITMENT_GROUPS[g.kind], value: g.total, color: GROUP_COLOR[g.kind] })), format: fmt, ariaLabel: 'Monthly commitments by group' }),
      st.payableCount > 0 && h('div', { class: 'stack-sm' },
        progress(paidRatio, 'ok'),
        h('span', { class: 'tx-sub', text: `${st.paidCount} of ${st.payableCount} loans and bills paid this month${st.paidTotal ? ` · ${fmt(st.paidTotal)} confirmed` : ''}` })),
      payFrom && h('div', { class: 'stack-sm' }, h('div', { class: 'pay-all' }, payFrom, payAllButton()), skippedNote())),
    !st.total && emptyState({ ic: 'repeat', title: 'Nothing committed yet', body: 'Add your loans with their monthly instalment, your fixed bills, a budget for food and household, and any monthly savings plan.' }),
    ...cards,
    h('p', { class: 'field-hint', text: 'Tap Pay to record one payment with the amount you actually paid, or Pay all to pay every loan and bill left this month at the planned amounts (change any later under Transactions). Change an amount and it’s saved straight away. Loan instalments live on the loan, bills under Recurring, budgets per month, savings plans on each goal, so nothing is counted twice. Future plans (e.g. baby costs from May 2027) appear here once they start.' })));
}


const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;

// "Due 15th" for monthly items, the next date for yearly/other schedules.
export function dueText(i) {
  if (i.dueDay) return `Due ${ordinal(i.dueDay)}`;
  if (i.nextDue) return `Due ${formatDate(i.nextDue, { day: 'numeric', month: 'short' })}`;
  return null;
}

export const nextDueItem = (items) => items.filter((i) => i.nextDue).sort((a, b) => a.nextDue.localeCompare(b.nextDue))[0] || null;
