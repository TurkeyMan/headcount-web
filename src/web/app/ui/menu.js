// A menu of actions shown at a point, such as on a right-click. One menu is open at a time.
import { el, onKey } from './dom.js';
import { icon } from './icons.js';

let closeOpenMenu = () => {};

/**
 * Shows a menu at (x, y). items: { label, hint?, disabled?, run, href?, newTab? } or 'divider'. An item that goes to a page of
 * its own has its address in `href`, and with `newTab`, what that is called, a button at its end that opens it in a new tab.
 */
export function showMenu(x, y, items) {
  closeOpenMenu();
  const returnTo = document.activeElement;
  // A click with a key that asks the browser for a new tab or window is left to it.
  const link = item => el('a', { role: 'menuitem', href: item.href, onclick: event => {
    close();
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault(); item.run();
  } }, item.label);
  const row = item => el('div', { class: 'menu-row', role: 'none' }, link(item), item.newTab
    ? el('a', { role: 'menuitem', class: 'new-tab', href: item.href, target: '_blank', rel: 'noopener', 'aria-label': item.newTab, title: item.newTab, onclick: () => close() }, icon('newTab')) : null);
  const menu = el('div', { class: 'menu', role: 'menu' }, items.map(item => item === 'divider' ? el('hr') : item.href ? row(item)
    : el('button', { role: 'menuitem', disabled: item.disabled, onclick: () => { close(); item.run(); } }, item.label, item.hint ? el('kbd', {}, item.hint) : null)));
  document.body.append(menu);
  // Keep the whole menu inside the window.
  const { width, height } = menu.getBoundingClientRect();
  menu.style.left = Math.max(4, Math.min(x, innerWidth - width - 4)) + 'px';
  menu.style.top = Math.max(4, Math.min(y, innerHeight - height - 4)) + 'px';

  const buttons = [...menu.querySelectorAll('button:not(:disabled), a')];
  const step = by => buttons[(buttons.indexOf(document.activeElement) + by + buttons.length) % buttons.length]?.focus();
  const stopKeys = onKey(menu, { ArrowDown: () => step(1), ArrowUp: () => step(-1), Escape: () => { close(); returnTo?.focus?.(); } });
  const outside = event => { if (!menu.contains(event.target)) close(); };
  function close() {
    stopKeys(); document.removeEventListener('pointerdown', outside, true); removeEventListener('blur', close);
    menu.remove(); closeOpenMenu = () => {};
  }
  document.addEventListener('pointerdown', outside, true);
  addEventListener('blur', close);
  closeOpenMenu = close;
  buttons[0]?.focus();
}
