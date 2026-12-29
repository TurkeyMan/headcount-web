// The settings of the sample company: every page of the settings window, described and filled with sample values.
//
// A company offers its settings as pages. The window draws any page from its description, so a company read from Serve
// describes its own in the same shape:
//   page     { id, scope: 'Personal' | 'Company' | 'Server', title, about, values(), save(values), sections, items }
//            and for one the server may not have, offered(), and for one that changes by itself, again(): ms to the next load,
//            with mark() where it can say what it shows, so that it is drawn again only when that has changed;
//            news { every, look(), says() } for one with something to tell: says() is a line or null, read again by look() every so many ms
//   section  { title, about, danger, fields }
//   field    { key, label, help, kind, source, ... } where kind is one of
//              text, secret, number (min, max, unit), toggle, choice (options), long (max)   one value, under `key`;
//                placeholder shows in an empty text or number what counts then
//              list (columns, max, add, none)   rows the person orders, adds and removes, under `key`; none is said where a
//                column has nothing to choose from
//              table (columns, rows(), actions, add)   things that exist, each with what can be done to it; actions may be
//                a function of the row, and add a list; a cell that is a list has its further lines beneath, smaller
//              info (value, copy)             something to know that is not changed here; with copy, a text to hand to someone
//              form (add)                     a few fields filled in and sent at once: add is { label, fields, run(made) }
//              action (run, button, danger, primary, confirm, keep, file, busy)  something done at once; see `act` in shell/settings.js
//   items    { noun, list(), page(id), add }: a page that is a list of things, each with a page of its own;
//            add is { label, fields, run(made) } and gives the id of what it made, which is then opened
// One thing set at several levels is one page that stacks them (see `stack` in shell/settings.js).
// A change to a value is kept until the person saves; an action or a table's action happens at once.
import { pairsPage } from '../live/pairs.js';
import { runningPage } from '../live/running.js';
import { updatesPage } from '../live/updates.js';
import { stack } from '../shell/settings.js';
import { accounts, efforts, models, people } from './company.js';

const clone = value => JSON.parse(JSON.stringify(value));
const kept = initial => { let now = clone(initial); return { values: () => clone(now), save: values => { now = clone(values); } }; };
const removeFrom = list => row => { list.splice(list.indexOf(row), 1); };
const slug = text => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// A server that takes its time: an update is put in place, tried after a restart, and kept.
const server = { service: true, version: '0.1.0', trying: false, staged: null, previous: null, rejected: null, doing: null, error: null, checked_at: null, latest: null, automatic: 'tell', restart: null };
const later = (ms, change) => setTimeout(() => Object.assign(server, change()), ms);
// Other companies as a server that pairs them tells of them: one on another server in use, one next door that chats and is not paired.
const paired = { server: '5de8d453-e25d-4862-97b4-84ab461c1441', company: 'b33e71a1-892b-43dd-b6fe-42da4f2f36db', operations: ['chat'],
  pairs: [{ pair: 'p-1', name: 'linux', state: 'active', peer: { server: 'ddba403a-1c24-4324-8303-58633f8a97f7', company: '9f7c7747-4a46-4517-abd7-0bf4b88e3f6a', id: 'headcount', title: 'Headcount' }, local: false, dials: true, trouble: null, code: null }],
  chats: [{ name: 'linux', server: 'ddba403a-1c24-4324-8303-58633f8a97f7', company: '9f7c7747-4a46-4517-abd7-0bf4b88e3f6a', paired: true, chats: 6, waiting: 0, since: null, certain: true },
    { name: 'openwatt', server: '5de8d453-e25d-4862-97b4-84ab461c1441', company: '0c1d2e3f-aaaa-4bbb-8ccc-123456789abc', paired: false, chats: 3, waiting: 2, since: '2026-12-28T10:00:00.000Z', certain: true },
    { name: 'studio', server: null, company: null, paired: false, chats: 1, waiting: 1, since: '2026-12-02T10:00:00.000Z', certain: false }] };
