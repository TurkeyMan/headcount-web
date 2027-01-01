// A made-up company for the scaffold. Nothing here comes from a server and nothing is saved.
// Addresses name things the workspace can open: chat/@handle, chat/C-n, ticket/T-n, pr/n, kb/slug, decision/D-n.

import { resetsAt } from '../../core/format.js';
import { pullShape } from '../live/pull.js';
import { still } from '../ui/follow.js';
import { createStore } from '../ui/store.js';
import { ticketDetail } from './ticket-detail.js';

export const company = { name: 'Northwind Robotics', me: { handle: 'manu', name: 'Manu' } };

/** The efforts an agent can be given, least first. */
export const efforts = ['low', 'medium', 'high', 'max'];

/**
 * People, in reporting order. state: working, needs_input, stopped, sleeping, failed, flagged, paused, human.
 * An agent also says which model it runs on, what it is doing or why it is not, and the tickets and pull requests it has in hand.
 */
export const people = [
  { handle: 'manu', name: 'Manu', role: 'Director', kind: 'human', state: 'human', reportsTo: null },
  { handle: 'morgan', name: 'Morgan', role: 'Engineering manager', kind: 'agent', state: 'working', reportsTo: 'manu', unread: 0,
    account: 'Claude Max · work', model: 'Opus 5.5', effort: 'high', doing: 'Running the merge train', tickets: ['T-412'], prs: ['186', '7'] },
  { handle: 'riley', name: 'Riley', role: 'Server maintainer', kind: 'agent', state: 'needs_input', reportsTo: 'morgan', unread: 2,
    account: 'Claude Max · work', model: 'Fable 5.2', effort: 'max', doing: 'Needs a decision: replay depth', tickets: ['T-425'], prs: [] },
  { handle: 'steve', name: 'Steve', role: 'Epic lead', kind: 'agent', state: 'working', reportsTo: 'morgan', unread: 0,
    account: 'Claude Max · spare', model: 'Fable 5.2', effort: 'high', doing: 'Building the workspace frame', tickets: ['T-428', 'T-437'], prs: ['9'] },
  { handle: 'ada', name: 'Ada', role: 'Coder', pool: 'coder', kind: 'agent', state: 'needs_input', reportsTo: 'steve', unread: 1,
    account: 'Claude Max · work', model: 'Sonnet 5.5', effort: 'medium', doing: 'Asked for help: a staging test account', tickets: ['T-431'], prs: ['186'],
    moved: { from: 'Opus 5.5', to: 'Sonnet 5.5', by: 'claude', reason: 'safeguards', lasts: 'session' } },
  { handle: 'quinn', name: 'Quinn', role: 'Reviewer', kind: 'agent', state: 'paused', reportsTo: 'morgan', unread: 0,
    account: 'Claude Max · work', model: 'Opus 5.5', effort: 'high', doing: 'Paused: weekly limit reached, resumes in 3 h', tickets: [], prs: [], warmth: 'cold',
    // A change of model waits for its next turn: what it will wake on is what is shown, and `until` is what it has till then.
    until: { model: 'Sol', effort: 'high', account: 'ChatGPT Pro' } },
  { handle: 'jules', name: 'Jules', role: 'Coder', pool: 'coder', kind: 'agent', state: 'failed', reportsTo: 'steve', unread: 0,
    account: 'Claude Max · spare', model: 'Haiku 4.5', effort: 'low', doing: 'Could not start: no account available', tickets: ['T-433'], prs: [] },
  { handle: 'pax', name: 'Pax', role: 'Coder', pool: 'coder', kind: 'agent', state: 'flagged', reportsTo: 'steve', unread: 0,
    account: 'ChatGPT Pro', model: 'Astra', effort: 'high', doing: 'Stopped by OpenAI', tickets: ['T-433'], prs: [],
    stop: { provider: 'OpenAI', says: 'Stopped by OpenAI', kind: 'cyber', message: 'This content was flagged for possible cybersecurity risk. If this seems wrong, try rephrasing your request.',
      link: 'https://example.com/why-flagged', at: 'sample', since: '12 min ago', doing: 'T-433 Narrow layout for phones', session: 'S-7' } },
  { handle: 'sasha', name: 'Sasha', role: 'Designer', kind: 'human', state: 'human', reportsTo: 'manu' },
  ...crowd(),
];

/** More agents, so the team is as full as a busy company's. Each is made the same way from its place in the list. */
function crowd() {
  const names = ['Nora', 'Felix', 'Iris', 'Otto', 'Lena', 'Hugo', 'Mira', 'Theo', 'Zoe', 'Ravi', 'Elsa', 'Jonas', 'Kira', 'Milo', 'Tess', 'Abel', 'Vera', 'Luca'];
  const leads = ['ada', 'steve', 'riley', 'morgan', 'quinn'];
  const runs = [['Claude Max · work', 'Sonnet 5.5'], ['Claude Max · spare', 'Haiku 5.5'], ['ChatGPT Pro', 'Terra'], ['Gemini Ultra', 'Hydrogen'], ['Claude Max · work', 'Opus 5.5'], ['Gemini Ultra', 'Carbon'], ['ChatGPT Pro', 'Luna']];
  const states = [['working', 'Writing the change'], ['working', 'Running the tests'], ['stopped', 'Stopped: nothing assigned'], ['working', 'Reading the review'],
    ['needs_input', 'Asked for help: access to the repository'], ['sleeping', 'Asleep until its review returns'], ['paused', 'Paused by its manager']];
  return names.map((name, i) => {
    const [account, model] = runs[i % runs.length], [state, doing] = states[i % states.length], working = state === 'working' || state === 'needs_input';
    return { handle: name.toLowerCase(), name, role: i % 3 ? 'Coder' : 'Reviewer', kind: 'agent', state, reportsTo: leads[i % leads.length], unread: i % 6 === 4 ? 1 : 0,
      account, model, effort: efforts[i % efforts.length], doing, warmth: i === 9 ? 'none' : undefined, tickets: working ? ['T-' + (441 + i)] : [], prs: i % 4 === 1 ? [String(190 + i)] : [] };
  });
}

