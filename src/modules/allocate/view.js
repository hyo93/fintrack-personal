// Split income (owner plan, 2026-12-03): decide what each payment is for. A split earmarks money for goals;
// it isn't spending and doesn't move money unless a line is moved to another account.
import { h, mount, icon, field, busy } from '../../components/dom.js';
import { toast, confirmDialog } from '../../components/feedback.js';
import { parseAmount, toInputString, MoneyError } from '../../core/money.js';
import { todayISO, formatDate } from '../../core/dates.js';
import { EARMARK_KEYS, planStatus, unallocated } from '../../core/allocation.js';
import {
  lookups, splitContext, recommendFor, receivedInto, incomeToSplit, saveIncomePlan, updateIncomePlan, completePlanLine,
  deleteIncomePlan, planSettings, savePlanSettings, LedgerError
} from '../finance.js';
import { money, accountSelect, emptyState } from '../ui.js';

const STATUS = { planned: ['Planned', ''], partial: ['Partly done', ''], done: ['Done', 'ok'] };

export function renderAllocate(main, ctx) {
  const [first, second] = ctx.params.path;
  if (first === 'new') return renderForm(main, ctx, null);
  if (first && second === 'edit') return renderForm(main, ctx, first);
  if (first) return renderDetail(main, ctx, first);
  return renderList(main, ctx);
}

const months = (n) => `${Math.round(n * 10) / 10} month${Math.round(n * 10) / 10 === 1 ? '' : 's'}`;

function lineLabel(l, c, repo) {
  const pct = c.plan.investPct;
  switch (l.key) {
    case 'living': return 'Living costs until next payment';
    case 'emergency': return 'Emergency fund';
    case 'invest': return `Long-term investment / savings (${pct}%)`;
    case 'free': return `Free to spend (${100 - pct}%)`;
    default: return l.name || repo.get('goals', l.goalId)?.name || (l.key === 'baby' ? 'Baby fund' : 'Sinking fund');
  }
}

// Why each line gets what it gets, in plain words.
function reasonText(l, c, fmt) {
  const short = l.amount < l.want ? ` This payment runs out ${fmt(l.want - l.amount)} short; the next one tops it up.` : '';
  const i = l.info;
  switch (l.key) {
    case 'living': {
      const when = c.gap.date ? `your next payment (${formatDate(c.gap.date)}, about ${months(i.months)})` : `the next payment (assumed ${months(i.months)}: no confirmed contract yet)`;
      if (!l.want) return `Living costs until ${when} are ${fmt(i.need)}; cash you already have covers them.`;
      return `Living costs until ${when}: ${fmt(i.need)}. Cash not set aside covers ${fmt(i.have)}, so keep ${fmt(l.want)} of this for bills, loans and day-to-day.${short}`;
    }
    case 'emergency':
      if (!l.want) return `The emergency fund is at its ${i.targetMonths}-month target (${fmt(i.target)}).`;
      if (i.belowMin) return `The emergency fund (${fmt(i.current)}) is below the ${i.minMonths}-month minimum of ${fmt(i.minimum)}. It comes before the baby fund and investing, then fills up to ${i.targetMonths} months (${fmt(i.target)}).${short}`;
      return `Above the ${i.minMonths}-month minimum; ${fmt(i.toTarget)} more reaches the ${i.targetMonths}-month target.${short}`;
    case 'baby':
    case 'sinking': {
      if (!i.remaining) return 'Fully covered.';
      if (i.monthsToDue == null) return `${fmt(i.remaining)} still to save, no date set: the whole amount now.${short}`;
      if (i.monthsToDue <= i.gap) return `${fmt(i.remaining)} still to save and it’s due before your next payment, so all of it now.${short}`;
      return `${fmt(i.remaining)} still to save over ${months(i.monthsToDue)}. ${fmt(l.want)} now keeps it on track until the next payment.${short}`;
    }
    case 'invest':
      return i.surplus > 0 ? `Living costs, emergency, baby and sinking funds are covered. ${i.pct}% of the ${fmt(i.surplus)} left goes to long-term investment or savings.`
        : 'Nothing goes to investing until living costs, the emergency fund, baby and sinking funds are covered.';
    case 'free':
      return i.surplus > 0 ? `${i.pct}% of what’s left is yours to spend freely.` : 'Nothing is free to spend until everything above is covered.';
  }
  return '';
}

