// Monthly fixed commitments: what the household has signed up to spend or set aside each month.
// Loans, recurring bills, budgets and goal plans, each counted once. Pure.

export const COMMITMENT_GROUPS = {
  loan: 'Loan instalments',
  bill: 'Fixed bills',
  budget: 'Budgets',
  saving: 'Savings plans'
};

// A schedule's amount expressed per month.
export function perMonth(amount, schedule) {
  const n = schedule?.interval || 1;
  switch (schedule?.freq) {
    case 'weekly': return Math.round((amount * 52) / (12 * n));
    case 'yearly': return Math.round(amount / (12 * n));
    case 'every_n_months': return Math.round(amount / n);
    default: return Math.round(amount / n);
  }
}

/*
 inputs: { templates, loans: [{ account, terms, outstanding }], budgets (this month), goals,
           accounts (Map), categories (Map), toBase(minor, currency) -> base | null }
*/
export function monthlyCommitments({ templates, loans, budgets, goals, accounts, categories, toBase, today }) {
  const items = [];
  const add = (kind, label, amount, source, note) => { if (amount > 0) items.push({ kind, label, amount, source, note }); };
  const loansByTemplate = new Set();
  const templatedCategories = new Set();

  for (const t of templates) {
    if (!t.active || t.deleted) continue;
    // Plans that haven't started yet (baby costs from May 2027) and one-off items aren't a monthly commitment today.
    if (t.schedule?.count === 1 || (today && t.schedule?.startDate > today)) continue;
    const e = t.transactionTemplate;
    const acc = accounts.get(e.accountId);
    if (!acc) continue;
    const native = e.amountMinor ?? (e.lines || []).reduce((s, l) => s + (l.amountMinor || 0), 0);
    const base = toBase(native, acc.currency);
    if (base == null) continue;
    const monthly = perMonth(base, t.schedule);
    const note = t.schedule?.freq && t.schedule.freq !== 'monthly' ? 'monthly equivalent' : null;
    if (e.type === 'expense') {
      (e.lines || []).forEach((l) => l.categoryId && templatedCategories.add(l.categoryId));
      add('bill', t.name, monthly, { type: 'template', id: t.id }, note);
    } else if (e.type === 'loan_payment') {
      loansByTemplate.add(e.toAccountId);
      add('loan', t.name, monthly, { type: 'template', id: t.id }, note);
    } else if (e.type === 'transfer') {
      const to = accounts.get(e.toAccountId);
      // Money moved to savings or investments every month is a commitment; shuffling between spending accounts isn't.
      if (to && acc.liquid && !to.liquid) add('saving', t.name, monthly, { type: 'template', id: t.id }, note);
    }
  }

  for (const { account, terms, outstanding } of loans) {
    if (!terms?.instalmentMinor || outstanding <= 0 || loansByTemplate.has(account.id) || account.archived) continue;
    const base = toBase(terms.instalmentMinor, account.currency);
    if (base != null) add('loan', account.name, base, { type: 'loan', id: account.id });
  }

  // Budgets for categories a bill already covers would count the same money twice.
  for (const b of budgets) {
    if (b.deleted || templatedCategories.has(b.categoryId) || b.categoryId === 'cat-loan-interest') continue;
    add('budget', categories.get(b.categoryId)?.name || 'Budget', b.amountMinor, { type: 'budget', id: b.categoryId });
  }

  for (const g of goals) {
    if (g.deleted || g.archived) continue;
    add('saving', g.name, g.plannedMonthlyMinor || 0, { type: 'goal', id: g.id });
  }

  const groups = Object.entries(COMMITMENT_GROUPS).map(([kind, label]) => {
    const list = items.filter((i) => i.kind === kind).sort((a, b) => b.amount - a.amount);
    return { kind, label, items: list, total: list.reduce((s, i) => s + i.amount, 0) };
  }).filter((g) => g.items.length);
  return { groups, total: groups.reduce((s, g) => s + g.total, 0) };
}
