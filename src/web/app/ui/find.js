// Finding words in the view in use. A bar opens over the view; what matches in the view's body is marked, with the
// one stood on marked apart, and going to one opens whatever fold holds it. Nothing in the view is changed to mark
// it: the marks are ranges the browser paints, so a view that redraws itself is simply read again.
import { el, fill } from './dom.js';
import { icon } from './icons.js';

let shut = null, steps = null;   // one view is searched at a time: how to stop, and how to go on to another match

/** Whether the browser can paint ranges; without it what is found is still counted and gone to. */
const paints = () => typeof Highlight === 'function' && !!globalThis.CSS?.highlights;
const unpaint = () => { if (paints()) { CSS.highlights.delete('find'); CSS.highlights.delete('find-current'); } };

/** What is not read: the bar itself, choices of a select, the button for the session before, and what is kept in the page only to be handed elsewhere. */
const SKIPPED = 'select, [hidden], .find-bar, .earlier-session, .session-start > .session-facts, [data-later]';

/** Every place `words` stands in the text under `scope`, in order, as ranges. Case is not told apart. */
export function placesOf(scope, words) {
  const wanted = words.toLowerCase(), found = [];
  if (!wanted || !scope) return found;
  const walk = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT, { acceptNode: node => node.parentElement?.closest(SKIPPED) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  for (let node; (node = walk.nextNode());) {
    const text = node.data.toLowerCase();
    for (let at = text.indexOf(wanted); at >= 0 && found.length < 5000; at = text.indexOf(wanted, at + wanted.length)) {
      const range = document.createRange();
      range.setStart(node, at); range.setEnd(node, at + wanted.length);
      found.push(range);
    }
  }
  return found;
}

/** Goes to the next match, or the one before, in the view being searched. With nothing to look for yet, the bar is opened over `stack`. */
export function findAgain(stack, by) { if (steps) steps(by); else openFind(stack); }

/**
 * Opens the bar over `stack`, the part of the workspace holding one view, or goes to it if it is open there already.
 * The view is told it is being searched ('finding', with detail true or false, on everything in it marked
 * data-findable), so one that fills its folds only when opened can fill them to be read.
 */
export function openFind(stack) {
  const had = stack.querySelector(':scope > .find-bar input');
  if (had) { had.focus(); had.select(); return; }
  shut?.();
  const scopeNow = () => stack.querySelector('.view-body');
  let places = [], at = -1, stood = null, later = null;
  // Which words the reader stands on, told so that they are known again after the view redraws itself or more is read
  // in above them: the part of the view they are in, and which of the places in that part.
  const partOf = range => { const from = range.startContainer; return (from.nodeType === 1 ? from : from.parentElement)?.closest('[data-key]')?.dataset.key; };
  const stand = index => {
    at = index;
    const key = places[at] && partOf(places[at]);
    stood = key === undefined ? null : { key, nth: places.slice(0, at).filter(range => partOf(range) === key).length };
  };
  const count = el('span', { class: 'find-count', role: 'status' });
  const field = el('input', { class: 'field', type: 'search', placeholder: 'Find in this view', 'aria-label': 'Find in this view', autocomplete: 'off', spellcheck: 'false' });
  const tell = on => { for (const node of stack.querySelectorAll('[data-findable]')) node.dispatchEvent(new CustomEvent('finding', { detail: on })); };
  const paint = () => {
    count.textContent = !field.value ? '' : places.length ? `${at + 1} of ${places.length}` : 'None';
    if (!paints()) return;
    unpaint();
    if (places.length) CSS.highlights.set('find', new Highlight(...places));
    if (places[at]) CSS.highlights.set('find-current', new Highlight(places[at]));
  };
  // Going to a place opens the folds around it, then brings it into sight.
  const goTo = index => {
    if (!places.length) return paint();
    stand((index + places.length) % places.length);
    const holder = places[at].startContainer.parentElement;
    for (let fold = holder.closest('details:not([open])'); fold; fold = fold.parentElement?.closest('details:not([open])')) fold.open = true;
    holder.scrollIntoView({ block: 'center' });
    paint();
  };
  // Reading again keeps the reader on the words they stood on; where those are gone, on the same one by count.
  const read = () => {
    clearTimeout(later); later = null;
    places = placesOf(scopeNow(), field.value.trim());
    const same = stood ? places.map((range, index) => index).filter(index => partOf(places[index]) === stood.key)[stood.nth] : undefined;
    stand(same ?? (places.length ? Math.min(Math.max(at, 0), places.length - 1) : -1));
    paint();
  };
  // A step taken before a change has been read is taken from the view as it now is.
  const step = by => { if (later !== null) read(); goTo(at + by); };
  const watching = new MutationObserver(changes => {
    if (changes.every(change => change.target.nodeType === 1 && change.target.closest?.('.find-bar'))) return;
    clearTimeout(later);
    later = setTimeout(() => read(), 150);
  });
  const bar = el('div', { class: 'find-bar', role: 'search', onkeydown: event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    if (event.key === 'Enter') { event.preventDefault(); step(event.shiftKey ? -1 : 1); }
  } }, field, count,
    el('button', { class: 'icon-button', type: 'button', title: 'The one before (Shift+Enter)', 'aria-label': 'The one before', onclick: () => step(-1) }, icon('back')),
    el('button', { class: 'icon-button', type: 'button', title: 'The next (Enter)', 'aria-label': 'The next', onclick: () => step(1) }, icon('forward')),
    el('button', { class: 'icon-button', type: 'button', title: 'Close (Esc)', 'aria-label': 'Close find', onclick: () => close() }, icon('close')));
  function close() {
    clearTimeout(later);
    watching.disconnect();
    unpaint();
    tell(false);
    bar.remove();
    if (shut === close) shut = steps = null;
    fill(count);
  }
  shut = close;
  steps = by => { if (field.value) step(by); else field.focus(); };
  field.addEventListener('input', () => { at = 0; stood = null; read(); goTo(at); });
  stack.append(bar);
  tell(true);
  watching.observe(stack, { childList: true, subtree: true, characterData: true });
  field.focus();
}
