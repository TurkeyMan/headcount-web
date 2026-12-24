// Adding an agent that has a job of its own: what to call it, what it does, and which sign-in it runs on.
// The same form stands in the empty workspace of a company with no agents, and opens over the workspace from the team.
import { PLAIN, el, fill } from '../ui/dom.js';
import { showOverlay } from '../ui/overlay.js';

const PROGRAM = { claude: 'Claude Code', codex: 'Codex', gemini: 'Antigravity' };   // what has to be installed to sign in to each maker

/**
 * The form, on what the company offers (see `hiring` in sample/company.js):
 *   jobs()        the titles of the jobs there are
 *   joins(job)    the job there is already that this one would be, as { id, title }, or null when it would be a new one
 *   accounts()    { accounts, makers }: the sign-ins agents can run on, and the makers that none of them is with. Each is
 *                 { name, maker, title, ready, says, command }: ready is null until it has been read; says tells what it is
 *                 or why it is not ready; command is what signs it in. One of a maker has no name.
 *   check(one)    reads a sign-in again, setting it up first where it has no name; gives what accounts() gives
 *   run({ name, job, joins, account })   adds the agent and gives its handle. joins is what the person was shown; it is
 *                 refused when that is no longer how it stands. account counts for a new job only
 * `then(handle)` is called once the agent exists. `first` greets the person, who has none yet. `cancel`, when given, is
 * offered beside adding.
 */
export function hireForm(company, { first = false, then, cancel } = {}) {
  const hiring = company.hiring, jobs = hiring.jobs();
  let offered = [], chosen = null, busy = false, bare = false, joins = null;
  const checking = new Set();
  const keyOf = one => one.name ?? 'maker:' + one.maker, now = () => offered.find(one => keyOf(one) === chosen) ?? null;
  const name = el('input', { class: 'field', ...PLAIN, placeholder: 'e.g. Ada', 'aria-label': 'Name', maxlength: 80, autofocus: '' });
  const job = el('input', { class: 'field', ...PLAIN, placeholder: 'e.g. Assistant', 'aria-label': 'Job', maxlength: 200, list: jobs.length ? 'jobs-there-are' : null, value: first ? 'Assistant' : null });
  const list = el('div', { class: 'sign-ins', role: 'radiogroup', 'aria-label': 'Runs on' });
  const runsOn = el('div', { class: 'runs-on' }, el('span', {}, 'Runs on'), list);
  const said = el('p', { class: 'quiet', role: 'status' }), refused = el('p', { class: 'refused', role: 'alert', hidden: true });
  const go = el('button', { class: 'button primary', type: 'submit', disabled: true });
  const form = el('form', { class: 'import hire' },
    el('header', {}, el('h2', {}, first ? 'Add your first agent' : 'Add an agent'),
      first ? el('p', { class: 'quiet' }, 'Agents do the work here. You talk to one in a chat, and it works on the computer the server runs on.') : null),
    el('label', {}, el('span', {}, 'Name'), name),
    el('label', {}, el('span', {}, 'Job'), job, jobs.length ? el('datalist', { id: 'jobs-there-are' }, jobs.map(title => el('option', { value: title }))) : null),
    runsOn, said, refused,
    el('footer', {}, cancel ? el('button', { class: 'button', type: 'button', onclick: cancel }, 'Cancel') : null, go));

  function draw() {
    const one = now();
    joins = hiring.joins(job.value.trim());
    runsOn.hidden = Boolean(joins);   // a job there is already has its own choice of what it runs on
    said.textContent = joins ? `There is a job ${joins.title} already. ${name.value.trim() || 'The agent'} joins it, and runs on what it runs on.` : '';
    fill(list, offered.map(each => {
      const key = keyOf(each), reading = checking.has(key);
      return el('div', { class: 'sign-in' }, el('button', { type: 'button', role: 'radio', class: 'sign-in-choice', 'aria-checked': String(key === chosen), disabled: busy, onclick: () => choose(each) },
        el('span', { class: 'title' }, each.title), reading ? el('span', { class: 'spinner', role: 'img', 'aria-label': 'Checking' }) : null,
        el('span', { class: each.ready === false && !reading ? 'refused' : 'quiet' }, reading ? 'Checking…' : each.says)),
        key === chosen && each.ready === false && !reading ? el('div', { class: 'sign-in-help' },
          el('span', {}, each.command ? ['On the computer the server runs on, run ', el('code', {}, each.command), ` and sign in. If it is not found, install ${PROGRAM[each.maker] ?? each.title} first.`] : 'It cannot be used until this is put right.'),
          el('button', { type: 'button', class: 'button', onclick: () => check(each) }, 'Check again')) : null);
    }));
    go.textContent = busy ? 'Adding…' : `Add ${name.value.trim() || 'agent'}`;
    go.disabled = busy || !name.value.trim() || !job.value.trim() || (!joins && !one?.ready);
  }
  function take({ accounts, makers }) {
    // A company with no sign-in at all is offered each maker; one that has some has chosen its makers already.
    bare ||= !accounts.length;
    offered = bare ? [...accounts, ...makers].sort((a, b) => a.maker.localeCompare(b.maker)) : accounts;
    if (chosen?.startsWith('maker:') && !now()) chosen = accounts.find(one => 'maker:' + one.maker === chosen)?.name ?? null;
    chosen ??= accounts.find(one => one.ready)?.name ?? null;
  }
  async function check(one) {
    const key = keyOf(one);
    if (checking.has(key)) return;
    checking.add(key); draw();
    try { take(await hiring.check(one)); }
    catch (error) { refused.textContent = error.message; refused.hidden = false; }
    checking.delete(key); draw();
  }
  const choose = one => { chosen = keyOf(one); refused.hidden = true; if (one.ready === null) void check(one); else draw(); };

  name.addEventListener('input', draw);
  job.addEventListener('input', draw);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (go.disabled) return;
    const shown = joins;
    busy = true; refused.hidden = true; draw();
    try { const handle = await hiring.run({ name: name.value.trim(), job: job.value.trim(), joins: shown, account: now() }); busy = false; then?.(handle); }
    catch (error) { refused.textContent = error.message; refused.hidden = false; busy = false; }
    draw();
  });
  draw();
  (async () => {
    said.textContent = 'Reading what it can run on…';
    try { take(await hiring.accounts()); draw(); } catch (error) { said.textContent = 'Could not read what it can run on: ' + error.message; return; }
    for (const one of offered) if (one.name && one.ready === null) void check(one);   // one that was never read is read now
  })();
  return form;
}

/** Opens the form over the workspace. */
export function showHire(company, { then } = {}) {
  const close = showOverlay(hireForm(company, { cancel: () => close(), then: handle => { close(); then?.(handle); } }), { label: 'Add an agent' });
  return close;
}
