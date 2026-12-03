# FinTrack Personal — User Guide

**App:** https://hyo93.github.io/fintrack-personal/ · **Version:** 1.0

FinTrack keeps your finances on **your device only**, encrypted with your passphrase. Nothing is sent to a server.

---

## 1. Install

| Phone | Steps |
|---|---|
| iPhone / iPad | Open the link in **Safari** → Share → **Add to Home Screen** → Add |
| Android | Open the link in **Chrome** → ⋮ → **Install app** (or Add to Home screen) |

> **Always open FinTrack the same way: from the Home Screen icon.**
> On iPhone, the Home Screen app and the same link opened in Safari keep **separate storage**. Data you enter in one doesn't appear in the other.

> **Keep this the only website on your GitHub account.** All `hyo93.github.io` sites share one browser storage area. Publishing another site there with code you don't control could put FinTrack at risk.

The app works offline once installed. When a new version is published you'll see *"A new version of FinTrack is ready"*. Tap **Reload**.

## 2. First setup (5 minutes)

1. **Create a passphrase**: at least 12 characters, or 4+ words. There is no reset.
2. **Write down the recovery key** on paper and keep it safe. It's the only way back in if you forget the passphrase.
3. **Accounts → Add account**: add every place money sits, with today's figure:
   - Bank, cash, e-wallets (Touch ’n Go), credit cards (amount owed)
   - Loans with their **interest rate, monthly instalment and payment day**
   - EPF (from i-Akaun), property (estimated value), brokerage / crypto accounts
4. **Budget**: type a monthly limit next to the categories you want to watch (food, baby, etc.).
5. **Recurring**: add bills with **"Repeat this"** ticked (utilities, insurance, parents' allowance).
6. **Settings → Categories**: tick **Essential** for spending you can't cut. The runway uses it.

## 3. Everyday use

| Task | How |
|---|---|
| Record spending | **Add** (top right) → amount → tap a category → Save |
| Paid by card | Same, but choose the card under *Paid from*. Paying the card bill later is **Pay debt**, not an expense |
| Move money between your accounts | **Transfer**. It never counts as spending |
| Pay a loan instalment | **Pay debt** → choose the loan. Interest is pre-filled; check it against your bank statement. Only the interest counts as spending |
| A bill is due | Home or **Recurring** → **Confirm** (or Skip). Nothing posts automatically |
| Split a receipt | On the expense form → **Split** |
| Mistake | Open the transaction → edit, **Void** or **Delete** (Undo appears for 8 seconds) |

## 4. Offshore contracts

| Stage | What you do | Effect |
|---|---|---|
| **Expected** | Agency mentions a job | Shown in the pipeline and the optimistic forecast only |
| **Confirmed** | Contract signed | Counted in the base forecast on the expected pay date |
| **Earned** | Hitch finished → *Mark earned* | Shown as **owed to you**. Bank balance unchanged |
| **Received** | Money arrives → *Record payment* | Bank balance goes up. Fees deducted and exchange-rate differences are booked automatically |
| **Cancelled** | Job falls through | Removed from forecasts; anything already earned is written off |

Partial payments: untick *"This settles the contract"*.

## 5. Forecast and runway

- **"If no new contract comes, you can last X months"** uses today's available cash against all bills, loans and day-to-day spending.
- Scenarios: **Base** (confirmed and earned contracts only), **Conservative** (payments a month late, spending +10%), **Optimistic** (adds expected contracts × likelihood).
- Tap any month to see every line behind its number.

## 6. Wealth, investments and goals

- **Wealth**: net worth = what you own − what you owe. Use **Update values** monthly for EPF, property and share prices. Price changes never count as income.
- **Investments → Record trade**: buys and sells with fees. Cost uses the weighted average. Record dividends as Income → Dividends into the brokerage account.
- **Goals**: earmark money already in your accounts (emergency fund, baby fund, sinking funds for yearly costs like road tax and insurance). Goals never add to net worth. "Free to set aside" shows cash no goal has claimed.
- **Split income** (More → Split income): when a payment arrives, tap **Split it**. FinTrack recommends, in order: living costs until the next confirmed payment, emergency fund to 3 months, what keeps the baby fund on track, sinking funds, emergency fund to 6 months, then 70% long-term investment / savings and 30% free to spend. Change any line and the impact updates. Confirming sets money aside (not spending). For each line, **Keep in** the account or **Move** it to another of your accounts (a transfer). **Change amounts** or **Undo split** any time; transactions are never changed.
- Home **Cash ≠ free to spend** shows how much of today's cash is set aside, needed for living until the next payment, and actually free.

## 7. Reports

Cashflow, spending by category, net worth history with a "what changed it" breakdown, asset allocation and debt payoff. Each has **Show data** and a CSV export (unencrypted, so keep it private).

## 8. Moving data between devices

See [BACKUP_AND_RECOVERY.md](BACKUP_AND_RECOVERY.md).