export const pulls = [
  ...Array.from({ length: 18 }, (unused, i) => ({ id: String(190 + i), title: 'Sample change ' + (i + 1), ticket: 'T-' + (441 + i), state: 'open' })).filter((unused, i) => i % 4 === 1),
  { id: '186', title: 'Sign in from a separately hosted client', ticket: 'T-431', state: 'open' },
  { id: '7', title: 'Complete the client core', ticket: 'T-428', state: 'merged' },
  { id: '9', title: 'Frame of the new interface', ticket: 'T-428', state: 'draft' },
].map(pull => ({ ...pull, label: '#' + pull.id, repo: 'example/client', number: pull.id, url: 'https://github.com/example/client/pull/' + pull.id, read: null }));

/**
 * The models there are, by maker. key names the model's sign; its colour is its maker's. old marks one no longer current.
 * An account offers the models of its maker.
 */
export const models = [
  { name: 'Fable 5.2', key: 'fable', maker: 'Anthropic', note: 'Most capable' },
  { name: 'Opus 5.5', key: 'opus', maker: 'Anthropic', note: 'Deep work' },
  { name: 'Sonnet 5.5', key: 'sonnet', maker: 'Anthropic', note: 'Everyday' },
  { name: 'Haiku 5.5', key: 'haiku', maker: 'Anthropic', note: 'Fast and light' },
  { name: 'Opus 4.8', key: 'opus', maker: 'Anthropic', note: 'Last year', old: true },
  { name: 'Sonnet 4.6', key: 'sonnet', maker: 'Anthropic', note: 'Last year', old: true },
  { name: 'Haiku 4.5', key: 'haiku', maker: 'Anthropic', note: 'Older', old: true },
  { name: 'Astra', key: 'astra', maker: 'OpenAI', note: 'Most capable' },
  { name: 'Sol', key: 'sol', maker: 'OpenAI', note: 'Deep work' },
  { name: 'Terra', key: 'terra', maker: 'OpenAI', note: 'Everyday' },
  { name: 'Luna', key: 'luna', maker: 'OpenAI', note: 'Fast and light' },
  { name: 'GPT-5 Codex', key: 'terra', maker: 'OpenAI', note: 'Last year', old: true },
  { name: 'Carbon', key: 'carbon', maker: 'Google', note: 'Most capable' },
  { name: 'Neon', key: 'neon', maker: 'Google', note: 'Everyday' },
  { name: 'Hydrogen', key: 'hydrogen', maker: 'Google', note: 'Fast and light' },
  { name: 'Carbon Orchestrator', key: 'carbon', maker: 'Google', note: 'Runs sub-agents' },
  { name: 'Neon Orchestrator', key: 'neon', maker: 'Google', note: 'Runs sub-agents' },
];

/**
 * How warm an agent's cache is, which is what its next turn will cost:
 *   'warm'     held, the next turn is cheap      'cold'     gone, the next turn pays in full
 *   'unsure'   may have run out                  'unknown'  nothing says either way
 *   'none'     what it runs on keeps no cache
 * An agent in the middle of a turn is warm. Where the sample does not say, it follows from the state.
 */
export const warmthOf = person => person.kind !== 'agent' ? null
  : person.warmth ?? { working: 'warm', needs_input: 'unsure', paused: 'unsure', stopped: 'cold', sleeping: 'cold' }[person.state] ?? 'unknown';

/** What waits on the reader from one person. */
export const waitingFrom = handle => attention.filter(item => item.who === handle);

/** The effort a model runs at when none is chosen. It differs by maker, so the same effort can be a step up for one and a step down for another. */
export const defaultEffort = modelName => ({ Google: 'high' })[models.find(one => one.name === modelName)?.maker] ?? 'medium';

/**
 * What there is to know about what a person runs on: { name, key, maker, old, effort (1 to 4), effortName, account, used },
 * where used is the fullest limit of the account, as a percentage. Null for someone who runs on nothing.
 */
export function modelOf(person) {
  const model = models.find(one => one.name === person.model), account = accounts.find(one => one.name === person.account);
  if (!model || !account) return null;
  return { name: model.name, key: model.key, maker: model.maker.toLowerCase(), old: Boolean(model.old), effort: efforts.indexOf(person.effort) + 1, effortName: person.effort,
    account: account.name, used: Math.max(...account.windows.map(w => w.used)), moved: person.moved ?? null, until: person.until ?? null };
}

