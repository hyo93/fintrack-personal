// Bootstrap: open the database, lock/unlock, hash routing, auto-lock, service worker.
import { openDb, deleteDb, metaAccessor } from './database/db.js';
import { Repo } from './database/repo.js';
import { runMigrations } from './database/migrations/index.js';
import { vaultExists } from './security/vault.js';
import { h, mount } from './components/dom.js';
import { toast } from './components/feedback.js';
import { renderSetup, renderUnlock } from './modules/lock/view.js';
import { renderShell, PRIMARY, SECONDARY } from './modules/shell.js';
import { renderHome, renderMore } from './modules/pages.js';
import { renderSettings } from './modules/settings/view.js';
import { renderTransactions } from './modules/transactions/view.js';
import { renderAccounts } from './modules/accounts/view.js';
import { renderBudget } from './modules/budget/view.js';
import { renderRecurring } from './modules/recurring/view.js';
import { renderCategories, renderFx } from './modules/settings/reference.js';
import { renderWealth, renderInvestments } from './modules/wealth/view.js';
import { renderContracts } from './modules/contracts/view.js';
import { renderForecast } from './modules/forecast/view.js';
import { renderGoals } from './modules/goals/view.js';
import { renderAllocate } from './modules/allocate/view.js';
import { renderReports } from './modules/reports/view.js';
import { renderCommitments } from './modules/commitments/view.js';
import { renderWhatIf } from './modules/whatif/view.js';
import { renderReview } from './modules/review/view.js';
import { startAutoSync } from './modules/sync/service.js';

export const APP_VERSION = '1.8.0';

const ROUTES = {
  home: renderHome,
  transactions: renderTransactions,
  forecast: renderForecast,
  wealth: renderWealth,
  investments: renderInvestments,
  more: renderMore,
  accounts: renderAccounts,
  budget: renderBudget,
  recurring: renderRecurring,
  categories: renderCategories,
  fx: renderFx,
  contracts: renderContracts,
  goals: renderGoals,
  allocate: renderAllocate,
  reports: renderReports,
  commitments: renderCommitments,
  whatif: renderWhatIf,
  review: renderReview,
  settings: renderSettings
};
const TITLES = { ...Object.fromEntries([...PRIMARY, ...SECONDARY].map(([id, label]) => [id, label])), categories: 'Categories', fx: 'FX rates' };

const root = document.getElementById('app');
// passphrase: kept only while unlocked, so backups and restores don't ask for it again (owner request, 2026-12-01).
const state = { db: null, meta: null, repo: null, passphrase: null, stopSync: null, lastActivity: Date.now(), timer: null, renderSeq: 0 };

const ctx = {
  appVersion: APP_VERSION,
  get db() { return state.db; },
  get meta() { return state.meta; },
  get repo() { return state.repo; },
  get sessionPassphrase() { return state.passphrase; },
  rememberPassphrase(value) { state.passphrase = value; },
  lock,
  rerender: render,
  params: { path: [], query: new URLSearchParams() },
  navigate(hash) {
    if (location.hash === hash) render();
    else location.hash = hash;
  },
  setTitle(text) {
    const el = document.getElementById('page-title');
    if (el) el.textContent = text;
  },
  async reload() {
    await state.repo.load();
    render();
  },
  async wipe() {
    lock({ silent: true });
    state.db.close();
    await deleteDb();
    location.hash = '';
    location.reload();
  }
};

async function boot() {
  // Never run inside a frame: a page that embeds FinTrack could overlay or read it.
  if (window.top !== window.self) {
    return mount(root, h('main', { class: 'lock' }, h('p', {}, 'FinTrack can only be opened directly. ', h('a', { href: location.href, target: '_top', text: 'Open FinTrack' }))));
  }
  registerServiceWorker();
  try {
    state.db = await openDb();
  } catch (e) {
    return fatal('FinTrack could not open its database.', e);
  }
  state.meta = metaAccessor(state.db);
  if (await vaultExists(state.meta)) showUnlock();
  else renderSetup(root, { meta: state.meta, onVaultCreated: startSession, onDone: openApp });
}

async function startSession(key, passphrase = null) {
  state.passphrase = passphrase;
  const repo = new Repo(state.db, key);
  await repo.load();
  await runMigrations({ db: state.db, repo, meta: state.meta });
  state.repo = repo;
  startAutoLock();
  state.stopSync?.();
  state.stopSync = startAutoSync(ctx, { onPulled: refreshAfterSync });
  return ctx;
}

