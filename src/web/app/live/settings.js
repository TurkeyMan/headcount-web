// The settings of a company read from Serve, described as the settings window draws them (see sample/settings.js for the
// shape). Each page reads what it shows when it is opened and saves through the same calls the rest of the app uses, so
// what Serve refuses is said by Serve. Only what a page changes is sent; what it leaves alone stays as it was.
import { stack } from '../shell/settings.js';
import { el } from '../ui/dom.js';
import { ago } from '../../core/format.js';
import { handleFromName } from '../../core/staff.js';
import { asks } from './ask.js';
import { byStrength } from './company.js';
import { keepMemories, memoryAdder, memoryRow } from '../views/memories.js';
import { showMemoryImport } from '../shell/memory-import.js';
import { keptPage } from './kept.js';
import { accessPage } from './access.js';
import { pairsPage } from './pairs.js';
import { runningPage } from './running.js';
import { updatesPage } from './updates.js';

const listOf = (given, key) => Array.isArray(given) ? given : given?.[key] ?? [];
const sameAs = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const words = text => String(text ?? '').split(',').map(one => one.trim()).filter(Boolean);
const criteriaField = (label, help) => ({ key: 'criteria', label, help, kind: 'list', max: 30, add: 'Add a criterion',
  columns: [{ key: 'id', label: 'Short name', width: '150px' }, { key: 'text', label: 'What the reviewer checks', long: true }] });
const HEALTH = [{ value: 'green', label: 'On track' }, { value: 'amber', label: 'At risk' }, { value: 'red', label: 'In trouble' }];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
/** The moments a server names in its own words, as this person's clock has them. */
const inLocalTime = text => String(text).replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z/g, at => new Date(at).toLocaleString());
const SIGN_IN = { default: 'the sign-in of the computer', config_dir: 'a profile folder', api_key_env: 'a key in an environment variable' };

/**
 * What agents may reach is set for a role, and for one agent over it. How far each kind of agent is held to it differs,
 * and is said: all of it for a role, and for an agent what counts for the kind it is.
 */
const REACH = {
  shell: { label: 'Shell access', what: 'What commands may touch on the server\'s computer.', codex: 'Confined, a Codex agent writes only in its own folders; with full access it can do all that the server\'s own account can.',
    gemini: 'A Gemini agent runs commands only where full access is chosen for it or its role.', claude: 'A Claude agent is not held back by this.' },
  network: { label: 'Internet access', what: '', codex: 'With this off, a Codex agent is cut off, but only while its shell access is confined.',
    gemini: 'A Gemini agent is not held back by this.', claude: 'With this off, a Claude agent loses its web tools, but its commands still reach the internet.' },
};
const SHELLS = [{ value: 'confined', label: 'Confined' }, { value: 'full', label: 'Full access' }], shellSays = value => value === 'full' ? 'full access' : 'confined';
const isOff = network => network === 0 || network === false;
const reachField = (key, runtime, rest) => {
  const { label, what, codex, gemini, claude } = REACH[key];
  return { key, label, help: [what, ...({ codex: [codex], gemini: [gemini], claude: [claude] }[runtime] ?? [codex, claude, gemini])].filter(Boolean).join(' '), ...rest };
};
/** A choice, or where this person may not make it what it stands at. */
const chosenBy = (may, options, value) => may ? { kind: 'choice', options } : { kind: 'info', value: options.find(one => one.value === value)?.label ?? '', source: 'Changed by a person who manages' };
const roleReach = role => ({ title: 'What its holders may reach', about: 'A change holds from their next turn on.', fields: [
  reachField('shell', null, chosenBy(role.codex_sandbox_editable, [{ value: '', label: 'As the server is set: ' + shellSays(role.codex_sandbox_default) }, ...SHELLS], role.codex_sandbox ?? '')),
  reachField('network', null, role.network_applies === false ? { kind: 'info', value: isOff(role.network) ? 'Off' : 'On', source: 'This server cannot hold agents to it' } : { kind: 'toggle' })] });
const ownNetwork = person => person.network_own == null ? '' : isOff(person.network_own) ? 'off' : 'on';
/** Where an agent's next turn gets other than what is set, why. */
const networkInstead = ({ network_own: own, network_default: ofRole, network_effective: given }) => given === undefined || isOff(given) === isOff(own ?? ofRole) ? {}
  : { source: isOff(given) ? 'Off all the same: whoever runs the server turned it off for everyone' : 'On all the same: with full shell access it cannot be held back' };
/** An agent's own, over its role's. A server that keeps them for roles alone tells nothing of them, and they are left out. */
const agentReach = person => person.kind !== 'agent' || person.codex_sandbox_editable === undefined ? [] : [{ title: 'What it may reach', about: 'Follows its role until something else is chosen here. A change holds from its next turn on.', fields: [
  reachField('shell', person.runtime?.provider, chosenBy(person.codex_sandbox_editable, [{ value: '', label: 'As its role: ' + shellSays(person.codex_sandbox_default) }, ...SHELLS], person.codex_sandbox ?? '')),
  reachField('network', person.runtime?.provider, { ...chosenBy(person.codex_sandbox_editable, [{ value: '', label: 'As its role: ' + (isOff(person.network_default) ? 'off' : 'on') }, { value: 'on', label: 'On' }, { value: 'off', label: 'Off' }], ownNetwork(person)), ...networkInstead(person) })] }];

/**
 * client: the company client from the core. company: the company as the frame draws it, for who is in it.
 * serve: { fetch, company, kept }: requests to Serve itself as the person signed in, for what belongs to them and to the server
 * and not to one company, and the id of the company that is open. kept: what the page that keeps a workspace through
 * a server's update needs besides (see kept.js), where there is a workspace to keep.
 */
