// What a person, a role or a project remembers: a line for each memory, and the whole of it once it is opened. Where the
// company lets them be changed (company.memoryWork) each can be, and more can be added.
import { el, fill } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { skeleton } from '../ui/parts.js';
import { prose } from '../ui/prose.js';
import { showForget, showMemory } from '../shell/memory-forms.js';

/** What was opened stays open, and what was read stays read, as a list is drawn again. */
export const keepMemories = () => ({ open: new Set(), read: new Map() });

/** One memory: { from, scope, key, summary }. changed() is called once it is another, or gone. */
export function memoryRow(company, memory, kept, changed) {
  const id = `${memory.scope}:${memory.key}`, text = el('div', { class: 'memory-text prose' }, skeleton(70, 85, 40));
  const then = () => { kept.read.delete(id); changed(); };
  const does = (label, show) => el('button', { class: 'link', type: 'button', onclick: event => show(company, memory, { from: event.currentTarget.closest('.overlay'), then }) }, label);
  const show = read => fill(text, prose(read.text, company.addressOfRef), read.updated ? el('p', { class: 'faint' }, `Updated ${read.updated}${read.by ? ' by @' + read.by : ''}`) : null,
    company.memoryWork ? el('p', { class: 'memory-does' }, does('Change…', showMemory), does('Delete…', showForget)) : null);
  let asked = false;
  const read = () => {
    if (asked) return;
    asked = true;
    if (kept.read.has(id)) return show(kept.read.get(id));
    Promise.resolve(company.memory(memory)).then(got => { kept.read.set(id, got); show(got); }, error => { asked = false; fill(text, el('p', { class: 'quiet' }, 'Could not read it: ' + error.message)); });
  };
  if (kept.open.has(id)) read();
  return el('details', { class: 'memory', open: kept.open.has(id) ? '' : null, ontoggle: event => { if (event.currentTarget.open) { kept.open.add(id); read(); } else kept.open.delete(id); } },
    el('summary', {}, el('b', {}, memory.key), el('span', { class: 'truncate' }, memory.summary)), text);
}

/** Adds a memory to one of `places`, each { from, scope }. */
export const memoryAdder = (company, places, changed) => company.memoryWork && places?.length
  ? el('button', { class: 'button', type: 'button', onclick: event => showMemory(company, null, { places, from: event.currentTarget.closest('.overlay'), then: changed }) }, icon('plus'), 'Add a memory') : null;
