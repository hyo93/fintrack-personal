// Investment holdings from trade transactions (ACCOUNTING_RULES §5.3, D5 weighted average cost).
// Realised P/L is computed here, not posted to the ledger: it is non-operating (AR-5.9) and
// recomputing from the trade sequence stays correct when earlier trades are edited.
import { isLive } from './ledger.js';
import { parseDecimal, lineValue, share, QTY_SCALE } from './decimal.js';
import { diffDays } from './dates.js';

const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.createdAt || '').localeCompare(b.createdAt || ''));

// Map "accountId|instrumentId" -> { accountId, instrumentId, qty (BigInt, scale 8), cost (minor), realised (minor), trades }
export function computeHoldings(transactions, { asOf, exponentOf = () => 2 } = {}) {
  const out = new Map();
  for (const tx of transactions.filter((t) => isLive(t) && t.type === 'trade' && (!asOf || t.date <= asOf)).sort(byDate)) {
    const e = tx.entry;
    const key = `${e.accountId}|${e.instrumentId}`;
    const h = out.get(key) || { accountId: e.accountId, instrumentId: e.instrumentId, qty: 0n, cost: 0, realised: 0, trades: 0 };
    const q = parseDecimal(e.quantity);
    const exp = exponentOf(tx);
    h.trades++;
    if (e.side === 'buy') {
      h.qty += q;
      h.cost += lineValue(q, e.price, exp) + (e.feesMinor || 0);
    } else if (e.side === 'sell') {
      const removed = h.qty > 0n ? share(h.cost, q, h.qty) : 0;
      const proceeds = lineValue(q, e.price, exp) - (e.feesMinor || 0);
      h.realised += proceeds - removed;
      h.cost -= removed;
      h.qty -= q;
    } else if (e.side === 'split') {
      // ratio "2:1" -> quantity doubles, cost unchanged (AR-5.12)
      const [a, b] = String(e.ratio).split(':').map((x) => BigInt(x));
      h.qty = (h.qty * a) / b;
    }
    out.set(key, h);
  }
  return out;
}

// Latest price on or before asOf for an instrument.
export function priceOn(prices, instrumentId, asOf) {
  let best = null;
  for (const p of prices) {
    if (p.deleted || p.instrumentId !== instrumentId || p.date > asOf) continue;
    if (!best || p.date > best.date) best = p;
  }
  return best;
}

// Market value per holding in instrument currency. Missing price -> valued at cost, flagged (AR-5.15).
export function valueHoldings(holdings, { prices, instruments, currencies, asOf, staleDays = 31 }) {
  const rows = [];
  for (const h of holdings.values()) {
    const inst = instruments.get(h.instrumentId);
    if (!inst) continue;
    const exp = currencies.get(inst.currency)?.exponent ?? 2;
    const p = priceOn(prices, h.instrumentId, asOf);
    const marketValue = p ? lineValue(h.qty, p.price, exp) : h.cost;
    rows.push({
      ...h,
      instrument: inst,
      currency: inst.currency,
      price: p,
      marketValue,
      unrealised: marketValue - h.cost,
      avgCostPerUnit: h.qty > 0n ? h.cost / Number(h.qty) * 10 ** QTY_SCALE / 10 ** exp : 0, // display only
      stale: !p ? 'no-price' : diffDays(p.date, asOf) > staleDays ? 'old' : null
    });
  }
  return rows;
}

// Lowest quantity the position ever reaches, given the trades (AR-5.14 must hold at every date,
// not just the sell's own date: a backdated sell or a deleted buy can break a later sell).
export function lowestPosition(transactions, accountId, instrumentId) {
  let qty = 0n;
  let low = 0n;
  for (const tx of transactions.filter((t) => isLive(t) && t.type === 'trade' && t.entry.accountId === accountId && t.entry.instrumentId === instrumentId).sort(byDate)) {
    const e = tx.entry;
    const q = parseDecimal(e.quantity);
    if (e.side === 'buy') qty += q;
    else if (e.side === 'sell') qty -= q;
    else if (e.side === 'split') { const [a, b] = String(e.ratio).split(':').map((x) => BigInt(x)); qty = (qty * a) / b; }
    if (qty < low) low = qty;
  }
  return low;
}

// Quantity held right now, for sell validation (AR-5.14).
export function heldQuantity(transactions, accountId, instrumentId, { excludeId, asOf } = {}) {
  const h = computeHoldings(transactions.filter((t) => t.id !== excludeId), { asOf }).get(`${accountId}|${instrumentId}`);
  return h ? h.qty : 0n;
}
