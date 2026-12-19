// Choosing what an agent runs on: the account, the model and the effort. There is one picker, opened from wherever the model is shown.
// Accounts fold, so many fit; each shows how much of its limits is used. Models no longer current are behind "older models".
import { el, fill } from '../ui/dom.js';
import { modelBadge } from '../ui/parts.js';
import { showPopover } from '../ui/popover.js';

/** Opens the picker at (x, y) for a person. onChoose gets { account, model, effort, how } when the person applies a change; how is 'swap' or 'handover'. */
export function showModelPicker(x, y, { person, company, onChoose }) {
  const chosen = { account: person.account, model: person.model, effort: person.effort, how: 'swap' };
  const apply = el('button', { class: 'button primary', onclick: () => { close(); onChoose(chosen); } }, 'Apply');
  const how = el('div', { class: 'how' });
  const HOW = { swap: ['Direct swap', 'Keeps this session. Its history is carried into the new model.'],
    handover: ['Hand over', 'The agent writes a brief, then a fresh session starts from it.'] };
  const list = el('div', { class: 'accounts scroll' });
  const efforts = el('div', { class: 'segments', role: 'group', 'aria-label': 'Effort' });
  const effortNote = el('span', { class: 'effort-note' });
  const showingOlder = new Set();   // the accounts whose older models are shown

  const option = (account, model) => el('button', { class: 'option', role: 'radio', 'aria-checked': String(chosen.account === account.name && chosen.model === model.name),
    onclick: () => { Object.assign(chosen, { account: account.name, model: model.name }); draw(); } },
    modelBadge(company.modelOf({ ...chosen, account: account.name, model: model.name })), el('span', { class: 'name' }, model.name), el('span', { class: 'faint' }, model.note));
  function draw() {
    fill(list, company.accounts.map(account => {
      const fullest = Math.max(...account.windows.map(w => w.used));
      const models = company.models.filter(one => one.maker === account.maker), older = models.filter(one => one.old);
      const withOlder = showingOlder.has(account.name) || older.some(one => chosen.account === account.name && chosen.model === one.name);
      return el('details', { class: 'account', open: chosen.account === account.name, name: 'account' },
        el('summary', {}, el('span', { class: 'name' }, account.name), el('span', { class: fullest >= 90 ? 'limit failed' : fullest >= 70 ? 'limit waiting' : 'limit' }, fullest >= 100 ? 'limit reached' : fullest + '% used')),
        el('div', { role: 'radiogroup', 'aria-label': account.name },
          models.filter(one => withOlder || !one.old).map(one => option(account, one)),
          older.length && !withOlder ? el('button', { class: 'older', onclick: () => { showingOlder.add(account.name); chosen.account = account.name; draw(); } }, `Older models (${older.length})`) : null));
    }));
    // The default effort of the chosen model is marked, so it is plain whether a choice is a step up or down from it.
    const usual = company.defaultEffort(chosen.model);
    fill(efforts, company.efforts.map(name => el('button', { class: name === usual ? 'usual' : '', 'aria-pressed': String(name === chosen.effort), title: name === usual ? `The default for ${chosen.model}` : null,
      onclick: () => { chosen.effort = name; draw(); } }, name)));
    const step = company.efforts.indexOf(chosen.effort) - company.efforts.indexOf(usual);
    effortNote.textContent = step === 0 ? `The default for ${chosen.model}` : `${Math.abs(step)} ${step > 0 ? 'above' : 'below'} the default for ${chosen.model} (${usual})`;
    const path = company.changePath(person, chosen);
    fill(how, path === 'none' ? null : path === 'kept' ? el('p', {}, 'Applies on the next turn in this session. Nothing is lost.') : [
      el('div', { class: 'segments', role: 'group', 'aria-label': 'How to change' }, Object.entries(HOW).map(([id, [title]]) =>
        el('button', { 'aria-pressed': String(chosen.how === id), onclick: () => { chosen.how = id; draw(); } }, title))),
      el('p', {}, HOW[chosen.how][1])]);
    apply.disabled = path === 'none';
  }
  draw();
  const close = showPopover(x, y, el('div', { class: 'model-picker' },
    el('header', {}, el('b', {}, 'Model for ' + person.name)),
    list, el('div', { class: 'effort' }, el('span', { class: 'group-title' }, 'Effort'), efforts, effortNote), how,
    el('footer', {}, el('button', { class: 'button', onclick: () => close() }, 'Cancel'), apply)), { label: 'Model and effort for ' + person.name });
}
