// Goals (UI_SPECIFICATION §3.11): earmarks on real money, never extra assets.
import { h, mount, icon, field, busy } from '../../components/dom.js';
import { toast, confirmDialog } from '../../components/feedback.js';
import { parseAmount, toInputString, MoneyError } from '../../core/money.js';
import { formatDate, formatMonth } from '../../core/dates.js';
import { GOAL_TYPES } from '../../core/goals.js';
import {
  lookups, goalsState, saveGoal, setGoalSaved, allocateToGoal, releaseFromGoal, resolveOverAllocation, deleteGoal, LedgerError
} from '../finance.js';
import { money, select, accountSelect, emptyState, progress } from '../ui.js';

const ICON = { emergency: 'shield', baby: 'target', sinking: 'repeat', renovation: 'home', investment: 'trending', general: 'wallet' };

export function renderGoals(main, ctx) {
  const [first, second] = ctx.params.path;
  if (first === 'new') return renderForm(main, ctx, null);
  if (first && second === 'edit') return renderForm(main, ctx, first);
  if (first) return renderDetail(main, ctx, first);
  return renderList(main, ctx);
}

const statusLine = (r, fmt) => {
  if (r.estCompletion === 'done') return r.overshoot > 0 ? `Reached, ${fmt(r.overshoot)} over` : 'Reached';
  const parts = [];
  if (r.requiredMonthly) parts.push(`Needs ${fmt(r.requiredMonthly)}/month`);
  if (r.estCompletion) parts.push(`On pace for ${formatMonth(r.estCompletion, 'short')}`);
  else parts.push('Not on track: no monthly plan or recent saving');
  return parts.join(' · ');
};

function renderList(main, ctx) {
  const repo = ctx.repo;
  const lk = lookups(repo);
  const st = goalsState(repo);
  const fmt = (v) => money(v, 'MYR', lk.currencies);

  if (!st.rows.length) {
    return mount(main, h('div', { class: 'stack' },
      h('p', {}, h('span', { class: 'muted', text: 'Free to set aside ' }), h('strong', { class: 'amount', text: fmt(st.free) })),
      emptyState({
        ic: 'target', title: 'Set money aside for what matters',
        body: 'Emergency fund, baby fund, renovation. A goal earmarks money already in your accounts, so it never inflates your net worth or gets counted twice.',
        action: h('div', { class: 'btn-row' },
          h('a', { class: 'btn btn-primary', href: '#/goals/new?type=emergency' }, icon('shield'), 'Emergency fund'),
          h('a', { class: 'btn btn-secondary', href: '#/goals/new?type=baby' }, icon('target'), 'Baby fund'))
      })));
  }

  const card = (r) => {
    const g = r.goal;
    const bar = progress(r.pct, r.estCompletion === 'done' ? 'ok' : r.onTrack === false ? 'near' : 'ok');
    return h('li', {},
      h('a', { class: 'list-item goal', href: `#/goals/${g.id}` },
        icon(ICON[g.type] || 'target'),
        h('div', { class: 'grow stack-sm' },
          h('div', { class: 'row-between' },
            h('span', { class: 'tx-title', text: g.name }),
            h('span', { class: 'amount small' }, h('strong', { text: fmt(r.target ? r.funded : r.covered) }), r.target > 0 && h('span', { class: 'muted', text: ` / ${fmt(r.target)}` }))),
          bar,
          h('div', { class: `tx-sub ${r.onTrack === false ? 'tone-warning' : ''}`, text: [
            r.monthsCovered != null ? `Covers ${r.monthsCovered.toFixed(1)} months of essentials` : null,
            r.due ? `${g.type === 'sinking' ? 'next due' : 'by'} ${formatDate(r.due, { month: 'short', year: 'numeric' })}` : null,
            r.target ? statusLine(r, fmt) : 'Grows from income splits'].filter(Boolean).join(' · ') }),
          r.covered < r.saved && h('div', { class: 'tx-sub tone-warning', text: `${fmt(r.saved - r.covered)} set aside isn’t in the account any more` }))));
  };

  mount(main, h('div', { class: 'stack' },
    h('div', { class: 'row-between' },
      h('p', {}, h('span', { class: 'muted', text: 'Free to set aside ' }), h('strong', { class: 'amount', text: fmt(st.free) })),
      h('a', { class: 'btn btn-primary btn-sm', href: '#/goals/new' }, icon('plus'), 'New goal')),
    ...st.overAllocated.map((o) => h('div', { class: 'alert alert-warning' }, icon('alert'),
      h('p', { class: 'grow', text: `${o.account?.name}: ${money(o.allocated, o.account?.currency, lk.currencies)} set aside but only ${money(o.value, o.account?.currency, lk.currencies)} in the account.` }),
      h('button', { class: 'btn btn-text', type: 'button', text: 'Fix', onClick: async () => {
        try {
          await resolveOverAllocation(repo, o.account.id, 'prorata');
          toast('Goals reduced in proportion to match the account');
        } catch (e) { toast(e.message, { type: 'error' }); }
        ctx.rerender();
      } }))),
    h('ul', { class: 'list' }, st.rows.sort((a, b) => (a.goal.priority ?? 0) - (b.goal.priority ?? 0)).map(card)),
    h('p', { class: 'small muted', text: '“Free to set aside” is cash in your bank, cash and e-wallet accounts that no goal has claimed yet. Goals are part of your accounts, not extra money.' })));
}

