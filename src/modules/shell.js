// App layout: sidebar (desktop), top bar, bottom tab bar (mobile). UI_SPECIFICATION §2.
import { h, mount, icon } from '../components/dom.js';

export const PRIMARY = [
  ['home', 'Home', 'home'],
  ['transactions', 'Transactions', 'list'],
  ['forecast', 'Forecast', 'forecast'],
  ['commitments', 'Commitments', 'repeat'],
  ['more', 'More', 'more']
];

export const SECONDARY = [
  ['review', 'Monthly review', 'check'],
  ['whatif', 'What if…', 'scale'],
  ['wealth', 'Wealth', 'wealth'],
  ['accounts', 'Accounts', 'wallet'],
  ['investments', 'Investments', 'trending'],
  ['budget', 'Budget', 'chart'],
  ['recurring', 'Recurring', 'repeat'],
  ['contracts', 'Contracts', 'briefcase'],
  ['allocate', 'Split income', 'transfer'],
  ['goals', 'Goals', 'target'],
  ['reports', 'Reports', 'file'],
  ['settings', 'Settings', 'settings']
];

const isSecondary = (r) => SECONDARY.some(([id]) => id === r);

// Returns the <main> element for the route's view to fill.
export function renderShell(root, { route, title, onLock, showAdd = true, addHref = '#/transactions/new' }) {
  const navLink = ([id, label, ic], cls) =>
    h('a', { class: cls, href: `#/${id}`, 'aria-current': id === route ? 'page' : null }, icon(ic), h('span', { text: label }));

  const main = h('main', { class: 'main', id: 'main', tabindex: '-1' });
  mount(root, h('div', { class: 'app' },
    h('nav', { class: 'sidebar', 'aria-label': 'Main' },
      h('a', { class: 'brand', href: '#/home' }, h('span', { class: 'brand-mark' }, icon('forecast')), 'FinTrack'),
      PRIMARY.filter(([id]) => id !== 'more').map((p) => navLink(p, 'nav')),
      h('div', { class: 'nav-group', text: 'Manage' }),
      SECONDARY.map((p) => navLink(p, 'nav')),
      h('div', { class: 'spacer' }),
      h('a', { class: 'nav', href: '#/lock', onClick: (e) => { e.preventDefault(); onLock(); } }, icon('lock'), h('span', { text: 'Lock' }))),
    h('header', { class: 'topbar' },
      h('h1', { id: 'page-title', text: title }),
      h('div', { class: 'row topbar-actions' },
        showAdd && h('a', { class: 'btn btn-primary btn-sm', href: addHref }, icon('plus'), h('span', { text: 'Add' })),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Lock FinTrack', title: 'Lock', onClick: onLock }, icon('lock')))),
    main,
    h('nav', { class: 'tabbar', 'aria-label': 'Main' },
      PRIMARY.map(([id, label, ic]) =>
        h('a', { href: `#/${id}`, 'aria-current': id === route || (id === 'more' && isSecondary(route)) ? 'page' : null }, icon(ic), h('span', { text: label }))))
  ));
  // The sidebar is redrawn on every page: keep the current item in view when it scrolls.
  root.querySelector('.sidebar [aria-current="page"]')?.scrollIntoView?.({ block: 'nearest' });
  return main;
}