const refusePair = text => { throw new Error(text); };
const pairing = { pairs: {
  list: async () => clone(paired),
  async invite({ company, server: at, name }) {
    paired.pairs.push({ pair: 'p-' + (paired.pairs.length + 1), name: name || 'theirs', state: 'invited', peer: { server: at ?? paired.server, company, id: '', title: '' }, local: !at || at === paired.server, dials: false, trouble: null, code: null });
    return { pair: paired.pairs.at(-1).pair, invitation: 'hc_pair_sample-of-an-invitation-that-is-handed-to-the-other-manager', until: new Date(Date.now() + 15 * 60_000).toISOString() };
  },
  read: async () => ({ invitation: { pair: 'p-9', from: { server: 'ddba403a-1c24-4324-8303-58633f8a97f7', company: '77777777-4a46-4517-abd7-0bf4b88e3f6a', id: 'design', title: 'Design studio' }, address: 'https://design.example', until: new Date(Date.now() + 10 * 60_000).toISOString(), local: false } }),
  async accept({ name }) { paired.pairs.push({ pair: 'p-9', name: name || 'design', state: 'unconfirmed', peer: { server: 'ddba403a-1c24-4324-8303-58633f8a97f7', company: '77777777-4a46-4517-abd7-0bf4b88e3f6a', id: 'design', title: 'Design studio' }, local: false, dials: true, trouble: null, code: 'ABCD-EFGH-JKLM' }); return {}; },
  confirm: async () => refusePair('That is not the code the other company\'s manager is shown.'),
  async end(pair) { paired.pairs.splice(paired.pairs.findIndex(one => one.pair === pair), 1); return {}; },
  async drop({ name }) { const one = paired.chats.find(chat => chat.name === name); Object.assign(one, { waiting: 0, since: null }); return { dropped: 1 }; } } };
const runs = [
  { key: 'max_agents', about: 'the most agent turns run at once', kind: 'number', least: 1, most: 1000, default: '100', saved: '12', takes: 'now' },
  { key: 'paused', about: 'true starts with all agents paused until someone resumes them', kind: 'toggle', default: 'false', takes: 'restart' },
  { key: 'model', about: 'the Claude model sessions use when nothing names one', kind: 'text', takes: 'turn' },
  { key: 'codex_network', about: 'off removes network access from Codex agents', kind: 'choice', choices: ['on', 'off'], default: 'on', takes: 'turn' },
  { key: 'port', about: 'the port answered on', kind: 'number', least: 0, most: 65535, default: '4780', takes: 'restart' },
  { key: 'allowed_origins', about: 'other origins whose pages may call the API, comma-separated and exact', kind: 'text', value: 'http://127.0.0.1:8765', from: 'environment', takes: 'now' },
  { key: 'serve_home', about: 'the folder holding companies.json and the sign-in database', kind: 'text', value: 'D:\\Companies', from: 'command line', fixed: true, takes: 'restart' },
  { key: 'codex_sandbox', about: 'the sandbox Codex agents run in', kind: 'choice', choices: ['confined', 'full'], default: 'confined', fixed: true, takes: 'turn' },
].map(one => ({ saved: null, value: one.saved ?? null, default: null, from: one.saved ? 'file' : 'default', editable: !one.fixed, ...one }));
const waits = one => one.editable && one.takes === 'restart' && one.saved !== one.value;
function askSettings({ changes = {} }) {
  for (const [key, saved] of Object.entries(changes)) { const one = runs.find(one => one.key === key); Object.assign(one, { saved, from: saved === null ? 'default' : 'file', ...(one.takes === 'restart' ? {} : { value: saved }) }); }
  return { file: 'D:\\Headcount\\headcount.conf', settings: runs.map(one => ({ ...one, restart_needed: waits(one) })), restart_needed: runs.some(waits) };
}
async function askServer(path, body) {
  if (path.endsWith('/settings')) return askSettings(body);
  const stage = (doing, version) => { server.doing = doing; later(2500, () => ({ doing: null, staged: version })); };
  if (path.endsWith('/check')) { server.doing = 'Looking for a new version'; later(1200, () => ({ doing: null, checked_at: new Date().toISOString(), latest: { version: '0.2.0', newer: server.version === '0.1.0', published_at: '2026-12-20T10:00:00Z', page: 'https://github.com/' } })); }
  if (path.endsWith('/install')) stage('Fetching version 0.2.0', '0.2.0');
  if (path.endsWith('/upload')) stage('Unpacking the archive', '0.3.0');
  if (path.endsWith('/automatic')) Object.assign(server, { automatic: body.mode, restart: body.mode === 'install' && server.staged ? { version: server.staged, at_latest: new Date(Date.now() + 4 * 3_600_000).toISOString() } : null });
  if (path.endsWith('/back')) server.staged = server.previous;
  if (body?.dry_run === false && !server.staged) later(4000, () => { for (const one of runs) if (waits(one)) one.value = one.saved; return {}; });
  else if (body?.dry_run === false) {
    later(4000, () => ({ version: server.staged, previous: server.version, staged: null, restart: null, trying: true, latest: null, checked_at: new Date().toISOString() }));
    later(12_000, () => ({ trying: false }));
  }
  return path.endsWith('/restart') ? { interrupted: [1, 2, 3] } : { ...server };
}

