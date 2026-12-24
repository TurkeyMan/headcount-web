// Bringing in what Claude Code remembers of a folder on the server's computer: with a session (see import.js), or into a
// project by itself. Nothing is brought in that is there already.
import { el, fill } from '../ui/dom.js';
import { showOverlay } from '../ui/overlay.js';

const COUNTED = [['new', 'new'], ['update', 'changed'], ['same', 'already there'], ['skip', 'left out']];

/** A list of what was found, to choose from. A row is { file, key, summary, status, reason }: only new and changed ones can be chosen, and all of those are at first. */
export function memoryPicks(onChange = () => {}) {
  const root = el('div', { class: 'memory-picks', hidden: '' });
  let boxes = [];
  return {
    root, keys: () => boxes.filter(one => one.box.checked).map(one => one.key),
    show(rows) {
      boxes = [];
      root.hidden = !rows.length;
      const line = row => {
        const may = row.status === 'new' || row.status === 'update', box = el('input', { type: 'checkbox', checked: may ? '' : null, disabled: may ? null : '', onchange: onChange });
        if (may) boxes.push({ key: row.key, box });
        return el('label', { class: 'check' }, box, el('span', {}, el('b', {}, row.key ?? row.file), row.summary ? ' ' + row.summary : null,
          el('span', { class: 'faint' }, { update: ' · replaces the one that is there', same: ' · already there', skip: ' · left out: ' + row.reason }[row.status] ?? null)));
      };
      fill(root, el('p', { class: 'quiet' }, COUNTED.map(([status, says]) => [rows.filter(row => row.status === status).length, says]).filter(([many]) => many).map(([many, says]) => `${many} ${says}`).join(', ')),
        el('div', { class: 'many' }, rows.map(line)));
    },
  };
}

/** Brings memories into a place, { from, title }: a project's. then() is called once they are in. from: the window it was asked for in. */
export function showMemoryImport(company, place, { then, from } = {}) {
  const claude = company.memoryWork.claude;
  let asked = 0, busy = false;
  const account = el('select', { class: 'field', 'aria-label': 'Account', onchange: () => findFolders() }, el('option', { value: '' }, 'Choose an account'));
  const folder = el('select', { class: 'field', 'aria-label': 'Folder', disabled: '', onchange: () => preview() });
  const said = el('p', { class: 'quiet', role: 'status' }, 'Reading the accounts…'), refused = el('p', { class: 'refused', role: 'alert' });
  const ready = () => { go.disabled = busy || !picks.keys().length; };
  const picks = memoryPicks(ready), go = el('button', { class: 'button primary', type: 'submit', disabled: '' }, 'Import');
  const form = el('form', { class: 'import form', async onsubmit(event) {
    event.preventDefault();
    if (busy || !picks.keys().length) return;
    const parts = [...form.elements].filter(part => !part.disabled), keys = picks.keys();
    busy = true; refused.textContent = ''; go.textContent = 'Importing…';
    for (const part of parts) part.disabled = true;
    try { await claude.take(account.value, folder.value, place.from, keys); close(); return void then?.(); }
    catch (error) { refused.textContent = error.message; }
    busy = false; go.textContent = 'Import';
    for (const part of parts) part.disabled = false;
    ready();
  } }, el('header', {}, el('h2', {}, `Import memories into ${place.title}`), el('p', { class: 'quiet' }, 'Claude Code keeps memories for each folder it works in, on the computer the server runs on. They are copied, and stay there as well.')),
    el('label', {}, el('span', {}, 'Account'), account), el('label', {}, el('span', {}, 'Folder'), folder), said, picks.root, refused,
    el('footer', {}, el('button', { class: 'button', type: 'button', onclick: () => { if (!busy) close(); } }, 'Cancel'), go));
  const close = showOverlay(form, { label: `Import memories into ${place.title}`, from, mayClose: () => !busy });
  // An answer that was overtaken by another choice is dropped.
  const ask = async (says, question, use) => {
    const mine = ++asked;
    picks.show([]); refused.textContent = ''; said.textContent = says; ready();
    if (!question) return;
    try { const given = await question(); if (mine === asked && form.isConnected) use(given); }
    catch (error) { if (mine === asked) { said.textContent = ''; refused.textContent = error.message; } }
  };
  const findFolders = () => {
    fill(folder); folder.disabled = true;
    return ask(account.value ? 'Looking for folders…' : '', account.value && (() => claude.folders(account.value, place.from)), folders => {
      // Those the project works in come first.
      fill(folder, el('option', { value: '' }, 'Choose a folder'), folders.map(one => el('option', { value: one.folder }, `${one.path ?? one.folder} · ${one.count} ${one.count === 1 ? 'memory' : 'memories'}${one.path ? ' · this project works here' : ''}`)));
      folder.disabled = !folders.length;
      said.textContent = folders.length ? '' : 'Claude Code remembers nothing on this account.';
      const known = folders.filter(one => one.path);
      if (known.length === 1) { folder.value = known[0].folder; return preview(); }
    });
  };
  const preview = () => ask(folder.value ? 'Reading the memories…' : '', folder.value && (() => claude.preview(account.value, folder.value, place.from)), rows => { said.textContent = ''; picks.show(rows); ready(); });
  void ask('Reading the accounts…', claude.accounts, accounts => {
    account.append(...accounts.map(one => el('option', { value: one.name }, one.name)));
    said.textContent = accounts.length ? '' : 'No Claude account here can be read.';
    if (accounts.length === 1) { account.value = accounts[0].name; return findFolders(); }
  });
  account.focus();
  return close;
}