function renderForm(main, ctx, planId) {
  const repo = ctx.repo;
  const lk = lookups(repo);
  const fmt = (v) => money(v, 'MYR', lk.currencies);
  const today = todayISO();
  const plan = planId ? repo.get('incomePlans', planId) : null;
  ctx.setTitle(plan ? 'Change split' : 'Split this income');

  let tx = null;
  let account;
  let amount;
  let date;
  if (plan) {
    tx = plan.txId ? repo.get('transactions', plan.txId) : null;
    account = lk.accounts.get(plan.accountId);
    amount = plan.amountMinor;
    date = plan.date;
  } else {
    tx = repo.get('transactions', ctx.params.query.get('tx'));
    const r = tx && !tx.deleted ? receivedInto(repo, tx) : null;
    if (!r) return mount(main, emptyState({ title: 'Can’t split this', body: 'Only income that landed in a ringgit bank, cash or e-wallet account can be split.', action: h('a', { class: 'btn btn-secondary', href: '#/allocate' }, 'Income splits') }));
    if (repo.all('incomePlans').some((x) => x.txId === tx.id)) {
      const existing = repo.all('incomePlans').find((x) => x.txId === tx.id);
      return ctx.navigate(`#/allocate/${existing.id}`);
    }
    ({ account, amountMinor: amount } = r);
    date = tx.date;
  }

  const c = splitContext(repo, today, { amount, excludePlan: plan });
  const rec = recommendFor(c, amount);
  // Editing keeps the split's own lines; a new split starts from the recommendation.
  const lines = plan
    ? plan.lines.map((l) => ({ ...l, amount: l.amountMinor, want: l.recommendedMinor ?? l.amountMinor, info: null }))
    : rec.map((l) => ({ ...l, recommendedMinor: l.amount }));

  const inputs = lines.map((l) => h('input', { class: 'input commit-amount', inputmode: 'decimal', value: toInputString(l.amount), 'aria-label': lineLabel(l, c, repo) }));
  const read = () => inputs.map((el) => { try { return parseAmount(el.value || '0') || 0; } catch { return null; } });

  const impact = h('div', { class: 'stack-sm', 'aria-live': 'polite' });
  const err = h('div', { class: 'form-error', role: 'alert' });
  const save = h('button', { class: 'btn btn-primary btn-block', type: 'submit', text: plan ? 'Save changes' : 'Confirm split' });

  const draw = () => {
    const v = read();
    const bad = v.some((x) => x == null || x < 0);
    const sum = (key) => lines.reduce((s, l, i) => s + (l.key === key ? v[i] || 0 : 0), 0);
    const total = v.reduce((s, x) => s + (x || 0), 0);
    const left = amount - total;
    const earmarked = EARMARK_KEYS.reduce((s, k) => s + sum(k), 0);
    const e = c.emergency;
    const perMonth = e.target && e.targetMonths ? e.target / e.targetMonths : 0;
    const em = (x) => `${fmt(x)}${perMonth ? ` · ${months(x / perMonth)}` : ''}`;
    const freeBefore = Math.max(0, c.freeNow - c.gapNeed);
    const freeAfter = Math.max(0, c.freeNow - earmarked - c.gapNeed);
    const livingBefore = Math.min(c.gapNeed, Math.max(0, c.freeBefore));
    const livingAfter = Math.min(c.gapNeed, Math.max(0, c.freeBefore) + sum('living'));
    const row = (label, x, y, worse) => h('div', { class: `wi-row ${worse ? 'worse' : ''}` },
      h('span', { class: 'wi-label', text: label }), h('span', { class: 'amount wi-before', text: x }), h('span', { class: 'wi-arrow', text: '→' }), h('strong', { class: 'amount wi-after', text: y }));
    mount(impact,
      h('div', { class: `sim-verdict sv-${left < 0 || bad ? 'action' : left > 0 ? 'attention' : 'safe'}` },
        h('strong', { text: bad ? 'Check the amounts' : left < 0 ? `${fmt(-left)} more than you received` : left > 0 ? `${fmt(left)} not split yet` : 'Every ringgit has a job' }),
        h('p', { text: left < 0 ? 'Lower some lines: the split can’t add up to more than the payment.' : left > 0 ? 'It stays as ordinary cash until you give it a line.' : `${fmt(amount)} split ${lines.filter((l, i) => v[i] > 0).length} ways.` })),
      h('div', { class: 'wi-table' },
        row(`Living costs (${months(c.gap.months)}) covered`, `${fmt(livingBefore)} of ${fmt(c.gapNeed)}`, fmt(livingAfter), livingAfter < c.gapNeed),
        row('Emergency fund', em(e.current), em(e.current + sum('emergency')), e.current + sum('emergency') < e.minimum),
        c.baby && row(c.baby.name, `${fmt(c.baby.funded)} of ${fmt(c.baby.target)}`, fmt(c.baby.funded + sum('baby'))),
        ...c.sinking.map((s) => row(s.name, `${fmt(s.funded)} of ${fmt(s.target)}`, fmt(s.funded + lines.reduce((t, l, i) => t + (l.key === 'sinking' && l.goalId === s.goalId ? v[i] || 0 : 0), 0)))),
        row('Long-term savings', fmt(c.invest.funded), fmt(c.invest.funded + sum('invest'))),
        row('Free to spend now', fmt(freeBefore), fmt(freeAfter))),
      h('p', { class: 'small muted', text: `Cash today ${fmt(c.cash)}. Setting money aside doesn’t spend it or change your runway; it marks what the money is for.` }));
    save.disabled = bad || left < 0;
  };
  inputs.forEach((el) => el.addEventListener('input', draw));

  const reset = h('button', { class: 'btn btn-text', type: 'button', onClick: () => { rec.forEach((r, i) => { if (inputs[i] && lines[i].key === r.key) inputs[i].value = toInputString(r.amount); }); draw(); } }, icon('repeat'), 'Use recommended');

  const form = h('form', { class: 'tx-form', novalidate: true },
    h('section', { class: 'card stack-sm' },
      h('p', { class: 'muted small', text: `Received ${formatDate(date)} · ${account?.name || 'Deleted account'}${tx?.description ? ` · ${tx.description}` : ''}` }),
      h('p', { class: 'amount amount-lg', text: fmt(amount) }),
      h('p', { class: 'small muted', text: 'Recommended from your cash, bills, loans, goals and when the next payment is due. Change any amount.' })),
    h('ul', { class: 'list' }, lines.map((l, i) => h('li', {},
      h('div', { class: 'list-item alloc-line' },
        h('div', { class: 'grow stack-sm' },
          h('div', { class: 'row-between' },
            h('label', { class: 'tx-title', text: lineLabel(l, c, repo) }),
            inputs[i]),
          h('p', { class: 'tx-sub', text: plan ? (l.recommendedMinor != null ? `Recommended ${fmt(l.recommendedMinor)} at the time` : '') : reasonText(l, c, fmt) })))))),
    h('div', {}, reset),
    impact, err, h('div', { class: 'form-actions' }, save));

  form.onsubmit = busy(save, async (ev) => {
    ev.preventDefault();
    err.textContent = '';
    const v = read();
    try {
      if (plan) {
        await updateIncomePlan(repo, plan.id, v);
        toast('Split updated');
        ctx.navigate(`#/allocate/${plan.id}`);
      } else {
        const saved = await saveIncomePlan(repo, {
          txId: tx.id, date, accountId: account.id, amountMinor: amount,
          lines: lines.map((l, i) => ({ key: l.key, goalId: l.goalId, amountMinor: v[i], recommendedMinor: l.recommendedMinor }))
        });
        toast('Split saved. Money for goals is now set aside.');
        ctx.navigate(`#/allocate/${saved.id}`);
      }
    } catch (ex) {
      if (ex instanceof LedgerError || ex instanceof MoneyError) err.textContent = ex.message; else throw ex;
    }
  });
  draw();
  mount(main, form);
}