const browsers = [
  { where: 'This browser', detail: 'Chrome on Windows', since: 'today, 09:12', last: 'now' },
  { where: 'Headcount for Windows', detail: 'the desktop app', since: '3 days ago', last: '2 h ago' },
  { where: 'Safari on iPhone', detail: 'remembered', since: '2 weeks ago', last: 'yesterday' }];
const tokens = [
  { label: 'Deploy script', scope: 'read and write', prefix: 'hc_pat_9f2c…', expires: 'in 60 days', last: '4 h ago' },
  { label: 'Dashboard', scope: 'read', prefix: 'hc_pat_41ab…', expires: 'never', last: 'yesterday' }];
const watches = [
  { what: 'T-428 Redesign the web client', kind: 'a ticket' }, { what: 'New tickets with no assignee', kind: 'Server project' }, { what: 'TurkeyMan/headcount-web', kind: 'GitHub issues' }];
const connections = [
  { label: 'Headcount (GitHub App)', kind: 'app', repositories: '4 repositories', access: 'read and write' },
  { label: 'build-bot token', kind: 'token', repositories: '1 repository', access: 'read only' }];
const checks = [{ repository: 'TurkeyMan/headcount-web', check: 'test', publisher: 'GitHub Actions' }, { repository: 'TurkeyMan/headcount', check: 'test', publisher: 'GitHub Actions' }];
const users = [
  { name: 'manu', shown: 'Manu', admin: 'administrator', state: 'active' }, { name: 'dana', shown: 'Dana', admin: '', state: 'active' }, { name: 'lee', shown: 'Lee', admin: '', state: 'disabled' }];
const grants = [{ user: 'manu', company: 'Headcount development', as: '@manu' }, { user: 'dana', company: 'Headcount development', as: '@dana' }, { user: 'manu', company: 'Field trials', as: '@manu' }];
const projects = [
  { id: 'server', name: 'Server', lead: 'riley', status: 'active', health: 'on track', now: 'Event stream replaces polling', gate: true, behind: '' },
  { id: 'web', name: 'Web client', lead: 'steve', status: 'active', health: 'on track', now: 'The new interface, on live data', gate: true, behind: '10' },
  { id: 'droid', name: 'Android', lead: '', status: 'paused', health: 'no one on it', now: '', gate: false, behind: '' }];

const roleNames = [...new Set(people.map(p => p.role))];
const roleStore = title => kept({
  title, kind: people.find(p => p.role === title)?.kind === 'human' ? 'for people' : 'for agents', reportsTo: 'Engineering Manager', manages: /manager|principal/i.test(title),
  quota: 'wait for the limit to reset', responsibilities: `What a ${title.toLowerCase()} is answerable for, in a sentence or two.`,
  prompt: `You are a ${title.toLowerCase()}.\n\nThis is the standing guidance every holder of the role is given before their first turn. It is long text, written and read as a document, so it gets the width of the page and grows with what is in it.\n\n- Search what the company knows before investigating.\n- Keep the ticket's "now" current.\n- Ask when a choice belongs to someone else.`,
  runsOn: [{ pair: `${models[0].name} on ${accounts[0].name}`, effort: 'high' }, { pair: `${models.find(m => m.maker === 'OpenAI').name} on ${accounts[2].name}`, effort: 'medium' }],
  network: true, shell: '' });
