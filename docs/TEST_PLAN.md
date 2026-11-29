# FinTrack Personal — Test Plan

**Status:** Seeded in Phase 01; expanded each phase.
Core test cases are written as executable `node --test` specs in `tests/core/` against the pure engines in `src/core/`.

---

## 1. Canonical fixture

`tests/fixtures/canonical.js`: a small household with every account type, 3 months of transactions, 2 USD holdings, 1 housing loan, 1 credit card, EPF, 4 contracts (one per status) and 2 goals. Expected totals are hand-calculated and committed alongside it. Every reconciliation test runs against this fixture.

## 2. Roadmap accounting cases (release-blocking)

Start state for each case: Bank RM 10,000 · Broker cash RM 0 · Card owed RM 0 · Mortgage owed RM 300,000 · EPF RM 100,000 · no other records.

| ID | Scenario | Expected | Rules | AC |
|---|---|---|---|---|
| TC-01 | Transfer RM 1,000 bank → broker | Bank 9,000, Broker 1,000; total assets & net worth unchanged; month income 0, expenses 0 | AR-3.4 | AC-3.2 |
| TC-02 | Stock value rises RM 500 (price update) | Net worth +500; income 0; expenses 0; savings rate unchanged | AR-5.4 | AC-4.2 |
| TC-03 | Mortgage payment RM 2,000 = principal 800 + interest 1,200 | Bank −2,000; mortgage owed 299,200; expense +1,200 (Loan Interest); net worth −1,200 | AR-4.2 | AC-4.3 |
| TC-04 | Credit card purchase RM 300 (Groceries) | Expense +300; card owed 300; bank unchanged; net worth −300 | AR-3.2 | AC-4.4 |
| TC-05 | Card repayment RM 300 | Bank −300; card owed 0; expenses unchanged (still 300 total); net worth unchanged by the repayment | AR-3.6 | AC-3.2 |
| TC-06 | Contract earned RM 20,000, unpaid | Available cash unchanged; Receivables 20,000; headline net worth unchanged; NW incl. receivables +20,000; earned income +20,000 (accrual view), cash income 0 | AR-6.2, 6.8 | AC-5.2 |
| TC-07 | EPF valuation 100,000 → 103,000 | Net worth +3,000; available cash unchanged; income unchanged | AR-5.6 | AC-4.9 |

## 3. Additional core cases

| ID | Scenario | Expected |
|---|---|---|
| TC-08 | TC-06 then received RM 20,000 into bank | Bank +20,000; Receivables 0; cash income +20,000; accrual income not increased again |
| TC-09 | Contract USD 5,000 earned @4.40, received @4.50 | Receivable 22,000 MYR booked; receipt 22,500; FX gain 500 (non-operating); receivable 0 |
| TC-10 | Expected contract RM 30,000 @ 60% | Cash/NW/income unchanged; base forecast excludes; optimistic includes 18,000 |
| TC-11 | Buy 100 @ 10 fee 10; buy 100 @ 12 fee 10; sell 50 @ 15 fee 5 | avg cost 11.10; cost removed 555; proceeds 745; realised gain 190 (non-operating) |
| TC-12 | Allocate RM 5,000 bank to Baby Fund | Net worth & assets unchanged; free-to-allocate −5,000 |
| TC-13 | Bank falls to 3,000 with 5,000 allocated | Over-allocated warning 2,000; allocation not silently changed |
| TC-14 | Double submit same `clientRequestId` | One transaction |
| TC-15 | Confirm recurring due item twice | One transaction |
| TC-16 | Refund RM 50 of Groceries | Groceries expense −50 in refund month; income unchanged |
| TC-17 | Savings rate with income 0 | Displayed blank, no NaN/∞ |
| TC-18 | Forecast: monthly bill on 31st | Lands on 30 Nov, 31 Dec, 28 Feb (29 in leap year) |
| TC-19 | Net worth bridge over fixture quarter | Opening + components = closing, diff 0 sen |
| TC-20 | Cancel earned contract RM 4,000 | Bad Debt expense 4,000 in cancellation month; receivable 0; prior months unchanged |
| TC-21 | Money arithmetic: 0.1 + 0.2 style inputs ("0.10" + "0.20") | Exactly 30 minor units |
| TC-22 | Runway: cash 60,000, essential 7,500/mo, no income | 8.0 months |

## 4. Security & data tests

| ID | Test | AC |
|---|---|---|
| SEC-01 | Backup round-trip equality (counts + checksum) | AC-2.3 |
| SEC-02 | Wrong backup passphrase → error, no writes | AC-2.4 |
| SEC-03 | Tampered backup byte → error | AC-2.5 |
| SEC-04 | IndexedDB dump contains no plaintext financial fields | AC-2.6 |
| SEC-05 | Migration success + forced-failure rollback | AC-2.7 |
| SEC-06 | Auto-lock clears key | AC-2.8 |
| SEC-07 | Recovery key unlock; passphrase change | AC-2.9 |
| SEC-08 | Repo scan for backups/tokens | AC-8.3 |
| SEC-09 | XSS: description `<img src=x onerror=alert(1)>` renders as text | — |