/** Counts the changes made to the sample company, so what shows it can draw again. */
export const revision = createStore(0);
/**
 * How a change of what a person runs on would be carried out:
 *   'none'    nothing changes
 *   'kept'    it applies on the next turn in the same session, with nothing lost: a change of effort alone, or a change of
 *             model within one Google sign-in, where the model is a setting of the session
 *   'choose'  the person chooses between a direct swap, which carries the history into the new model, and a handover,
 *             where the agent writes a brief and a fresh session starts from it
 */
export function changePath(person, { account, model, effort }) {
  if (account === person.account && model === person.model) return effort === person.effort ? 'none' : 'kept';
  const maker = name => accounts.find(one => one.name === name)?.maker;
  return account === person.account && maker(account) === 'Google' ? 'kept' : 'choose';
}

/** What can be chosen for a person to run on, as the model picker draws it (see shell/model-picker.js). */
export function modelChoices(person) {
  return {
    current: { account: person.account, model: person.model, effort: person.effort }, restLabel: 'Older models', queued: null,
    accounts: accounts.map(account => ({ name: account.name, fullest: Math.max(...account.windows.map(w => w.used)),
      models: models.filter(one => one.maker === account.maker).map(one => ({ name: one.name, note: one.note, rest: Boolean(one.old), efforts, usual: defaultEffort(one.name) })) })),
    path(chosen) { const kind = changePath(person, chosen); return { kind, says: 'Applies on the next turn in this session. Nothing is lost.' }; },
    badge: (account, model, effort) => modelOf({ account, model, effort }),
    apply(chosen) { setModel(person.handle, chosen); },
  };
}

/** Puts a person on another account, model and effort. */
export function setModel(handle, { account, model, effort }) {
  Object.assign(people.find(p => p.handle === handle), { account, model, effort });
  revision.set(n => n + 1);
}

/** What an agent is given before its first turn, in the order it reads it: [part, where it comes from]. */
const promptParts = [['Organisation', 'the same for everyone'], ['Role guidance', 'from its position'], ['Company standards', 'set by the company'],
  ['Startup guidance', 'set by its manager'], ['Ticket brief', 'the work in hand'], ['Notices', 'what arrived while it worked']];

/**
 * What a view follows to stay current. Each gives a value in the shape of a live one (see ui/follow.js); here they never change.
 *   ticket(id)        { ticket, detail }; see ticket-detail.js for the detail
 *   chat(id)          { messages: [{ from, when, text }] }; id is a chat's id or "@handle"; text may name references
 *   activity(handle)  what an agent has just done, newest first: [{ at, text }]
 *   session(handle)   the agent's current or last session: { id, status, turns, cost, ticket, total, entries }, entries being
 *                     [{ n, kind: 'text'|'call'|'result', role, name, text }] oldest first; null where it has never run
 *   article(slug)     { title, tags, updated, by, body }; the body is plain written text with headings and lists
 *   context(handle)   (its memories are [{ scope, key, summary }]; `memory(one)` reads the whole of one)
 *   context(handle)   what shapes an agent: { prompt: [{ title, note, text? }], memories: [{ scope, key, summary }] or null }
 */