const roles = Object.fromEntries(roleNames.map(title => [slug(title), roleStore(title)]));
const personStore = p => kept({ name: p.name, role: p.role, expertise: 'web, design', persona: p.kind === 'agent' ? 'Plain-spoken. Shows the work before the conclusion.' : '', paused: p.state === 'paused', shell: '', network: '', folders: p.handle === 'steve' ? [{ path: 'D:\\work\\ui' }] : [] });
const persons = Object.fromEntries(people.map(p => [p.handle, personStore(p)]));
// Adding to the sample: what is made lasts until the page is loaded again.
const named = (made, taken) => { const id = slug(made.name ?? ''); if (!id) throw new Error('Give it a name.'); if (taken(id)) throw new Error('That name is taken.'); return id; };
const addRole = made => { const id = named(made, id => id in roles); roleNames.push(made.name); roles[id] = roleStore(made.name); roleCriteria[id] = kept({ criteria: [] }); return id; };
const addPerson = made => {
  const id = named(made, id => id in persons), p = { handle: id, name: made.name, role: made.role, kind: made.kind === 'a person' ? 'human' : 'agent', state: 'idle', reportsTo: 'morgan', unread: 0, doing: 'Just added', tickets: [], prs: [] };
  people.push(p); persons[id] = personStore(p); return id;
};
const addProject = made => {
  const id = named(made, id => id in projectPages), p = { id, name: made.name, lead: '', status: 'active', health: 'on track', now: '', gate: true, behind: '' };
  projects.push(p); projectPages[id] = kept({ ...p, criteria: [] }); projectGuidance[id] = kept({ text: '' }); return id;
};
const accountPages = Object.fromEntries(accounts.map(a => [slug(a.name), kept({ name: a.name, provider: a.maker, signIn: 'a profile folder', where: `D:\\harness-operator\\profiles\\${slug(a.name)}`, model: '', note: '', disabled: false })]));
const projectPages = Object.fromEntries(projects.map(p => [p.id, kept({ ...p, criteria: p.id === 'web' ? [{ id: 'browser-test', text: 'A browser test covers what a person can do with the change.' }] : [] })]));

const projectGuidance = Object.fromEntries(projects.map(p => [p.id, kept({ text: p.id === 'web' ? 'The client is plain modules: nothing is bundled or transpiled.' : '' })]));
// One store seen through some of its values, so the same thing is edited from two pages.
const part = (store, keys) => ({ values: () => Object.fromEntries(keys.map(key => [key, store.values()[key]])), save: values => store.save({ ...store.values(), ...values }) });
// Some roles belong to one project; the rest are the company's. What is being looked at in the stacked pages is kept here.
const projectOfRole = id => /server/.test(id) ? 'server' : /coder|designer|epic/.test(id) ? 'web' : '';
const rolesOf = project => Object.keys(roles).filter(id => projectOfRole(id) === project);
const chosen = { project: '', role: rolesOf('')[0] ?? '', criteriaOf: 'web', criteriaOfRole: Object.keys(roles)[0] };
const roleCriteria = Object.fromEntries(Object.keys(roles).map(id => [id, kept({ criteria: id === 'coder' ? [{ id: 'own-tests', text: 'The author ran the tests and says what they covered.' }] : [] })]));
const general = kept({ pausedAll: false });
const guidance = kept({ name: 'Company standards', text: 'When writing a ticket, explain the problem, constraints, and desired outcome. Leave the approach to the assignee unless choosing a particular strategy is itself part of the work.\n\nConsult the project maintainer or a human director one-on-one when an approach would affect neighboring work or raise a broader design question.' });
const review = kept({ criteria: [
  { id: 'minimal-pr', text: 'PRs must be presented with the fewest number of patches that capture the distinct movements worthy of independent review. Revisions and edits must be folded into their original patch.' },
  { id: 'clear-text', text: 'Individual patch messages should have a line stating the movement, then explain the patch in clear, terse, plain English.' }] });
const notify = kept({ desktop: true, sound: false, when: 'only what waits on me' });
const github = kept({ access: 'read and write' });
const pulls = kept({ behind: 20 });

const people$ = people.map(p => ({ value: p.handle, label: p.name }));
const dangerOf = (what, verb, about) => ({ key: slug(verb), label: verb, help: about, kind: 'action', danger: true, confirm: `${verb} ${what}?`, run: () => {} });