function renderDetail(main, ctx, id) {
  const repo = ctx.repo;
  const lk = lookups(repo);
  const fmt = (v) => money(v, 'MYR', lk.currencies);
  const plan = repo.get('incomePlans', id);
  if (!plan) return mount(main, emptyState({ title: 'Split not found', action: h('a', { class: 'btn btn-secondary', href: '#/allocate' }, 'Income splits') }));
  ctx.setTitle('Income split');
  const c = { plan: planSettings(repo) };
  const tx = plan.txId ? repo.get('transactions', plan.txId) : null;
  const st = planStatus(plan);
  const left = unallocated(plan);
  const holdable = (a) => a.class === 'asset' && a.type !== 'receivable' && a.valuationMode === 'ledger' && a.currency === 'MYR' && !a.archived;

  const lineRow = (l, i) => {
    const earmark = EARMARK_KEYS.includes(l.key) && l.amountMinor > 0;
    const where = lk.accounts.get(l.accountId)?.name || 'Deleted account';
    let actions = null;
    if (earmark && !l.done) {
      const to = accountSelect(lk.accounts, '', { placeholder: 'Move to…', filter: (a) => holdable(a) && a.id !== l.accountId });
      const move = h('button', { class: 'btn btn-secondary btn-sm', type: 'button', text: 'Move' });
      move.onclick = busy(move, async () => {
        if (!to.value) return toast('Choose the account to move it to', { type: 'error' });
        try { await completePlanLine(repo, id, i, { toAccountId: to.value }); toast('Moved and recorded as a transfer'); ctx.rerender(); }
        catch (ex) { toast(ex.message, { type: 'error' }); }
      });
      actions = h('div', { class: 'stack-sm' },
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', text: `Keep in ${where}`, onClick: async () => {
            try { await completePlanLine(repo, id, i); toast('Marked done'); ctx.rerender(); } catch (ex) { toast(ex.message, { type: 'error' }); }
          } })),
        h('div', { class: 'row' }, to, move));
    }
    return h('li', {},
      h('div', { class: 'list-item' },
        h('div', { class: 'grow stack-sm' },
          h('div', { class: 'row-between' },
            h('span', { class: 'tx-title', text: lineLabel(l, c, repo) }),
            h('span', { class: 'amount', text: fmt(l.amountMinor) })),
          h('div', { class: 'tx-sub', text: [
            earmark ? `Set aside in ${where}` : l.key === 'living' ? 'Stays in your everyday cash' : l.key === 'free' ? 'Yours to spend' : null,
            l.recommendedMinor != null && l.recommendedMinor !== l.amountMinor ? `recommended ${fmt(l.recommendedMinor)}` : null
          ].filter(Boolean).join(' · ') }),
          earmark && h('div', {}, h('span', { class: `chip-state ${l.done ? 'ok' : ''}` }, l.done && icon('check'), l.done ? 'Done' : 'Planned: is the money where you want it?')),
          actions)));
  };

  mount(main, h('div', { class: 'stack' },
    h('section', { class: 'card stack-sm' },
      h('div', { class: 'row-between' },
        h('p', { class: 'amount amount-lg', text: fmt(plan.amountMinor) }),
        h('span', { class: `chip-state ${STATUS[st][1]}`, text: STATUS[st][0] })),
      h('p', { class: 'muted small', text: `Received ${formatDate(plan.date)} · ${lk.accounts.get(plan.accountId)?.name || 'Deleted account'}${tx ? '' : plan.txId ? ' · the payment was deleted' : ''}` }),
      left > 0 && h('p', { class: 'small tone-warning', text: `${fmt(left)} not split yet` }),
      tx && h('a', { class: 'btn btn-text', href: `#/transactions/${tx.id}` }, 'Open the payment')),
    h('ul', { class: 'list' }, plan.lines.map(lineRow)),
    h('p', { class: 'small muted', text: 'Planned means the money is marked for that goal in the account it arrived in. Done means you’ve checked it’s where you want it: keep it there, or move it to another of your accounts (recorded as a transfer, never as spending).' }),
    h('div', { class: 'btn-row' },
      h('a', { class: 'btn btn-secondary', href: `#/allocate/${id}/edit` }, icon('edit'), 'Change amounts'),
      h('button', { class: 'btn btn-secondary btn-danger-text', type: 'button', onClick: async () => {
        const ok = await confirmDialog({ title: 'Undo this split?', body: 'Money it set aside goes back to free cash. Transfers you made and the payment itself stay as they are.', confirmLabel: 'Undo split', danger: true });
        if (!ok) return;
        await deleteIncomePlan(repo, id);
        toast('Split undone');
        ctx.navigate('#/allocate');
      } }, icon('trash'), 'Undo split'))));
}

