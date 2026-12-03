// Precaches the app shell so FinTrack works offline (SYSTEM_ARCHITECTURE §7).
// Bump VERSION on every release; tests/sw.test.js checks SHELL lists every file.
const VERSION = '1.8.0';
const CACHE = `fintrack-${VERSION}`;

const SHELL = [
  './',
  'index.html',
  'manifest.json',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/icon.svg',
  'src/app.js',
  'src/components/chart.js',
  'src/components/dom.js',
  'src/components/feedback.js',
  'src/components/viz.js',
  'src/core/accounts.js',
  'src/core/allocation.js',
  'src/core/backup-status.js',
  'src/core/balances.js',
  'src/core/budget.js',
  'src/core/canonical.js',
  'src/core/commitments.js',
  'src/core/contracts.js',
  'src/core/dates.js',
  'src/core/decimal.js',
  'src/core/duplicates.js',
  'src/core/forecast.js',
  'src/core/format.js',
  'src/core/fx.js',
  'src/core/goals.js',
  'src/core/holdings.js',
  'src/core/ledger.js',
  'src/core/loans.js',
  'src/core/money.js',
  'src/core/networth.js',
  'src/core/position.js',
  'src/core/recurring.js',
  'src/core/reports.js',
  'src/core/summary.js',
  'src/core/sync-merge.js',
  'src/database/db.js',
  'src/database/migrations/001-initial-seed.js',
  'src/database/migrations/002-holdings-accounts.js',
  'src/database/migrations/003-personal-categories.js',
  'src/database/migrations/index.js',
  'src/database/repo.js',
  'src/database/schema.js',
  'src/database/seed.js',
  'src/database/snapshots.js',
  'src/modules/accounts/view.js',
  'src/modules/allocate/view.js',
  'src/modules/backup/dialogs.js',
  'src/modules/backup/service.js',
  'src/modules/budget/view.js',
  'src/modules/commitments/view.js',
  'src/modules/contracts/view.js',
  'src/modules/finance.js',
  'src/modules/forecast/view.js',
  'src/modules/goals/view.js',
  'src/modules/lock/view.js',
  'src/modules/pages.js',
  'src/modules/recurring/view.js',
  'src/modules/reports/view.js',
  'src/modules/review/view.js',
  'src/modules/settings/reference.js',
  'src/modules/settings/view.js',
  'src/modules/shell.js',
  'src/modules/sync/service.js',
  'src/modules/transactions/view.js',
  'src/modules/ui.js',
  'src/modules/wealth/view.js',
  'src/modules/whatif/view.js',
  'src/security/backup.js',
  'src/security/crypto.js',
  'src/security/encoding.js',
  'src/security/vault.js',
  'src/styles/base.css',
  'src/styles/components.css',
  'src/styles/tokens.css'
];

self.addEventListener('install', (event) => {
  // cache: 'reload' bypasses the HTTP cache, so a new version never mixes in stale copies of files.
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('fintrack-') && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

// Cache-first for the shell. Nothing else is ever fetched.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (req.mode === 'navigate') return (await cache.match('index.html')) || fetch(req);
    return (await cache.match(req, { ignoreSearch: true })) || fetch(req);
  })());
});
