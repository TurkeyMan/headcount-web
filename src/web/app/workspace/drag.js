// Dragging something to a place in the workspace: a tab, or anything that names an address.
// The pointer is followed directly (no system drag), so it behaves the same in a browser and in the desktop app.
import { el } from '../ui/dom.js';

const START_DISTANCE = 5;

/**
 * Makes things under `root` draggable.
 *   sourceOf(element) -> { address, title } for an element that can be dragged, else null
 *   targetAt(x, y, source) -> { target, rect, line? } where the source would land, else null
 *   drop(source, target)
 */
export function enableDrag(root, { sourceOf, targetAt, drop }) {
  root.addEventListener('pointerdown', down => {
    if (down.button !== 0 || down.target.closest('button:not([data-address]), input, textarea, select')) return;
    const source = sourceOf(down.target);
    if (!source) return;

    let chip = null, mark = null, landing = null;
    const begin = () => {
      chip = el('div', { class: 'drag-chip' }, el('span', { class: 'truncate' }, source.title));
      mark = el('div', { class: 'drop-mark', hidden: true });
      document.body.append(mark, chip);
      document.body.classList.add('dragging-view');
    };
    const moved = event => {
      if (!chip) {
        if (Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < START_DISTANCE) return;
        begin();
      }
      chip.style.left = event.clientX + 'px';
      chip.style.top = event.clientY + 'px';
      landing = targetAt(event.clientX, event.clientY, source);
      mark.hidden = !landing;
      if (!landing) return;
      mark.classList.toggle('line', Boolean(landing.line));
      const { left, top, width, height } = landing.rect;
      Object.assign(mark.style, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px' });
    };
    const end = finished => {
      removeEventListener('pointermove', moved); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel); removeEventListener('keydown', key, true);
      if (!chip) return;
      chip.remove(); mark.remove();
      document.body.classList.remove('dragging-view');
      // The release would otherwise count as a click on whatever is under the pointer. A click, if one comes, comes at once.
      const swallow = event => { event.stopPropagation(); event.preventDefault(); };
      addEventListener('click', swallow, true);
      setTimeout(() => removeEventListener('click', swallow, true));
      if (finished && landing) drop(source, landing.target);
    };
    const up = () => end(true), cancel = () => end(false);
    const key = event => { if (event.key === 'Escape') { event.preventDefault(); end(false); } };
    addEventListener('pointermove', moved); addEventListener('pointerup', up); addEventListener('pointercancel', cancel); addEventListener('keydown', key, true);
  });
}
