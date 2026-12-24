// Bringing in a session that another program holds on this machine, as a new agent of a role.
// The sessions the company already holds are listed at once; a spinner turns while it reads newer ones.
import { PLAIN, el, fill } from '../ui/dom.js';
import { sayRefused, showOverlay } from '../ui/overlay.js';
import { memoryPicks } from './memory-import.js';

const AGAIN = 1500;   // how long to wait before asking again while newer sessions are being read
const PLACE = {
  home: 'The original folder is protected or gone. The agent will start in its own home.',
  unavailable: 'This program needs the original folder to carry the session on, and it is protected or gone.',
};

/**
 * Opens the form for a role { id, title } on what the company offers (see `imports` in sample/company.js):
 *   accounts()   [{ name, provider, runtime }], the accounts a session can be brought in from
 *   list(account, { q, fresh })   { sessions, refreshing, error }: what is held, whether newer ones are being read, and
 *                why the last reading failed; fresh asks for a new reading. A session is { id, title, cwd, launch,
 *                model, effort, updated, liveCheckout }
 *   memories(role, account, session, scope)   { scope, scopes, rows }: what Claude Code remembers of the session's folder
 *                (see memory-import.js) and the places that may go to
 *   run(role, name, account, session, memories)   brings it in and gives { handle, missed }: the new agent, and why its
 *                memories, { scope, keys }, did not come
 * `then(handle)` is called once the agent exists.
 */
