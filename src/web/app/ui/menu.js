// A menu of actions shown at a point, such as on a right-click. One menu is open at a time.
import { el, onKey } from './dom.js';

let closeOpenMenu = () => {};

/** Shows a menu at (x, y). items: { label, hint?, disabled?, run } or 'divider'. */
export function showMenu(x, y, items) {
  closeOpenMenu();
  const returnTo = document.activeElement;
  const menu = el('div', { class: 'menu', role: 'menu' }, items.map(item => item === 'divider' ? el('hr')
    : el('button', { role: 'menuitem', disabled: item.disabled, onclick: () => { close(); item.run(); } }, item.label, item.hint ? el('kbd', {}, item.hint) : null)));
  document.body.append(menu);
  // Keep the whole menu inside the window.
  const { width, height } = menu.getBoundingClientRect();
  menu.style.left = Math.max(4, Math.min(x, innerWidth - width - 4)) + 'px';
  menu.style.top = Math.max(4, Math.min(y, innerHeight - height - 4)) + 'px';

  const buttons = [...menu.querySelectorAll('button:not(:disabled)')];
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
