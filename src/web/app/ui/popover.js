// A small panel anchored to a point, for a choice made in place. One is open at a time; a click outside or Escape closes it.
import { el, onKey } from './dom.js';

let closeOpenPopover = () => {};

/** Shows `content` below-right of (x, y), kept inside the window. Gives a function that closes it. */
export function showPopover(x, y, content, { label }) {
  closeOpenPopover();
  const returnTo = document.activeElement;
  const panel = el('div', { class: 'popover', role: 'dialog', 'aria-label': label }, content);
  document.body.append(panel);
  const { width, height } = panel.getBoundingClientRect();
  panel.style.left = Math.max(4, Math.min(x, innerWidth - width - 4)) + 'px';
  panel.style.top = Math.max(4, Math.min(y, innerHeight - height - 4)) + 'px';
  const stopKeys = onKey(panel, { Escape: () => { close(); returnTo?.focus?.(); } });
  const outside = event => { if (!panel.contains(event.target)) close(); };
  function close() {
    if (!panel.isConnected) return;
    stopKeys(); document.removeEventListener('pointerdown', outside, true);
    panel.remove(); closeOpenPopover = () => {};
  }
  // The click that opened it is still under way: start listening after it.
  setTimeout(() => document.addEventListener('pointerdown', outside, true));
  closeOpenPopover = close;
  panel.querySelector('[aria-checked="true"], button')?.focus();
  return close;
}
