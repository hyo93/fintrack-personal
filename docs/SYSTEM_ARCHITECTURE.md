# FinTrack Personal — System Architecture

**Status:** Approved (M1, 2026-11-29) · **Version:** 0.1
Assumes PRD decisions D1, D2, D7, D9, D12 at their recommended defaults.

---

## 1. Overview

```text
┌─────────────────────────── Browser (single origin) ───────────────────────────┐
│                                                                               │
│   UI layer (src/components, src/modules/*/view.js)                            │
│        │  events                       ▲ render(state)                        │
│        ▼                               │                                      │
│   Services (src/modules/*/service.js) — validation, orchestration             │
│        │                               ▲                                      │
│        ▼                               │                                      │
│   Core engines (src/core) — PURE functions, no I/O                            │
│     ledger · balances · valuation · networth · forecast · goals · fx · money  │
│        │                                                                      │
│        ▼                                                                      │
│   Repository (src/database) — typed CRUD, migrations, audit log               │
│        │                                                                      │
│        ▼                                                                      │
│   Crypto (src/security) — key derivation, AES-GCM encrypt/decrypt             │
│        │                                                                      │
│        ▼                                                                      │
│   IndexedDB  (encrypted record payloads)                                      │
│                                                                               │
│   Service worker — caches app shell for offline use                           │
└───────────────────────────────────────────────────────────────────────────────┘
        │ user-initiated only
        ▼
  Encrypted backup file (.fintrack.json) → user's private GitHub repo / cloud drive
```

GitHub Pages serves static files only. There is **no server code and no network call carrying financial data**.

## 2. Repository layout

```text
fintrack-personal/
├── docs/                  # SDD specifications (this folder)
├── src/
│   ├── core/              # pure logic: money.js, ledger.js, balances.js, valuation.js,
│   │                      #   networth.js, forecast.js, goals.js, fx.js, dates.js
│   ├── database/          # db.js (open/upgrade), repo.js, migrations/, audit.js
│   ├── security/          # crypto.js, keystore.js, backup.js
│   ├── modules/           # one folder per feature: accounts/, transactions/, categories/,
│   │                      #   budgets/, investments/, assets/, liabilities/, contracts/,
│   │                      #   forecast/, goals/, dashboard/, reports/, settings/
│   ├── components/        # reusable UI: amount-input, date-input, modal, list, chart
│   ├── styles/            # tokens.css, base.css, components.css
│   ├── app.js             # bootstrap, router, lock screen
│   └── vendor/            # pinned third-party files (chart lib) — committed, no CDN at runtime
├── tests/
│   ├── core/              # node --test unit tests for src/core
│   ├── fixtures/          # canonical datasets with expected totals
│   └── browser/           # manual/automated browser checklists
├── index.html
├── manifest.json
├── service-worker.js
└── 404.html               # SPA fallback for GitHub Pages
```

The **public** GitHub repo contains code and docs only. Backups go to a **separate private repo**. A `.gitignore` excludes `*.fintrack.json`.

## 3. Layer rules

| Layer | May import | Must not |
|---|---|---|
| core | core only | touch DOM, IndexedDB, Date.now() (time is passed in), crypto |
| database | core (types), security | touch DOM |
| security | — (Web Crypto only) | log keys, persist raw keys |
| services | core, database | touch DOM directly |
| views/components | services, core (formatting) | write to IndexedDB directly |

This keeps every financial rule testable under Node without a browser (NFR-09).

## 4. Routing & state

- Hash router (`#/dashboard`, `#/transactions?month=2026-11`), so it works on GitHub Pages without server rewrites.
- One in-memory decrypted cache per store, loaded after unlock. Dataset target is ≤ 50k records, so the whole working set stays in memory. Views get derived state from core functions; derived values are never persisted, except month-end snapshots (§8).
- Simple pub/sub: services emit `changed:<store>` and subscribed views re-render.

## 5. Security design

### 5.1 Key hierarchy

```text
passphrase ──PBKDF2-SHA256 (600,000 iter, 16-byte salt)──► KEK (AES-KW, non-extractable)
                                                            │ unwraps
recovery key (random 160-bit, 32-char base32) ──HKDF-SHA256──► KEK2 ─┘
                                                            ▼
                                                DEK (AES-GCM-256, random)
                                                            │ encrypts
                                                 every record payload
```

