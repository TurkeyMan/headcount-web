// A window shown over the workspace. Closing it returns to the workspace exactly as it was. One overlay is open at a time.
import { el, onKey } from './dom.js';

let closeOpenOverlay = () => {};

/** Shows `content` (an element with class "window") over everything. Gives a function that closes it. */
export function showOverlay(content, { label }) {
  closeOpenOverlay();
  const returnTo = document.activeElement;
  const overlay = el('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': label,
    onpointerdown: event => { if (event.target === overlay) close(); } }, content);
  const stopInside = onKey(overlay, { Escape: () => close() });
  // Redrawing the content can drop the focus to the page, where Escape must still close.
  const stopOutside = onKey(document, { Escape: event => event.target === document.body ? close() : false });
  const stopKeys = () => { stopInside(); stopOutside(); };
  function close() {
    if (!overlay.isConnected) return;
    stopKeys(); overlay.remove(); closeOpenOverlay = () => {};
    returnTo?.focus?.();
  }
  document.body.append(overlay);
  closeOpenOverlay = close;
  (content.querySelector('[autofocus]') ?? content.querySelector('button, input'))?.focus();
  return close;
}

/** Says that something was not done, and why. */
export function sayRefused(title, why) {
  const close = showOverlay(el('div', { class: 'import' }, el('header', {}, el('h2', {}, title)), el('p', { class: 'refused', role: 'alert' }, why),
    el('footer', {}, el('button', { class: 'button primary', type: 'button', autofocus: '', onclick: () => close() }, 'Close'))), { label: title });
}