export function liveSettings(client, company, serve = null) {
  const api = client.api;
  // Asks Serve itself. What it refuses is said in its own words.
  const ask = serve && asks(serve.fetch);
  // What is remembered by a person, for a role or on a project. A server that keeps some from this person tells nothing of them.
  const memories = {}, kept = keepMemories();
  const readMemories = async from => { kept.read.clear(); memories[from] = await company.memoryWork.list(from).catch(() => null); };
  let claudeRead = false;   // whether what Claude Code remembers can be brought in here
  const memoriesOf = (from, scope, help, title = null) => !memories[from] ? [] : [{ fields: [{ key: 'memories', label: 'Memories', help, kind: 'part', draw: changed => el('div', { class: 'memories' },
    memories[from].length ? memories[from].map(one => memoryRow(company, { from, scope, key: one.key, summary: one.summary }, kept, changed)) : el('p', { class: 'quiet' }, 'None.'), el('span', { class: 'act' }, memoryAdder(company, [{ from, scope }], changed),
      title && claudeRead ? el('button', { class: 'button', type: 'button', onclick: event => showMemoryImport(company, { from, title }, { from: event.currentTarget, then: changed }) }, 'Import from Claude Code…') : null)) }] }];
  const WATCH_KIND = { ticket: 'a ticket', conversation: 'a chat', kb_article: 'an article', project: 'a project', tag: 'a tag', staff: 'a person', event_type: 'a kind of event', forge_repo: 'a repository' };
  let watches = [], browsers = { sessions: [], current: null }, tokens = { tokens: [], companies: [] }, madeToken = null;
  const day = iso => iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
  const personal = !serve ? [] : [
    { id: 'browsers', scope: 'Personal', title: 'Signed-in browsers', about: 'Everywhere you are signed in. Signing one out ends it there at once.',
      async load() { browsers = await ask('/api/auth/sessions'); },
      sections: () => [{ fields: [{ key: 'browsers', label: 'Browsers and apps', kind: 'table', columns: [['where', 'Where'], ['since', 'Signed in'], ['last', 'Last used'], ['kept', '']],
        rows: () => browsers.sessions.map(one => ({ id: one.id, where: (one.device || 'A browser') + (one.id === browsers.current ? ' (this one)' : ''), since: day(one.created_at), last: ago(one.last_seen_at), kept: one.remembered ? `remembered until ${day(one.expires_at)}` : '' })),
        actions: [{ label: 'Sign out', danger: true, confirm: 'Sign this one out?', run: row => ask('/api/auth/sessions/revoke', { session_id: row.id }) }] }] }] },
    // Notices about a person's own tickets and chats come without asking. A watch adds something else to follow.
    { id: 'following', scope: 'Personal', title: 'Following', about: 'You are told about your own tickets and chats without asking. These are what you follow besides.',
      async load() { watches = await api.watches.list(); },
      sections: () => [{ fields: [{ key: 'watches', label: 'Watches', kind: 'table', columns: [['what', 'What'], ['kind', 'Kind'], ['only', 'Only']],
        rows: () => watches.map(one => ({ id: one.id, what: one.target, kind: WATCH_KIND[one.target_type] ?? one.target_type, only: [one.project, one.unassigned_only ? 'not yet assigned' : null].filter(Boolean).join(', ') })),
        actions: [{ label: 'Stop', run: row => api.watches.remove(row.id) }],
        add: { label: 'Follow something', fields: [
          { key: 'target_type', label: 'Kind', kind: 'choice', options: Object.entries(WATCH_KIND).map(([value, label]) => ({ value, label })) },
          { key: 'target', label: 'What', help: 'A ticket as T-12, a chat as C-5, an article as kb:its-name, a project as P:its-name, a person as @handle, a kind of event as ticket.created, a repository as owner/name.', kind: 'text' }],
          run: made => api.watches.add({ target_type: made.target_type || 'ticket', target: (made.target ?? '').trim() }) } }] }] },
    { id: 'tokens', scope: 'Personal', title: 'Access tokens', about: 'A token lets a script act as you. It is shown once, when it is made, and cannot be read again.',
      async load() { tokens = await ask('/api/auth/tokens'); },
      sections: () => [
        // A new token is shown until the page is left; Serve keeps only what it starts with.
        ...(madeToken ? [{ title: 'Your new token', about: 'Copy it now. It is not shown again.', fields: [
          { key: 'made', label: madeToken.label, kind: 'info', value: madeToken.token, source: 'Keep it out of anything shared' },
          { key: 'forget', label: 'I have copied it', kind: 'action', run: () => { madeToken = null; } }] }] : []),
        { fields: [{ key: 'tokens', label: 'Your tokens', kind: 'table', columns: [['label', 'Name'], ['may', 'May'], ['where', 'In'], ['prefix', 'Starts'], ['expires', 'Expires'], ['last', 'Last used']],
          rows: () => tokens.tokens.filter(one => !one.revoked_at).map(one => ({ id: one.id, label: one.label, may: one.scope === 'read' ? 'read' : 'read and write', prefix: one.prefix + '…',
            where: one.company_ids ? one.company_ids.map(id => tokens.companies.find(c => c.id === id)?.name ?? id).join(', ') : 'every company you can open',
            expires: one.expires_at ? day(one.expires_at) : 'never', last: one.last_used_at ? ago(one.last_used_at) : 'never' })),
          actions: [{ label: 'Revoke', danger: true, confirm: 'Revoke this token? Whatever uses it stops working.', run: row => ask('/api/auth/tokens/revoke', { token_id: row.id }) }],
          add: { label: 'New token', fields: [{ key: 'label', label: 'Name', kind: 'text' },
            { key: 'scope', label: 'May', kind: 'choice', options: [{ value: 'read', label: 'read' }, { value: 'read_write', label: 'read and write' }] },
            { key: 'where', label: 'In', kind: 'choice', options: [{ value: '', label: 'every company you can open' }, ...(serve.company ? [{ value: serve.company, label: 'only ' + company.company.name }] : [])] },
            { key: 'days', label: 'Expires', kind: 'choice', options: [{ value: '30', label: 'in 30 days' }, { value: '90', label: 'in 90 days' }, { value: '365', label: 'in a year' }, { value: '', label: 'never' }] }],
            async run(made) {
              const { token } = await ask('/api/auth/tokens', { label: made.label, scope: made.scope, ...(made.where ? { company_ids: [made.where] } : {}),
                ...(made.days ? { expires_at: new Date(Date.now() + Number(made.days) * 86400000).toISOString() } : {}) });
              madeToken = { label: made.label, token };
            } } }] }] },
    ...(serve.kept ? [keptPage({ client, fetch: serve.fetch, ...serve.kept })] : [])];
  const running = serve && client.watch.state().value?.server_admin !== false ? runningPage(ask) : null;
  const server = !running ? [] : [running, ...accessPages(ask, { company: serve.company, handleOf: id => company.handleOf(id), readRetired: () => company.readRetired() }), updatesPage(ask)];
  let guidance = null, review = null, roles = [], projects = [], accounts = [], policy = null, options = null, forge = { accounts: [] };
  const MAY = { read_only: 'look only', read_write: 'may push' };
  const forgeOf = id => forge.accounts.find(one => String(one.id) === id) ?? { id, state: 'gone', repositories: [] };
  const forgeName = one => one.provider === 'github_pat' ? (one.label ? one.label + ' · @' + one.github_login : '@' + one.github_login) : one.installation_id ? 'GitHub App installation ' + one.installation_id : 'Connection';
  const projectForge = {};
  /** The repositories a project can be linked to: every one a live connection reaches. */
  const reachable = slug => (projectForge[slug]?.accounts ?? []).filter(account => account.state !== 'disconnected')
    .flatMap(account => (account.repositories ?? []).map(repo => ({ value: account.id + '|' + repo.id, label: `${repo.name} · through ${forgeName(account)}`, base: repo.base ?? '' })));
  // Linking a repository to a project, asked from either of the two.
  const linkFields = [{ key: 'base', label: 'Base branch', help: 'Empty uses the repository\'s own.', kind: 'text' },
    { key: 'access', label: 'Agents may', kind: 'choice', options: [{ value: 'read_write', label: 'Push branches and change pull requests' }, { value: 'read_only', label: 'Look only' }] }];
  const linkTo = (slug, offered, { which, base, access }) => {
    const [account, repo] = which.split('|');
    return api.forge.setProjectRepository({ project: slug, account_id: Number(account), repository_id: repo, base: (base ?? '').trim() || offered.find(one => one.value === which).base, access });
  };
  const reachedBy = one => (one.repositories ?? []).map(repo => ({ value: one.id + '|' + repo.id, label: repo.name, base: repo.base ?? '' }));
  /** The projects a repository is linked to, in words. Those whose links could not be read are named as such. */
  const linkedTo = (one, repo) => {
    const named = projects.filter(project => projectForge[project.slug]?.repositories.some(link => link.account_id === one.id && link.repo_id === repo.id)).map(project => project.name);
    const unread = projects.filter(project => !projectForge[project.slug]).map(project => project.name);
    return [named.join(', '), unread.length ? 'could not read ' + unread.join(', ') : null].filter(Boolean).join(' · ') || 'none yet';
  };
  const reaches = one => { const n = one.repositories?.length ?? 0; return n ? `${n} ${n === 1 ? 'repository' : 'repositories'}` : 'no repositories'; };
  const person = {}, folders = {}, projectPolicy = {};
  const missing = ({ configured, available }) => { const gone = configured.filter(path => !available.includes(path)); return gone.length ? 'Not found now, and so not given: ' + gone.join(', ') : null; };
  // The short name a new thing is known by is made from what it is called.
  const idFrom = (text, what) => { const id = handleFromName(text ?? ''); if (!id) throw new Error(`Give it a ${what} with a letter or a digit in it.`); return id; };
  // Every model of every account in use, the strongest first, and any the role already names that is no longer offered.
  const pairChoices = role => {
    const offered = accounts.filter(account => !account.disabled).flatMap(account => (account.usage?.models ?? []).filter(model => !model.alias_of).map(model => ({ id: model.id, value: account.id + '|' + model.id, label: `${model.name || model.id} on ${account.name}` })))
      .sort((a, b) => byStrength(a, b));
    const named = (role.worker_model_pairs ?? []).map(pair => ({ value: pair.account_id + '|' + pair.model, label: `${pair.model} on ${pair.account} (not offered now)` })).filter(one => !offered.some(other => other.value === one.value));
    return [...offered, ...named];
  };
  // Who holds a role changes where they stand in the team, so that is read again.
  const seat = async change => { await change(); await client.watch.state().refresh?.(); };
  const UNTIL = { key: 'until', label: 'Until, if not for good', kind: 'date' };
  const lasting = day => day ? { until: new Date(day + 'T23:59:59').toISOString() } : {};
  /** What keeps a role from being deleted, or null. */
  const held = role => {
    const under = roles.filter(one => one.reports_to === role.slug).map(one => one.title);
    return role.occupants.length ? `First take it from everyone who holds it: ${role.occupants.join(', ')}.` : under.length ? `First let ${under.join(', ')} answer to another role.` : null;
  };
  // What is being looked at in the stacked pages. A role belongs to a project or to the company as a whole.
  const chosen = { project: '', role: '', criteriaOf: '', criteriaOfRole: '' };
  const rolesIn = project => roles.filter(role => (role.project?.slug ?? '') === project);
  const roleOf = slug => roles.find(one => one.slug === slug), projectOf = slug => projects.find(one => one.slug === slug), accountOf = name => accounts.find(one => one.name === name);
  const fullest = account => { const used = (account.usage?.windows ?? []).map(w => w.used_pct).filter(n => n != null); return used.length ? `fullest limit ${Math.round(Math.max(...used))}% used` : null; };
  // A check of an account's limits that failed after one that succeeded leaves the figures as they were. It is told beside them, with its own time.
  const failedSince = account => { const usage = account?.usage, failed = usage?.ok ? usage.failed_probe ?? account.failed_probe : null; return failed && !(Date.parse(failed.at) < Date.parse(usage.checked_at)) ? failed : null; };
  /** When an account was last asked for its limits, whatever came of it. */
  const lastAsked = account => Math.max(0, ...[account?.usage?.checked_at, failedSince(account)?.at].map(at => Date.parse(at) || 0));

  return [...personal,
    { id: 'general', scope: 'Company', title: 'General', about: 'The company as a whole.',
      async load() { await client.watch.state().refresh?.(); },
      sections() {
        const state = client.watch.state().value ?? {}, paused = Boolean(state.host_paused);
        return [
          { fields: [{ key: 'name', label: 'Name', kind: 'info', value: company.company.name, source: 'Set when the company was registered' }] },
          { title: 'Stopping work', danger: true, fields: [state.can_pause
            ? { key: 'pausedAll', label: paused ? 'Resume every agent' : 'Pause every agent', help: paused ? 'Every agent is paused. Resuming lets them carry on from where they stopped.' : 'Agents finish the step they are on and wait. Nothing is lost; resume when ready.',
              kind: 'action', danger: !paused, confirm: paused ? null : 'Pause every agent of the company?', run: async () => { await api.host.pause(!paused); await client.watch.state().refresh?.(); } }
            : { key: 'pausedAll', label: 'Pause every agent', kind: 'info', value: paused ? 'Paused' : 'Running', source: 'Changed by an administrator of the server' }] }];
      } },
    { id: 'roles', scope: 'Company', title: 'Roles', about: 'What each role is for, who it answers to and what its holders are told.',
      async load() { roles = listOf(await api.roles.list(), 'positions'); },
      items: { noun: 'role', add: { label: 'New role', fields: () => [{ key: 'name', label: 'Title', kind: 'text' },
          { key: 'kind', label: 'Is', kind: 'choice', options: [{ value: 'standing', label: 'held by named people' }, { value: 'worker', label: 'a pool agents are added to' }] },
          { key: 'reports_to', label: 'Answers to', kind: 'choice', options: [{ value: '', label: 'No one' }, ...roles.map(one => ({ value: one.slug, label: one.title }))] }],
          async run(made) {
            const slug = idFrom(made.name, 'title'), taken = () => new Error('There is a role called that already.');
            if (roleOf(slug)) throw taken();
            try { await api.roles.define({ slug, title: made.name.trim(), kind: made.kind, ...(made.reports_to ? { reports_to: made.reports_to } : {}), expected_model_choices_version: '' }); }
            catch (error) { throw error.code === 'VERSION_CHANGED' ? taken() : error; }
            return slug;
          } },
        list: () => roles.map(role => ({ id: role.slug, title: role.title, detail: [role.kind === 'worker' ? 'a pool of workers' : null, role.occupants.length ? role.occupants.join(', ') : 'vacant'].filter(Boolean).join(' · ') })),
        page: slug => { let newer = false; return { get title() { return roleOf(slug)?.title ?? slug; },
          // What a holder may run on is a choice of one model on one account, so the two are chosen together.
          async load() { [roles, accounts] = await Promise.all([api.roles.list().then(given => listOf(given, 'positions')), api.accounts.list().then(given => listOf(given, 'accounts'), () => accounts), readMemories(slug)]); },
          values: () => { const role = roleOf(slug); return { title: role.title, reports_to: role.reports_to ?? '', can_manage: Boolean(role.can_manage), cross_company_send: Boolean(role.cross_company_send), description: role.description ?? '', role_prompt: role.role_prompt ?? '',
            shell: role.codex_sandbox ?? '', network: !isOff(role.network),
            runs_on: (role.worker_model_pairs ?? []).map(pair => ({ pair: pair.account_id + '|' + pair.model, effort: pair.effort ?? '' })), exhaustion_migration: role.exhaustion_migration ?? 'off',
            // Which choices the reader has seen, so that a newer one is not undone unseen. A server that does not look gives none.
            ...(role.model_choices_version === undefined ? {} : { seen: role.model_choices_version }) }; },
          async save(values, before) {
            const { runs_on, shell, network, ...rest } = Object.fromEntries(Object.entries(values).filter(([key, value]) => !sameAs(value, before[key])));
            const saving = api.roles.define({ slug, ...rest, ...(shell === undefined ? {} : { codex_sandbox: shell || null }), ...(network === undefined ? {} : { network: network ? null : false }), ...(runs_on ? { worker_model_pairs: runs_on.map(one => ({ account_id: Number(one.pair.split('|')[0]), model: one.pair.slice(one.pair.indexOf('|') + 1), effort: one.effort || null })), ...(values.seen === undefined ? {} : { expected_model_choices_version: values.seen }) } : {}) });
            try { await saving; }
            catch (error) {
              if (error.code !== 'VERSION_CHANGED') throw error;
              const read = listOf(await api.roles.list(), 'positions');
              if (!read.some(one => one.slug === slug)) throw new Error('this role is no longer there.');
              roles = read; newer = true;
              throw Object.assign(new Error('somebody changed what this role runs on meanwhile. Saving again puts yours in its place.'), { newer: 'runs_on' });
            }
          },
          sections: () => { const role = roleOf(slug); return [
            { fields: [
              { key: 'title', label: 'Title', kind: 'text' },
              { key: 'reports_to', label: 'Answers to', kind: 'choice', options: [{ value: '', label: 'No one' }, ...roles.filter(one => one.slug !== slug).map(one => ({ value: one.slug, label: one.title }))] },
              { key: 'can_manage', label: 'May manage', help: 'Hire, assign, change roles and settle what the company decides.', kind: 'toggle' },
              { key: 'cross_company_send', label: 'May write to other companies', help: 'Its agents may open a chat with one person of another company on this Serve, and reply in it. Reading what arrives needs no leave.', kind: 'toggle' },
              { key: 'held', label: 'Held by', kind: 'table', columns: [['who', 'Who']], rows: () => role.occupants.map(who => ({ who })),
                actions: [{ label: 'Take away', danger: true, confirm: 'Take this role from them?', run: row => seat(() => api.staff.removeSeat(row.who.replace(/^@/, ''), slug)) }],
                add: [{ label: 'Give it to someone', none: 'Everyone has this role.', fields: () => [{ key: 'handle', label: 'Who', kind: 'choice', options: company.people.filter(one => !role.occupants.some(who => who.replace(/^@/, '') === one.handle)).map(one => ({ value: one.handle, label: `${one.name} (@${one.handle})` })) }, UNTIL],
                  run: made => seat(() => api.staff.assignSeat({ handle: made.handle, position: slug, ...lasting(made.until) })) },
                { label: 'Add a person', fields: [{ key: 'name', label: 'Name', kind: 'text' }, { key: 'kind', label: 'Is', kind: 'choice', options: [{ value: 'agent', label: 'an agent' }, { value: 'human', label: 'a person' }] }],
                  async run(made) { await api.staff.hire({ handle: idFrom(made.name, 'name'), name: made.name.trim(), kind: made.kind, position: slug }); await client.watch.state().refresh?.(); } }] }] },
            { title: 'What it does', fields: [
              { key: 'description', label: 'Answerable for', help: 'One or two sentences. Others read this to know who to ask.', kind: 'long' },
              { key: 'role_prompt', label: 'Standing guidance', help: 'Given to every holder before their first turn.', kind: 'long' }] },
            { title: 'What its holders run on', about: 'A new session of this role starts on one of these that has room. With none listed, each account offers its usual model. A person\'s own choice, made from their badge, comes first.', fields: [
              { key: 'runs_on', label: 'Models it may use', kind: 'list', max: 50, add: 'Add a model', none: 'No account has told its models yet. They are read under Model accounts.', source: newer ? `Set meanwhile: ${(role.worker_model_pairs ?? []).map(pair => `${pair.model} on ${pair.account}${pair.effort ? `, ${pair.effort}` : ''}`).join('; ') || 'none'}` : null, columns: [
                { key: 'pair', label: 'Model, and the account it runs on', options: pairChoices(role) },
                { key: 'effort', label: 'Effort', width: '150px', options: [{ value: '', label: 'The model\'s default' }, ...EFFORTS.map(level => ({ value: level, label: level }))] }] },
              { key: 'exhaustion_migration', label: 'When its account runs out', help: 'What happens to work that is waiting.', kind: 'choice', options: [
                { value: 'off', label: 'Wait for the account' }, { value: 'swap', label: 'Move the session to another of these' }, { value: 'handover', label: 'Start afresh on another, from a brief' }] }] },
            roleReach(role),
            ...memoriesOf(slug, 'Role: ' + role.title, 'Its holders see the line of each, and open those they need.'),
            { title: 'Copying and deleting', danger: true, fields: [
              { key: 'copy', label: 'Copy this role', help: 'The copy has the same settings, and neither its holders nor its memories. Folders are copied only by a person, and shell access only by one who may give it.', kind: 'adder',
                add: { label: 'Copy', fields: [{ key: 'name', label: 'Title', kind: 'text', value: role.title + ' (copy)' }], async run(made) { const id = idFrom(made.name, 'title'); await api.roles.clone(slug, id, made.name.trim()); return id; } } },
              { key: 'delete', label: 'Delete this role', help: held(role) ?? 'Those who held it, their sessions and tickets stay on record.', kind: 'action', danger: true, disabled: held(role) ? '' : null, confirm: `Delete ${role.title} for good?`, leaves: true,
                run: () => seat(() => api.roles.delete(slug, role.id)) }] }]; } }; } } },
    // A person's own settings are opened from where the person stands in the lists, so the page is not among the others.
    { id: 'people', scope: 'Company', apart: true, title: 'People', about: 'Everyone in the company. What an agent runs on is changed from its badge.',
      items: { noun: 'person', list: () => company.people.map(p => ({ id: p.handle, title: p.name, detail: `${p.role} · @${p.handle}` })),
        page: handle => ({ get title() { return person[handle]?.name ?? handle; },
          // The folders are Serve's to show: it keeps them from anyone but a person who manages, and only an agent has any.
          async load() { [person[handle], roles, folders[handle]] = await Promise.all([api.staff.get(handle), api.roles.list().then(given => listOf(given, 'positions')), company.people.find(one => one.handle === handle)?.kind === 'agent' ? api.folders.get('staff', handle).catch(() => null) : null, readMemories('@' + handle)]); },
          values: () => ({ name: person[handle].name ?? '', expertise: (person[handle].expertise ?? []).join(', '), persona: person[handle].persona ?? '', shell: person[handle].codex_sandbox ?? '', network: ownNetwork(person[handle]),
            ...(folders[handle] ? { folders: folders[handle].configured.map(path => ({ path })) } : {}) }),
          async save(values) {
            const before = this.values(), { expertise, folders: chosen, shell, network, ...rest } = Object.fromEntries(Object.entries(values).filter(([key, value]) => !sameAs(value, before[key])));
            // These are saved apart, so each can be refused alone: what was saved is known from then on, and only the rest is left to save.
            const parts = [
              expertise === undefined && !Object.keys(rest).length ? null : { about: 'What is said of them', keys: ['name', 'persona', 'expertise'], async save() {
                const change = { ...rest, ...(expertise !== undefined ? { expertise: words(expertise) } : {}) };
                await api.staff.update({ handle, ...change });
                person[handle] = { ...person[handle], ...change };
              } },
              shell === undefined && network === undefined ? null : { about: 'What it may reach', keys: ['shell', 'network'], async save() {
                const change = { ...(shell === undefined ? {} : { codex_sandbox: shell || null }), ...(network === undefined ? {} : { network: network === '' ? null : network === 'on' }) };
                await api.staff.update({ handle, ...change });
                // What applies now is the server's to say.
                person[handle] = await api.staff.get(handle).catch(() => ({ ...person[handle], codex_sandbox: (shell ?? person[handle].codex_sandbox) || null, network_own: 'network' in change ? change.network : person[handle].network_own, network_effective: undefined }));
              } },
              !chosen ? null : { about: 'The list of folders', keys: ['folders'], async save() {
                folders[handle] = await api.folders.set('staff', handle, chosen.map(one => one.path.trim()).filter(Boolean), folders[handle].version);
              } }].filter(Boolean), refused = [];
            for (const part of parts) try { await part.save(); } catch (error) { refused.push({ ...part, error }); }
            if (refused.length === 0) return;
            if (refused.length === parts.length) throw new Error(refused.map(one => one.error.message).join(' '));
            throw Object.assign(new Error(refused.map(one => `${one.about} was not saved: ${one.error.message}`).join(' ') + ' The rest was saved.'), { unsaved: refused.flatMap(one => one.keys) });
          },
          sections: () => [{ fields: [
            { key: 'name', label: 'Name', kind: 'text' },
            { key: 'roles', label: 'Roles', kind: 'table', columns: [['title', 'Role']], rows: () => person[handle].positions,
              actions: [{ label: 'Take away', danger: true, confirm: 'Take this role from them?', run: row => seat(() => api.staff.removeSeat(handle, row.slug)) }],
              add: { label: 'Give a role', none: `${person[handle].name} has every role.`, fields: () => [{ key: 'position', label: 'Role', kind: 'choice', options: roles.filter(one => !person[handle].positions.some(own => own.slug === one.slug)).map(one => ({ value: one.slug, label: one.title })) }, UNTIL],
                run: made => seat(() => api.staff.assignSeat({ handle, position: made.position, ...lasting(made.until) })) } },
            { key: 'expertise', label: 'Knows about', help: 'Words others can search to find who to ask, with commas between.', kind: 'text' },
            { key: 'persona', label: 'Manner', help: 'How they come across. Added to their prompt.', kind: 'long' }] },
            ...agentReach(person[handle]),
            ...(folders[handle] ? [{ title: 'Folders it may use', about: 'Beside its own folder, and those its role, project and tickets give it. It may read and change what is in them, from its next turn on.', fields: [
              { key: 'folders', label: 'Full paths', help: 'On the computer the server runs on.', kind: 'list', max: 64, add: 'Add a folder', anyOrder: true, columns: [{ key: 'path', label: 'Folder' }],
                source: missing(folders[handle]) }] }] : []),
            ...memoriesOf('@' + handle, 'Personal', 'What they keep for their own later sessions.')] }) } },
    { id: 'accounts', scope: 'Company', title: 'Model accounts', about: 'The sign-ins agents run on. A key or password is never typed here: an account names where the host finds it.',
      async load() { accounts = listOf(await api.accounts.list(), 'accounts'); },
      items: { noun: 'account', add: { label: 'Add an account', fields: [{ key: 'name', label: 'Name', kind: 'text' },
          { key: 'provider', label: 'Maker', kind: 'choice', options: [{ value: 'claude', label: 'Claude' }, { value: 'codex', label: 'Codex' }, { value: 'gemini', label: 'Gemini' }] },
          { key: 'kind', label: 'Signs in with', kind: 'choice', options: [{ value: 'default', label: 'the computer\'s own' }, { value: 'config_dir', label: 'a profile folder' }, { value: 'api_key_env', label: 'a key in a variable' }] },
          { key: 'value', label: 'Its folder, or the variable\'s name', kind: 'text' }],
          async run(made) {
            const { name } = await api.accounts.define({ name: idFrom(made.name, 'name'), provider: made.provider, kind: made.kind, ...(made.kind !== 'default' && made.value.trim() ? { value: made.value.trim() } : {}) });
            await api.accounts.refresh(name).catch(() => {});   // why it could not be read is shown on its page
            return name;
          } },
        list: () => accounts.map(account => ({ id: account.name, title: account.name, detail: [account.provider, account.disabled ? 'not in use' : null, account.usage?.error ?? fullest(account), failedSince(account) ? 'last check failed' : null].filter(Boolean).join(' · ') })),
        // `known`: the accounts as read to learn how a check went. The page shows that reading, and asks no second time.
        page: (name, known = null) => ({ title: name,
          async load() { accounts = known ?? listOf(await api.accounts.list(), 'accounts'); known = null; },
          values: () => { const account = accountOf(name); return { note: account.note ?? '', default_model: account.default_model ?? '', disabled: Boolean(account.disabled) }; },
          save(values) { const before = this.values(); return api.accounts.define({ name, ...Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== before[key])) }); },
          sections: () => { const account = accountOf(name), read = account.usage?.checked_at ?? account.checked_at, failed = failedSince(account); return [
            { fields: [
              { key: 'provider', label: 'Maker', kind: 'info', value: account.provider },
              { key: 'signIn', label: 'Signs in with', kind: 'info', value: SIGN_IN[account.kind] ?? account.kind, source: account.value || null },
              { key: 'checked', label: 'Limits', kind: 'info', value: account.usage?.error ?? fullest(account) ?? 'Not known', source: read ? 'Checked ' + new Date(read).toLocaleString() : 'Never checked' },
              ...(failed ? [{ key: 'failed', label: 'Last check failed', kind: 'info', value: failed.error, source: `Tried ${new Date(failed.at).toLocaleString()}. The limits above are older.` }] : []),
              { key: 'check', label: 'Check now', help: 'Asks the maker again for this account\'s limits and models.', kind: 'action',
                async run() {
                  const before = lastAsked(accountOf(name));
                  try { await api.accounts.refresh(name); } catch (refusal) {
                    // A check that failed is told above with its time, once the server has kept it. Where it keeps none, or cannot be asked, its refusal is all there is to show.
                    const now = await api.accounts.list().then(told => listOf(told, 'accounts'), () => null), kept = now?.find(one => one.name === name);
                    if (!(lastAsked(kept) > before) || (kept.usage?.ok && !failedSince(kept))) throw new Error(inLocalTime(refusal.message), { cause: refusal });
                    known = now;
                  }
                } },
              { key: 'default_model', label: 'Usual model', help: 'Used when neither the person nor the role names one.', kind: 'choice', options: [{ value: '', label: 'Left to the maker' }, ...(account.usage?.models ?? []).filter(model => !model.alias_of).map(model => ({ value: model.id, label: model.name || model.id }))] },
              { key: 'note', label: 'Note', kind: 'text' }] },
            { title: 'Stopping its use', danger: true, fields: [{ key: 'disabled', label: 'Do not start new sessions on it', kind: 'toggle', source: account.disabled_reason || null },
              { key: 'delete', label: 'Delete this account', help: 'Its folder and its sign-in stay on the computer. Roles that name it keep doing so until they are changed.', kind: 'action', danger: true, confirm: `Delete ${name}?`, leaves: true, run: () => api.accounts.delete(name) }] }]; } }) } },
    // A connection to GitHub is a token a person pasted, or an installation of the company's GitHub App. The App is
    // installed from the page Serve itself serves, as GitHub sends the person back to that address.
    { id: 'github', scope: 'Company', title: 'GitHub', about: 'How the company reaches its repositories. Agents push branches and change pull requests only through a connection that allows it.',
      async load() { forge = await api.forge.accounts(); },
      items: { noun: 'connection',
        list: () => forge.accounts.map(one => ({ id: String(one.id), title: forgeName(one), detail: [one.state, one.provider === 'github_pat' ? reaches(one) : null, MAY[one.access]].filter(Boolean).join(' · ') })),
        get add() { return !forge.can_use_token ? null : { label: 'Connect with a token',
          fields: [{ key: 'token', label: 'Token', help: 'A fine-grained token from GitHub, for the repositories to link. It needs to read Contents, Pull requests, Checks and Metadata; to let agents push, Contents and Pull requests need read and write.', kind: 'secret' },
            { key: 'label', label: 'Called', kind: 'text' }],
          async run(made) { const { connection } = await api.forge.connectToken({ token: (made.token ?? '').trim(), label: (made.label ?? '').trim() }); return String(connection.id); } }; },
        page: id => ({ get title() { return forgeName(forgeOf(id)); },
          async load() {
            [forge, projects] = await Promise.all([api.forge.accounts(), api.projects.list().then(given => listOf(given, 'projects'))]);
            await Promise.all(projects.map(async ({ slug }) => { projectForge[slug] = await api.forge.project(slug).catch(() => null); }));
          },
          values: () => ({ access: forgeOf(id).access ?? 'read_only' }),
          save: values => api.forge.setTokenAccess(forgeOf(id).id, forgeOf(id).generation, values.access),
          sections: () => { const one = forgeOf(id), token = one.provider === 'github_pat', live = one.state !== 'disconnected', at = [one.id, one.generation]; return [
            { fields: [
              { key: 'state', label: 'State', kind: 'info', value: one.state, source: one.detail || null },
              ...(token && live ? [{ key: 'reaches', label: 'Reaches', kind: 'info', value: reaches(one) },
                { key: 'refresh', label: 'Read the repositories again', help: 'After the token was given more or fewer repositories on GitHub.', kind: 'action', run: () => api.forge.refreshToken(...at) },
                { key: 'access', label: 'Agents may', help: 'With look only, a person pushes and opens pull requests. Pushes never reach the base branch.', kind: 'choice',
                  options: [{ value: 'read_only', label: 'Look only' }, { value: 'read_write', label: 'Push branches and change pull requests' }] }] : [])] },
            ...(live && one.repositories?.length ? [{ title: 'Repositories', fields: [
              { key: 'repositories', label: 'For which project', help: 'A ticket\'s agents work on the repositories of its project.', kind: 'table', columns: [['name', 'Repository'], ['project', 'Project']],
                rows: () => one.repositories.map(repo => ({ name: repo.name, project: linkedTo(one, repo) })),
                add: { label: 'Link to a project', none: 'To link one, make a project first, under Projects.', fields: () => [
                  { key: 'which', label: 'Repository', kind: 'choice', options: reachedBy(one) },
                  { key: 'project', label: 'Project', kind: 'choice', options: projects.map(project => ({ value: project.slug, label: project.name })) },
                  ...linkFields], run: made => linkTo(made.project, reachedBy(one), made) } }] }] : []),
            ...(live ? [{ title: 'Disconnecting', danger: true, fields: [{ key: 'disconnect', label: 'Disconnect', help: 'Tickets waiting on its checks wait until it is back.', kind: 'action', danger: true,
              confirm: 'Disconnect this connection to GitHub?', run: () => token ? api.forge.disconnectToken(...at) : api.forge.clearConnection(...at) }] }] : [])]; } }) } },
    { id: 'pulls', scope: 'Company', title: 'Pull requests', about: 'When the author of a pull request is reminded to rebase.',
      async load() { policy = await api.forge.prPolicy(); },
      values: () => ({ behind: policy.company }),
      save: values => api.forge.setPrPolicy({ behind_limit: values.behind === '' ? null : values.behind }),
      sections: [{ fields: [{ key: 'behind', label: 'Remind to rebase when behind by', help: '0 never reminds. Empty goes back to the usual 5. A project can set its own, under Projects.', kind: 'number', min: 0, max: 1000, unit: 'commits' }] }] },
    { id: 'projects', scope: 'Company', title: 'Projects', about: 'What the company is building and who leads each.',
      async load() { projects = listOf(await api.projects.list(), 'projects'); },
      items: { noun: 'project', add: { label: 'New project', fields: [{ key: 'name', label: 'Name', kind: 'text' }],
          async run(made) { const slug = idFrom(made.name, 'name'); await api.projects.define({ slug, name: made.name.trim() }); return slug; } },
        list: () => projects.map(project => ({ id: project.slug, title: project.name, detail: [project.status, project.now].filter(Boolean).join(' · ') })),
        page: slug => ({ get title() { return projectOf(slug)?.name ?? slug; },
          // The reminder and the repositories are a manager's to read; without them the page still shows the project.
          async load() {
            [projects, projectPolicy[slug], projectForge[slug]] = await Promise.all([api.projects.list().then(given => listOf(given, 'projects')),
              api.forge.prPolicy(slug).catch(() => null), api.forge.project(slug).catch(() => null), readMemories('P:' + slug)]);
            const { claude } = company.memoryWork;
            claudeRead = claude.offered && (await claude.accounts().catch(() => [])).length > 0;
          },
          values: () => { const project = projectOf(slug); return { name: project.name, lead: project.lead ?? '', status: project.status, health: project.health, now: project.now ?? '',
            ...(projectPolicy[slug] ? { behind: projectPolicy[slug].override ?? '' } : {}), ...(projectForge[slug] ? { gate: projectForge[slug].ci_gate.enabled } : {}) }; },
          async save(values) {
            const before = this.values(), changed = key => !sameAs(values[key], before[key]), fields = ['name', 'lead', 'status', 'health', 'now'].filter(changed);
            if (fields.length) await api.projects.define({ slug, ...Object.fromEntries(fields.map(key => [key, values[key]])) });
            if ('behind' in values && changed('behind')) await api.forge.setPrPolicy({ project: slug, behind_limit: values.behind === '' ? null : values.behind });
            if ('gate' in values && changed('gate')) await api.forge.setCiPolicy({ project: 'P:' + slug, gate: values.gate });
          },
          sections: () => [
            { fields: [
              { key: 'name', label: 'Name', kind: 'text' },
              { key: 'lead', label: 'Led by', kind: 'choice', options: [...(projectOf(slug).lead ? [] : [{ value: '', label: 'No one' }]), ...company.people.map(p => ({ value: p.handle, label: p.name }))] },
              { key: 'status', label: 'Status', kind: 'choice', options: [{ value: 'active', label: 'Active' }, { value: 'paused', label: 'Paused' }, { value: 'complete', label: 'Complete' }] },
              { key: 'health', label: 'Health', kind: 'choice', options: HEALTH },
              { key: 'now', label: 'Now', help: 'One line: where the project is at.', kind: 'text' }] },
            ...(projectPolicy[slug] ? [{ title: 'Changes', fields: [
              { key: 'behind', label: 'Remind to rebase when behind by', help: 'Empty uses the company\'s number.', kind: 'number', min: 0, max: 1000, unit: 'commits', source: `The company's is ${projectPolicy[slug].company}` }] }] : []),
            // The repositories the project's work lives in, each reached through a connection to GitHub.
            ...(projectForge[slug] ? [{ title: 'Repositories', fields: [
              { key: 'repositories', label: 'Linked', kind: 'table', columns: [['name', 'Repository'], ['base', 'Base branch'], ['through', 'Through'], ['may', 'Agents may']],
                rows: () => projectForge[slug].repositories.map(one => ({ id: one.account_id + '|' + one.repo_id, name: one.name, base: one.base,
                  through: forgeName(projectForge[slug].accounts.find(account => account.id === one.account_id) ?? {}), may: one.access === 'read_only' ? 'look only' : 'push' })),
                actions: [{ label: 'Unlink', danger: true, confirm: 'Unlink this repository from the project?',
                  run: row => { const [account, repo] = row.id.split('|'); return api.forge.setProjectRepository({ project: slug, account_id: Number(account), repository_id: repo, base: null }); } }],
                add: !reachable(slug).length ? null : { label: 'Link a repository', fields: () => [
                  { key: 'which', label: 'Repository', kind: 'choice', options: reachable(slug) },
                  ...linkFields], run: made => linkTo(slug, reachable(slug), made) } },
              { key: 'gate', label: 'A change waits for its checks', help: 'A ticket of this project is not signed off until the checks GitHub runs on its pull request have passed.', kind: 'toggle',
                source: projectForge[slug].ci_gate.active ? null : 'Checks are not being read at the moment' }] }] : []),
            ...memoriesOf('P:' + slug, 'Project: ' + projectOf(slug).name, 'Those who work on it see the line of each, and open those they need.', projectOf(slug).name)] }) } },
    { id: 'guidance', scope: 'Company', title: 'Guidance', about: 'Standing text an agent is given before its first turn, in this order: the company\'s, then its project\'s, then its role\'s.', ...stack([
      { title: 'Company', about: 'Given to everyone.',
        async load() { [guidance, roles, projects] = await Promise.all([api.guidance.company(), api.roles.list().then(given => listOf(given, 'positions')), api.projects.list().then(given => listOf(given, 'projects'))]);
          if (!rolesIn(chosen.project).some(role => role.slug === chosen.role)) chosen.role = rolesIn(chosen.project)[0]?.slug ?? ''; },
        page: () => ({
          values: () => ({ name: guidance.company?.name ?? '', text: guidance.company?.text ?? '' }),
          save: values => api.guidance.setCompany(values.name, values.text),
          sections: [{ about: guidance.exists ? 'Given to everyone.' : 'Nothing is saved yet. Saving it for the first time also turns on the startup templates kept in the company\'s repositories.', fields: [
            { key: 'name', label: 'Heading', help: 'What the text is called in an agent\'s prompt.', kind: 'text' },
            { key: 'text', label: 'Text', kind: 'long', max: 8000 }] }] }) },
      { title: 'Project', about: 'Then, to everyone working on one project.',
        pick: { label: 'Project', options: () => [{ value: '', label: 'Company-wide: no project' }, ...projects.map(project => ({ value: project.slug, label: project.name }))], get: () => chosen.project,
          set: slug => { chosen.project = slug; chosen.role = rolesIn(slug)[0]?.slug ?? ''; } },
        // An older Serve keeps a project's guidance but does not give it to be read; then it is not offered to be written over unseen.
        page: () => !chosen.project ? null : !guidance.projects
          ? { sections: [{ fields: [{ key: 'text', label: 'Text', kind: 'info', value: 'Not shown', source: 'This Serve does not give a project\'s guidance to be read' }] }] }
          : { values: () => ({ text: guidance.projects.find(one => one.slug === chosen.project)?.text ?? '' }),
            save: values => api.guidance.setProject(chosen.project, values.text),
            sections: [{ fields: [{ key: 'text', label: 'Text', kind: 'long', max: 8000 }] }] } },
      { title: 'Role', about: 'Then, to every holder of one role. The same text as on the role\'s own page.',
        pick: { label: 'Role', options: () => rolesIn(chosen.project).map(role => ({ value: role.slug, label: role.title })), get: () => chosen.role, set: slug => { chosen.role = slug; } },
        page: () => roleOf(chosen.role) ? {
          values: () => ({ role_prompt: roleOf(chosen.role).role_prompt ?? '' }),
          save: values => api.roles.define({ slug: chosen.role, role_prompt: values.role_prompt }),
          sections: [{ fields: [{ key: 'role_prompt', label: 'Text', kind: 'long' }] }] } : null }]) },
    { id: 'review', scope: 'Company', title: 'Review criteria', about: 'What a review checks, in this order: the company\'s criteria, then the project\'s, then those of the role of whoever did the work.', ...stack([
      { title: 'Company', about: 'Checked in every review.',
        async load() {
          review = await api.guidance.reviewCriteria();
          if (!review.projects.some(project => project.slug === chosen.criteriaOf)) chosen.criteriaOf = review.projects[0]?.slug ?? '';
          if (!review.roles?.some(role => role.slug === chosen.criteriaOfRole)) chosen.criteriaOfRole = review.roles?.[0]?.slug ?? '';
        },
        page: () => ({ values: () => ({ criteria: review.company }), save: values => api.guidance.setCompanyReviewCriteria(values.criteria),
          sections: [{ fields: [criteriaField('Criteria', 'A short name is lower-case letters, digits and hyphens.')] }] }) },
      { title: 'Project', about: 'Then, in a review of one project.',
        pick: { label: 'Project', options: () => review.projects.map(project => ({ value: project.slug, label: project.name })), get: () => chosen.criteriaOf, set: slug => { chosen.criteriaOf = slug; } },
        page: () => chosen.criteriaOf ? { values: () => ({ criteria: review.projects.find(one => one.slug === chosen.criteriaOf)?.criteria ?? [] }),
          save: values => api.guidance.setProjectReviewCriteria(chosen.criteriaOf, values.criteria),
          sections: [{ fields: [criteriaField('Criteria', 'A short name is lower-case letters, digits and hyphens.')] }] } : null },
      // An older Serve has no criteria for a role; then the level says so.
      { title: 'Role', about: 'Then, in a review of work done in one role.',
        pick: { label: 'Role', options: () => (review.roles ?? []).map(role => ({ value: role.slug, label: role.title })), get: () => chosen.criteriaOfRole, set: slug => { chosen.criteriaOfRole = slug; } },
        page: () => !review.roles ? { sections: [{ fields: [{ key: 'criteria', label: 'Criteria', kind: 'info', value: 'Not offered', source: 'This Serve has no review criteria for a role' }] }] }
          : chosen.criteriaOfRole ? { values: () => ({ criteria: review.roles.find(one => one.slug === chosen.criteriaOfRole)?.criteria ?? [] }),
            save: values => api.guidance.setRoleReviewCriteria(chosen.criteriaOfRole, values.criteria),
            sections: [{ fields: [criteriaField('Criteria', 'A short name is lower-case letters, digits and hyphens.')] }] } : null }]) },
    // A server has one of these two: it keeps access between companies, or from before that, pairs of them.
    accessPage(api, { ownId: serve?.company ?? null, ...serve?.between }),
    pairsPage(api, { ownId: serve?.company ?? null }),
    ...server,
    { id: 'host', scope: 'Server', title: 'How it was started', about: 'The options the host and the server run with. They are set where those are started, not here.',
      // The page of the settings says it all, and a server without either does not know the question.
      offered: async () => !await running?.offered() && api.settings().then(() => true, error => error.status !== 404),
      async load() { options = await api.settings(); },
      sections: () => [...new Set(options.rows.map(row => row.group))].map(group => ({ title: group, fields: options.rows.filter(row => row.group === group).map(row => (
        { key: row.key, label: row.key, help: row.description, kind: 'info', value: String(row.observed ?? row.default ?? ''), source: [row.source, row.applies].filter(Boolean).join(' · ') })) })) },
  ];
}

