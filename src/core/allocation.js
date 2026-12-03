// Splitting a payment that has arrived (owner plan, 2026-12-03). Pure.
// Order: living costs until the next payment → emergency fund to the minimum → baby fund (what keeps it on
// track) → sinking funds (same) → emergency fund to the target → what's left: long-term share, rest free to spend.
// Nothing reaches long-term investing until everything before it is covered.
import { diffDays } from './dates.js';

export const DEFAULT_PLAN = { defaultGapMonths: 3, investPct: 70 };
// Lines that earmark money for a goal; living and free stay as ordinary cash.
export const EARMARK_KEYS = ['emergency', 'baby', 'sinking', 'invest'];

// Months until the next payment that's actually lined up (confirmed or earned, still owed).
// Expected contracts don't count: unconfirmed income isn't planned on.
export function gapUntilNextPay(contracts, today, defaultMonths = DEFAULT_PLAN.defaultGapMonths) {
  const next = contracts
    .filter((x) => x.dueBase > 0 && ['confirmed', 'earned'].includes(x.contract.status) && x.contract.expectedPayDate)
    .map((x) => x.contract.expectedPayDate).sort()[0];
  if (!next) return { months: defaultMonths, date: null };
  return { months: Math.max(1, Math.round(Math.max(0, diffDays(today, next)) / 30.44)), date: next };
}

// What to put in now so a dated goal is fully funded on time, when the next payment is `gap` months away.
export function onTrackShare(remaining, monthsToDue, gap) {
  if (remaining <= 0) return 0;
  if (monthsToDue == null || monthsToDue <= gap) return remaining;
  return Math.ceil((remaining * gap) / monthsToDue);
}

export const monthsUntil = (today, date) => (date ? Math.max(0, diffDays(today, date) / 30.44) : null);

/*
 input: {
   amount,                    // the payment, base minor
   freeBefore,                // liquid cash no goal has claimed, not counting this payment
   gapNeed, gapMonths,        // normal spending until the next payment, and how many months that is
   emergency: { current, minimum, target },
   baby: { goalId, remaining, monthsToDue } | null,
   sinking: [{ goalId, name, remaining, monthsToDue }],
   investPct
 }
 returns lines [{ key, goalId?, name?, amount, want, info }] in display order, summing to `amount`.
 want = what that step needed in full (amount < want means this payment ran out before it).
*/
export function recommendSplit(i) {
  let left = Math.max(0, i.amount);
  const take = (want) => { const v = Math.max(0, Math.min(left, want)); left -= v; return v; };

  const livingWant = Math.max(0, i.gapNeed - Math.max(0, i.freeBefore));
  const living = { key: 'living', amount: take(livingWant), want: livingWant, info: { need: i.gapNeed, have: Math.max(0, i.freeBefore), months: i.gapMonths } };

  const e = i.emergency;
  const toMin = Math.max(0, e.minimum - e.current);
  const em1 = take(toMin);

  let baby = null;
  if (i.baby) {
    const want = onTrackShare(i.baby.remaining, i.baby.monthsToDue, i.gapMonths);
    baby = { key: 'baby', goalId: i.baby.goalId, amount: take(want), want, info: { remaining: i.baby.remaining, monthsToDue: i.baby.monthsToDue, gap: i.gapMonths } };
  }
  const sinking = (i.sinking || []).map((s) => {
    const want = onTrackShare(s.remaining, s.monthsToDue ?? 12, i.gapMonths);
    return { key: 'sinking', goalId: s.goalId, name: s.name, amount: take(want), want, info: { remaining: s.remaining, monthsToDue: s.monthsToDue, gap: i.gapMonths } };
  });

  const toTarget = Math.max(0, e.target - e.current - em1);
  const em2 = take(toTarget);
  const emergency = { key: 'emergency', amount: em1 + em2, want: toMin + toTarget, info: { ...e, toMin, toTarget, belowMin: e.current < e.minimum } };

  const invest = Math.floor((left * i.investPct) / 100);
  const free = left - invest;
  return [
    living, emergency, ...(baby ? [baby] : []), ...sinking,
    { key: 'invest', amount: invest, want: invest, info: { surplus: left, pct: i.investPct } },
    { key: 'free', amount: free, want: free, info: { surplus: left, pct: 100 - i.investPct } }
  ];
}

// planned: nothing confirmed yet · partial · done: every earmarked line is where it should be.
export function planStatus(plan) {
  const lines = plan.lines.filter((l) => EARMARK_KEYS.includes(l.key) && l.amountMinor > 0);
  const done = lines.filter((l) => l.done).length;
  return !lines.length || done === lines.length ? 'done' : done ? 'partial' : 'planned';
}

export const unallocated = (plan) => plan.amountMinor - plan.lines.reduce((s, l) => s + (l.amountMinor || 0), 0);
