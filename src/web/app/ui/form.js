// A form over the workspace: a title, fields to fill in, and one thing it does. What was typed outlives a refusal, and is not
// lost to a stray click or key.
import { PLAIN, el, fill } from './dom.js';
import { showOverlay } from './overlay.js';

let named = 0;

/**
 * Shows a form. `go` names what it does, and run(values, changed) does it: `values` holds every field by key, `changed` only
 * those the person changed. The form closes once that is done; what is thrown is shown in it. Where it is not known whether it
 * was done, that is said, and from then on only a button for just that does it again.
 *   fields  { key, label, value?, kind?, help?, required?, max?, options? } where kind is one of
 *             text (as when none is given), long, date, choice (options: { value, label })
 *           or { fold, fields } for fields behind a line that unfolds
 *   other   { label, run }, something else to do instead, which cannot be undone
 */
export function showForm({ title, about, fields, go, run, other = null }) {
  const all = fields.flatMap(field => field.fields ?? [field]), boxes = new Map();
  const valueOf = key => boxes.get(key).value, before = {}, changed = () => all.filter(field => valueOf(field.key) !== before[field.key]).map(field => field.key);
  const box = field => {
    const { key, kind, value = '', max, required } = field, id = `field-${++named}`;
    // Its name is its label alone, without the help or the choices beside it.
    const given = { class: 'field', name: key, maxlength: max, required, 'aria-labelledby': id, 'aria-describedby': field.help ? id + '-help' : null };
    const made = kind === 'choice' ? el('select', given, field.options.map(one => el('option', { value: one.value }, one.label)))
      : kind === 'long' ? el('textarea', { ...given, class: 'field long', rows: field.rows ?? 4 }) : el('input', { ...given, ...PLAIN, type: kind === 'date' ? 'date' : 'text' });
    made.value = value ?? '';
    boxes.set(key, made); before[key] = made.value;
    return el('label', {}, el('span', { id }, field.label), el('span', { class: 'holds' }, made, field.help ? el('span', { class: 'quiet', id: id + '-help' }, field.help) : null));
  };
  // What came of it, and the question before what was typed is given up, stand apart: asking the second leaves the first as it is.
  const said = el('div', { class: 'refused', role: 'alert' }), leaving = el('div', { class: 'refused', role: 'alert' });
  const cancel = el('button', { class: 'button', type: 'button', onclick: () => close() }, 'Cancel'), submit = el('button', { class: 'button primary', type: 'submit' }, go);
  const instead = other && el('button', { class: 'button danger', type: 'button', onclick: () => act(other.run, other.label) }, other.label);
  let busy = false;
  const form = el('form', { class: 'import form', onsubmit: event => {
    event.preventDefault();
    act(() => run(Object.fromEntries(all.map(field => [field.key, valueOf(field.key)])), Object.fromEntries(changed().map(key => [key, valueOf(key)]))), go);
  } }, el('header', {}, el('h2', {}, title), about ? el('p', { class: 'quiet' }, about) : null),
    fields.map(field => field.fields ? el('details', {}, el('summary', {}, field.fold), field.fields.map(box)) : box(field)),
    said, leaving, el('footer', {}, instead, el('span', { class: 'spacer' }), cancel, submit));
  async function act(what, name) {
    if (busy) return;
    busy = true; fill(said); fill(leaving);
    for (const part of form.elements) part.disabled = true;
    let unknown = false;
    try { await what(); close(); return; }
    catch (error) {
      unknown = error.code === 'OUTCOME_UNKNOWN';
      fill(said, unknown ? ['The answer was lost, so this may have been done. Look before you do it again. ', el('button', { class: 'link', type: 'button', onclick: () => act(what, name) }, name + ' again')] : error.message);
    }
    busy = false;
    // A form whose submit button is disabled is not sent by Enter either.
    for (const part of form.elements) part.disabled = unknown && (part === submit || part === instead);
    said.scrollIntoView({ block: 'nearest' });
  }
  // What was typed is given up by saying so, and by nothing else.
  const mayClose = () => {
    if (busy) return false;
    if (!changed().length) return true;
    fill(leaving, 'What you wrote here is not saved. ', el('button', { class: 'link', type: 'button', onclick: () => close() }, 'Discard it'));
    return false;
  };
  const close = showOverlay(form, { label: title, mayClose });
  (form.querySelector('[required]') ?? form.querySelector('.field'))?.focus();
  return close;
}