/**
 * Who may sign in to the server and what they may open: two pages for an administrator of it, which Serve checks on every
 * request. `ask` asks Serve itself. They need no company: where the reader is in one, `company` is its id, handleOf(id)
 * names a person of it and readRetired() reads those who have left it, so that its people are shown by their handles.
 */
export function accessPages(ask, { company = null, handleOf = () => null, readRetired = async () => {} } = {}) {
  let admin = { users: [], grants: [], companies: [] };
  const userName = id => admin.users.find(user => user.id === id)?.username ?? 'user ' + id, companyName = id => admin.companies.find(one => one.id === id)?.name ?? id;
  // Asked with a POST, as a browser says only then which page asks, and Serve wants to know for all that is the server's own.
  const readAdmin = async () => { admin = await ask('/api/serve/admin', {}); };
  return [
    { id: 'users', scope: 'Server', title: 'Users', about: 'Who can sign in to this Serve. What they can open is set under Company access.',
      load: readAdmin,
      sections: () => [{ fields: [{ key: 'users', label: 'Users', kind: 'table', columns: [['name', 'Signs in as'], ['shown', 'Name'], ['email', 'Email'], ['admin', ''], ['state', '']],
        rows: () => admin.users.map(user => ({ id: user.id, name: user.username, shown: user.display_name, email: user.email ?? '', admin: user.is_server_admin ? 'administrator' : '', state: user.disabled_at ? 'disabled' : 'active', off: Boolean(user.disabled_at) })),
        actions: [
          { label: 'Disable or enable', confirm: 'Change whether this user can sign in? Disabling signs them out everywhere.', run: row => ask('/api/serve/admin/users/disabled', { user_id: row.id, disabled: !row.off }) },
          { label: 'Revoke tokens', danger: true, confirm: 'Revoke every access token of this user?', run: row => ask('/api/serve/admin/tokens/revoke', { user_id: row.id }) }],
        add: { label: 'New user', fields: [{ key: 'username', label: 'Signs in as', kind: 'text' }, { key: 'display_name', label: 'Name', kind: 'text' }, { key: 'email', label: 'Email (optional)', kind: 'text' },
          { key: 'password', label: 'Password, 12 or more', kind: 'secret' }],
          run: made => ask('/api/serve/admin/users', { username: made.username, display_name: made.display_name, password: made.password, ...(made.email ? { email: made.email } : {}) }) } }] }] },
    { id: 'grants', scope: 'Server', title: 'Company access', about: 'Which companies a user may open, and which person of the company they are in it.',
      load: () => Promise.all([readAdmin(), readRetired()]),   // one who has retired can still have access
      sections: () => [{ fields: [{ key: 'grants', label: 'Access', kind: 'table', columns: [['user', 'User'], ['company', 'Company'], ['as', 'As']],
        rows: () => admin.grants.map(grant => ({ user_id: grant.user_id, company_id: grant.company_id, user: userName(grant.user_id), company: companyName(grant.company_id),
          as: company !== null && grant.company_id === company ? '@' + (handleOf(grant.staff_id) ?? 'person ' + grant.staff_id) : 'person ' + grant.staff_id })),
        actions: [{ label: 'Remove', danger: true, confirm: 'Remove this access? The user can no longer open the company.', run: row => ask('/api/serve/admin/grants/revoke', { user_id: row.user_id, company_id: row.company_id }) }],
        add: { label: 'Give access', fields: [
          { key: 'user', label: 'User', kind: 'choice', options: admin.users.filter(user => !user.disabled_at).map(user => ({ value: String(user.id), label: user.username })) },
          { key: 'company', label: 'Company', kind: 'choice', options: admin.companies.map(one => ({ value: one.id, label: one.name })) },
          { key: 'handle', label: 'As which person of it (their handle)', kind: 'text' }],
          run: made => ask('/api/serve/admin/grants', { user_id: Number(made.user), company_id: made.company, staff_handle: made.handle.replace(/^@/, '') }) } }] }] }];
}