## 5. Results log

| Date | Build | Suite | Pass | Fail | Notes |
|---|---|---|---|---|---|
| 2026-11-29 | 0.2.0 | `npm test` (unit + integration, fake-indexeddb) | 35 | 0 | SEC-01–07, SEC-09 (static check), AC-2.7 migrations, backup reminders, SW shell coverage |
| 2026-11-29 | 0.2.0 | Manual, Chrome on macOS, localhost | 9 | 0 | Setup → encrypted IndexedDB dump (no plaintext) → reload + unlock → wrong passphrase rejected → export backup → wipe → restore on new vault (wrong backup passphrase rejected, setting restored) → server stopped, app loads + unlocks offline → 500px layout, no horizontal scroll → no app console errors / CSP violations |

| 2026-11-29 | 0.3.0 | `npm test` | 77 | 0 | Phase 03: TC-01, TC-04, TC-05, TC-14, TC-15, TC-16, TC-17, TC-18, TC-21, cross-currency FX, duplicates, budgets, reconcile, services on encrypted repo |
| 2026-11-29 | 0.3.0 | Manual, Chrome, 390px + 1440px | 8 | 0 | Accounts via form (bank, cash, card owed) → expense/income/card purchase/card payment via form → balances & monthly totals hand-checked → duplicate warning + Save anyway → type switch clears category → recurring rent (Dec 1 upcoming) → inline budgets, honest totals → reconcile shows difference |

| 2026-11-29 | 0.4.0 | `npm test` | 102 | 0 | Phase 04: TC-02, TC-03, TC-07, TC-11, loan interest (monthly, daily, Rule of 78), payoff, holdings valuation & stale prices, oversell guard, FX holdings, net worth |
| 2026-11-29 | 0.4.0 | Manual, Chrome | 6 | 0 | Bank/brokerage/EPF/property/home loan/car loan via form with loan terms → buy 1,000 1155.KL (total RM 9,525 incl. fees) → Pay debt on home loan pre-fills RM 1,260 interest, RM 93 principal → Wealth net worth RM 198,740 hand-checked → loan page payoff month |

### M2 status: ✅ accepted 2026-11-29

| AC | Result | Evidence |
|---|---|---|
| AC-2.1 | ✅ | repo.test "persist across reopen"; manual reload |
| AC-2.2 | ✅ | Manual: server stopped, app loaded from SW cache; shell.test SW coverage |
| AC-2.3 | ✅ | repo.test backup→wipe→restore; manual round-trip |
| AC-2.4 | ✅ | SEC-02; manual |
| AC-2.5 | ✅ | SEC-03 + header-tamper test |
| AC-2.6 | ✅ | SEC-04; manual IndexedDB dump |
| AC-2.7 | ✅ | 4 migration tests incl. forced failures and snapshot rollback |
| AC-2.8 | ✅ | Owner verified on phone 2026-11-29 (1-minute auto-lock) |
| AC-2.9 | ✅ | vault.test recovery + passphrase change |
| AC-2.10 | ✅ | Owner verified on phone 2026-11-29: layout, Add to Home Screen; 1440px desktop checked |
| AC-2.11 | ✅ | No CSP violations; shell.test confirms no external URLs |

### M3 status (2026-11-29)

| AC | Result | Evidence |
|---|---|---|
| AC-3.1 | ✅ | finance.test edit/void/delete/undo; manual form flows |
| AC-3.2 | ✅ | TC-01, TC-05; manual (card payment not in expenses) |
| AC-3.3 | ✅ | finance.test opening balances; ledger.test register |
| AC-3.4 | ✅ | finance.test "summary equals sum of its transactions" |
| AC-3.5 | ✅ | TC-14 (incl. concurrent saves), TC-15 |
| AC-3.6 | ✅ | finance.test + schedule.test; manual warning |
| AC-3.7 | ✅ | schedule.test budget; copy-last-month / 6-month average in UI |
| AC-3.8 | ✅ | finance.test reconcile; manual difference preview |
| AC-3.9 | ✅ | ledger.test + finance.test FX |
| AC-3.10 | ✅ | Expense = open form → amount → category chip → Save (account/date default) |
| Owner phone check | ⏳ | Pending owner test on phone after deploy |

### M4 status (2026-11-29)

| AC | Result | Evidence |
|---|---|---|
| AC-4.1 | ✅ | wealth.test + wealth-services.test net worth; manual |
| AC-4.2 | ✅ | TC-02; services test (price update, income unchanged) |
| AC-4.3 | ✅ | TC-03; services test loan payment split |
| AC-4.4 | ✅ | TC-04, TC-05 (Phase 03) |
| AC-4.5 | ✅ | TC-11 |
| AC-4.6 | ✅ | services test USD holdings at today's FX |
| AC-4.7 | ✅ | stale/no-price flagged, valued at cost |
| AC-4.8 | ⚠️ | Daily-reducing formula verified by hand; needs comparison with a real bank statement by the owner |
| AC-4.9 | ✅ | TC-07; services test |
