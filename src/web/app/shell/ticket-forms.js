// The forms that make and change a ticket, its items and the places its code is in. The company does the work, through
// company.ticketWork (see live/company.js).
import { showForm } from '../ui/form.js';
import { showMenu } from '../ui/menu.js';
import { sayRefused } from '../ui/overlay.js';

const STATUSES = [['backlog', 'Backlog'], ['open', 'Open'], ['in_progress', 'In progress'], ['blocked', 'Blocked'], ['review', 'In review'], ['done', 'Done'], ['cancelled', 'Cancelled']];
const PRIORITIES = [['low', 'Low'], ['normal', 'Normal'], ['high', 'High'], ['urgent', 'Urgent']];
const KINDS = [['task', 'Task'], ['epic', 'Epic'], ['issue', 'Issue']];
const ITEMS = [['scope', 'In scope'], ['risk', 'Risk'], ['consideration', 'Consideration'], ['check', 'Check before it is done']];
const optionsOf = pairs => pairs.map(([value, label]) => ({ value, label }));
const lines = text => text.split('\n').map(line => line.trim()).filter(Boolean);
export const tagsOf = text => [...new Set(text.split(/[\s,]+/).map(tag => tag.replace(/^#/, '').toLowerCase()).filter(Boolean))];

/** Everyone who can be chosen, with `kept`, who may have left, and a way to choose nobody. */
export function peopleOptions(company, kept, nobody) {
  const team = [...company.people].sort((a, b) => a.name.localeCompare(b.name)).map(person => ({ value: person.handle, label: `${person.name} (@${person.handle})` }));
  return [...(nobody ? [{ value: '', label: nobody }] : []), ...(kept && !team.some(one => one.value === kept) ? [{ value: kept, label: '@' + kept }] : []), ...team];
}

/** What is read before a form opens may fail, and is then said. */
async function reading(title, read, show) {
  let given;
  try { given = await read(); } catch (error) { return sayRefused(title, error.message); }
  show(given);
}

/** Makes a ticket, or changes the one with this id. then(id) is called with a new one. */
export function showTicket(company, id, { then } = {}) {
  const work = company.ticketWork;
  return reading(id ? `${id} cannot be changed now` : 'A ticket cannot be made now', () => Promise.all([id ? work.read(id) : { priority: 'normal', kind: 'task' }, work.projects()]), ([now, projects]) => {
    const fresh = !id, project = now.project ?? '';
    const main = [
      { key: 'title', label: 'Title', value: now.title, required: true, max: 160 },
      fresh ? null : { key: 'now', label: 'Now', value: now.now, max: 160, help: 'Where it stands at this moment, in a line.' },
      fresh ? null : { key: 'status', label: 'Status', kind: 'choice', value: now.status, options: optionsOf(now.status === 'signed_off' ? [...STATUSES, ['signed_off', 'Signed off']] : STATUSES) },
      { key: 'assignee', label: 'Assignee', kind: 'choice', value: now.assignee ?? '', options: peopleOptions(company, now.assignee, 'Nobody') },
      { key: 'priority', label: 'Priority', kind: 'choice', value: now.priority, options: optionsOf(PRIORITIES) },
      { key: 'project', label: 'Project', kind: 'choice', value: project, options: [...(project ? [] : [{ value: '', label: 'None' }]), ...projects] },
      { key: 'brief', label: 'Brief', kind: 'long', rows: 8, value: now.brief, help: fresh ? 'What is wanted, and what done looks like.' : null },
      fresh ? null : { key: 'result', label: 'Result', kind: 'long', rows: 3, value: now.result },
    ];
    const rest = [
      { key: 'label', label: 'Short label', value: now.label, max: 24, help: 'One or two words, shown beside people.' },
      { key: 'kind', label: 'Kind', kind: 'choice', value: now.kind, options: optionsOf(KINDS) },
      { key: 'owner', label: 'Owner', kind: 'choice', value: now.owner ?? company.company.me.handle, options: peopleOptions(company, now.owner) },
      { key: 'due_at', label: 'Due', kind: 'date', value: now.due?.slice(0, 10) },
      { key: 'tags', label: 'Tags', value: (now.tags ?? []).join(', '), help: 'With commas between them.' },
      fresh || now.may.code ? { key: 'issue_url', label: 'GitHub issue', value: now.issue, max: 280, help: 'Its address.' } : null,
    ];
    const items = ITEMS.map(([kind, label]) => ({ key: 'items:' + kind, label, kind: 'long', rows: 3, help: 'One on each line.' }));
    showForm({
      title: fresh ? 'New ticket' : `Change ${id}`, go: fresh ? 'Make the ticket' : 'Save', fields: [...main, fresh ? { fold: 'Items', fields: items } : null, { fold: 'More', fields: rest.filter(Boolean) }].filter(Boolean),
      async run(values, changed) {
        const given = Object.fromEntries(Object.entries(changed).filter(([key]) => !key.startsWith('items:')));
        if ('tags' in given) given.tags = tagsOf(given.tags);
        if (!values.title.trim()) throw new Error('A ticket needs a title.');
        if (!fresh) return Object.keys(given).length ? work.change(id, given) : null;
        const made = await work.create({ ...given, items: ITEMS.flatMap(([kind]) => lines(values['items:' + kind]).map(text => ({ kind, text }))) });
        then?.(made);
      },
    });
  });
}

/** Marks a ticket as done, with what came of it. */
const finish = (company, id) => reading(`${id} cannot be changed now`, () => company.ticketWork.read(id), now => showForm({
  title: `Finish ${id}`, about: now.title, go: 'Mark as done', fields: [{ key: 'result', label: 'Result', kind: 'long', rows: 5, value: now.result, help: 'What came of it, and where that is.' }],
  run: (values, changed) => company.ticketWork.change(id, { status: 'done', ...changed }) }));

/** A menu at (x, y) of what a ticket's status can be made; done asks for the result first. */
export function showStatuses(company, id, status, x, y) {
  showMenu(x, y, STATUSES.filter(([value]) => value.replace('_', ' ') !== status).map(([value, label]) => ({ label: value === 'done' ? 'Done…' : label,
    run: () => value === 'done' ? finish(company, id) : company.ticketWork.change(id, { status: value }).catch(error => sayRefused(`${id} is still ${status}`, error.message)) })));
}

/** A menu at (x, y) of what can be done with an item of a ticket: made something else than it is, or changed as it stands. */
export function showItemMenu(company, ticket, item, x, y, { others }) {
  const states = [['open', 'Open again…'], ['done', 'Done…'], ['struck', 'Strike it out…']].filter(([state]) => state !== item.state);
  showMenu(x, y, [...states, [item.state, 'Change it…']].map(([state, label]) => ({ label, run: () => showItem(company, ticket, item, { others, state }) })));
}

/** Adds an item to a ticket, or changes one: { id, kind, text, state, outcome }. `others` says that somebody else works on the ticket, `state` what it is to become. */
export function showItem(company, ticket, item, { others, state: next = item?.state }) {
  const reason = { key: 'reason', label: 'Why', max: 160, required: others, help: others ? 'Someone else is working on this ticket, and is told why it changes.' : null };
  if (!item) return showForm({ title: `Add to ${ticket}`, go: 'Add', fields: [{ key: 'kind', label: 'As', kind: 'choice', value: 'scope', options: optionsOf(ITEMS) },
    { key: 'text', label: 'Item', required: true, max: 160, help: 'One line.' }, ...(others ? [reason] : [])],
    run: values => company.ticketWork.addItem(ticket, values) });
  return showForm({ title: 'Change an item', go: 'Save', fields: [
    { key: 'state', label: 'It is', kind: 'choice', value: next, options: [{ value: 'open', label: 'Still open' }, { value: 'done', label: 'Done' }, { value: 'struck', label: 'Struck: it was wrong, or is not wanted' }] },
    { key: 'outcome', label: 'Outcome', value: item.outcome, max: 160, help: 'What shows that it is done, or why it was struck.' },
    { key: 'text', label: 'Item', value: item.text, required: true, max: 160 }, ...(others ? [reason] : [])],
    async run({ state, outcome, text, reason }) {
      if (!outcome.trim() && (state === 'struck' || state === 'done' && item.kind === 'check')) throw new Error(state === 'struck' ? 'Say why it was struck, so nobody takes it up again.' : 'Say what shows that this check is met.');
      await company.ticketWork.setItem(ticket, item.id, { ...(state !== item.state ? { state } : {}), ...(outcome !== (item.outcome ?? '') ? { outcome } : {}), ...(text !== item.text ? { text } : {}), ...(reason ? { reason } : {}) });
    } });
}

/** Says where a ticket's code is, or changes that: { id, version, repo_url, local_path, branch, base_ref, pr_url, title }. */
export function showCode(company, ticket, code = null) {
  const fields = [['pr_url', 'Pull request', 'Its address.'], ['branch', 'Branch'], ['repo_url', 'Repository', 'Its https:// address. This or a folder is needed, unless a pull request is given.'], ['local_path', 'Folder', 'Where it is checked out on the server.'],
    ['base_ref', 'Goes into', 'The branch it is to be merged into.'], ['title', 'Title']];
  return showForm({ title: code ? `Change where the code of ${ticket} is` : `Say where the code of ${ticket} is`, go: code ? 'Save' : 'Add',
    fields: fields.map(([key, label, help]) => ({ key, label, help, value: code?.[key] })),
    run: (values, changed) => company.ticketWork.saveCode(ticket, code, Object.fromEntries(Object.entries(changed).map(([key, value]) => [key, value.trim() || null]))),
    other: code ? { label: 'Remove', run: () => company.ticketWork.removeCode(ticket, code) } : null });
}