export const watch = {
  failure: handle => still('No account available'),
  turn: handle => ({ get value() { return people.find(p => p.handle === handle).state === 'working' ? { key: handle, of: handle } : null; }, subscribe: () => () => {} }),
  ticket: id => still({ ticket: ticketOf(id), detail: ticketDetail(ticketOf(id)) }),
  chat(id) {
    const speakers = id.startsWith('@') ? [id.slice(1), company.me.handle] : chats.find(one => one.id === id).members;
    return still({ messages: [
      { id: 410, from: speakers[0], when: '10:02', text: 'I have the first pass ready. The open question is on T-425.' },
      { id: 411, from: speakers[1], when: '10:05', text: 'Good. Does it follow kb:deploy-process?' },
      { id: 412, from: speakers[0], when: '10:09', text: 'It does. @quinn is reviewing T-431 in the meantime.' }] });
  },
  activity: handle => still([
    { at: '10:14', text: person(handle).doing ?? 'Idle' }, { at: '10:13', text: 'Ran the tests: 102 passed' }, { at: '10:11', text: 'Edited 3 files' },
    { at: '10:09', text: 'Posted in a chat' }, { at: '10:06', text: 'Read the ticket and two articles' }, { at: '10:02', text: 'Started a turn' },
    ...Array.from({ length: 40 }, (_, index) => ({ at: '09:' + String(59 - index).padStart(2, '0'), text: 'Ran a command' }))]),
  // The agent's current session, and one before it that was brought in from another program; choose(id) reads the other.
  session(handle) {
    const who = person(handle), now = 'S-' + (400 + people.indexOf(who)), before = 'S-' + (300 + people.indexOf(who)), heard = new Set();
    const others = [{ id: now, says: now + ' · ' + (who.state === 'working' ? 'working' : 'idle') }, { id: before, says: before + ' · ended · imported' }];
    const earlier = { id: before, model: 'GPT-5.1', began: 'yesterday', status: 'ended', turns: 6, cost: '$0.40', ticket: null, total: 9, others, entries: [
      { n: 1, kind: 'text', role: 'user', text: 'Pick up where the terminal session left off.' },
      { n: 2, kind: 'text', role: 'assistant', text: 'Carried over from the earlier session: the upload test is flaky because of a shared port.' },
      { n: 2.1, kind: 'call', name: 'exec', text: 'const out = await tools.exec_command({ cmd: "npm test" });\nawait tools.harness.conv_post({ conversation: "C-91", message: "The port clash is fixed." });' },
      { n: 2.2, kind: 'call', name: 'exec_command', text: JSON.stringify({ cmd: 'npm test', workdir: '/work/ui' }) }, { n: 2.3, kind: 'result', name: 'exec_command', text: 'Process exited with code 0\nOutput:\nall passed' },
      { n: 2.4, kind: 'call', name: 'harness.conv_post', text: JSON.stringify({ conversation: 'C-91', message: 'The port clash is fixed.' }) }, { n: 2.5, kind: 'result', name: 'harness.conv_post', text: 'Posted' },
      { n: 2.6, kind: 'result', name: 'exec', text: 'undefined' },
      { n: 3, kind: 'text', role: 'user', text: '[Handover requested by @manu] Hand your work over to a fresh session of yourself on Opus 5.5 on Claude Max · work. Note: The context is nearly full.\nWrite a brief for your successor and give it with handover_give, then stop. Your successor is you, starting fresh.' }] };
    const current = ({ id: now, model: who.model ?? null, began: '2 hours ago', others, folders: ['/work/headcount-web'], status: who.state === 'working' ? 'working' : 'idle', turns: 41, cost: '$3.20', ticket: who.ticket ?? null, total: 212,
      arriving: [{ id: 1, typed: false, from: null, text: '@ada in C-88:413 "Sign-in flow": Taken the button; the errors are yours.', waiting: false },
        { id: 2, typed: false, from: null, text: 'T-431 "Sign-in form" — @morgan: review requested', waiting: true },
        { id: 3, typed: false, from: null, text: '@morgan in C-88:414 "Sign-in flow": Can it land today?', waiting: true }], entries: [
      { n: 201, kind: 'text', role: 'user', text: 'T-431 is yours. Read it, then say what you will do first.' },
      { n: 202, kind: 'call', name: 'ticket_get', text: '{ "ticket": "T-431" }' }, { n: 203, kind: 'result', name: 'ticket_get', text: 'T-431 [task] Remember the workspace layout…' },
      { n: 204, kind: 'call', name: 'Read', text: 'src/web/core/workspace-layout.js' }, { n: 205, kind: 'result', name: 'Read', text: '// The layout of the workspace…' },
      { n: 206, kind: 'text', role: 'assistant', text: 'The layout is already a plain value, so remembering it is a matter of saving it when it changes and checking it when it is read back.\n\n- save on every change, per company\n- reject a saved layout that names the same place twice\n\nStarting with the check, since T-431 asks for it first.' },
      ...(who.moved ? [{ n: 206.5, kind: 'text', role: 'host', text: '', moved: who.moved }] : []),
      { n: 207, kind: 'call', name: 'Edit', text: '/work/headcount-web/src/web/core/workspace-layout.js' }, { n: 208, kind: 'result', name: 'Edit', text: 'Edited.' },
      { n: 208.5, kind: 'call', name: 'mcp__harness__status_update', text: JSON.stringify({ text: 'Running the layout tests', ticket: 'T-431' }) }, { n: 208.6, kind: 'result', name: 'mcp__harness__status_update', text: 'Recorded' },
      { n: 209, kind: 'call', name: 'Bash', text: JSON.stringify({ command: 'cd ui && npm test -- test/core/workspace-layout.mjs 2>&1 | tail -40   # the layout only', description: 'Run the layout tests' }) },
      { n: 210, kind: 'result', name: 'Bash', text: Array.from({ length: 60 }, (_, index) => 'PASS case ' + (index + 1)).join('\n') + '\n60 passed' },
      { n: 211, kind: 'call', name: 'mcp__harness__ticket_update', text: JSON.stringify({ ticket: 'T-431', now: 'The check is in and tested; saving on change is next.' }) }, { n: 212, kind: 'result', name: 'mcp__harness__ticket_update', text: 'now: The check is in and tested; saving on change is next.' },
      { n: 213, kind: 'call', name: 'mcp__harness__conv_post', text: JSON.stringify({ conversation: 'C-88', message: 'The layout check is in. **Saving on change** is next; see T-431.' }) }, { n: 214, kind: 'result', name: 'mcp__harness__conv_post', text: 'Posted' },
      { n: 215, kind: 'call', name: 'mcp__harness__worktree_push', text: JSON.stringify({ name: 'ui' }) }, { n: 216, kind: 'result', name: 'mcp__harness__worktree_push', text: '{ "operation": 12, "status": "pending" }' },
      { n: 216.5, kind: 'text', role: 'user', text: '[Harness notices: 3 new]\n1. @morgan in C-88:413 "Planning": Good. Does saving cost anything on a big layout?\n2. T-437 "Cost view by project" has had no ticket activity for 24 hours.\nCheck with its assignee and record the next step.\n3. @riley in C-90:77 "@riley ↔ @ada": Unrelated: can you look at kb:deploy-process later?\n\nThese are automated notices from the harness, not a person speaking in this session.\n\n[Unread in group chats, not addressed to you: C-91 "Standup" (4), C-92 "Release [draft]" (1). Read them only if they bear on your work: conv_read with a limit of the unread count.]' },
      { n: 216.7, kind: 'call', name: 'mcp__harness__conv_post', text: JSON.stringify({ conversation: 'C-88', message: 'No: it is one small value per company.' }) }, { n: 216.8, kind: 'result', name: 'mcp__harness__conv_post', text: 'Posted' },
      { n: 216.9, kind: 'text', role: 'user', text: '[@riley, typing in this session]\nGood. **Push it** when the tests pass.' },
      { n: 217, kind: 'text', role: 'assistant', text: 'The check is in and tested. Next: saving on change.' },
      { n: 218, kind: 'call', name: 'mcp__harness__rest_note', text: JSON.stringify({ category: 'waiting', on: '@morgan', reason: 'Pushed the layout check; waiting on the review.' }) }, { n: 219, kind: 'result', name: 'mcp__harness__rest_note', text: 'Rest note recorded.' }] });
    let shown = current;
    return { get value() { return shown; }, loaded: true, error: null, subscribe(hear) { heard.add(hear); return () => heard.delete(hear); },
      choose(id) { shown = id === before ? earlier : current; for (const hear of heard) hear(); },
      reveal: async () => false,   // there are no such files
      // An earlier session, to be put above the one read.
      read: id => Promise.resolve(id === before ? earlier : current) };
  },
  article(slug) {
    const article = articles.find(one => one.slug === slug);
    return still({ ...article, by: 'riley', body: `This is where the article reads as a page: a comfortable measure, plain headings, and references such as T-428 or kb:review-criteria that open like anything else.

## A section

Written text keeps its shape:

- a list reads as a list
- a reference such as @riley or C-88 is a link, and so is one post of a chat, C-88:412, or an old one, C-88:207
- code stays as it was typed

\`\`\`
npm test -- test/browser/workspace-scaffold.ts
\`\`\`

## Another section

Sample text. On a company read from Serve this is the article itself.` });
  },
  context: () => still({ prompt: promptParts.map(([title, note]) => ({ title, note })), memories: [
    { scope: 'Personal', key: 'layout-remembered', summary: 'Where the saved-layout work stands and which test to rerun' },
    { scope: 'Personal', key: 'manu-prefers-terse', summary: 'Manu wants the conclusion first and no ceremony' },
    { scope: 'Server maintainer', key: 'migrations', summary: 'The extra checks a migration needs before review' },
    { scope: 'Web client', key: 'no-build-step', summary: 'The client is plain modules: nothing is bundled or transpiled' }] }),
};
/** The whole of one memory from an agent's context: { text, updated, by }. */
export const memory = one => ({ text: `${one.summary}.\n\nThis is where the memory reads in full: what was learned, **why** it matters and when to apply it.\n\n- written by the agent or its manager\n- read on demand, so only its one line costs anything until then`, updated: '2 days ago', by: 'riley' });
/** Agents that have finished and left the team, the latest first. */
export const retired = [
  { handle: 'olaf', name: 'Olaf', role: 'Coder', kind: 'agent', state: 'retired', reportsTo: null, unread: 0, model: 'Sonnet 5.5', account: 'Claude Max · work', doing: 'Finished 2 h ago', tickets: [], prs: [] },
  { handle: 'pia', name: 'Pia', role: 'Tester', kind: 'agent', state: 'retired', reportsTo: null, unread: 0, model: 'Sonnet 5.5', account: 'Claude Max · spare', doing: 'Retired by a person 3 d ago', tickets: [], prs: [] },
];
/** The roles agents are added to as they are needed: [{ id, title, under }], under being who its agents report to. */
export const pools = [{ id: 'coder', title: 'Coder', under: 'steve' }, { id: 'tester', title: 'Tester', under: 'morgan' }];
/** Adds a named agent to a pool. */
export function join(pool, name) {
  const handle = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  if (people.some(p => p.handle === handle)) throw new Error(`@${handle} is already taken. Choose a different name.`);
  const into = pools.find(one => one.id === pool);
  people.push({ handle, name, role: into.title, pool, kind: 'agent', state: 'idle', reportsTo: into.under, unread: 0, doing: 'Just added', tickets: [], prs: [] });
}
/** Pauses an agent, or lets it carry on. One at work shows as pausing until it is stopped, as nothing here ends its turn. */
export function pause(handle, paused, { now = false } = {}) {
  const who = people.find(p => p.handle === handle);
  who.state = !paused ? 'idle' : who.state === 'working' && !now ? 'pausing' : 'paused';
  revision.set(n => n + 1);
}
/** Stops the turn an agent is in. */
export function stop(turn) { people.find(p => p.handle === turn.of).state = 'idle'; revision.set(n => n + 1); }
export const isStopping = () => false;
/** Lets one its provider stopped go on from where it was. */
export async function goOn(person) {
  Object.assign(people.find(p => p.handle === person.handle), { state: 'working', doing: 'Carrying on from where it was stopped', stop: null });
  attention.splice(attention.findIndex(item => item.kind === 'stop' && item.who === person.handle), 1);
  revision.set(n => n + 1);
  return 'Going on from where it was stopped.';
}
/** Retires an agent: they leave the team for the list of those who have retired. One with a ticket in hand is refused. */
export function retire(handle) {
  const at = people.findIndex(p => p.handle === handle), who = people[at];
  if (who.tickets.length) throw new Error(`@${handle} still holds ${who.tickets.join(', ')}. Reassign or finish those first.`);
  people.splice(at, 1);
  retired.unshift({ ...who, state: 'retired', reportsTo: null, tickets: [], prs: [], doing: 'Retired by a person just now' });
  revision.set(n => n + 1);
}
/** Brings back one who has retired, to the team, idle. */
export function restore(handle) {
  const at = retired.findIndex(p => p.handle === handle), who = retired[at];
  retired.splice(at, 1);
  people.push({ ...who, state: 'idle', reportsTo: pools.find(one => one.id === who.pool)?.under ?? company.me.handle, doing: 'Restored just now', unread: 0 });
  revision.set(n => n + 1);
}
/** Deletes an agent and their records, retiring them first. */
export function remove(handle) {
  if (people.some(p => p.handle === handle)) retire(handle);
  retired.splice(retired.findIndex(p => p.handle === handle), 1);
  revision.set(n => n + 1);
  return { left: [] };
}
/** Adding an agent with a job of its own (see shell/hire.js). One of the sample's sign-ins is signed out until it is checked again. */
let signedOut = true;
export const hiring = {
  offered: true,
  jobs: () => [...new Set(people.filter(p => p.kind === 'agent').map(p => p.role))],
  joins: job => hiring.jobs().filter(title => title.toLowerCase() === job.toLowerCase()).map(title => ({ id: title, title }))[0] ?? null,
  accounts: () => ({ makers: [], accounts: [{ name: 'Claude Max · work', maker: 'claude', title: 'Claude Max · work', ready: true, says: 'Opus 5.5 · 71% used' },
    { name: 'codex', maker: 'codex', title: 'Codex', ready: !signedOut, says: signedOut ? 'Not signed in' : 'GPT-5.1', command: 'codex login' }] }),
  check() { signedOut = false; return hiring.accounts(); },
  run({ name, job }) {
    const handle = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    if (people.some(p => p.handle === handle)) throw new Error(`@${handle} is already taken. Choose a different name.`);
    people.push({ handle, name, role: job, kind: 'agent', state: 'idle', reportsTo: company.me.handle, unread: 0, doing: 'Just added', tickets: [], prs: [] });
    revision.set(n => n + 1);
    return handle;
  },
};
// The sessions the sample offers for import. The first answers say newer ones are still being read, as a real listing does.
const importable = [
  { id: 'a1', title: 'Fix the flaky upload test', cwd: 'D:/Code/uploader', launch: 'original', model: 'gpt-5.1', effort: 'high', updated: Date.UTC(2026, 4, 2, 9, 30) },
  { id: 'a2', title: 'Sketch the billing export', cwd: 'D:/Code/billing', launch: 'original', model: 'gpt-5.1', updated: Date.UTC(2026, 4, 1, 16, 5) },
  { id: 'a3', title: 'Notes on the migration', cwd: 'C:/Windows/System32', launch: 'home', updated: Date.UTC(2026, 3, 28, 11, 0) },
  { id: 'a4', title: 'Rework the sign-in form', cwd: 'D:/Code/site', launch: 'original', model: 'gpt-5.1', effort: 'medium', updated: Date.UTC(2026, 4, 3, 8, 15) },
];
let importReads = 0;
/** Bringing in a session another program holds on this machine (see shell/import.js). */
export const imports = {
  offered: true,
  accounts: () => [{ name: 'openai', provider: 'codex', runtime: 'Codex' }, { name: 'anthropic', provider: 'claude', runtime: 'Claude Code' }],
  list(account, { q, fresh } = {}) {
    if (fresh) importReads = 0;
    const refreshing = ++importReads < 3, known = account === 'openai' ? importable.slice(0, refreshing ? 3 : 4) : [];
    const needle = (q ?? '').toLowerCase();
    return { sessions: known.filter(one => [one.title, one.cwd, one.id].some(text => text.toLowerCase().includes(needle))), refreshing, error: null };
  },
  run(role, name) { join(role, name); return { handle: name.toLowerCase().replace(/[^a-z0-9]+/g, '-') }; },
};
/** Said in the navigator, so nobody takes the sample for their company. */
export const notice = 'Sample company. Nothing here is real or saved.';
export const ticketOf = id => tickets.find(one => one.id === id);
export const pullOf = id => pulls.find(one => one.id === id);
/** What a server tells of a pull request when its tab opens, made up in the server's own form. */
export const readPull = async id => {
  const pull = pullOf(id), merged = pull.state === 'merged', hour = hours => new Date(Date.now() - hours * 3_600_000).toISOString();
  return { at: new Date().toISOString(), ...pullShape({
    about: { value: { pull_request: { title: pull.title, author: 'ada-example', state: merged ? 'closed' : 'open', draft: pull.state === 'draft', head_branch: 'ada/sample-change', base: 'main', mergeable: merged ? null : true,
      commits: 2, changed_files: 14, additions: 320, deletions: 1180, labels: ['client'], requested_reviewers: merged ? [] : ['quinn-example'], created_at: hour(30), ...(merged ? { merged_at: hour(3), merged_by: 'riley-example' } : {}),
      body: 'Makes the sample change.\n\n- The first part of it\n- The second part, with `code` in it\n\nNothing here is real.' } } },
    checks: { value: { runs: [{ workflow: 'CI', status: 'completed', conclusion: 'success', url: 'https://github.com/example/client/actions/runs/1' },
      { workflow: 'Installers', status: merged ? 'completed' : 'in_progress', conclusion: merged ? 'success' : null, url: 'https://github.com/example/client/actions/runs/2' }] } },
    talk: { value: { observed_at: hour(0.1), threads: [{ is_resolved: true, comment_ids: [2] }],
      reviews: [{ state: merged ? 'APPROVED' : 'CHANGES_REQUESTED', author: 'quinn-example', body: merged ? 'Good to go.' : 'One thing before this goes in, on the line I marked.', created_at: hour(5), url: pull.url }],
      conversation: [{ comment_id: 1, author: 'ada-example', body: 'Rebased over main.', created_at: hour(4), url: pull.url, posted_by_headcount: true }],
      inline: [{ comment_id: 2, author: 'quinn-example', body: 'This name says what it was, not what it is.', path: 'src/app/main.js', line: 42, created_at: hour(5), url: pull.url }] } } }) };
};

