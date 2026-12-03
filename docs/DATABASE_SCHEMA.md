# FinTrack Personal — Database Schema

**Status:** Approved (M1, 2026-11-29) · **Schema version:** 1
Storage: IndexedDB database `fintrack`. See [SYSTEM_ARCHITECTURE §5–6](SYSTEM_ARCHITECTURE.md) for encryption and migrations.

---

## 1. Conventions

| Convention | Rule |
|---|---|
| IDs | `crypto.randomUUID()` strings. Never reused. |
| Money | Integer **minor units** (`amountMinor`) + ISO 4217 `currency`. RM 12.34 → `1234`, `"MYR"`. JPY-style 0-decimal currencies use the currency's exponent from `currencies`. |
| Quantities | Decimal **strings** (`"12.5"`, `"0.00431"`) parsed with a fixed-point helper, never JS floats (crypto needs up to 8 dp). |
| Prices / FX rates | Decimal strings. |
| Dates | `YYYY-MM-DD` (local, Asia/Kuala_Lumpur). Months `YYYY-MM`. Timestamps ISO 8601 with offset. |
| Common fields | Every record: `id`, `createdAt`, `updatedAt`, `version` (int, +1 per write), `deleted` (bool, soft delete per D8). |
| Encryption | Physical row = `{ id, updatedAt, deleted, [indexed plaintext fields], iv, data }` where `data` = AES-GCM ciphertext of the full logical record. Fields below are the **logical** (decrypted) record. |
| Plaintext ids | Record ids are plaintext keys. User-created records use random UUIDs; seeded records use readable ids (`MYR`, `cat-groceries`) that only reveal public defaults. |
| References | Foreign keys by `id`. Referential checks enforced in `repo.js` (IndexedDB has none). An account or category in use cannot be hard-deleted, only archived. |

## 2. Store list

| Store | Purpose | Plaintext indexes |
|---|---|---|
| `meta` | Schema version, wrapped keys, KDF params | — (not encrypted, holds no financial data) |
| `settings` | User preferences | — |
| `currencies` | Currency list & decimals | — |
| `fxRates` | Dated FX rates to base | `date` |
| `accounts` | All balance-sheet accounts (assets & liabilities) | — |
| `categories` | Income & expense categories (P&L accounts) | — |
| `transactions` | Ledger entries with postings | `date` |
| `recurringTemplates` | Templates producing due items | — |
| `budgets` | Monthly budget per category | `month` |
| `instruments` | Securities / crypto / funds | — |
| `trades` | Buy / sell / split events | `date` |
| `prices` | Dated instrument prices | `date` |
| `valuations` | Dated market values for valuation-based accounts | `date` |
| `loanTerms` | Amortisation details for loan accounts | — |
| `contracts` | Offshore contract income records | — |
| `goals` | Savings goals | — |
| `goalAllocations` | Earmarks of account money to goals | — |
| `incomePlans` | How a received payment was split (v1.8, DB version 2) | — |
| `snapshots` | Month-end computed balances (rebuildable) | `month` |
| `auditLog` | Append-only change history | `ts` |
| `backups` | Automatic local encrypted snapshots (pre-migration / pre-restore) | `createdAt` |
| `migrationArchive` | Records removed/transformed by migrations | — |

## 3. Store definitions

### 3.1 `meta` (key-value)

| Key | Value |
|---|---|
| `schemaVersion` | `1` |
| `kdf` | `{ name, hash, iterations, salt }` |
| `wrappedDekPassphrase` | `{ iv?, wrapped }` (b64) |
| `wrappedDekRecovery` | `{ wrapped, salt }` |
| `verifier` | AES-GCM encryption of a known constant, used to validate unlock |
| `lastBackupAt` | timestamp |
| `changesSinceBackup` | int |

### 3.2 `settings` (single record id `"settings"`)

```js
{ baseCurrency: "MYR", locale: "en-MY", timezone: "Asia/Kuala_Lumpur",
  autoLockMinutes: 10, plaintextDates: true, backupReminderDays: 14,
  monthStartDay: 1,
  forecast: { conservativePayDelayMonths: 1, conservativeVariableUpliftPct: 10,
              optimisticIncludeExpected: true, optimisticUseProbability: true,
              essentialCategoryIds: [] },
  duplicateWindowDays: 3 }
```

