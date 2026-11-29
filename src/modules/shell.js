// App layout: sidebar (desktop), top bar, bottom tab bar (mobile). UI_SPECIFICATION §2.
import { h, mount, icon } from '../components/dom.js';

export const PRIMARY = [
  ['home', 'Home', 'home'],
  ['transactions', 'Transactions', 'list'],
  ['forecast', 'Forecast', 'forecast'],
  ['wealth', 'Wealth', 'wealth'],
  ['more', 'More', 'more']
];

export const SECONDARY = [
  ['accounts', 'Accounts', 'wallet'],
  ['budget', 'Budget', 'chart'],
  ['recurring', 'Recurring', 'repeat'],
  ['contracts', 'Contracts', 'briefcase'],
  ['goals', 'Goals', 'target'],
  ['reports', 'Reports', 'file'],
  ['settings', 'Settings', 'settings']
];

const isSecondary = (r) => SECONDARY.some(([id]) => id === r);

// Returns the <main> element for the route's view to fill.
export function renderShell(root, { route, title, onLock }) {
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
      h('h1', { text: title }),
      h('button', { class: 'btn btn-text', type: 'button', 'aria-label': 'Lock FinTrack', onClick: onLock }, icon('lock'), h('span', { class: 'small', text: 'Lock' }))),
    main,
    h('nav', { class: 'tabbar', 'aria-label': 'Main' },
      PRIMARY.map(([id, label, ic]) =>
        h('a', { href: `#/${id}`, 'aria-current': id === route || (id === 'more' && isSecondary(route)) ? 'page' : null }, icon(ic), h('span', { text: label }))))
  ));
  return main;
}