export const settings = [
  { id: 'browsers', scope: 'Personal', title: 'Signed-in browsers', about: 'Everywhere you are signed in. Revoking one signs it out.', sections: [{ fields: [
    { key: 'browsers', label: 'Browsers and apps', kind: 'table', columns: [['where', 'Where'], ['detail', ''], ['since', 'Signed in'], ['last', 'Last used']], rows: () => browsers,
      actions: [{ label: 'Sign out', danger: true, confirm: 'Sign this one out?', run: removeFrom(browsers) }] }] }] },
  { id: 'tokens', scope: 'Personal', title: 'Access tokens', about: 'A token lets a script act as you. It is shown once, when it is made.', sections: [{ fields: [
    { key: 'tokens', label: 'Your tokens', kind: 'table', columns: [['label', 'Name'], ['scope', 'May'], ['prefix', 'Starts'], ['expires', 'Expires'], ['last', 'Last used']], rows: () => tokens,
      actions: [{ label: 'Revoke', danger: true, confirm: 'Revoke this token? Whatever uses it stops working.', run: removeFrom(tokens) }],
      add: { label: 'New token', fields: [{ key: 'label', label: 'Name', kind: 'text' }, { key: 'scope', label: 'May', kind: 'choice', options: ['read', 'read and write'] }, { key: 'expires', label: 'Expires', kind: 'choice', options: ['in 30 days', 'in 90 days', 'never'] }],
        run: made => tokens.push({ ...made, prefix: 'hc_pat_new…', last: 'never' }) } }] }] },
  { id: 'notifications', scope: 'Personal', title: 'Notifications', about: 'What reaches you, and what you follow beyond your own work.', ...notify, sections: [
    { title: 'On this computer', fields: [
      { key: 'desktop', label: 'Desktop notifications', help: 'A notification from the system when something needs you and the app is not in front.', kind: 'toggle' },
      { key: 'when', label: 'Notify me about', help: 'Decisions and requests for help always count as waiting on you.', kind: 'choice', options: ['only what waits on me', 'what waits on me and messages', 'everything I follow'] },
      { key: 'sound', label: 'Play a sound', kind: 'toggle' }] },
    { title: 'Following', about: 'You are told about your own tickets and chats without asking. These are extra.', fields: [
      { key: 'watches', label: 'Watches', kind: 'table', columns: [['what', 'What'], ['kind', 'Kind']], rows: () => watches, actions: [{ label: 'Stop', run: removeFrom(watches) }] }] }] },

  { id: 'general', scope: 'Company', title: 'General', about: 'The company as a whole.', ...general, sections: [
    { fields: [{ key: 'name', label: 'Name', kind: 'info', value: 'Headcount development', source: 'Set when the company was registered' }] },
    { title: 'Stopping work', danger: true, fields: [
      { key: 'pausedAll', label: 'Pause every agent', help: 'Agents finish the step they are on and wait. Nothing is lost; resume when ready.', kind: 'toggle' }] }] },
  { id: 'roles', scope: 'Company', title: 'Roles', about: 'What each role is for, who it answers to and what its holders run on.',
    items: { noun: 'role', add: { label: 'New role', fields: [{ key: 'name', label: 'Title', kind: 'text' }], run: addRole }, list: () => roleNames.map(title => ({ id: slug(title), title, detail: `${people.filter(p => p.role === title).length} held` })),
      page: id => ({ title: roles[id].values().title, ...roles[id], sections: [
        { fields: [
          { key: 'title', label: 'Title', kind: 'text' },
          { key: 'kind', label: 'Is', kind: 'choice', options: ['for agents', 'for people', 'a pool of workers'] },
          { key: 'held', label: 'Held by', kind: 'table', columns: [['who', 'Who']], rows: () => people.filter(p => p.role === roles[id].values().title).map(p => ({ who: p.name })),
            add: { label: 'Add a person', fields: [{ key: 'name', label: 'Name', kind: 'text' }, { key: 'kind', label: 'Is', kind: 'choice', options: ['an agent', 'a person'] }], run: made => { addPerson({ ...made, role: roles[id].values().title }); } } },
          { key: 'reportsTo', label: 'Answers to', kind: 'choice', options: roleNames },
          { key: 'manages', label: 'May manage', help: 'Hire, assign, change roles and settle what the company decides.', kind: 'toggle' }] },
        { title: 'What it does', fields: [
          { key: 'responsibilities', label: 'Answerable for', help: 'One or two sentences. Others read this to know who to ask.', kind: 'long', max: 400 },
          { key: 'prompt', label: 'Standing guidance', help: 'Given to every holder before their first turn.', kind: 'long' }] },
        { title: 'What its holders run on', about: 'The first pair with room is used. A person\'s own choice comes before these.', fields: [
          { key: 'runsOn', label: 'Models it may use', kind: 'list', max: 50, add: 'Add a model', columns: [
            { key: 'pair', label: 'Model, and the account it runs on', options: accounts.flatMap(a => models.filter(m => m.maker === a.maker && !m.old).map(m => `${m.name} on ${a.name}`)) },
            { key: 'effort', label: 'Effort', options: efforts, width: '150px' }] },
          { key: 'quota', label: 'When its account runs out', help: 'What happens to work that is waiting.', kind: 'choice', options: ['wait for the limit to reset', 'move the session to another of these', 'start afresh on another, from a brief'] }] },
        { title: 'What its holders may reach', about: 'A change holds from their next turn on.', fields: [
          { key: 'shell', label: 'Shell access', help: 'What commands may touch on the server\'s computer.', kind: 'choice', options: [{ value: '', label: 'As the server is set: confined' }, { value: 'confined', label: 'Confined' }, { value: 'full', label: 'Full access' }] },
          { key: 'network', label: 'Internet access', kind: 'toggle' }] },
        { title: 'Removing it', danger: true, fields: [
          { key: 'clone', label: 'Make a copy', help: 'A new role with the same guidance and choices.', kind: 'action', run: () => {} },
          dangerOf('this role', 'Delete the role', 'Its holders keep their work but lose the role\'s guidance and model choices.')] }] }) } },
  // A person's own settings are opened from where the person stands in the lists, so the page is not among the others.
  { id: 'people', scope: 'Company', apart: true, title: 'People', about: 'Everyone in the company. What an agent runs on is changed from its badge.',
    items: { noun: 'person', list: () => people.map(p => ({ id: p.handle, title: p.name, detail: `${p.role} · @${p.handle}` })),
      page: id => ({ title: persons[id].values().name, ...persons[id], sections: [
        { fields: [
          { key: 'name', label: 'Name', kind: 'text' },
          { key: 'role', label: 'Role', kind: 'choice', options: roleNames },
          { key: 'expertise', label: 'Knows about', help: 'Words others can search to find who to ask.', kind: 'text' },
          { key: 'persona', label: 'Manner', help: 'How they come across. Added to their prompt.', kind: 'long', max: 2000 }] },
        ...(people.find(p => p.handle === id)?.kind === 'agent' ? [{ title: 'What it may reach', about: 'Follows its role until something else is chosen here. A change holds from its next turn on.', fields: [
          { key: 'shell', label: 'Shell access', help: 'What commands may touch on the server\'s computer.', kind: 'choice', options: [{ value: '', label: 'As its role: confined' }, { value: 'confined', label: 'Confined' }, { value: 'full', label: 'Full access' }] },
          { key: 'network', label: 'Internet access', kind: 'choice', options: [{ value: '', label: 'As its role: on' }, { value: 'on', label: 'On' }, { value: 'off', label: 'Off' }] }] },
        { title: 'Folders it may use', about: 'Beside its own folder, and those its role, project and tickets give it. It may read and change what is in them, from its next turn on.', fields: [
          { key: 'folders', label: 'Full paths', help: 'On the computer the server runs on.', kind: 'list', max: 64, add: 'Add a folder', anyOrder: true, columns: [{ key: 'path', label: 'Folder' }] }] }] : []),
        { title: 'Stopping and leaving', danger: true, fields: [
          { key: 'paused', label: 'Paused', help: 'They finish the step they are on and wait.', kind: 'toggle' },
          dangerOf('their work', 'Hand over', 'They write a brief for whoever takes over, then retire.'),
          dangerOf('this person', 'Retire', 'They stop for good. Their history stays.'),
          dangerOf('this person for good', 'Delete', 'Removes them and their records. This cannot be undone and the handle is never used again.')] }] }) } },
  { id: 'accounts', scope: 'Company', title: 'Model accounts', about: 'The sign-ins agents run on. A key or password is never typed here: an account names where the host finds it.',
    items: { noun: 'account', add: 'New account', list: () => accounts.map(a => ({ id: slug(a.name), title: a.name, detail: `${a.maker} · fullest limit ${Math.max(...a.windows.map(w => w.used))}% used` })),
      page: id => ({ title: accountPages[id].values().name, ...accountPages[id], sections: [
        { fields: [
          { key: 'name', label: 'Name', kind: 'text' },
          { key: 'provider', label: 'Maker', kind: 'choice', options: [...new Set(models.map(m => m.maker))] },
          { key: 'signIn', label: 'Signs in with', kind: 'choice', options: ['a profile folder', 'a key in an environment variable'] },
          { key: 'where', label: 'Folder or variable', help: 'The folder holding the sign-in, or the name of the variable holding the key.', kind: 'text' },
          { key: 'model', label: 'Usual model', help: 'Used when neither the person nor the role names one. Empty leaves it to the maker.', kind: 'choice', options: ['', ...models.map(m => m.name)] },
          { key: 'note', label: 'Note', kind: 'text' }] },
        { title: 'Stopping its use', danger: true, fields: [
          { key: 'disabled', label: 'Do not start new sessions on it', kind: 'toggle' },
          dangerOf('this account', 'Delete the account', 'Sessions on it stop at their next turn.')] }] }) } },
  { id: 'github', scope: 'Company', title: 'GitHub', about: 'How the company reaches its repositories.', ...github, sections: [
    { fields: [
      { key: 'connections', label: 'Connections', kind: 'table', columns: [['label', 'Name'], ['repositories', 'Reaches'], ['access', 'May']], rows: () => connections,
        actions: [{ label: 'Refresh', run: () => {} }, { label: 'Disconnect', danger: true, confirm: 'Disconnect it? Tickets waiting on its checks will wait until it is back.', run: removeFrom(connections) }],
        add: { label: 'Connect with a token', fields: [{ key: 'label', label: 'Name', kind: 'text' }, { key: 'token', label: 'Token', kind: 'secret' }], run: made => connections.push({ label: made.label, kind: 'token', repositories: 'not read yet', access: 'read only' }) } },
      { key: 'access', label: 'Agents may', help: 'With read only, agents can look but a person pushes and opens pull requests.', kind: 'choice', options: ['read only', 'read and write'] }] }] },
  { id: 'pulls', scope: 'Company', title: 'Pull requests and checks', about: 'What a pull request must pass, and when its author is reminded to rebase.', ...pulls, sections: [
    { fields: [
      { key: 'behind', label: 'Remind to rebase when behind by', help: '0 never reminds. A project can set its own.', kind: 'number', min: 0, max: 1000, unit: 'commits' },
      { key: 'checks', label: 'Checks a repository requires', kind: 'table', columns: [['repository', 'Repository'], ['check', 'Check'], ['publisher', 'Published by']], rows: () => checks, actions: [{ label: 'Remove', run: removeFrom(checks) }],
        add: { label: 'Require a check', fields: [{ key: 'repository', label: 'Repository', kind: 'text' }, { key: 'check', label: 'Check', kind: 'text' }, { key: 'publisher', label: 'Published by', kind: 'text' }], run: made => checks.push(made) } }] }] },
  { id: 'projects', scope: 'Company', title: 'Projects', about: 'What the company is building, who leads each and what each asks of a change.',
    items: { noun: 'project', add: { label: 'New project', fields: [{ key: 'name', label: 'Name', kind: 'text' }], run: addProject }, list: () => projects.map(p => ({ id: p.id, title: p.name, detail: [p.status, p.health, p.now].filter(Boolean).join(' · ') })),
      page: id => ({ title: projectPages[id].values().name, ...projectPages[id], sections: [
        { fields: [
          { key: 'name', label: 'Name', kind: 'text' },
          { key: 'lead', label: 'Led by', kind: 'choice', options: [{ value: '', label: 'No one' }, ...people$] },
          { key: 'status', label: 'Status', kind: 'choice', options: ['active', 'paused', 'finished'] },
          { key: 'health', label: 'Health', kind: 'text' },
          { key: 'now', label: 'Now', help: 'One line: where the project is at.', kind: 'text' }] },
        { title: 'Changes', fields: [
          { key: 'gate', label: 'Checks must pass before sign-off', help: 'Turning this off signs off tickets that were waiting only on their checks.', kind: 'toggle' },
          { key: 'behind', label: 'Remind to rebase when behind by', help: 'Empty uses the company\'s number.', kind: 'number', min: 0, max: 1000, unit: 'commits', source: 'The company\'s is 20' }] }] }) } },

  { id: 'guidance', scope: 'Company', title: 'Guidance', about: 'Standing text an agent is given before its first turn, in this order: the company\'s, then its project\'s, then its role\'s.', ...stack([
    { title: 'Company', about: 'Given to everyone.', page: () => ({ ...guidance, sections: [{ fields: [
      { key: 'name', label: 'Heading', help: 'What the text is called in an agent\'s prompt.', kind: 'text' },
      { key: 'text', label: 'Text', kind: 'long', max: 8000 }] }] }) },
    { title: 'Project', about: 'Then, to everyone working on one project.',
      pick: { label: 'Project', options: () => [{ value: '', label: 'Company-wide: no project' }, ...projects.map(p => ({ value: p.id, label: p.name }))], get: () => chosen.project,
        set: id => { chosen.project = id; chosen.role = rolesOf(id)[0] ?? ''; } },
      page: () => chosen.project ? { ...projectGuidance[chosen.project], sections: [{ fields: [{ key: 'text', label: 'Text', kind: 'long', max: 8000 }] }] } : null },
    { title: 'Role', about: 'Then, to every holder of one role. The same text as on the role\'s own page.',
      pick: { label: 'Role', options: () => rolesOf(chosen.project).map(id => ({ value: id, label: roles[id].values().title })), get: () => chosen.role, set: id => { chosen.role = id; } },
      page: () => chosen.role ? { ...part(roles[chosen.role], ['prompt']), sections: [{ fields: [{ key: 'prompt', label: 'Text', kind: 'long' }] }] } : null }]) },
  { id: 'review', scope: 'Company', title: 'Review criteria', about: 'What a review checks, in this order: the company\'s criteria, then the project\'s, then those of the role of whoever did the work.', ...stack([
    { title: 'Company', about: 'Checked in every review.', page: () => ({ ...review, sections: [{ fields: [
      { key: 'criteria', label: 'Criteria', kind: 'list', max: 30, add: 'Add a criterion', columns: [{ key: 'id', label: 'Short name', width: '150px' }, { key: 'text', label: 'What the reviewer checks', long: true }] }] }] }) },
    { title: 'Project', about: 'Then, in a review of one project.',
      pick: { label: 'Project', options: () => projects.map(p => ({ value: p.id, label: p.name })), get: () => chosen.criteriaOf, set: id => { chosen.criteriaOf = id; } },
      page: () => ({ ...part(projectPages[chosen.criteriaOf], ['criteria']), sections: [{ fields: [
        { key: 'criteria', label: 'Criteria', kind: 'list', max: 30, add: 'Add a criterion', columns: [{ key: 'id', label: 'Short name', width: '150px' }, { key: 'text', label: 'What the reviewer checks', long: true }] }] }] }) },
    { title: 'Role', about: 'Then, in a review of work done in one role.',
      pick: { label: 'Role', options: () => Object.keys(roles).map(id => ({ value: id, label: roles[id].values().title })), get: () => chosen.criteriaOfRole, set: id => { chosen.criteriaOfRole = id; } },
      page: () => ({ ...roleCriteria[chosen.criteriaOfRole], sections: [{ fields: [
        { key: 'criteria', label: 'Criteria', kind: 'list', max: 30, add: 'Add a criterion', columns: [{ key: 'id', label: 'Short name', width: '150px' }, { key: 'text', label: 'What the reviewer checks', long: true }] }] }] }) }]) },
  pairsPage(pairing, { ownId: 'headcount' }),
  runningPage(askServer),
  { id: 'users', scope: 'Server', title: 'Users', about: 'Who can sign in to this Serve. What they can see is set under Company access.', sections: [{ fields: [
    { key: 'users', label: 'Users', kind: 'table', columns: [['name', 'Signs in as'], ['shown', 'Name'], ['admin', ''], ['state', 'State']], rows: () => users,
      actions: [{ label: 'Disable', danger: true, confirm: 'Disable this user? They are signed out everywhere.', run: row => { row.state = 'disabled'; } }, { label: 'Revoke tokens', danger: true, confirm: 'Revoke every token of this user?', run: () => {} }],
      add: { label: 'New user', fields: [{ key: 'name', label: 'Signs in as', kind: 'text' }, { key: 'shown', label: 'Name', kind: 'text' }, { key: 'password', label: 'Password', kind: 'secret' }], run: made => users.push({ name: made.name, shown: made.shown, admin: '', state: 'active' }) } }] }] },
  { id: 'grants', scope: 'Server', title: 'Company access', about: 'Which companies a user may open, and who they are in each.', sections: [{ fields: [
    { key: 'grants', label: 'Access', kind: 'table', columns: [['user', 'User'], ['company', 'Company'], ['as', 'As']], rows: () => grants, actions: [{ label: 'Revoke', danger: true, confirm: 'Revoke this access?', run: removeFrom(grants) }],
      add: { label: 'Give access', fields: [{ key: 'user', label: 'User', kind: 'choice', options: users.map(u => u.name) }, { key: 'company', label: 'Company', kind: 'choice', options: ['Headcount development', 'Field trials'] }, { key: 'as', label: 'As', kind: 'text' }], run: made => grants.push(made) } }] }] },
  updatesPage(askServer),
];