// Changes arrived from the other device: redraw, unless the owner is typing in a form or dialog.
function refreshAfterSync() {
  const editing = document.querySelector('dialog[open], form.tx-form') || ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName);
  if (!editing) render();
  toast('Updated from your other device');
}

function openApp() {
  if (!location.hash || location.hash === '#/lock') location.hash = '#/home';
  else render();
}

function showUnlock() {
  renderUnlock(root, {
    meta: state.meta,
    onUnlocked: async (key, passphrase) => {
      try {
        await startSession(key, passphrase);
      } catch (e) {
        return fatal('Your data could not be opened.', e);
      }
      openApp();
    },
    onWipe: ctx.wipe
  });
}

function lock({ silent = false } = {}) {
  if (!state.repo) return;
  for (const d of document.querySelectorAll('dialog')) d.close();
  state.repo = null; // drops the decrypted cache and the key reference
  state.passphrase = null;
  state.stopSync?.();
  state.stopSync = null;
  clearInterval(state.timer);
  if (!silent) showUnlock();
}

async function render() {
  if (!state.repo) return;
  // #/route/a/b?x=1 -> route, path [a, b], query
  const [pathPart, queryPart = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const [route = 'home', ...path] = pathPart.split('/').filter(Boolean);
  const known = ROUTES[route] ? route : 'home';
  ctx.params = { path, query: new URLSearchParams(queryPart) };
  const seq = ++state.renderSeq;
  // On an account page, Add starts a transaction for that account.
  const onAccount = known === 'accounts' && path[0] && path[0] !== 'new' && !path[1];
  const main = renderShell(root, {
    route: known, title: TITLES[known], onLock: () => lock(),
    showAdd: !(known === 'transactions' && path.length),
    addHref: onAccount ? `#/transactions/new?account=${path[0]}&return=accounts/${path[0]}` : '#/transactions/new'
  });
  const view = ROUTES[known];
  try {
    await view(main, ctx);
  } catch (e) {
    if (seq !== state.renderSeq) return;
    console.error(e);
    mount(main, h('div', { class: 'alert alert-danger', role: 'alert' }, h('p', { text: `Something went wrong: ${e.message}` })));
  }
}

function checkIdle() {
  if (!state.repo) return;
  const minutes = state.repo.get('settings', 'settings')?.autoLockMinutes || 10;
  if (Date.now() - state.lastActivity > minutes * 60_000) lock();
}

function startAutoLock() {
  state.lastActivity = Date.now();
  clearInterval(state.timer);
  state.timer = setInterval(checkIdle, 15_000);
}

// Timers are throttled in background tabs, so also check on return.
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkIdle(); });

for (const ev of ['pointerdown', 'keydown', 'touchstart', 'wheel']) {
  window.addEventListener(ev, () => { state.lastActivity = Date.now(); }, { passive: true });
}
window.addEventListener('hashchange', render);

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  let userRequestedReload = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (userRequestedReload) location.reload();
  });
  // Only prompt when replacing an existing version; never reload mid-entry.
  const offer = (worker) => {
    if (!worker || !navigator.serviceWorker.controller) return;
    toast('A new version of FinTrack is ready.', {
      timeout: 0,
      action: { label: 'Reload', fn: () => { userRequestedReload = true; worker.postMessage('SKIP_WAITING'); } }
    });
  };
  navigator.serviceWorker.register('service-worker.js').then((reg) => {
    offer(reg.waiting); // downloaded earlier but never applied
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      worker.addEventListener('statechange', () => { if (worker.state === 'installed') offer(worker); });
    });
    // A home-screen app can stay open for days: look for updates whenever it comes back to the front.
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch((e) => console.warn('Service worker registration failed', e));
}

function fatal(message, error) {
  console.error(error);
  mount(root, h('main', { class: 'lock' }, h('div', { class: 'lock-card card stack' },
    h('h1', { text: 'FinTrack' }),
    h('div', { class: 'alert alert-danger', role: 'alert' }, h('p', { text: `${message} ${error?.message || ''}` })),
    h('p', { class: 'small muted', text: 'Your data has not been changed. Try reloading. If this keeps happening, restore from a backup.' }),
    h('button', { class: 'btn btn-primary', type: 'button', text: 'Reload', onClick: () => location.reload() }))));
}

boot();
