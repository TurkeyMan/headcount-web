// A window shown over the workspace. Closing it returns to the workspace exactly as it was. One overlay is open at a time.
import { el, onKey } from './dom.js';

let closeOpenOverlay = () => {}, mayCloseOpen = () => true, travelOpen = null;

/** Goes back (-1) or forward (1) in what is shown over the workspace. False where nothing is. */
export function travelOverlay(step) {
  travelOpen?.(step);
  return travelOpen !== null;
}

/**
 * Shows `content` (an element with class "window") over everything. Gives a function that closes it.
 * travel(step), where given, goes back or forward in it.
 * mayClose() is asked before anything but that function closes it: a press outside it, Escape, or another overlay, which is
 * then not shown. onClose() is called once it is gone.
 */
export function showOverlay(content, { label, travel = () => {}, mayClose = () => true, onClose = () => {} }) {
  if (!mayCloseOpen()) return () => {};
  closeOpenOverlay();
  const returnTo = document.activeElement;
  const overlay = el('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': label,
    onpointerdown: event => { if (event.target === overlay) leave(); } }, content);
  const stopInside = onKey(overlay, { Escape: () => leave() });
  // Redrawing the content can drop the focus to the page, where Escape must still close.
  const stopOutside = onKey(document, { Escape: event => event.target === document.body ? leave() : false });
  const stopKeys = () => { stopInside(); stopOutside(); };
  const leave = () => { if (mayClose()) close(); };
  function close() {
    if (!overlay.isConnected) return;
    stopKeys(); overlay.remove(); closeOpenOverlay = () => {}; mayCloseOpen = () => true; travelOpen = null;
    returnTo?.focus?.();
    onClose();
  }
  document.body.append(overlay);
  closeOpenOverlay = close; mayCloseOpen = mayClose; travelOpen = travel;
  (content.querySelector('[autofocus]') ?? [...content.querySelectorAll('button, input')].find(one => one.getClientRects().length))?.focus();
  return close;
}

/** Says that something was not done, and why. */
export function sayRefused(title, why) {
  const close = showOverlay(el('div', { class: 'import' }, el('header', {}, el('h2', {}, title)), el('p', { class: 'refused', role: 'alert' }, why),
    el('footer', {}, el('button', { class: 'button primary', type: 'button', autofocus: '', onclick: () => close() }, 'Close'))), { label: title });
}
