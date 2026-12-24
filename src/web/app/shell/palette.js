// Search and jump: find anything by name and open it, or run a command.
import { el, fill, onKey } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { showOverlay } from '../ui/overlay.js';

const WAIT_MS = 250;

/**
 * entries: [{ title, hint?, group, run(beside) }]. further(words, show), where given, looks for more than those once the
 * person stops typing: it calls show(entries, busy) as it finds some, each with a `detail` line too, and gives a way to stop.
 */
export function showPalette(entries, further = null) {
  const input = el('input', { type: 'text', autofocus: true, placeholder: 'Search people, chats, tickets and knowledge', 'aria-label': 'Search', autocomplete: 'off', spellcheck: 'false' });
  const results = el('div', { class: 'results scroll', role: 'listbox' });
  let found = [], selected = 0, more = [], looking = false, stop = () => {}, timer = null;
  const busy = el('p', { class: 'none', role: 'status' }, 'Looking through everything written…');

  const draw = () => {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    const here = entries.filter(entry => words.every(word => (entry.title + ' ' + (entry.hint ?? '') + ' ' + entry.group).toLowerCase().includes(word)));
    found = [...here, ...more.filter(row => !here.some(entry => entry.address === row.address))];
    selected = Math.min(selected, Math.max(0, found.length - 1));
    fill(results, found.length === 0 && !looking ? el('p', { class: 'none' }, 'Nothing matches.') : found.map((entry, index) =>
      el('div', { class: 'row', role: 'option', 'aria-selected': String(index === selected), onclick: event => choose(index, event.ctrlKey || event.metaKey),
        onpointermove: () => { if (selected !== index) { selected = index; mark(); } } },
        el('span', { class: 'main' }, el('span', { class: 'title truncate' }, entry.title), entry.detail ? el('span', { class: 'detail truncate' }, entry.detail) : null), el('span', { class: 'trailing' }, entry.hint, el('span', { class: 'pill' }, entry.group)))), looking ? busy : null);
    mark();
  };
  const lookFurther = () => {
    clearTimeout(timer); stop(); stop = () => {}; more = [];
    const words = input.value.trim();
    looking = Boolean(further) && words.length > 1;
    if (looking) timer = setTimeout(() => {
      stop = further(words, (rows, still) => { more = rows; looking = still; draw(); });
    }, WAIT_MS);
  };
  const mark = () => [...results.querySelectorAll('.row')].forEach((node, index) => { node.setAttribute?.('aria-selected', String(index === selected)); if (index === selected) node.scrollIntoView?.({ block: 'nearest' }); });
  const choose = (index, beside) => { const entry = found[index]; if (!entry) return; close(); entry.run(beside); };
  const step = by => { if (found.length) { selected = (selected + by + found.length) % found.length; mark(); } };

  const window_ = el('div', { class: 'window palette' },
    el('div', { class: 'input' }, icon('search'), input), results,
    el('div', { class: 'foot' }, el('span', {}, el('kbd', {}, '↑'), ' ', el('kbd', {}, '↓'), ' choose'), el('span', {}, el('kbd', {}, 'Enter'), ' open'),
      el('span', {}, el('kbd', {}, 'Ctrl'), ' ', el('kbd', {}, 'Enter'), ' open beside'), el('span', {}, el('kbd', {}, 'Esc'), ' close')));
  input.addEventListener('input', () => { selected = 0; lookFurther(); draw(); });
  onKey(window_, { ArrowDown: () => step(1), ArrowUp: () => step(-1), Enter: () => choose(selected, false), 'Control+Enter': () => choose(selected, true) });
  const close = showOverlay(window_, { label: 'Search', onClose: () => { clearTimeout(timer); stop(); } });
  draw();
}