export function showImport(company, role, { then } = {}) {
  const imports = company.imports;
  let rows = [], held = [], chosen = null, listing = 0, asked = 0, wait, again, busy = false, accounts = [], remembering = 0, reading = false;
  const account = el('select', { class: 'field', 'aria-label': 'Account' }, el('option', { value: '' }, 'Choose an account'));
  const search = el('input', { ...PLAIN, class: 'field', type: 'search', placeholder: 'Title, folder or id', 'aria-label': 'Search sessions', maxlength: 256, disabled: true });
  const spinner = el('span', { class: 'spinner', role: 'img', 'aria-label': 'Loading newer sessions', hidden: true });
  const list = el('div', { class: 'import-list scroll', role: 'listbox', 'aria-label': 'Sessions' });
  const said = el('p', { class: 'quiet', role: 'status' }, 'Reading the accounts…');
  const stale = el('p', { class: 'refused', role: 'status', hidden: true });
  const about = el('div', { class: 'import-about', 'aria-live': 'polite' });
  const picks = memoryPicks(), where = el('select', { class: 'field', 'aria-label': 'Put them in', onchange: () => remember(where.value) });
  const remembered = el('div', { class: 'import-memories', hidden: true });
  const name = el('input', { class: 'field', ...PLAIN, placeholder: 'e.g. Ada', 'aria-label': 'What to call the new agent', maxlength: 80 });
  const sure = el('input', { type: 'checkbox', disabled: true });
  const refused = el('p', { class: 'refused', role: 'alert', hidden: true });
  const go = el('button', { class: 'button primary', type: 'submit', disabled: true }, 'Import');
  const form = el('form', { class: 'import' },
    el('header', {}, el('h2', {}, `Import a session into ${role.title}`),
      el('p', { class: 'quiet' }, 'A session from Claude Code, Codex or Antigravity on this machine joins as a new agent, with its history.')),
    el('label', {}, el('span', {}, 'Account'), account),
    el('label', {}, el('span', {}, 'Search'), search),
    el('div', { class: 'import-head' }, el('span', { class: 'group-title' }, 'Session'), spinner),
    list, said, stale, about, remembered,
    el('label', {}, el('span', {}, 'Name'), name),
    el('label', { class: 'check' }, sure, el('span', {}, 'The working folder shown above is right.')),
    refused,
    el('footer', {}, el('button', { class: 'button', type: 'button', onclick: () => close() }, 'Cancel'), go));
  const close = showOverlay(form, { label: `Import a session into ${role.title}` });
  const open = () => form.isConnected;
  const same = (a, b) => a && b && a.id === b.id && a.profile === b.profile && a.cwd === b.cwd && a.launch === b.launch;
  const ready = () => {
    sure.disabled = busy || !chosen || chosen.launch === 'unavailable';
    go.disabled = sure.disabled || !sure.checked || !name.value.trim() || reading;
  };
  /** Finds what Claude Code remembers of the chosen session's folder. An answer for a session no longer chosen is dropped. */
  async function remember(scope) {
    const mine = ++remembering, row = chosen, from = account.value;
    picks.show([]); remembered.hidden = true;
    reading = Boolean(row) && accounts.find(one => one.name === from)?.provider === 'claude';
    ready();
    if (!reading) return;
    try {
      const found = await imports.memories(role.id, from, row, scope);
      if (mine !== remembering || !open()) return;
      if (found.rows.length) {
        fill(where, found.scopes.map(one => el('option', { value: one.scope }, one.scope === 'worker' ? 'The new agent' : one.label)));
        where.value = found.scope; picks.show(found.rows);
        fill(remembered, el('span', { class: 'group-title' }, 'What Claude Code remembers of this folder'), picks.root, el('label', {}, el('span', {}, 'Put in'), where));
        remembered.hidden = false;
      }
    } catch (error) {
      if (mine !== remembering || !open()) return;
      fill(remembered, el('p', { class: 'refused', role: 'status' }, 'The memories of this folder could not be read, and do not come along: ' + error.message));
      remembered.hidden = false;
    }
    reading = false; ready();
  }

  function choose(row) {
    chosen = row; sure.checked = false;
    for (const option of list.children) option.setAttribute('aria-selected', String(option.dataset.id === row?.id));
    fill(about, row ? [
      el('p', {}, 'Working folder ', el('code', {}, row.cwd)),
      el('p', { class: 'quiet' }, [row.model, row.effort, row.updated ? new Date(row.updated).toLocaleString() : null].filter(Boolean).join(' · ') || 'Its model is read when it is brought in.'),
      row.liveCheckout ? el('p', { class: 'refused' }, 'This folder overlaps the checkout Serve itself runs from.') : null,
      PLACE[row.launch] ? el('p', { class: row.launch === 'unavailable' ? 'refused' : 'quiet' }, PLACE[row.launch]) : null,
    ] : []);
    void remember();
  }
  // A newer list keeps the chosen session when it is still offered.
  function show(sessions) {
    const kept = sessions.find(row => same(row, chosen)) ?? null;
    rows = sessions;
    fill(list, rows.map(row => el('button', { type: 'button', class: 'import-row', role: 'option', dataset: { id: row.id }, 'aria-selected': String(row === kept),
      onclick: () => choose(row) }, el('span', { class: 'title truncate' }, row.title || row.id), el('span', { class: 'quiet truncate' }, row.cwd))));
    if (kept) chosen = kept; else if (chosen) choose(null);
    ready();
  }
  const empty = more => more ? 'Loading sessions…' : search.value.trim() ? 'No sessions match this search.' : 'Nothing to import was found for this account.';

  /** Asks for the sessions that match the search box. An answer to an earlier search is dropped. */
  async function find(mine, from, q) {
    const ask = ++asked, current = () => open() && !busy && listing === mine && asked === ask;
    try {
      const { sessions } = await imports.list(from, { q });
      if (!current()) return;
      show(sessions);
      said.textContent = sessions.length ? '' : empty(!spinner.hidden);
    } catch (error) { if (current()) said.textContent = error.message; }
  }
  /** Lists the chosen account anew. */
  function load() {
    clearTimeout(wait); ++asked;
    search.value = ''; search.disabled = true;
    held = []; show([]);
    stale.hidden = true; spinner.hidden = !account.value;
    said.textContent = account.value ? 'Loading sessions…' : '';
    void follow(true);
  }
  /** Shows the account's sessions from what is held, and again until its newer ones have been read. `fresh` asks for a new reading. */
  async function follow(fresh) {
    const mine = ++listing, from = account.value, current = () => open() && !busy && listing === mine;
    clearTimeout(again);
    if (!from) return;
    try {
      for (;; fresh = false) {
        const { sessions, refreshing, error } = await imports.list(from, { fresh });
        if (!current()) return;
        const q = search.value.trim();
        held = sessions;
        spinner.hidden = !refreshing;
        stale.hidden = !error; stale.textContent = error ? 'Newer sessions could not be loaded: ' + error : '';
        search.disabled = !sessions.length && !q;
        if (q) void find(mine, from, q);
        else { show(sessions); said.textContent = sessions.length ? '' : empty(refreshing); }
        if (!refreshing) return;
        await new Promise(done => { again = setTimeout(done, AGAIN); });
        if (!current()) return;
      }
    } catch (error) {
      if (!current()) return;
      spinner.hidden = true; said.textContent = error.message;
    }
  }

  account.addEventListener('change', load);
  search.addEventListener('input', () => {
    const mine = listing, from = account.value, q = search.value.trim();
    clearTimeout(wait); ++asked;
    if (!q) { show(held); said.textContent = held.length ? '' : empty(!spinner.hidden); return; }
    wait = setTimeout(() => { if (open() && !busy && listing === mine) void find(mine, from, q); }, 200);
  });
  sure.addEventListener('change', ready);
  name.addEventListener('input', ready);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || go.disabled) return;
    busy = true; ++listing; clearTimeout(again); refused.hidden = true; spinner.hidden = true; go.textContent = 'Importing…'; ready();
    try {
      const keys = picks.keys();
      const { handle, missed } = await imports.run(role.id, name.value.trim(), account.value, chosen, keys.length ? { scope: where.value, keys } : null);
      close(); then?.(handle);
      if (missed) sayRefused('The session is here, without its memories', missed);
    } catch (error) {
      refused.textContent = error.message; refused.hidden = false;
      // Importing stopped the listing. It carries on, so a session that has gone since is taken away.
      queueMicrotask(() => { if (open() && !busy) void follow(false); });
    } finally { busy = false; go.textContent = 'Import'; ready(); }
  });

  void (async () => {
    try {
      accounts = await imports.accounts();
      if (!open()) return;
      account.append(...accounts.map(one => el('option', { value: one.name }, `${one.name} · ${one.runtime}`)));
      said.textContent = accounts.length ? '' : 'No account here can import sessions. Sign in to Claude Code, Codex or Antigravity on this machine first.';
      if (accounts.length === 1) { account.value = accounts[0].name; void load(); }
    } catch (error) { if (open()) said.textContent = error.message; }
  })();
  return close;
}
