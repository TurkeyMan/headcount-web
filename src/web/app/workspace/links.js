// One behaviour for everything that names an address, wherever it is drawn: a row in the navigator, a reference in a view.
// A click goes there; a middle-click or Ctrl+click opens it beside; a right-click offers both, and so does a button
// marked data-more inside it. Mark such an element with data-address.
import { showMenu } from '../ui/menu.js';
import { point } from '../ui/pointed.js';

/** menuForAddress(address, { x, y, post }) gives the menu items; the point is where the menu was asked for, and post the one post of a chat the link names, if any. standsFor(address) gives, or promises, what a reference to it says when pointed at. */
export function enableLinks(root, { open, openBeside, menuForAddress, standsFor = () => null }) {
  // A link to one post of a chat says which post before the chat is opened, so the chat can mark it.
  const addressOf = event => { const link = event.target.closest?.('[data-address]'); if (link?.dataset.post) point(link.dataset.address, link.dataset.post); return link?.dataset.address; };
  const postOf = event => event.target.closest('[data-address]').dataset.post;
  root.addEventListener('pointerover', async event => {
    const link = event.target.closest?.('.ref[data-address]');
    if (!link || link.title) return;
    const says = await Promise.resolve(standsFor(link.dataset.address)).catch(() => null);
    if (says && says !== link.textContent && !link.title) link.title = says;
  });
  root.addEventListener('click', event => {
    const address = addressOf(event);
    if (!address) return;
    event.preventDefault();
    // The "more" button of a row opens the menu a right-click gives.
    const more = event.target.closest('[data-more]');
    if (more) { const at = more.getBoundingClientRect(); return showMenu(at.left, at.bottom + 4, menuForAddress(address, { x: at.left, y: at.bottom + 4, post: postOf(event) })); }
    if (event.ctrlKey || event.metaKey) openBeside(address); else open(address);
  });
  // In a list that scrolls, a middle press would start scrolling by dragging and the click would never come.
  root.addEventListener('mousedown', event => { if (event.button === 1 && addressOf(event)) event.preventDefault(); });
  root.addEventListener('auxclick', event => {
    const address = addressOf(event);
    if (address && event.button === 1) { event.preventDefault(); openBeside(address); }
  });
  root.addEventListener('contextmenu', event => {
    const address = addressOf(event);
    if (!address) return;
    event.preventDefault();
    showMenu(event.clientX, event.clientY, menuForAddress(address, { x: event.clientX, y: event.clientY, post: postOf(event) }));
  });
  root.addEventListener('keydown', event => {
    const address = addressOf(event);
    if (!address || event.target.closest('[data-address]') !== event.target) return;
    if (event.key === 'Enter') { event.preventDefault(); if (event.ctrlKey || event.metaKey) openBeside(address); else open(address); }
  });
}
