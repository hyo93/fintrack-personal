// What-if (owner request F): "If I spend RM 5,000 today, what happens?" Nothing is saved; it only compares.
import { h, mount, field } from '../../components/dom.js';
import { parseAmount } from '../../core/money.js';
import { todayISO, formatMonth } from '../../core/dates.js';
import { projectCashflow } from '../../core/forecast.js';
import { lookups, positionFor } from '../finance.js';
import { runwayText } from '../forecast/view.js';
import { securityStatus } from '../pages.js';
import { money, segmented } from '../ui.js';

const LEVEL = { safe: 'Safe', attention: 'Needs attention', action: 'Action needed', none: '—' };

export function whatIf(repo, { amountMinor, monthly = false, date = todayISO() }, today = todayISO()) {
  const before = positionFor(repo, today);
  const after = positionFor(repo, today, { extra: [{ date, amount: amountMinor, label: monthly ? 'What-if (monthly)' : 'What-if', kind: 'whatif', monthly }] });
  const base = (p) => projectCashflow({ ...p.runway.input, scenario: 'base' });
  const sum = (p) => {
    const b = base(p);
    const low = b.months.reduce((a, m) => (m.closing < a.closing ? m : a), b.months[0]);
    // Goal money (baby fund…) sits in the same accounts: spending more than the free cash eats into it.
    const cashNow = p.reserve.cash;
    return { p, b, low, in12: b.months.at(-1).closing, cashNow, intoGoals: Math.max(0, p.reserve.earmarked - cashNow), status: securityStatus(p, b).level };
  };
  return { before: sum(before), after: sum(after) };
}

export function renderWhatIf(main, ctx) {
  const repo = ctx.repo;
  const lk = lookups(repo);
  const fmt = (v) => money(v, 'MYR', lk.currencies);
  ctx.setTitle('What if…');
  let monthly = false;
  const amount = h('input', { class: 'input amount-input', inputmode: 'decimal', placeholder: '5,000.00', value: ctx.params.query.get('amount') || '' });
  const date = h('input', { class: 'input', type: 'date', value: todayISO() });
  const mode = h('div');
  const out = h('div', { class: 'stack-sm', 'aria-live': 'polite' });

  const drawMode = () => mount(mode, segmented([['once', 'One-off'], ['monthly', 'Every month']], monthly ? 'monthly' : 'once', (v) => { monthly = v === 'monthly'; drawMode(); run(); }, 'How often'));
  const run = () => {
    let v;
    try { v = parseAmount(amount.value); } catch { v = null; }
    if (!v || v <= 0) return mount(out, h('p', { class: 'muted small', text: 'Enter an amount to see what changes. Nothing is recorded.' }));
    const { before: a, after: b } = whatIf(repo, { amountMinor: v, monthly, date: date.value || todayISO() });
    const row = (label, x, y, worse) => h('div', { class: `wi-row ${worse ? 'worse' : ''}` },
      h('span', { class: 'wi-label', text: label }), h('span', { class: 'amount wi-before', text: x }), h('span', { class: 'wi-arrow', text: '→' }), h('strong', { class: 'amount wi-after', text: y }));
    const verdict = b.status === a.status
      ? b.status === 'safe' ? `You can afford it: you stay safe, with ${runwayText(b.p.survivalRunway)} on the survival budget.` : `Your position stays “${LEVEL[b.status]}”.`
      : `This moves you from “${LEVEL[a.status]}” to “${LEVEL[b.status]}”.`;
    mount(out,
      h('div', { class: `sim-verdict sv-${b.status === 'none' ? 'safe' : b.status}` }, h('strong', { text: LEVEL[b.status] }), h('p', { text: verdict })),
      h('div', { class: 'wi-table' },
        row('Cash today', fmt(a.cashNow), fmt(b.cashNow), b.cashNow < a.cashNow),
        row('Runway, as usual', runwayText(a.p.runway), runwayText(b.p.runway), (b.p.runway.obligations ?? 99) < (a.p.runway.obligations ?? 99)),
        row('Runway, survival', runwayText(a.p.survivalRunway), runwayText(b.p.survivalRunway), (b.p.survivalRunway.obligations ?? 99) < (a.p.survivalRunway.obligations ?? 99)),
        row('Emergency reserve', `${fmt(a.p.reserve.emergencyCash)}`, `${fmt(b.p.reserve.emergencyCash)}`, b.p.reserve.status !== a.p.reserve.status),
        row(`Lowest cash (${formatMonth(b.low.month, 'short')})`, fmt(a.low.closing), fmt(b.low.closing), b.low.closing < 0),
        row('Cash in 12 months', fmt(a.in12), fmt(b.in12), b.in12 < 0)),
      b.intoGoals > a.intoGoals
        ? h('p', { class: 'small tone-warning', text: `This would use ${fmt(b.intoGoals - a.intoGoals)} of the money set aside for the baby fund and other goals.` })
        : a.p.reserve.earmarked > 0 && h('p', { class: 'small muted', text: 'Your baby fund and other goal savings stay untouched.' }),
      h('p', { class: 'small muted', text: 'Uses cash already received only; expected contracts aren’t counted. The 12-month figures include confirmed contracts, like the forecast’s base case.' }));
  };
  amount.addEventListener('input', run);
  date.addEventListener('change', run);
  drawMode();
  run();
  mount(main, h('div', { class: 'stack' },
    h('section', { class: 'card stack-sm' },
      h('h2', { text: 'If I spend…' }),
      field({ label: 'Amount (RM)', input: amount }).el,
      mode,
      field({ label: 'Starting', input: date }).el),
    out));
}
