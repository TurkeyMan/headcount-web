// Making and changing page elements.

/**
 * An element. attrs: `class`, `dataset` (an object), `on<event>` handlers, and plain attributes; false and null
 * attributes are left out, true gives an empty attribute. Children may be nodes, strings, arrays, or nothing.
 */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value == null || value === false) continue;
    if (name === 'dataset') Object.assign(node.dataset, value);
    else if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else node.setAttribute(name, value === true ? '' : value);
  }
  node.append(...only(children));
  return node;
}
const only = children => children.flat(Infinity).filter(child => child != null && child !== false);

/**
 * Attributes for a box that takes plain words, such as the name of a new agent. Password managers offer to fill
 * anything that looks like a name; each is told in its own way that this is not part of a sign-in.
 */
export const PLAIN = { autocomplete: 'off', 'data-form-type': 'other', 'data-lpignore': 'true', 'data-1p-ignore': 'true', 'data-bwignore': 'true' };

/** Replaces what an element holds. Children are given as they are to `el`. */
export const fill = (node, ...children) => node.replaceChildren(...only(children));

/**
 * Runs act(), which draws `root` again, and leaves a box being typed in as it was. A box that is kept across a drawing
 * still loses the focus, as it is taken out of the page and put back.
 */
export function keepTyping(root, act) {
  const box = root.contains(document.activeElement) && document.activeElement.matches('input, textarea') ? document.activeElement : null;
  const { selectionStart, selectionEnd, selectionDirection, scrollTop } = box ?? {};
  act();
  if (!box?.isConnected || document.activeElement === box) return;
  box.focus({ preventScroll: true });
  if (selectionStart != null) box.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
  box.scrollTop = scrollTop;
}

/** Calls `handler` for a key chord such as "Control+k" or "Escape"; gives a function that stops listening. */
export function onKey(target, chords, { capture = false } = {}) {
  const listener = event => {
    const chord = [event.ctrlKey || event.metaKey ? 'Control' : '', event.altKey ? 'Alt' : '', event.shiftKey ? 'Shift' : '', event.key.length === 1 ? event.key.toLowerCase() : event.key]
      .filter(Boolean).join('+');
    const handler = chords[chord];
    if (handler && handler(event) !== false) event.preventDefault();
  };
  target.addEventListener('keydown', listener, { capture });
  return () => target.removeEventListener('keydown', listener, { capture });
}
