// Choosing what an agent runs on: the account, the model and the effort. There is one picker, opened from wherever the model is shown.
// Accounts fold, so many fit; each shows how much of its limits is used. Models that are not the usual choice are behind a button.
// The default effort of a model is not a choice of its own: it is a mark on the level that happens to be the default.
import { el, fill } from '../ui/dom.js';
import { modelBadge } from '../ui/parts.js';
import { showPopover } from '../ui/popover.js';

const HOW = { swap: ['Direct swap', 'Keeps this session. Its history is carried into the new model.'],
  handover: ['Hand over', 'The agent writes a brief, then a fresh session starts from it.'] };

/**
 * Opens the picker at (x, y) for a person, on what the company says can be chosen (see `modelChoices` in sample/company.js):
 *   current    { account, model, effort } as it runs now; effort null is the default of the model
 *   accounts   [{ name, fullest, models: [{ name, title, note, rest, efforts, usual }] }]; fullest is the fullest limit in
 *              percent or null; rest marks a model kept behind the button; usual is its default effort where known
 *   restLabel  what the button that shows the rest is called
 *   queued     what is already waiting to happen to the session, in words, or null; cancel() withdraws it
 *   path(chosen)   { kind: 'none' | 'kept' | 'choose', says }: nothing changes, it is carried out one way, or the person
 *                  chooses between a direct swap and a handover
 *   badge(account, model, effort)   what the badge of that choice shows
 *   apply({ account, model, effort, how })   carries it out; how is 'swap' or 'handover'
 * The picker stays open and says why when a change is refused.
 */
export async function showModelPicker(x, y, { person, company }) {
  let choices;
  try { choices = await company.modelChoices(person); }
  catch (error) { return void showPopover(x, y, el('div', { class: 'model-picker' }, el('p', { class: 'quiet' }, 'Could not read what can be chosen: ' + error.message)), { label: 'Model and effort for ' + person.name }); }
  const chosen = { ...choices.current, how: 'swap' };
  const said = el('p', { class: 'refused', role: 'alert', hidden: '' });
  const during = async (button, act) => {
    button.disabled = true; said.hidden = true;
    try { await act(); close(); }
    catch (error) { said.textContent = error.message; said.hidden = false; button.disabled = false; }
  };
  const apply = el('button', { class: 'button primary', onclick: () => during(apply, () => choices.apply(chosen)) }, 'Apply');
  const how = el('div', { class: 'how' });
  const list = el('div', { class: 'accounts scroll' });
  const efforts = el('div', { class: 'segments', role: 'group', 'aria-label': 'Effort' });
  const effortNote = el('span', { class: 'effort-note' }), effortPart = el('div', { class: 'effort' }, el('span', { class: 'group-title' }, 'Effort'), efforts, effortNote);
  const showingRest = new Set();   // the accounts whose other models are shown
  const modelNow = () => choices.accounts.find(one => one.name === chosen.account)?.models.find(one => one.name === chosen.model);

  const option = (account, model) => el('button', { class: 'option', role: 'radio', 'aria-checked': String(chosen.account === account.name && chosen.model === model.name),
    onclick: () => {
      Object.assign(chosen, { account: account.name, model: model.name });
      if (chosen.effort !== null && !model.efforts.includes(chosen.effort)) chosen.effort = null;   // an effort the model does not offer falls back to its default
      draw();
    } },
    modelBadge(choices.badge(account.name, model.name, chosen.effort)), el('span', { class: 'name' }, model.title ?? model.name), el('span', { class: 'faint' }, model.note));
  function draw() {
    fill(list, choices.accounts.map(account => {
      const rest = account.models.filter(one => one.rest);
      const withRest = showingRest.has(account.name) || rest.length === account.models.length || rest.some(one => chosen.account === account.name && chosen.model === one.name);
      return el('details', { class: 'account', open: chosen.account === account.name, name: 'account' },
        el('summary', {}, el('span', { class: 'name' }, account.name), account.fullest == null ? null
          : el('span', { class: account.fullest >= 90 ? 'limit failed' : account.fullest >= 70 ? 'limit waiting' : 'limit' }, account.fullest >= 100 ? 'limit reached' : account.fullest + '% used')),
        el('div', { role: 'radiogroup', 'aria-label': account.name },
          account.models.filter(one => withRest || !one.rest).map(one => option(account, one)),
          rest.length && !withRest ? el('button', { class: 'older', onclick: () => { showingRest.add(account.name); chosen.account = account.name; draw(); } }, `${choices.restLabel} (${rest.length})`) : null));
    }));
    // The default effort of the chosen model is marked, so it is plain whether a choice is a step up or down from it.
    const model = modelNow(), levels = model?.efforts ?? [], usual = model?.usual ?? null, name = model?.title ?? chosen.model;
    effortPart.hidden = levels.length === 0;
    // Choosing the chosen level again leaves the effort to the model.
    fill(efforts, levels.map(level => el('button', { class: level === usual ? 'usual' : '', 'aria-pressed': String(level === (chosen.effort ?? usual)), title: level === usual ? `The default for ${name}` : null,
      onclick: () => { chosen.effort = level === chosen.effort ? null : level; draw(); } }, level, level === usual ? el('span', { class: 'mark' }, 'default') : null)));
    const step = usual ? levels.indexOf(chosen.effort ?? usual) - levels.indexOf(usual) : null;
    effortNote.textContent = step === null ? (chosen.effort === null ? `Left to ${name}, whose default is not known here` : 'Choose it again to leave the effort to the model')
      : step === 0 ? `The default for ${name}` : `${Math.abs(step)} ${step > 0 ? 'above' : 'below'} the default for ${name} (${usual})`;
    const path = choices.path(chosen);
    fill(how, path.kind === 'none' ? null : path.kind === 'kept' ? el('p', {}, path.says) : [
      el('div', { class: 'segments', role: 'group', 'aria-label': 'How to change' }, Object.entries(HOW).map(([id, [title]]) =>
        el('button', { 'aria-pressed': String(chosen.how === id), onclick: () => { chosen.how = id; draw(); } }, title))),
      el('p', {}, HOW[chosen.how][1])]);
    apply.disabled = path.kind === 'none';
  }
  draw();
  const withdraw = choices.queued ? el('button', { class: 'button', onclick: () => during(withdraw, () => choices.cancel()) }, 'Cancel it') : null;
  const close = showPopover(x, y, el('div', { class: 'model-picker' },
    el('header', {}, el('b', {}, 'Model for ' + person.name)),
    choices.queued ? el('div', { class: 'queued' }, el('span', {}, choices.queued), withdraw) : null,
    list, effortPart, how, said,
    el('footer', {}, el('button', { class: 'button', onclick: () => close() }, 'Cancel'), apply)), { label: 'Model and effort for ' + person.name });
}