const inHours = hours => resetsAt(Date.now() + hours * 3_600_000);
/**
 * The accounts the agents run on: there may be several with one maker, and each has its own limits, few or many.
 * For each limit: used is the percentage used, elapsed the percentage of its period gone by.
 */
export const accounts = [
  { name: 'Claude Max · work', maker: 'Anthropic', windows: [{ label: '5 hours', short: '5h', used: 71, elapsed: 66, resets: inHours(1.7) }, { label: 'Week', short: 'wk', used: 38, elapsed: 57, resets: inHours(72), part: { name: 'Fable', used: 16, width: 16 } }, { label: 'Week, Opus', short: 'wk Opus', used: 64, elapsed: 57, resets: inHours(72) }, { label: 'Fable', short: 'Fable', used: 32, resets: inHours(72) }] },
  { name: 'Claude Max · spare', maker: 'Anthropic', windows: [{ label: '5 hours', short: '5h', used: 4, elapsed: 3, resets: inHours(4.8) }, { label: 'Week', short: 'wk', used: 92, elapsed: 86, resets: inHours(24) }] },
  { name: 'ChatGPT Pro', maker: 'OpenAI', windows: [{ label: '5 hours', short: '5h', used: 12, elapsed: 20, resets: inHours(4) }, { label: 'Week', short: 'wk', used: 100, elapsed: 98, resets: inHours(3) }] },
  { name: 'Gemini Ultra', maker: 'Google', windows: [{ label: 'Week', short: 'wk', used: 51, elapsed: 29, resets: inHours(120) }] },
];