function renderForm(main, ctx, id) {
  const repo = ctx.repo;
  const lk = lookups(repo);
  const prev = id ? repo.get('goals', id) : null;
  const st = goalsState(repo);
  ctx.setTitle(prev ? 'Edit goal' : 'New goal');
  const startType = prev?.type || ctx.params.query.get('type') || 'general';

  const name = h('input', { class: 'input', value: prev?.name || (startType !== 'general' ? GOAL_TYPES[startType] : ''), maxlength: 60 });
  const type = select(Object.entries(GOAL_TYPES), startType);
  const auto = h('input', { type: 'checkbox', checked: prev ? !prev.targetMinor && prev.type === 'emergency' : startType === 'emergency' });
  const months = h('input', { class: 'input', type: 'number', min: 1, max: 24, value: prev?.targetMonthsOfExpenses || 6 });
  const target = h('input', { class: 'input', inputmode: 'decimal', placeholder: '0.00', value: prev?.targetMinor ? toInputString(prev.targetMinor) : '' });
  const date = h('input', { class: 'input', type: 'date', value: prev?.targetDate || '' });
  // Cost plan: the baby fund target is the sum of what each stage will cost.
  const BABY_PLAN = ['Check-ups & scans', 'Delivery & hospital', 'Confinement (pantang)', 'Baby equipment', 'First 3 months of baby costs'];
  const plan = (prev?.costPlan?.length ? prev.costPlan : startType === 'baby' ? BABY_PLAN.map((label) => ({ label, amountMinor: 0 })) : []).map((i) => ({ ...i }));
  const planBox = h('div', { class: 'field' });
  const drawPlan = () => {
    const total = plan.reduce((s, i) => s + (i.amountMinor || 0), 0);
    mount(planBox,
      h('span', { class: 'label', text: 'Cost plan' }),
      h('ul', { class: 'split-list' }, plan.map((item, i) => {
        const label = h('input', { class: 'input', value: item.label, 'aria-label': `Cost ${i + 1} name` });
        label.addEventListener('change', () => { item.label = label.value; });
        const amt = h('input', { class: 'input split-amount', inputmode: 'decimal', placeholder: '0.00', value: item.amountMinor ? toInputString(item.amountMinor) : '', 'aria-label': `Cost ${i + 1} amount` });
        amt.addEventListener('change', () => { try { item.amountMinor = parseAmount(amt.value) || 0; } catch { item.amountMinor = 0; } drawPlan(); });
        // When it's expected and what's actually been paid: unpaid dated items go into the cash forecast.
        const when = h('input', { class: 'input', type: 'date', value: item.date || '', 'aria-label': `${item.label || `Cost ${i + 1}`} expected date` });
        when.addEventListener('change', () => { item.date = when.value || null; });
        const act = h('input', { class: 'input split-amount', inputmode: 'decimal', placeholder: 'Paid', value: item.actualMinor ? toInputString(item.actualMinor) : '', 'aria-label': `${item.label || `Cost ${i + 1}`} paid so far` });
        act.addEventListener('change', () => { try { item.actualMinor = parseAmount(act.value) || 0; } catch { item.actualMinor = 0; } drawPlan(); });
        return h('li', { class: 'plan-item' },
          h('div', { class: 'split-line plan-line' }, label, amt,
            h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Remove ${item.label}`, onClick: () => { plan.splice(i, 1); drawPlan(); syncLater(); } }, icon('x'))),
          h('div', { class: 'plan-sub' }, h('label', {}, h('span', { class: 'tx-sub', text: 'Expected' }), when), h('label', {}, h('span', { class: 'tx-sub', text: 'Paid so far' }), act)));
      })),
      h('div', { class: 'row-between' },
        h('button', { class: 'btn btn-text', type: 'button', onClick: () => { plan.push({ label: '', amountMinor: 0 }); drawPlan(); } }, icon('plus'), 'Add cost'),
        h('span', { class: 'amount', text: `Target ${money(total, 'MYR', lk.currencies)}` })),
      h('p', { class: 'field-hint', text: 'Leave amounts you don’t know yet at zero and fill them in later. Give a cost an expected date and whatever is still unpaid shows up in your cash forecast that month. Monthly baby costs after the birth go under Recurring → Plan a future cost, not here, so they aren’t counted twice.' }));
  };
  drawPlan();
  let syncLater = () => {};
  const planned = h('input', { class: 'input', inputmode: 'decimal', placeholder: '0.00', value: prev?.plannedMonthlyMinor ? toInputString(prev.plannedMonthlyMinor) : '' });
  const err = h('div', { class: 'form-error', role: 'alert' });
  const autoRow = h('div', { class: 'stack-sm' },
    h('label', { class: 'check' }, auto, h('span', {}, 'Size it from my essential spending',
      h('span', { class: 'field-hint block', text: st.essentialMonthly ? `Essentials are about ${money(st.essentialMonthly, 'MYR', lk.currencies)}/month.` : 'Set a budget or record a month of essential spending first.' }))),
    field({ label: 'Months of essentials', input: months }).el);
  const targetField = field({ label: 'Target amount', input: target });
  const sinkingHint = h('p', { class: 'field-hint', text: 'A yearly cost such as road tax, car insurance, house insurance, assessment or a car service. Enter one year’s amount and the next due date; after that date the goal rolls on to the same date next year. When you pay it, Release the money here and record the expense.' });
  const dateField = field({ label: '', input: date });
  const dateLabel = dateField.el.querySelector('label');
  const sync = () => {
    // The plan replaces the target only for a baby goal, or when the user actually entered plan amounts.
    const usePlan = type.value === 'baby' || plan.some((i) => i.amountMinor > 0);
    planBox.hidden = !usePlan;
    autoRow.hidden = type.value !== 'emergency';
    sinkingHint.hidden = type.value !== 'sinking';
    dateLabel.textContent = type.value === 'baby' ? 'Due date' : type.value === 'sinking' ? 'Next due date' : 'Target date (optional)';
    targetField.el.querySelector('label').textContent = type.value === 'investment' ? 'Target amount (optional)' : type.value === 'sinking' ? 'Amount per year' : 'Target amount';
    months.closest('.field').hidden = !auto.checked;
    targetField.el.hidden = (type.value === 'emergency' && auto.checked) || usePlan;
  };
  type.addEventListener('change', () => {
    if (!prev && (!name.value || Object.values(GOAL_TYPES).includes(name.value))) name.value = GOAL_TYPES[type.value];
    if (type.value === 'baby' && !plan.length) { plan.push(...BABY_PLAN.map((label) => ({ label, amountMinor: 0 }))); drawPlan(); }
    sync();
  });
  auto.addEventListener('change', sync);
  syncLater = sync;

  const save = h('button', { class: 'btn btn-primary btn-block', type: 'submit', text: prev ? 'Save' : 'Create goal' });
  const form = h('form', { class: 'tx-form', novalidate: true },
    field({ label: 'Type', input: type }).el,
    field({ label: 'Name', input: name }).el,
    autoRow, targetField.el, sinkingHint, planBox,
    h('div', { class: 'grid-2' }, dateField.el, field({ label: 'Plan to add each month', input: planned }).el),
    err,
    h('div', { class: 'form-actions' }, save,
      prev && h('div', { class: 'btn-row secondary-actions' }, h('button', { class: 'btn btn-secondary btn-danger-text', type: 'button', onClick: async () => {
        const ok = await confirmDialog({ title: `Delete “${prev.name}”?`, body: 'The money stays in your accounts; it just stops being set aside for this goal.', confirmLabel: 'Delete goal', danger: true });
        if (ok) { await deleteGoal(repo, prev.id); toast('Goal deleted'); ctx.navigate('#/goals'); }
      } }, icon('trash'), 'Delete'))));
  sync();
  form.onsubmit = busy(save, async (e) => {
    e.preventDefault();
    err.textContent = '';
    try {
      const g = await saveGoal(repo, {
        id: prev?.id, name: name.value, type: type.value,
        targetMinor: type.value === 'emergency' && auto.checked ? 0 : parseAmount(target.value) || 0,
        costPlan: planBox.hidden ? [] : plan,
        targetMonthsOfExpenses: type.value === 'emergency' && auto.checked ? months.value : 0,
        targetDate: date.value, plannedMonthlyMinor: parseAmount(planned.value) || 0
      });
      toast(prev ? 'Goal saved' : `${g.name} created. Now set money aside for it.`);
      ctx.navigate(`#/goals/${g.id}`);
    } catch (ex) {
      if (ex instanceof LedgerError || ex instanceof MoneyError) err.textContent = ex.message; else throw ex;
    }
  });
  mount(main, form);
}

function renderDetail(main, ctx, id) {
  const repo = ctx.repo;
  const lk = lookups(repo);
  const st = goalsState(repo);
  const r = st.rows.find((x) => x.goal.id === id);
  if (!r) return mount(main, emptyState({ title: 'Goal not found', action: h('a', { class: 'btn btn-secondary', href: '#/goals' }, 'All goals') }));
  const g = r.goal;
  ctx.setTitle(g.name);
  const fmt = (v) => money(v, 'MYR', lk.currencies);
  const holdable = (a) => a.class === 'asset' && a.type !== 'receivable';

  // Allocate form
  const account = accountSelect(lk.accounts, [...lk.accounts.values()].find((a) => a.liquid && !a.archived)?.id || '', { filter: holdable });
  const amount = h('input', { class: 'input', inputmode: 'decimal', placeholder: '0.00' });
  const moveFirst = h('input', { type: 'checkbox' });
  const from = accountSelect(lk.accounts, '', { placeholder: 'Move from…', filter: (a) => a.class === 'asset' && a.valuationMode === 'ledger' });
  const fromRow = field({ label: 'Move from', input: from });
  fromRow.el.hidden = true;
  moveFirst.addEventListener('change', () => { fromRow.el.hidden = !moveFirst.checked; });
  const availLine = h('p', { class: 'field-hint' });
  const updateAvail = () => {
    const a = lk.accounts.get(account.value);
    if (!a) { availLine.textContent = ''; return; }
    const left = (st.accountValues.get(a.id) || 0) - (st.byAccount.get(a.id) || 0);
    availLine.textContent = `${money(Math.max(0, left), a.currency, lk.currencies)} in ${a.name} not set aside yet.${g.type === 'emergency' && !a.liquid ? ' Emergency money is best kept somewhere you can withdraw quickly.' : ''}`;
  };
  account.addEventListener('change', updateAvail);
  updateAvail();
  const err = h('div', { class: 'form-error', role: 'alert' });
  const add = h('button', { class: 'btn btn-primary btn-sm', type: 'submit', text: 'Set aside' });
  const allocForm = h('form', { class: 'stack-sm', novalidate: true },
    h('div', { class: 'grid-2' }, field({ label: 'Amount', input: amount }).el, field({ label: 'Kept in', input: account }).el),
    availLine,
    h('label', { class: 'check' }, moveFirst, h('span', { text: 'Move the money into that account first (records a transfer)' })),
    fromRow.el, err, h('div', {}, add));
  allocForm.onsubmit = busy(add, async (e) => {
    e.preventDefault();
    err.textContent = '';
    try {
      const a = lk.accounts.get(account.value);
      await allocateToGoal(repo, {
        goalId: id, accountId: account.value, amountMinor: parseAmount(amount.value, lk.currencies.get(a?.currency)?.exponent ?? 2),
        transferFromAccountId: moveFirst.checked ? from.value || undefined : undefined
      });
      toast('Set aside');
      ctx.rerender();
    } catch (ex) {
      if (ex instanceof LedgerError || ex instanceof MoneyError) err.textContent = ex.message; else throw ex;
    }
  });

  // Saved so far, typed by hand: for money the app doesn't track in an account.
  const savedInput = h('input', { class: 'input commit-amount', inputmode: 'decimal', value: toInputString(r.covered), 'aria-label': 'Saved so far' });
  savedInput.addEventListener('change', async () => {
    let v;
    try { v = parseAmount(savedInput.value); } catch (ex) { toast(ex.message, { type: 'error' }); return; }
    try { await setGoalSaved(repo, id, v || 0); toast('Saved amount updated'); ctx.rerender(); }
    catch (ex) { toast(ex.message, { type: 'error' }); savedInput.value = toInputString(r.covered); }
  });
  const inAccounts = r.covered - r.manual;

  const history = repo.all('goalAllocations').filter((a) => a.goalId === id).sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate) || (b.createdAt || '').localeCompare(a.createdAt || ''));

  mount(main, h('div', { class: 'stack' },
    h('section', { class: 'card stack-sm' },
      h('div', { class: 'row-between' },
        h('p', { class: 'amount amount-lg', text: fmt(r.funded) }),
        h('a', { class: 'btn btn-secondary btn-sm', href: `#/goals/${id}/edit` }, icon('edit'), 'Edit')),
      h('p', { class: 'muted small', text: r.target ? `of ${fmt(r.target)}${r.due ? ` ${g.type === 'sinking' ? 'next due' : 'by'} ${formatDate(r.due)}` : ''} · ${Math.round(r.pct * 100)}%` : 'No target: grows from income splits' }),
      progress(r.pct, r.onTrack === false ? 'near' : 'ok'),
      r.paid > 0 && h('p', { class: 'small muted', text: `${fmt(r.covered)} saved + ${fmt(r.paid)} already paid` }),
      h('div', { class: 'row-between' },
        h('label', { class: 'grow' }, h('span', { class: 'label', text: 'Saved so far' }),
          h('span', { class: 'field-hint block', text: inAccounts > 0 ? `Includes ${fmt(inAccounts)} set aside in your accounts below.` : 'Type what you’ve already saved for this. It’s saved straight away.' })),
        savedInput),
      h('p', { class: `small ${r.onTrack === false ? 'tone-warning' : 'muted'}`, text: statusLine(r, fmt) }),
      r.monthsCovered != null && h('p', { class: 'small muted', text: `Covers ${r.monthsCovered.toFixed(1)} months of essential spending.` })),
    (g.costPlan || []).length > 0 && h('section', {},
      h('div', { class: 'group-head' }, h('h2', { text: 'Cost plan' }), h('a', { class: 'btn btn-text', href: `#/goals/${id}/edit`, text: 'Edit' })),
      h('ul', { class: 'list' }, g.costPlan.map((i) => h('li', {},
        h('div', { class: 'list-item' },
          h('div', { class: 'grow' }, h('div', { class: 'tx-title', text: i.label }),
            h('div', { class: 'tx-sub', text: [i.date ? formatDate(i.date, { day: 'numeric', month: 'short', year: 'numeric' }) : 'No date yet', i.actualMinor ? `paid ${fmt(i.actualMinor)}` : null, i.date && (i.amountMinor || 0) > (i.actualMinor || 0) ? 'in forecast' : null].filter(Boolean).join(' · ') })),
          h('span', { class: 'amount', text: i.amountMinor ? fmt(i.amountMinor) : '—' })))))),
    r.perAccount.length > 0 && h('section', {},
      h('div', { class: 'group-head' }, h('h2', { text: 'Where it’s kept' })),
      h('ul', { class: 'list' }, r.perAccount.map((p) => h('li', {},
        h('div', { class: 'list-item' },
          h('div', { class: 'grow' }, h('div', { class: 'tx-title', text: p.account?.name || 'Deleted account' }), p.short && h('div', { class: 'tx-sub tone-warning', text: 'Account balance is lower than what’s set aside' })),
          h('span', { class: 'amount', text: money(p.amount, p.account?.currency || 'MYR', lk.currencies) }),
          h('button', { class: 'btn btn-text', type: 'button', text: 'Release', onClick: async () => {
            try { await releaseFromGoal(repo, { goalId: id, accountId: p.account.id, amountMinor: p.amount }); toast('Released back to free cash'); ctx.rerender(); }
            catch (ex) { toast(ex.message, { type: 'error' }); }
          } })))))),
    h('details', { class: 'more card', open: !r.perAccount.length }, h('summary', {}, icon('plus'), 'Set money aside'), allocForm),
    history.length > 0 && h('details', { class: 'more' }, h('summary', { text: `History (${history.length})` }),
      h('ul', { class: 'list' }, history.map((a) => h('li', {},
        h('div', { class: 'list-item' },
          h('div', { class: 'grow' }, h('div', { class: 'tx-title', text: a.amountMinor > 0 ? 'Set aside' : 'Released' }), h('div', { class: 'tx-sub', text: [formatDate(a.effectiveDate), lk.accounts.get(a.accountId)?.name, a.note].filter(Boolean).join(' · ') })),
          h('span', { class: `amount ${a.amountMinor > 0 ? 'tone-positive' : ''}`, text: money(a.amountMinor, a.currency, lk.currencies, { sign: 'always' }) }))))))));
}