function renderList(main, ctx) {
  const repo = ctx.repo;
  const lk = lookups(repo);
  const fmt = (v) => money(v, 'MYR', lk.currencies);
  const settings = planSettings(repo);
  const pending = incomeToSplit(repo);
  const plans = repo.all('incomePlans').sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''));
  const c = { plan: settings };

  const gap = h('input', { class: 'input', type: 'number', min: 1, max: 12, value: settings.defaultGapMonths });
  const pct = h('input', { class: 'input', type: 'number', min: 0, max: 100, value: settings.investPct });
  const saveSettings = h('button', { class: 'btn btn-secondary btn-sm', type: 'submit', text: 'Save' });
  const settingsForm = h('form', { class: 'stack-sm', novalidate: true },
    h('div', { class: 'grid-2' },
      field({ label: 'No contract lined up: assume a gap of (months)', input: gap }).el,
      field({ label: 'Of what’s left at the end: % to long-term', input: pct }).el),
    h('p', { class: 'field-hint', text: `Now: ${settings.investPct}% long-term investment or savings, ${100 - settings.investPct}% free to spend. Only money left after living costs, emergency, baby and sinking funds is shared this way.` }),
    h('div', {}, saveSettings));
  settingsForm.onsubmit = busy(saveSettings, async (e) => {
    e.preventDefault();
    try { await savePlanSettings(repo, { defaultGapMonths: gap.value, investPct: pct.value }); toast('Saved'); ctx.rerender(); }
    catch (ex) { toast(ex.message, { type: 'error' }); }
  });

  const planRow = (p) => {
    const st = planStatus(p);
    const left = unallocated(p);
    const parts = p.lines.filter((l) => l.amountMinor > 0).map((l) => `${lineLabel(l, c, repo).replace(/ \(\d+%\)$/, '')} ${fmt(l.amountMinor)}`);
    return h('li', {},
      h('a', { class: 'list-item', href: `#/allocate/${p.id}` },
        h('div', { class: 'grow stack-sm' },
          h('div', { class: 'row-between' },
            h('span', { class: 'tx-title', text: `${formatDate(p.date)} · ${fmt(p.amountMinor)}` }),
            h('span', { class: `chip-state ${STATUS[st][1]}`, text: STATUS[st][0] })),
          h('div', { class: 'tx-sub', text: parts.join(' · ') || 'Nothing split' }),
          left > 0 && h('div', { class: 'tx-sub tone-warning', text: `${fmt(left)} not split yet` })),
        icon('chevron')));
  };

  mount(main, h('div', { class: 'stack' },
    pending.length > 0 && h('section', { class: 'stack-sm' },
      h('div', { class: 'group-head' }, h('h2', { text: 'Waiting to be split' })),
      h('ul', { class: 'list' }, pending.map((x) => h('li', {},
        h('a', { class: 'list-item', href: `#/allocate/new?tx=${x.tx.id}` },
          h('div', { class: 'grow' }, h('div', { class: 'tx-title', text: x.tx.description || 'Income' }), h('div', { class: 'tx-sub', text: `${formatDate(x.tx.date)} · ${x.account.name}` })),
          h('span', { class: 'amount tone-positive', text: fmt(x.amountMinor) }),
          h('span', { class: 'btn btn-text', text: 'Split' })))))),
    !pending.length && !plans.length && emptyState({
      ic: 'target', title: 'Give every payment a job',
      body: 'When a contract payment arrives, FinTrack works out how much to keep for living costs until the next one, how much the emergency fund, baby fund and yearly costs need, and only then what can go to long-term savings or be spent freely.',
      action: h('a', { class: 'btn btn-secondary', href: '#/contracts' }, icon('briefcase'), 'Record a contract payment')
    }),
    h('details', { class: 'more card' }, h('summary', {}, icon('settings'), 'How the split works'),
      h('ol', { class: 'steps-list small' },
        h('li', { text: 'Living costs until your next confirmed payment (bills, loans, day-to-day)' }),
        h('li', { text: 'Emergency fund up to the minimum (3 months of essentials)' }),
        h('li', { text: 'Baby fund: what keeps it on track for the due date' }),
        h('li', { text: 'Sinking funds (road tax, insurance, assessment, car service): same' }),
        h('li', { text: 'Emergency fund up to the target (6 months)' }),
        h('li', { text: `What’s left: ${settings.investPct}% long-term investment or savings, ${100 - settings.investPct}% free to spend` })),
      h('p', { class: 'small muted', text: 'Expected (unconfirmed) contracts aren’t counted. EPF, property and investments never count as emergency cash.' }),
      settingsForm),
    plans.length > 0 && h('section', { class: 'stack-sm' },
      h('div', { class: 'group-head' }, h('h2', { text: 'History' })),
      h('ul', { class: 'list' }, plans.map(planRow)))));
}


// On a payment's own page: split it, or open the split it already has.
export function splitLink(repo, tx) {
  if (!tx || tx.deleted || !['income', 'contract_receipt'].includes(tx.type)) return null;
  const plan = repo.all('incomePlans').find((x) => x.txId === tx.id);
  if (plan) return h('a', { class: 'btn btn-secondary', href: `#/allocate/${plan.id}` }, icon('transfer'), 'Open income split');
  return receivedInto(repo, tx) ? h('a', { class: 'btn btn-secondary', href: `#/allocate/new?tx=${tx.id}` }, icon('transfer'), 'Split this income') : null;
}