- **DEK** (data encryption key) is generated once and encrypts all records. It is stored only **wrapped**, twice: once by the passphrase KEK and once by the recovery-key KEK. So you can change the passphrase without re-encrypting the data, and the recovery key works if the passphrase is forgotten.
- The unwrapped DEK lives only in memory as a non-extractable `CryptoKey`. Locking the app or auto-lock (default 10 min idle, configurable) drops it.
- Each record is encrypted with AES-GCM: a fresh 12-byte IV per write, and AAD = `storeName|id`, which stops encrypted payloads being swapped between records. (The schema version is kept inside the payload, so a migration doesn't have to re-key every record.)
- Wrapping needs an extractable DEK. It is extractable only for the moment it is wrapped (setup, passphrase change); for normal use it is unwrapped as non-extractable.
- Argon2 is not available in Web Crypto. PBKDF2 at 600k iterations follows OWASP 2023 guidance. The iteration count is stored with the salt so it can be raised later.

### 5.2 What stays plaintext in IndexedDB

Only what is needed to query without decrypting everything: `id`, `updatedAt`, `deleted`, and for transactions `date` (needed to load by month). Amounts, payees, notes, account names and categories are **always encrypted**.

> Trade-off: transaction dates leak activity patterns to someone with device access. Accepted. Set `plaintextDates=false` to encrypt dates as well, at a load-time cost.

### 5.3 Backup file format (`.fintrack.json`)

```json
{
  "format": "fintrack-backup",
  "formatVersion": 1,
  "appVersion": "1.0.0",
  "schemaVersion": 1,
  "createdAt": "2026-11-29T10:15:00+08:00",
  "kdf": { "name": "PBKDF2", "hash": "SHA-256", "iterations": 600000, "salt": "<b64>" },
  "cipher": { "name": "AES-GCM", "iv": "<b64>" },
  "payload": "<b64 ciphertext of gzip(JSON of all stores)>",
  "checksum": "<b64 SHA-256 of plaintext JSON, inside ciphertext — see below>"
}
```

- The backup has its **own passphrase**, which may equal the app passphrase. It is independent of the device DEK, so it can be restored on any device.
- AES-GCM authentication means a wrong passphrase or a tampered file **fails to decrypt**. There is no partial output.
- The plaintext also contains a SHA-256 of the store data and per-store record counts. After decryption these are verified before anything is written.
- Restore modes: **Replace** (wipes local data after taking an automatic local backup) or **Preview only**. Merge is out of scope for v1.
- Compression uses `CompressionStream('gzip')`, which is native.

### 5.4 Threat model (v1)

| Threat | Mitigation |
|---|---|
| Lost/stolen phone | At-rest encryption + auto-lock |
| Backup file leaked | AES-GCM + strong passphrase; strength meter enforces ≥ 12 chars or 4-word passphrase |
| Malicious script injection (XSS) | No `innerHTML` with user data (use `textContent`); strict CSP meta tag; no third-party runtime scripts (vendored, pinned) |
| Supply chain | Zero runtime dependencies except one vendored chart lib with recorded SHA-256 |
| GitHub token leak (v1.1) | Fine-grained token scoped to the single backup repo, contents:write only, stored encrypted with DEK |
| Data in public repo | `.gitignore` + pre-commit check rejecting `*.fintrack.json` and number-heavy JSON in `src/` |
| Browser evicts storage | Request `navigator.storage.persist()`; backup reminder when last backup > 14 days or > 50 changes |

CSP (meta tag): `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'`.

## 6. Storage & migrations

- One IndexedDB database `fintrack`, versioned by `schemaVersion` (integer, starting at 1). See [DATABASE_SCHEMA](DATABASE_SCHEMA.md).
- There are two kinds of version:
  - **Structural version** (IndexedDB `version`): object stores and indexes. Upgraded in `onupgradeneeded` before unlock. **Additive only**: it never deletes a store or index.
  - **Data version** (`meta.dataVersion`): the shape of the record contents. Records are encrypted, so data migrations run **after unlock**.
- Data migrations are ordered `{ version, up(data, ctx) }` objects in `src/database/migrations/`. `up` receives the whole decrypted dataset in memory and returns the new one (pure). Rules:
  1. Before migrating, the raw encrypted rows are copied to the `backups` store as an automatic local snapshot (no decryption needed).
  2. A migration may add, transform or move data. It **never deletes** a record without first copying it to `migrationArchive`.
  3. Record counts per store (+ archived) are compared before and after. A mismatch aborts **before anything is written**.
  4. All re-encrypted records are written in **one** IndexedDB transaction. IndexedDB transactions can't wait on Web Crypto, so all encryption finishes before the transaction opens. Any failure aborts the whole transaction, leaving the old data intact.
- Every write goes through `repo.js`, which sets `updatedAt` and `version`, appends to `auditLog`, and emits change events.

## 7. Offline / PWA

- `service-worker.js` precaches the app shell (HTML, JS, CSS, icons, vendor) under a versioned cache name. Cache-first for shell, no runtime caching (there is nothing else to fetch).
- Updates: a new SW installs in the background and the UI shows "Update available — reload". It never auto-reloads mid-entry.
- `manifest.json`: standalone display, theme colour, 192/512 icons, so it can be installed to the home screen on Android and iOS.

## 8. Snapshots

At first unlock after each month end, the app computes and stores an encrypted `snapshot` for the month just ended: net worth, assets, liabilities, available cash, per-account balances. Snapshots speed up the net-worth history chart. They are **always recomputable**: a "Rebuild history" action regenerates them from the ledger and valuations, and the test suite asserts snapshot == recomputation.

## 9. Testing strategy

| Level | Tool | Covers |
|---|---|---|
| Unit | `node --test` on `src/core` | All rules in ACCOUNTING_RULES, every scenario in TEST_PLAN |
| Integration | `node --test` + `fake-indexeddb` (dev dependency only) | Repository, migrations, backup round-trip |
| Browser | Manual checklist + Playwright (optional) | Offline, install, layouts at 360px / 1280px |

CI: a GitHub Action runs unit + integration tests on every push. Pages deploys only from `main` after the tests pass.

## 10. Deployment

1. Public repo `fintrack-personal`. Pages source: GitHub Actions workflow publishing the repo root, excluding `docs/` and `tests/`.
2. Private repo `fintrack-backups` holds backup files only.
3. Release = git tag `vX.Y.Z` + CHANGELOG entry. The service worker cache name includes the version.
