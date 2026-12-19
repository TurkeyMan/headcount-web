// Search and jump: find anything by name and open it, or run a command.
import { el, fill, onKey } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { showOverlay } from '../ui/overlay.js';

/** entries: [{ title, hint?, group, run(beside) }]. */
export function showPalette(entries) {
  const input = el('input', { type: 'text', autofocus: true, placeholder: 'Search people, chats, tickets and knowledge', 'aria-label': 'Search', autocomplete: 'off', spellcheck: 'false' });
  const results = el('div', { class: 'results scroll', role: 'listbox' });
  let found = [], selected = 0;

  const draw = () => {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    found = entries.filter(entry => words.every(word => (entry.title + ' ' + (entry.hint ?? '') + ' ' + entry.group).toLowerCase().includes(word)));
    selected = Math.min(selected, Math.max(0, found.length - 1));
    fill(results, found.length === 0 ? el('p', { class: 'none' }, 'Nothing matches.') : found.map((entry, index) =>
      el('div', { class: 'row', role: 'option', 'aria-selected': String(index === selected), onclick: event => choose(index, event.ctrlKey || event.metaKey),
        onpointermove: () => { if (selected !== index) { selected = index; mark(); } } },
        el('span', { class: 'main' }, el('span', { class: 'title truncate' }, entry.title)), el('span', { class: 'trailing' }, entry.hint, el('span', { class: 'pill' }, entry.group)))));
    mark();
  };
  const mark = () => [...results.children].forEach((node, index) => { node.setAttribute?.('aria-selected', String(index === selected)); if (index === selected) node.scrollIntoView?.({ block: 'nearest' }); });
  const choose = (index, beside) => { const entry = found[index]; if (!entry) return; close(); entry.run(beside); };
  const step = by => { if (found.length) { selected = (selected + by + found.length) % found.length; mark(); } };

  const window_ = el('div', { class: 'window palette' },
    el('div', { class: 'input' }, icon('search'), input), results,
    el('div', { class: 'foot' }, el('span', {}, el('kbd', {}, '↑'), ' ', el('kbd', {}, '↓'), ' choose'), el('span', {}, el('kbd', {}, 'Enter'), ' open'),
      el('span', {}, el('kbd', {}, 'Ctrl'), ' ', el('kbd', {}, 'Enter'), ' open beside'), el('span', {}, el('kbd', {}, 'Esc'), ' close')));
  input.addEventListener('input', () => { selected = 0; draw(); });
  onKey(window_, { ArrowDown: () => step(1), ArrowUp: () => step(-1), Enter: () => choose(selected, false), 'Control+Enter': () => choose(selected, true) });
  const close = showOverlay(window_, { label: 'Search' });
  draw();
}
