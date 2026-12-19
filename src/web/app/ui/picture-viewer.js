// Pictures looked at on their own, over the workspace: fitted to the window, or at true size where one had to be shrunk,
// with the others of the same place a step away.
import { el } from './dom.js';

/**
 * Shows one of `pictures` ([{ src, name }]) over the page, starting at `at`. A click on it, or the button, goes between
 * fitted and true size; the arrows, on screen or on the keyboard, go to the one before or after; Escape or a click beside
 * it closes.
 */
export function showPicture(pictures, at = 0) {
  const returnTo = document.activeElement;
  const image = el('img', { draggable: 'false' });
  const stage = el('div', { class: 'picture-stage' }, image);
  const title = el('b', { class: 'truncate' }), size = el('span', { class: 'faint' }), place = el('span', { class: 'faint' });
  const scale = el('button', { class: 'button', onclick: () => toggle() });
  // The steps stand at the sides of the picture, where the hand already is.
  const step = (by, label, sign) => el('button', { class: 'picture-step ' + (by < 0 ? 'before' : 'after'), 'aria-label': label, title: label, onclick: event => { event.stopPropagation(); go(at + by); } }, sign);
  const before = step(-1, 'The picture before', '‹'), after = step(1, 'The picture after', '›');
  const viewer = el('div', { class: 'overlay picture-viewer', role: 'dialog', 'aria-modal': 'true', tabindex: '-1' },
    el('header', {}, title, place, size, scale, el('button', { class: 'button', onclick: () => close() }, 'Close')),
    el('div', { class: 'picture-area' }, stage, pictures.length > 1 ? [before, after] : null));
  let whole = false;
  const fitted = () => Math.min(1, stage.clientWidth / image.naturalWidth, stage.clientHeight / image.naturalHeight);
  function draw() {
    if (!image.naturalWidth) return;
    const shrunk = fitted() < 1, by = whole || !shrunk ? 1 : fitted();
    image.style.width = Math.round(image.naturalWidth * by) + 'px';
    stage.classList.toggle('whole', whole && shrunk);
    size.textContent = `${image.naturalWidth} × ${image.naturalHeight} · ${Math.round(by * 100)}%`;
    scale.textContent = whole && shrunk ? 'Fit' : '1:1';
    scale.disabled = !shrunk;
    scale.title = shrunk ? (whole ? 'Fit it to the window' : 'Show it at its true size') : 'It is shown at its true size';
    // The steps stand just outside the picture's edges, or at the edges of the window where the picture fills it.
    const area = stage.parentElement.getBoundingClientRect(), box = image.getBoundingClientRect();
    before.style.left = Math.max(14, box.left - area.left - 56) + 'px';
    after.style.left = Math.min(area.width - 68, box.right - area.left + 12) + 'px';
  }
  function go(to) {
    if (to < 0 || to >= pictures.length) return;
    at = to; whole = false;
    const { src, name } = pictures[at];
    Object.assign(image, { src, alt: name });
    title.textContent = name; viewer.setAttribute('aria-label', name);
    place.textContent = pictures.length > 1 ? `${at + 1} of ${pictures.length}` : '';
    before.hidden = at === 0; after.hidden = at === pictures.length - 1;
    size.textContent = '';
    draw();
  }
  // Going to true size keeps the point that was clicked under the pointer.
  function toggle(event) {
    if (!image.naturalWidth || fitted() >= 1) return;
    const box = image.getBoundingClientRect(), point = event ? [(event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height] : [0.5, 0.5];
    whole = !whole;
    draw();
    if (whole) { stage.scrollLeft = point[0] * image.naturalWidth - stage.clientWidth / 2; stage.scrollTop = point[1] * image.naturalHeight - stage.clientHeight / 2; }
  }
  function close() { removeEventListener('resize', draw); viewer.remove(); returnTo?.focus?.(); }
  image.addEventListener('load', draw);
  image.addEventListener('click', event => { event.stopPropagation(); toggle(event); });
  stage.addEventListener('click', event => { if (event.target === stage) close(); });
  viewer.addEventListener('keydown', event => {
    const act = { Escape: close, ArrowLeft: () => go(at - 1), ArrowRight: () => go(at + 1) }[event.key];
    if (act) { event.preventDefault(); event.stopPropagation(); act(); }
  });
  addEventListener('resize', draw);
  document.body.append(viewer);
  viewer.focus();
  go(at);
}
