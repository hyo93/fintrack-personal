// Precaches the app shell so FinTrack works offline (SYSTEM_ARCHITECTURE §7).
// Bump VERSION on every release; tests/sw.test.js checks SHELL lists every file.
const VERSION = '0.2.0';
const CACHE = `fintrack-${VERSION}`;

const SHELL = [
  './',
  'index.html',
  'manifest.json',
  'icons/icon.svg',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'src/app.js',
  'src/components/dom.js',
  'src/components/feedback.js',
  'src/core/backup-status.js',
  'src/core/canonical.js',
  'src/core/format.js',
  'src/database/db.js',
  'src/database/migrations/001-initial-seed.js',
  'src/database/migrations/index.js',
  'src/database/repo.js',
  'src/database/schema.js',
  'src/database/seed.js',
  'src/database/snapshots.js',
  'src/modules/backup/dialogs.js',
  'src/modules/backup/service.js',
  'src/modules/lock/view.js',
  'src/modules/pages.js',
  'src/modules/settings/view.js',
  'src/modules/shell.js',
  'src/security/backup.js',
  'src/security/crypto.js',
  'src/security/encoding.js',
  'src/security/vault.js',
  'src/styles/base.css',
  'src/styles/components.css',
  'src/styles/tokens.css'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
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