### 3.3 `currencies`

`{ code: "MYR", name, symbol: "RM", exponent: 2 }`. Seeded: MYR, USD, SGD, EUR, GBP, AUD, BTC (exp 8), ETH (exp 8). The id is the code.

### 3.4 `fxRates`

| Field | Type | Notes |
|---|---|---|
| `date` | date | Rate effective from this date |
| `currency` | code | e.g. `USD` |
| `rateToBase` | decimal string | 1 unit of `currency` = `rateToBase` MYR, e.g. `"4.4650"` |
| `source` | string | free text (`"Maybank board"`) |

Lookup rule: the latest rate with `date <= asOf`. If none exists → error state shown in UI, never a silent `1.0`.

### 3.5 `accounts`

| Field | Type | Notes |
|---|---|---|
| `name` | string | "Maybank Savings" |
| `type` | enum | see table below |
| `class` | `asset` \| `liability` | derived from type, stored for queries |
| `currency` | code | single currency per account |
| `liquid` | bool | counts towards **Available cash** |
| `valuationMode` | `ledger` \| `valuation` \| `holdings` | how the value is computed (ACCOUNTING_RULES §5) |
| `institution` | string? | |
| `openingDate` | date | |
| `archived` | bool | hidden from pickers; history kept |
| `sortOrder` | int | |
| `notes` | string? | |
| `linkedAssetAccountId` | id? | e.g. housing loan → property |

| `type` | class | default `valuationMode` | default `liquid` |
|---|---|---|---|
| `cash` | asset | ledger | true |
| `bank` | asset | ledger | true |
| `ewallet` | asset | ledger | true |
| `fixed_deposit` | asset | ledger | false |
| `brokerage` | asset | holdings (cash part = ledger) | false |
| `crypto_wallet` | asset | holdings | false |
| `epf` | asset | valuation | false |
| `property` | asset | valuation | false |
| `other_asset` | asset | valuation | false |
| `receivable` | asset | ledger (system, one per currency) | false |
| `credit_card` | liability | ledger | false |
| `housing_loan` | liability | ledger | false |
| `car_loan` | liability | ledger | false |
| `personal_loan` | liability | ledger | false |
| `other_liability` | liability | ledger | false |

Opening balances are recorded as a transaction against the system category `Opening Balance Equity` (ACCOUNTING_RULES §3.7), never as a field on the account.

### 3.6 `categories`

| Field | Type | Notes |
|---|---|---|
| `name` | string | |
| `kind` | `income` \| `expense` \| `system` | |
| `parentId` | id? | max depth 2 |
| `operating` | bool | counts in income/expense/savings-rate. false for system categories such as realised gains and FX |
| `essential` | bool | expense only, used for emergency runway |
| `fixed` | bool | expense only: fixed vs variable for forecast |
| `taxTag` | string? | reserved |
| `archived` | bool | |

**System categories** (seeded, cannot be deleted): `Opening Balance Equity`, `Realised Investment Gain/Loss`, `Unrealised Revaluation`, `FX Gain/Loss`, `Balance Adjustment`, `Loan Interest` (expense, operating), `Investment Fees` (expense, operating), `Dividends` (income, operating, passive).

Seed income categories: Offshore Contract Income, Salary, Allowances, Dividends, Interest, Rental, Other Income.
Seed expense categories: Housing, Utilities, Groceries, Food & Dining, Transport, Insurance, Medical, Baby & Children, Education, Family Support, Personal, Entertainment, Travel, Gifts & Donations, Fees & Charges, Loan Interest, Other.

### 3.7 `transactions`

