// Possible-duplicate warning (AR-9.2): same type, same account, same amount, within ±windowDays.
import { isLive } from './ledger.js';
import { diffDays } from './dates.js';

export function findPossibleDuplicates(candidate, transactions, windowDays = 3) {
  const key = (postings) => postings
    .filter((p) => p.accountId)
    .map((p) => `${p.accountId}:${p.amountMinor}`);
  const mine = new Set(key(candidate.postings));
  return transactions.filter((tx) =>
    isLive(tx) &&
    tx.id !== candidate.id &&
    tx.type === candidate.type &&
    Math.abs(diffDays(tx.date, candidate.date)) <= windowDays &&
    key(tx.postings).some((k) => mine.has(k)));
}
