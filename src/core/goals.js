// Savings goals as earmarks on real account balances (ACCOUNTING_RULES §8). Pure.
// A goal never holds money of its own and is never added to assets (AR-8.2).
import { addMonths, monthOf, diffDays } from './dates.js';

export const GOAL_TYPES = {
  emergency: 'Emergency fund',
  baby: 'Baby fund',
  sinking: 'Sinking fund (yearly cost)',
  renovation: 'House renovation',
  investment: 'Long-term investment & savings',
  general: 'General savings'
};

// Current allocation per goal per account: Σ of allocation events (+ allocate, − release).
export function allocationTotals(allocations, { asOf } = {}) {
  const byGoalAccount = new Map();
  const byAccount = new Map();
  for (const a of allocations) {
    if (a.deleted || (asOf && a.effectiveDate > asOf)) continue;
    const k = `${a.goalId}|${a.accountId}`;
    byGoalAccount.set(k, (byGoalAccount.get(k) || 0) + a.amountMinor);
    byAccount.set(a.accountId, (byAccount.get(a.accountId) || 0) + a.amountMinor);
  }
  return { byGoalAccount, byAccount };
}

const ceilDiv = (a, b) => Math.ceil(a / b);

// A sinking fund's cost comes round every year: once its date has passed, the next one counts.
export function nextDue(date, today) {
  if (!date || date >= today) return date;
  let y = Number(today.slice(0, 4));
  const md = date.slice(5) === '02-29' ? '02-28' : date.slice(5);
  if (`${y}-${md}` < today) y++;
  return `${y}-${md}`;
}

/*
 inputs: { goals, allocations, accounts (Map), accountValues (Map accountId -> native value today),
           toBase(minor, currency) -> base | null, today, essentialMonthly,
           emergencyTargetFor(months) -> base: survival spending over that many months (same as the reserve) }
*/
export function goalsOverview({ goals, allocations, accounts, accountValues, toBase, today, essentialMonthly = 0, emergencyTargetFor }) {
  const { byGoalAccount, byAccount } = allocationTotals(allocations, { asOf: today });

  // Over-allocation (AR-8.3): allocations stay as entered; coverage is pro-rata to what's really there.
  const coverRatio = new Map();
  const overAllocated = [];
  for (const [accountId, total] of byAccount) {
    const value = Math.max(0, accountValues.get(accountId) || 0);
    if (total > value) {
      overAllocated.push({ account: accounts.get(accountId), allocated: total, value, short: total - value });
      coverRatio.set(accountId, total > 0 ? value / total : 0);
    }
  }

  const rows = goals.filter((g) => !g.deleted).map((g) => {
    let saved = 0;
    let covered = 0;
    const perAccount = [];
    for (const [k, amt] of byGoalAccount) {
      const [goalId, accountId] = k.split('|');
      if (goalId !== g.id || !amt) continue;
      const acc = accounts.get(accountId);
      const base = toBase(amt, acc?.currency || 'MYR') ?? 0;
      const ratio = coverRatio.get(accountId) ?? 1;
      saved += base;
      covered += Math.round(base * ratio);
      perAccount.push({ account: acc, amount: amt, base, short: ratio < 1 });
    }
    // Savings the owner typed in by hand (money not in a tracked account), on top of account earmarks.
    const manual = g.savedManualMinor || 0;
    saved += manual;
    covered += manual;
    // A cost plan (baby: check-ups, delivery, equipment…) adds up to the target. Items already paid (actual)
    // are funded by spending, so only what's still to pay needs saving.
    const plan = g.costPlan || [];
    const planTotal = plan.reduce((s, i) => s + (i.amountMinor || 0), 0);
    const paid = plan.reduce((s, i) => s + (i.actualMinor || 0), 0);
    const target = planTotal > 0 ? planTotal
      : g.type === 'emergency' && g.targetMonthsOfExpenses && !g.targetMinor
        ? (emergencyTargetFor ? emergencyTargetFor(g.targetMonthsOfExpenses) : g.targetMonthsOfExpenses * essentialMonthly)
      : g.targetMinor || 0;
    const stillToPay = planTotal > 0 ? plan.reduce((s, i) => s + Math.max(0, (i.amountMinor || 0) - (i.actualMinor || 0)), 0) : target;
    const remaining = Math.max(0, stillToPay - covered);
    const funded = target - remaining;
    const pct = target > 0 ? funded / target : 0;

    // AR-8.9 required monthly to hit the date; AR-8.8 estimated completion from the plan or recent pace.
    const due = g.type === 'sinking' ? nextDue(g.targetDate, today) : g.targetDate;
    let requiredMonthly = null;
    if (due && remaining > 0) {
      const months = Math.max(1, (Number(due.slice(0, 4)) * 12 + Number(due.slice(5, 7))) - (Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7))));
      requiredMonthly = ceilDiv(remaining, months);
    }
    const pace = g.plannedMonthlyMinor > 0 ? g.plannedMonthlyMinor : recentPace(allocations, g.id, today, accounts, toBase);
    let estCompletion = null;
    if (remaining === 0 && target > 0) estCompletion = 'done';
    else if (pace > 0) estCompletion = addMonths(monthOf(today), ceilDiv(remaining, pace));
    const onTrack = target === 0 ? null
      : remaining === 0 ? true
      : !due ? pace > 0
      : estCompletion && estCompletion !== 'done' ? estCompletion <= monthOf(due) : false;

    return {
      goal: g, due, target, saved, covered, manual, paid, funded, remaining, pct: Math.min(1, pct), overshoot: Math.max(0, covered - stillToPay),
      requiredMonthly, pace, estCompletion, onTrack, perAccount,
      monthsCovered: g.type === 'emergency' && essentialMonthly > 0 ? covered / essentialMonthly : null,
      nonLiquid: g.type === 'emergency' && perAccount.some((p) => p.account && !p.account.liquid) // AR-8.10 warning
    };
  });
  return { rows, overAllocated, byAccount };
}

// Average net allocation per month over the last 3 months (AR-8.8 fallback).
function recentPace(allocations, goalId, today, accounts, toBase) {
  const from = addMonths(monthOf(today), -2); // this month and the two before: 3 months
  let total = 0;
  for (const a of allocations) {
    if (a.deleted || a.goalId !== goalId || monthOf(a.effectiveDate) < from || a.effectiveDate > today) continue;
    total += toBase(a.amountMinor, accounts.get(a.accountId)?.currency || 'MYR') ?? 0;
  }
  return Math.round(total / 3);
}

// AR-8.5: liquid balances not earmarked for any goal.
export function freeToAllocate({ accounts, accountValues, byAccount, toBase }) {
  let free = 0;
  for (const a of accounts.values()) {
    if (!a.liquid || a.archived || a.deleted) continue;
    const left = Math.max(0, (accountValues.get(a.id) || 0) - (byAccount.get(a.id) || 0));
    free += toBase(left, a.currency) ?? 0;
  }
  return free;
}

export const daysUntil = (today, date) => (date ? diffDays(today, date) : null);