export const tickets = [
  ...Array.from({ length: 30 }, (unused, i) => ({ id: 'T-' + (441 + i), title: ['Tighten', 'Document', 'Test', 'Rework', 'Speed up', 'Fix'][i % 6] + ' ' + ['the session picker', 'account rotation', 'the cost report', 'ticket filters', 'the review packet', 'forge sync', 'the inbox'][i % 7],
    status: ['in progress', 'open', 'review', 'open', 'blocked', 'done'][i % 6], assignee: i < 18 ? ['nora', 'felix', 'iris', 'otto', 'lena', 'hugo', 'mira', 'theo', 'zoe', 'ravi', 'elsa', 'jonas', 'kira', 'milo', 'tess', 'abel', 'vera', 'luca'][i] : null,
    project: i % 2 ? 'Web' : 'Server', now: 'Sample ticket' })),
  { id: 'T-412', title: 'Run the merge train for this week', status: 'in progress', assignee: 'morgan', project: 'Server', now: 'Three PRs queued, one waiting on CI' },
  { id: 'T-425', title: 'Event stream for live state', status: 'blocked', assignee: 'riley', project: 'Server', now: 'Waiting on a decision about replay depth' },
  { id: 'T-428', title: 'Redesign the web client', status: 'in progress', assignee: 'steve', project: 'Web', now: 'Scaffold of the workspace frame' },
  { id: 'T-431', title: 'Sign in from a separately hosted client', status: 'review', assignee: 'ada', project: 'Server', now: 'Round 2 with the reviewer' },
  { id: 'T-433', title: 'Narrow layout for phones', status: 'open', assignee: 'jules', project: 'Web', now: 'Could not start: no account available' },
  { id: 'T-437', title: 'Cost view by project', status: 'open', assignee: null, project: 'Web', now: 'Not started' },
];

