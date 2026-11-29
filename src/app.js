// Bootstrap: open the database, lock/unlock, hash routing, auto-lock, service worker.
import { openDb, deleteDb, metaAccessor } from './database/db.js';
import { Repo } from './database/repo.js';
import { runMigrations } from './database/migrations/index.js';
import { vaultExists } from './security/vault.js';
import { h, mount } from './components/dom.js';
import { toast } from './components/feedback.js';
import { renderSetup, renderUnlock } from './modules/lock/view.js';
import { renderShell, PRIMARY, SECONDARY } from './modules/shell.js';
import { renderHome, renderMore, placeholder } from './modules/pages.js';
import { renderSettings } from './modules/settings/view.js';

export const APP_VERSION = '0.2.0';

const ROUTES = {
  home: renderHome,
  transactions: placeholder('Transactions', 'list', 3, 'Record income, expenses, transfers and card payments.'),
  forecast: placeholder('Forecast', 'forecast', 5, '12-month cashflow projection and emergency runway.'),
  wealth: placeholder('Wealth', 'wealth', 4, 'Net worth, investments, EPF, property and loans.'),
  more: renderMore,
  accounts: placeholder('Accounts', 'wallet', 3, 'Cash, bank, e-wallet and card accounts.'),
  budget: placeholder('Budget', 'chart', 3, 'Monthly budget versus actual spending.'),
  recurring: placeholder('Recurring', 'repeat', 3, 'Bills and income that repeat.'),
  contracts: placeholder('Contracts', 'briefcase', 5, 'Offshore contracts from expected to received.'),
  goals: placeholder('Goals', 'target', 6, 'Emergency fund, baby fund and other goals.'),
  reports: placeholder('Reports', 'file', 7, 'Cashflow, net worth and spending reports.'),
  settings: renderSettings
};
const TITLES = Object.fromEntries([...PRIMARY, ...SECONDARY].map(([id, label]) => [id, label]));

const root = document.getElementById('app');
const state = { db: null, meta: null, repo: null, lastActivity: Date.now(), timer: null, renderSeq: 0 };

const ctx = {
  appVersion: APP_VERSION,
  get db() { return state.db; },
  get meta() { return state.meta; },
  get repo() { return state.repo; },
  lock,
  rerender: render,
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

async function startSession(key) {
  const repo = new Repo(state.db, key);
  await repo.load();
  await runMigrations({ db: state.db, repo, meta: state.meta });
  state.repo = repo;
  startAutoLock();
  return ctx;
}

function openApp() {
  if (!location.hash || location.hash === '#/lock') location.hash = '#/home';
  else render();
}

function showUnlock() {
  renderUnlock(root, {
    meta: state.meta,
    onUnlocked: async (key) => {
      try {
        await startSession(key);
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
  clearInterval(state.timer);
  if (!silent) showUnlock();
}

async function render() {
  if (!state.repo) return;
  const route = (location.hash.match(/^#\/([a-z]+)/) || [])[1] || 'home';
  const view = ROUTES[route] || ROUTES.home;
  const seq = ++state.renderSeq;
  const main = renderShell(root, { route, title: TITLES[route] || 'Home', onLock: () => lock() });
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
  navigator.serviceWorker.register('service-worker.js').then((reg) => {
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      worker.addEventListener('statechange', () => {
        // Only prompt when replacing an existing version; never reload mid-entry.
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          toast('A new version of FinTrack is ready.', {
            timeout: 0,
            action: { label: 'Reload', fn: () => { userRequestedReload = true; worker.postMessage('SKIP_WAITING'); } }
          });
        }
      });
    });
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