| Field | Type | Notes |
|---|---|---|
| `date` | date | plaintext index (unless `plaintextDates=false`) |
| `type` | enum | `expense`, `income`, `transfer`, `card_payment`, `loan_payment`, `investment_trade`, `dividend`, `opening`, `adjustment`, `revaluation`, `contract_receipt`, `contract_earned` |
| `description` | string | payee / memo |
| `notes` | string? | |
| `postings` | Posting[] | ≥ 2, **sum to zero in base currency** (ACCOUNTING_RULES §2) |
| `status` | `posted` \| `void` | void keeps the record and excludes it from balances |
| `recurringTemplateId` | id? | |
| `recurringDueDate` | date? | with templateId, a unique key that prevents double-confirming |
| `contractId` | id? | |
| `tradeId` | id? | |
| `clientRequestId` | uuid | idempotency key generated when the form opens (ACCOUNTING_RULES §9) |
| `attachments` | — | not in v1 |

**Posting**

| Field | Type | Notes |
|---|---|---|
| `id` | uuid | |
| `accountId` | id? | exactly one of `accountId` / `categoryId` |
| `categoryId` | id? | |
| `amountMinor` | int | signed: **debit positive, credit negative** |
| `currency` | code | must equal the account's currency |
| `baseAmountMinor` | int | in MYR, frozen at entry using the FX rate of `date` |
| `fxRate` | decimal string? | rate used, null when currency = base |
| `memo` | string? | per-line note for splits |

### 3.8 `recurringTemplates`

| Field | Type | Notes |
|---|---|---|
| `name` | string | |
| `transactionTemplate` | partial transaction | type, description, postings (amounts may be `estimated`) |
| `amountIsEstimate` | bool | e.g. electricity bill varies |
| `schedule` | object | `{ freq: "monthly"\|"weekly"\|"yearly"\|"every_n_months", interval, dayOfMonth, startDate, endDate?, count? }` |
| `forecastInclude` | bool | used in the cashflow forecast |
| `active` | bool | |
| `lastConfirmedDueDate` | date? | |

### 3.9 `budgets`

`{ month: "2026-12", categoryId, amountMinor, currency: "MYR" }`. Unique (month, categoryId). The "copy last month" action creates new rows; budgets never roll forward implicitly.

### 3.10 `instruments`

| Field | Type | Notes |
|---|---|---|
| `symbol` | string | `1155.KL`, `VOO`, `BTC` |
| `name` | string | |
| `assetClass` | enum | `my_equity`, `us_equity`, `etf`, `reit`, `unit_trust`, `crypto`, `bond`, `other` |
| `currency` | code | quote currency |
| `exchange` | string? | `BURSA`, `NYSE`, `NASDAQ` |
| `quantityDecimals` | int | 0 for Bursa lots-as-units, 8 for crypto |

### 3.11 `trades`

| Field | Type | Notes |
|---|---|---|
| `date` | date | |
| `accountId` | id | brokerage / crypto_wallet account |
| `instrumentId` | id | |
| `side` | `buy` \| `sell` \| `split` \| `transfer_in` \| `transfer_out` | |
| `quantity` | decimal string | positive |
| `priceMinor` | decimal string | per unit, in instrument currency |
| `feesMinor` | int | brokerage + stamp duty + clearing |
| `currency` | code | |
| `splitRatio` | string? | `"2:1"` for splits |
| `transactionId` | id | the ledger transaction that moves cash (§ACCOUNTING_RULES 5.3) |

### 3.12 `prices`

`{ instrumentId, date, price: decimal string, currency, source }`. Valuation uses the latest price with `date <= asOf`. When no price exists, the holding is valued at cost and flagged "stale".

### 3.13 `valuations`

`{ accountId, date, valueMinor, currency, source: "EPF statement" | "bank valuation" | "estimate", notes }`. Only for `valuationMode = valuation` accounts.

### 3.14 `loanTerms`

| Field | Type | Notes |
|---|---|---|
| `accountId` | id | liability account |
| `principalMinor` | int | original amount |
| `annualRatePct` | decimal string | current rate. A history array allows rate changes: `rates: [{from, pct}]` |
| `termMonths` | int | |
| `startDate` | date | |
| `instalmentMinor` | int | contractual monthly payment |
| `paymentDay` | int | |
| `paymentAccountId` | id | default source account |
| `interestMethod` | `reducing_balance_daily` \| `reducing_balance_monthly` \| `flat` | MY housing loans are usually daily reducing; MY hire purchase (car) is usually flat (Rule of 78 if settled early) |