export const chats = [
  { id: 'C-88', title: 'Release planning', members: ['manu', 'morgan', 'riley', 'steve'], last: 'Morgan: Friday still looks right if the stream lands.', unread: 3 },
  { id: 'C-91', title: 'Client redesign', members: ['manu', 'steve', 'sasha'], last: 'Sasha: The rail feels right at this width.', unread: 0 },
  { id: 'C-93', title: 'Flaky browser test', members: ['ada', 'quinn', 'steve'], last: 'Quinn: Passes alone, fails under load.', unread: 0 },
];

export const articles = [
  { slug: 'deploy-process', title: 'How we deploy', tags: ['process', 'server'], updated: '2 days ago' },
  { slug: 'review-criteria', title: 'What a review checks', tags: ['process'], updated: 'last week' },
  { slug: 'client-architecture', title: 'Web client: core and interface', tags: ['web', 'architecture'], updated: 'today' },
  { slug: 'forge-setup', title: 'Connecting a GitHub repository', tags: ['integrations'], updated: '3 weeks ago' },
];

/** What waits on the person, most costly to leave first. kind: decision, help, chat, failure, notice. */
export const attention = [
  { kind: 'decision', address: 'decision/D-14', who: 'riley', title: 'How far back should the event stream replay?', detail: 'Blocked for 2 h · T-425' },
  { kind: 'help', address: 'chat/@ada', who: 'ada', title: 'Needs a test account on the staging Serve', detail: 'Asked 40 min ago · T-431' },
  { kind: 'chat', address: 'chat/C-88', who: 'morgan', title: 'Release planning', detail: '3 new messages' },
  { kind: 'chat', address: 'chat/@riley', who: 'riley', title: 'Riley', detail: '2 new messages' },
  { kind: 'stop', address: 'chat/@pax', who: 'pax', title: 'Pax was stopped by OpenAI', detail: 'T-433 Narrow layout for phones · 12 min ago' },
  { kind: 'failure', address: 'chat/@jules', who: 'jules', title: 'Jules could not start', detail: 'No account available · T-433' },
  { kind: 'notice', address: 'ticket/T-431', who: 'quinn', title: 'T-431 passed review round 1', detail: '1 h ago' },
];

