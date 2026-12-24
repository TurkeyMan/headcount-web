// A window shown over the workspace. Closing it returns to the workspace exactly as it was. One is open at a time, but for
// one that was asked for from another, which stands over that one until it is closed.
import { el, onKey } from './dom.js';

let open = null;   // the window on top: { close, mayClose, travel, under }

/** Goes back (-1) or forward (1) in what is shown over the workspace. False where nothing is. */
export function travelOverlay(step) {
  open?.travel(step);
  return open !== null;
}

/**
 * Shows `content` (an element with class "window") over everything. Gives a function that closes it.
 * travel(step), where given, goes back or forward in it.
 * mayClose() is asked before anything but that function closes it: a press outside it, Escape, or another overlay, which is
 * then not shown. onClose() is called once it is gone.
 * from: the element that asked for it. Where that stands in a window, this one opens over that and gives way to it again.
 */
export function showOverlay(content, { label, travel = () => {}, mayClose = () => true, onClose = () => {}, from = null }) {
  const under = open?.overlay.contains(from) ? open : null;
  while (open !== under) { if (!open.mayClose()) return () => {}; open.close(); }
  const returnTo = document.activeElement;
  const overlay = el('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': label,
    onpointerdown: event => { if (event.target === overlay) leave(); } }, content);
  const stopInside = onKey(overlay, { Escape: () => leave() });
  // Redrawing the content can drop the focus to the page, where Escape must still close.
  const stopOutside = onKey(document, { Escape: event => open === mine && event.target === document.body ? leave() : false });
  const stopKeys = () => { stopInside(); stopOutside(); };
  const leave = () => { if (mayClose()) close(); };
  function close() {
    if (!overlay.isConnected) return;
    while (open !== mine) open.close();
    stopKeys(); overlay.remove(); open = under;
    if (under) under.overlay.inert = false;
    returnTo?.focus?.();
    onClose();
  }
  const mine = { overlay, close, mayClose, travel, under };
  document.body.append(overlay);
  if (under) under.overlay.inert = true;
  open = mine;
  (content.querySelector('[autofocus]') ?? [...content.querySelectorAll('button, input')].find(one => one.getClientRects().length))?.focus();
  return close;
}

/** Says that something was not done, and why. */
export function sayRefused(title, why, { from } = {}) {
  const close = showOverlay(el('div', { class: 'import' }, el('header', {}, el('h2', {}, title)), el('p', { class: 'refused', role: 'alert' }, why),
    el('footer', {}, el('button', { class: 'button primary', type: 'button', autofocus: '', onclick: () => close() }, 'Close'))), { label: title, from });
}
