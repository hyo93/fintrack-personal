// Recurring schedules (DATABASE_SCHEMA §3.8) and due items (D6: user confirms, never auto-post).
import { addDays, addMonths, dayInMonth, monthOf, diffDays } from './dates.js';
import { isLive } from './ledger.js';

export const FREQUENCIES = {
  monthly: 'Monthly',
  every_n_months: 'Every N months',
  weekly: 'Weekly',
  yearly: 'Yearly'
};

// All occurrence dates in [from, to], inclusive. Month-end days clamp (TC-18).
export function occurrences(schedule, from, to) {
  const { freq, interval = 1, startDate, endDate, count } = schedule;
  const day = schedule.dayOfMonth || Number(startDate.slice(8, 10));
  const out = [];
  const last = endDate && endDate < to ? endDate : to;
  for (let i = 0; i < 2000; i++) {
    if (count && i >= count) break;
    let date;
    if (freq === 'weekly') date = addDays(startDate, 7 * interval * i);
    else {
      const stepMonths = freq === 'yearly' ? 12 * interval : interval;
      date = dayInMonth(addMonths(monthOf(startDate), stepMonths * i), day);
    }
    if (date > last) break;
    if (date >= from) out.push(date);
  }
  return out;
}

// Due (and soon-due) items not yet confirmed or skipped.
export function dueItems(templates, transactions, today, { aheadDays = 7, lookbackDays = 90 } = {}) {
  const confirmed = new Set(transactions
    .filter((tx) => isLive(tx) && tx.recurringTemplateId)
    .map((tx) => `${tx.recurringTemplateId}|${tx.recurringDueDate}`));
  const items = [];
  for (const t of templates) {
    if (!t.active || t.deleted) continue;
    const from = addDays(today, -lookbackDays) > t.schedule.startDate ? addDays(today, -lookbackDays) : t.schedule.startDate;
    for (const date of occurrences(t.schedule, from, addDays(today, aheadDays))) {
      if (confirmed.has(`${t.id}|${date}`) || (t.skippedDates || []).includes(date)) continue;
      items.push({ template: t, dueDate: date, overdueDays: Math.max(0, diffDays(date, today)) });
    }
  }
  return items.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}