### 3.15 `contracts`

| Field | Type | Notes |
|---|---|---|
| `title` | string | "Petronas FPSO hitch Dec" |
| `client` | string | agency / operator |
| `status` | enum | `expected`, `confirmed`, `earned`, `received`, `cancelled` |
| `probabilityPct` | int 0–100 | used only for `expected` in the optimistic scenario |
| `startDate`, `endDate` | date | work period |
| `expectedPayDate` | date | |
| `grossMinor` | int | |
| `deductionsMinor` | int | tax/agency/insurance withheld, if known |
| `netMinor` | int | = gross − deductions. **What is forecast** |
| `currency` | code | often USD or MYR |
| `depositAccountId` | id | expected receiving account |
| `history` | `[{status, at, note}]` | every status change, append-only |
| `earnedTransactionId` | id? | set when status → earned |
| `receiptTransactionIds` | id[] | one or more payments (partial payments allowed) |
| `receivedMinor` | int | sum of receipts, derived and cached |
| `notes` | string? | |

### 3.16 `goals`

| Field | Type | Notes |
|---|---|---|
| `name` | string | |
| `type` | enum | `emergency`, `baby`, `renovation`, `investment`, `general` |
| `targetMinor` | int | MYR. For `emergency`, may be `auto` = N × monthly essential spend |
| `targetMonthsOfExpenses` | int? | emergency only, default 6 |
| `targetDate` | date? | |
| `plannedMonthlyMinor` | int | |
| `priority` | int | for allocation suggestions |
| `archived`, `achievedAt` | | |

### 3.17 `goalAllocations`

`{ goalId, accountId, amountMinor, currency, effectiveDate, note }`. Each row is an allocation **event**: positive allocates, negative releases. The current allocation per (goal, account) is the sum of its events. Constraint: Σ allocations on an account ≤ that account's balance (ACCOUNTING_RULES §8).

### 3.17a `incomePlans` (v1.8)

`{ txId|null, date, accountId, amountMinor, lines: [{ key, goalId|null, amountMinor, recommendedMinor|null, accountId, done }] }`. `key` is `living`, `emergency`, `baby`, `sinking`, `invest` or `free`. Only `emergency`, `baby`, `sinking` and `invest` lines create `goalAllocations` events (in `accountId`); `living` and `free` are labels on ordinary cash. Σ line amounts ≤ `amountMinor`. Editing or undoing a plan writes allocation/release events only, never transactions. Moving a line to another account records one transfer.

### 3.18 `snapshots`

`{ month, computedAt, netWorthMinor, assetsMinor, liabilitiesMinor, availableCashMinor, receivablesMinor, accountBalances: {accountId: baseMinor}, rulesVersion }`. Rebuildable. `rulesVersion` mismatch → rebuild.

### 3.19 `auditLog`

`{ ts, store, recordId, action: "create"|"update"|"delete"|"restore"|"void", before?: object, after?: object, reason? }`. Append-only, encrypted. Retained indefinitely (purgeable older than N months in Settings).

## 4. Integrity constraints (enforced in `repo.js`)

1. `transactions.postings` Σ `baseAmountMinor` = 0. Rounding residue ≤ 1 sen per foreign-currency posting is booked to `FX Gain/Loss`.
2. Every posting's `currency` = its account's currency. Category postings are in base currency.
3. A transaction must not post to an archived account or category (editing old transactions is allowed).
4. `(recurringTemplateId, recurringDueDate)` is unique among non-deleted transactions.
5. `clientRequestId` is unique among non-deleted transactions.
6. Contract status transitions must follow ACCOUNTING_RULES §6.1.
7. Goal allocations cannot exceed the account balance at `effectiveDate` or at today.
8. A hard purge of an account, category or instrument is blocked while any non-deleted record references it.

## 5. Planned evolution

- v1.1: `attachments` (encrypted blobs), `importRules` (CSV import mapping), `syncState`.
- Additive migrations are preferred. Renames use copy-then-archive.
