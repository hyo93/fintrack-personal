# FinTrack Personal — Known Issues & Limitations (v1.0)

| # | Area | Issue | Workaround / plan |
|---|---|---|---|
| 1 | Sync | No automatic sync between devices (by design: no server). | Export a backup on one device, restore on the other. |
| 2 | Storage | Browsers may clear site storage under pressure, especially Safari tabs that aren't installed. | Use the Home Screen app; keep monthly backups. |
| 3 | Restore | Restore replaces all data on the device (no merge). | Restore once when setting up a device; enter new data on one device only. |
| 4 | Prices & FX | Share prices and exchange rates are typed in manually (offline/privacy choice, D7). | Monthly *Update values* routine; FX rates in Settings. |
| 5 | Loans | Interest pre-fill is an estimate (daily/monthly reducing, flat Rule of 78). Rate changes need a manual update of the loan terms. | Always check the split against the bank statement; edit the interest field. |
| 6 | Loans | Payoff projection assumes the current rate and the contractual instalment every month. | — |
| 7 | Investments | Correcting a trade means deleting it and recording it again. A buy that later sells depend on can't be deleted until those sells are removed. | Record trades in date order. |
| 8 | Contracts | Amount is locked once a contract is earned. | Record the actual payment; differences are booked automatically. |
| 9 | Net worth bridge | Price, valuation and exchange-rate effects are shown as one combined line (calculated as the remainder). | Investment and Wealth pages show per-holding detail. |
| 10 | Month-end snapshots | Net worth history is recalculated from the ledger each time instead of being stored (DATABASE_SCHEMA `snapshots` store unused). Always consistent; may slow down after many years of data. | Revisit if reports take > 1 s. |
| 11 | Tax | No LHDN tax calculation. | Out of scope for v1. |
| 12 | Import | No bank statement / CSV import. | v1.1 candidate. |