/**
 * What someone is waiting on the reader for. kind: decision or help. choices come with the recommended one first; a
 * request with none is answered in words.
 */
export const decisions = [
  { id: 'D-14', kind: 'decision', from: 'riley', ticket: 'T-425', chat: 'C-88', question: 'How far back should the event stream replay after a reconnect?',
    choices: ['Everything since the last seen event', 'Last 100 events', 'Nothing; the client reads state again'], blocked: '2 h',
    workingOn: 'The event stream for live state, T-425.',
    context: 'A client that reconnects names the last event it saw. Replaying everything since is exact, but a client away for a day asks for a lot.\n\nA fixed 100 is cheap and can miss changes; reading state again is simplest and loses what happened in between.',
    whyYours: 'It decides how much the server keeps, which is a cost you set.' },
];

const answered = [];   // still describable, so a tab keeps its name

/** Answers a decision: the choice by its place in the list, and a note. Here it only takes it off the lists. */
export async function answer(id) {
  answered.push(...decisions.filter(one => one.id === id));
  decisions.splice(decisions.findIndex(one => one.id === id), 1);
  attention.splice(attention.findIndex(item => item.address === 'decision/' + id), 1);
  revision.set(n => n + 1);
}

const person = handle => people.find(p => p.handle === handle);

/**
 * What an address stands for: { kind, icon, title, subtitle?, unread? }.
 * kind is chat, ticket, article or decision; an unknown address is described as missing rather than thrown on.
 */
export function describe(address) {
  const [kind, id] = [address.slice(0, address.indexOf('/')), address.slice(address.indexOf('/') + 1)];
  if (kind === 'chat' && id.startsWith('@')) {
    const p = person(id.slice(1)) ?? retired.find(one => one.handle === id.slice(1));
    if (p) return { kind: 'chat', icon: 'chats', title: p.name, subtitle: p.role, unread: p.unread ?? 0, person: p };
  }
  if (kind === 'chat') { const c = chats.find(one => one.id === id); if (c) return { kind: 'chat', icon: 'chats', title: c.title, subtitle: `${c.members.length} people`, unread: c.unread, chat: c }; }
  if (kind === 'pr') { const pr = pulls.find(one => one.id === id); if (pr) return { kind: 'pull', icon: 'pull', title: `${pr.label} ${pr.title}`, short: pr.label, pull: pr }; }
  if (kind === 'ticket') { const t = tickets.find(one => one.id === id); if (t) return { kind: 'ticket', icon: 'tickets', title: `${t.id} ${t.title}`, short: t.id, ticket: t }; }
  if (kind === 'kb') { const a = articles.find(one => one.slug === id); if (a) return { kind: 'article', icon: 'knowledge', title: a.title, article: a }; }
  if (kind === 'decision') { const d = decisions.find(one => one.id === id) ?? answered.find(one => one.id === id); if (d) return { kind: 'decision', icon: 'decision', title: `${d.id} Decision`, short: d.id, decision: d }; }
  return { kind: 'missing', icon: 'more', title: address };
}

/** The posts of a chat around one of them, for a post from before those the chat shows. */
export const chatAround = async (id, post) => { const who = id.startsWith('@') ? id.slice(1) : chats.find(one => one.id === id).members[0];
  return [{ id: Number(post) - 1, from: who, when: 'Mon', text: 'The post before it.' }, { id: Number(post), from: who, when: 'Mon', text: 'An older post, from before what is shown.' }]; };
/** The address a reference such as "T-425", "@riley", "C-88", "C-88:412" (one post of it), "kb:deploy-process" or "D-14" opens. */
export const addressOfRef = ref => ref[0] === '@' ? 'chat/' + ref : ref.startsWith('T-') ? 'ticket/' + ref : ref.startsWith('C-') ? 'chat/' + ref.split(':')[0]
  : ref.startsWith('D-') ? 'decision/' + ref : ref.startsWith('kb:') ? 'kb/' + ref.slice(3) : ref;

/** Everything that can be searched for, as { address, title, group }. */
export const everything = () => [
  ...people.filter(p => p.handle !== company.me.handle).map(p => ({ address: 'chat/@' + p.handle, title: p.name, hint: p.role, group: 'People' })),
  ...chats.map(c => ({ address: 'chat/' + c.id, title: c.title, hint: c.id, group: 'Chats' })),
  ...tickets.map(t => ({ address: 'ticket/' + t.id, title: t.title, hint: t.id, group: 'Tickets' })),
  ...articles.map(a => ({ address: 'kb/' + a.slug, title: a.title, hint: a.tags.join(', '), group: 'Knowledge' })),
];
