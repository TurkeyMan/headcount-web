// The named server API: the request each name sends, that it covers what the current page asks of Serve,
// and a pass through a real Serve with a signed-in client hosted at another origin.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CompanyContext } from '#headcount/company.ts';
import { registerCompany } from '#headcount/company-registration.ts';
import { DB } from '#headcount/db.ts';
import { Harness } from '#headcount/harness.ts';
import { openWebCompanies } from '#headcount/web-companies.ts';
import { startWeb } from '../fixtures/start-serve.ts';
import { seedFixtureLogin } from '../fixtures/auth-client.ts';
import { webDir } from '../../tools/server-checkout.ts';
import { createApi } from '../../src/web/core/api.js';
import { createCompanyClient } from '../../src/web/core/client.js';
import { SignInRequired } from '../../src/web/core/identity.js';
import { createSession } from '../../src/web/core/session.js';

const pass = (name: string) => console.log('PASS ' + name);

// 1. What each name sends.
type Call = [kind: string, target: string, body?: unknown, options?: unknown];
const calls: Call[] = [];
const signal = new AbortController().signal;
const api = createApi({
  read: async (path: string, s?: AbortSignal) => { calls.push(['read', path, undefined, s]); },
  ask: async (path: string, body: unknown, s?: AbortSignal) => { calls.push(['ask', path, body, s]); },
  query: async (name: string, args: unknown, s?: AbortSignal) => { calls.push(['query', name, args, s]); },
  change: async (path: string, body: unknown, options?: unknown) => { calls.push(['change', path, body, options]); },
  run: async (name: string, args: unknown, options?: unknown) => { calls.push(['run', name, args, options]); },
});
const sends = async (act: () => unknown, ...expected: Call) => {
  calls.length = 0;
  await act();
  assert.deepEqual(calls, [expected.length === 2 ? [...expected, undefined, undefined] : expected.length === 3 ? [...expected, undefined] : expected]);
};
const where = { recovery: '#/tickets/T-1', draft: 'conv:C-1' };
await sends(() => api.state(signal), 'read', 'state', undefined, signal);
await sends(() => api.state(signal, { retired: false }), 'read', 'state?retired=0', undefined, signal);
await sends(() => api.staff.retired(signal), 'read', 'retired', undefined, signal);
await sends(() => api.refLabels(['T-1', 'kb:a b']), 'read', 'ref-labels?refs=T-1%2Ckb%3Aa+b');
await sends(() => api.staff.get('sam b'), 'read', 'staff/sam%20b');
await sends(() => api.staff.activity('sam', { before: 'c1' }), 'read', 'staff/sam/activity?before=c1');
await sends(() => api.staff.activity('sam'), 'read', 'staff/sam/activity');
await sends(() => api.staff.pause('sam', true, {}, where), 'run', 'staff_pause', { handle: 'sam', paused: true }, where);
await sends(() => api.staff.removeSeat('sam', 'coder'), 'run', 'seat_assign', { handle: 'sam', position: 'coder', remove: true });
await sends(() => api.sessions.log('S-1'), 'read', 'session/S-1/log?tail=400');
await sends(() => api.sessions.record('S-1', { tail: 50 }), 'read', 'session/S-1/record?tail=50');
await sends(() => api.sessions.interrupt('S-1', 4), 'run', 'session_interrupt', { session: 'S-1', expected_turns: 4 });
await sends(() => api.sessions.cancelSwitch('S-1'), 'run', 'session_switch', { session: 'S-1', cancel: true });
await sends(() => api.sessions.setEffort('S-1', null, { model: 'm', account: 'a' }), 'run', 'session_effort', { session: 'S-1', effort: null, expected: { model: 'm', account: 'a' } });
await sends(() => api.conversations.get('C-5'), 'read', 'conversation/C-5');
await sends(() => api.conversations.get('C-5', { aroundId: 812, before: 50, after: 50 }), 'read', 'conversation/C-5?around_id=812&before=50&after=50');
await sends(() => api.conversations.get('C-5', { aroundId: 812, before: 0, after: 0 }), 'read', 'conversation/C-5?around_id=812&before=0&after=0');
await sends(() => api.conversations.get('C-5', { beforeId: 700 }), 'read', 'conversation/C-5?before_id=700');
await sends(() => api.conversations.page({ mode: 'mine', query: '', status: 'open', cursor: undefined, limit: 40 }), 'read', 'conversation-page?mode=mine&status=open&limit=40');
await sends(() => api.conversations.post({ conversation: 'C-1', message: 'hi', images: [] }, where), 'run', 'conv_post', { conversation: 'C-1', message: 'hi', images: [] }, where);
await sends(() => api.attention.decisions(signal), 'query', 'decision_list', {}, signal);
await sends(() => api.attention.decision('D-4'), 'query', 'decision_get', { request: 'D-4' });
await sends(() => api.attention.inbox(), 'read', 'inbox');
await sends(() => api.attention.inbox({ collaborationsOnly: true }), 'read', 'inbox?collaborations_only=1');
await sends(() => api.attention.markInboxRead(), 'change', 'inbox/read', {});
await sends(() => api.attention.markCollaborationsRead(3, 9), 'change', 'inbox/read', { collaborations_only: true, from_id: 3, through_id: 9 });
await sends(() => api.tickets.list({ state: ['open', 'review'], tag: ['web-ui'], cursor: 'n2' }), 'read', 'tickets?filters=1&state=open&state=review&tag=web-ui&cursor=n2');
await sends(() => api.tickets.list(), 'read', 'tickets?filters=1');
await sends(() => api.tickets.removeCodeRef('T-1', 16, 2), 'run', 'code_ref_remove', { ticket: 'T-1', reference: 16, version: 2 });
await sends(() => api.knowledge.read('build-notes', signal), 'query', 'kb_read', { slug: 'build-notes' }, signal);
await sends(() => api.knowledge.search({ query: 'x', tags: [], types: ['articles'], continuation: null }), 'query', 'knowledge_query', { query: 'x', tags: [], types: ['articles'], continuation: null });
await sends(() => api.memory.get('P:web', 'a key'), 'read', 'memory?scope=P%3Aweb&key=a+key');
await sends(() => api.roles.delete('coder', 7), 'run', 'position_delete', { slug: 'coder', expected_position_id: 7 });
await sends(() => api.folders.get('position', 'coder'), 'read', 'positions/coder/workdirs');
await sends(() => api.folders.set('session', 'S-1', ['D:/x'], 3, where), 'change', 'session/S-1/workdirs', { folders: ['D:/x'], version: 3 }, where);
assert.throws(() => api.folders.get('ticket', 'T-1'), /Unknown folder owner/);
await sends(() => api.accounts.refresh(), 'change', 'accounts/refresh', {});
await sends(() => api.accounts.refresh('main'), 'change', 'accounts/refresh', { name: 'main' });
await sends(() => api.accounts.history('main acct'), 'read', 'accounts/main%20acct/history');
await sends(() => api.cost.burn({ scope: 'staff', window: '7d', id: 'sam' }), 'read', 'burn?scope=staff&window=7d&id=sam');
await sends(() => api.guidance.setProjectReviewCriteria('web', [{ id: 'a', text: 'b' }], where), 'run', 'startup_guidance_set', { review_criteria: { projects: [{ slug: 'web', criteria: [{ id: 'a', text: 'b' }] }] } }, where);
await sends(() => api.forge.prPolicy(), 'read', 'pr-policy');
await sends(() => api.forge.prPolicy('web'), 'read', 'pr-policy?project=web');
await sends(() => api.forge.setTokenAccess(2, 5, 'write'), 'change', 'forge/token/access', { account_id: 2, expected_generation: 5, access: 'write' });
await sends(() => api.forge.clearConnection(2, 5), 'run', 'forge_connection_clear', { account_id: 2, expected_generation: 5 });
await sends(() => api.watches.list(signal), 'query', 'subscriptions', {}, signal);
await sends(() => api.watches.add({ target_type: 'ticket', target: 'T-5' }), 'run', 'subscribe', { target_type: 'ticket', target: 'T-5' });
await sends(() => api.watches.remove(7), 'run', 'unsubscribe', { id: 7 });
// Pairing with another company: reading an invitation changes nothing, so it is asked and not journalled; the rest are changes.
await sends(() => api.pairs.list(signal), 'read', 'pairs', undefined, signal);
await sends(() => api.pairs.read('hc_pair_x', signal), 'ask', 'pairs/read', { invitation: 'hc_pair_x' }, signal);
await sends(() => api.pairs.invite({ company: 'c-1', server: 's-1', name: 'pc' }), 'change', 'pairs/invite', { company: 'c-1', server: 's-1', name: 'pc' });
await sends(() => api.pairs.accept({ invitation: 'hc_pair_x', name: 'linux' }), 'change', 'pairs/accept', { invitation: 'hc_pair_x', name: 'linux' });
await sends(() => api.pairs.confirm('p-1', 'ABCD-EFGH-JKLM'), 'change', 'pairs/confirm', { pair: 'p-1', code: 'ABCD-EFGH-JKLM' });
await sends(() => api.pairs.end('p-1'), 'change', 'pairs/end', { pair: 'p-1' });
await sends(() => api.pairs.drop({ name: 'gone' }), 'change', 'pairs/drop', { name: 'gone' });
await sends(() => api.access.list(signal), 'read', 'access', undefined, signal);
await sends(() => api.access.record('r 1'), 'read', 'access/r%201');
await sends(() => api.access.ask({ to: { server: 's-1', company: 'c-1' }, permissions: { ours: ['chat'], theirs: ['chat'] }, name: 'pc' }), 'change', 'access/ask', { to: { server: 's-1', company: 'c-1' }, permissions: { ours: ['chat'], theirs: ['chat'] }, name: 'pc' });
await sends(() => api.access.deliver('{}'), 'change', 'access/deliver', { record: '{}' });
await sends(() => api.access.check('r-1', 't-1', { record: '{}', address: 'https://far.example' }), 'change', 'access/check', { request: 'r-1', terms: 't-1', record: '{}', address: 'https://far.example' });
await sends(() => api.access.check('r-1', 't-1', { code: 'ABCD' }), 'change', 'access/check', { request: 'r-1', terms: 't-1', code: 'ABCD' });
await sends(() => api.access.grant('r-1', 't-1', 'linux'), 'change', 'access/grant', { request: 'r-1', terms: 't-1', name: 'linux' });
await sends(() => api.access.grant('r-1', 't-1', ''), 'change', 'access/grant', { request: 'r-1', terms: 't-1' });
await sends(() => api.access.end('r-1'), 'change', 'access/end', { request: 'r-1' });
await sends(() => api.access.text('r-1', signal), 'ask', 'access/text', { request: 'r-1' }, signal);
await sends(() => api.access.open('hc_access_x'), 'change', 'access/open', { text: 'hc_access_x' });
await sends(() => api.access.drop({ name: 'gone' }), 'change', 'access/drop', { name: 'gone' });
await sends(() => api.sessionImport.list('main', { q: 'fix' }), 'read', 'session-import/list?account=main&q=fix');
await sends(() => api.sessionImport.list('main', { groupTitles: true, cache: true, refresh: true }), 'read', 'session-import/list?account=main&group_titles=1&cache=1&refresh=1');
await sends(() => api.sessionImport.memories({ account: 'main', cwd: 'D:/x', position: 'coder' }), 'ask', 'session-import/memories', { account: 'main', cwd: 'D:/x', position: 'coder' });
await sends(() => api.sessionImport.run({ position: 'coder', id: 'abc' }), 'change', 'session-import', { position: 'coder', id: 'abc', confirmed: true });
await sends(() => api.claudeMemories.import('main', 'f', 'me', ['k']), 'change', 'claude-memories/import', { account: 'main', folder: 'f', scope: 'me', keys: ['k'] });
assert.equal(api.files.attachment('A-3'), 'attachment/A-3');
assert.equal(api.files.commandScreenshot(9), 'command-result/9/screenshot');
pass('each name sends the request the server expects');

// 2. Nothing the current page asks of Serve is missing from the names.
{
  const apiSource = readFileSync(join(webDir, 'core', 'api.js'), 'utf8');
  const named = new Set([...apiSource.matchAll(/\b(?:run|query)\('([a-z_]+)'/g)].map(m => m[1]));
  const routes = new Set([...apiSource.matchAll(/\b(?:read|ask|change)\((?:withQuery\()?[`']([a-z-]+)/g)].map(m => m[1]));
  for (const head of ['project', 'session', 'staff', 'positions']) routes.add(head);   // folderPath builds these
  const sources = readdirSync(webDir).filter(name => /\.(js|mjs|html)$/.test(name)).map(name => [name, readFileSync(join(webDir, name), 'utf8')] as const);
  // The alternate page modes reach Serve through their own bindings and are not part of the ordinary page.
  const alternate = new Set(['tickets.js', 'role-access.js', 'role-create.js', 'company-binding.js', 'company-message-transport.js',
    'management-application.js', 'management-recovery.js', 'attention.js', 'attention-binding.js', 'login.html', 'serve-users.html']);
  const missingTools = new Set<string>(), missingRoutes = new Set<string>();
  for (const [name, source] of sources) {
    if (alternate.has(name)) continue;
    for (const match of source.matchAll(/\b(?:tool|kbTool|write)\(\s*'([a-z]+_[a-z_]+)'/g)) if (!named.has(match[1])) missingTools.add(`${match[1]} (${name})`);
    for (const match of source.matchAll(/\b(?:api|read|readPost)\(\s*[`']([a-z-]+)[/?`']/g)) if (!routes.has(match[1])) missingRoutes.add(`${match[1]} (${name})`);
  }
  assert.deepEqual([...missingTools], [], 'tools the page uses that the API does not name');
  assert.deepEqual([...missingRoutes], [], 'routes the page reads that the API does not name');
  assert.ok(named.size > 40 && routes.size > 20, 'the scan found the API');
  pass(`covers the current page: ${named.size} tools and ${routes.size} route families`);
}

// 3. A real Serve, reached by a client hosted at another origin.
const root = mkdtempSync(join(tmpdir(), 'headcount-core-api-'));
const authDb = join(root, 'auth.db');
const h = new Harness(new DB(new CompanyContext(join(root, 'company'), 'fixture')));
h.definePosition({ slug: 'manager', title: 'Manager', can_manage: true });
const operator = h.hire({ handle: 'operator', name: 'Operator', kind: 'human', position: 'manager' });
h.hire({ handle: 'peer', name: 'Peer', kind: 'human', position: 'manager' });
h.defineProject({ slug: 'web', name: 'Web', by: operator.id });
registerCompany(h.db, { name: 'Fixture', owner: operator.handle });
const clientOrigin = 'http://127.0.0.1:5998';
const before = process.env.HARNESS_ALLOWED_ORIGINS;
process.env.HARNESS_ALLOWED_ORIGINS = clientOrigin;
let web: ReturnType<typeof startWeb> | undefined;
try {
  const companies = openWebCompanies(h, operator.handle, undefined);
  await new Promise<void>(onListening => { web = startWeb(h, { me: operator.handle, companies, authDb, port: 0, publicOrigin: '', onListening }); });
  const account = await seedFixtureLogin(authDb, [{ company_id: 'fixture', staff_id: operator.id }]);
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), removeItem: (key: string) => void values.delete(key) };
  let ids = 0;
  const session = createSession({ origin: web!.url, stores: { session: storage, remembered: storage }, newId: () => 'sign-in-' + ++ids,
    fetch: (url: string, init: RequestInit = {}) => fetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), origin: clientOrigin } }) });
  const connect = () => createCompanyClient({ session, company: 'fixture', storage, newId: () => 'id-' + ++ids });
  await assert.rejects(connect(), SignInRequired);
  await session.signIn(account);
  const client = await connect();
  assert.match(client.user, /^\d+$/);

  const state = await client.api.state();
  assert.equal(state.me, 'operator');
  assert.deepEqual(state.staff.map((s: { handle: string }) => s.handle).sort(), ['operator', 'peer']);
  assert.deepEqual((await client.api.projects.list()).map((p: { slug: string }) => p.slug), ['web']);

  const created = await client.api.tickets.create({ title: 'Named API ticket', kind: 'task', priority: 'normal', project: 'web' }, { recovery: '#/tickets' });
  const ticketId = /^T-\d+/.exec(created)![0];
  await client.api.tickets.update({ ticket: ticketId, now: 'Checked through the named API' });
  assert.equal((await client.api.tickets.get(ticketId)).now, 'Checked through the named API');
  const listed = await client.api.tickets.list({ state: ['open'] });
  assert.ok(listed.tickets.some((t: { ref: string }) => t.ref === ticketId));

  const opened = await client.api.conversations.open({ members: ['peer'], message: 'Hello from the core' });
  const conversationId = /C-\d+/.exec(opened)![0];
  await client.api.conversations.post({ conversation: conversationId, message: 'Second message' });
  const conversation = await client.api.conversations.get(conversationId);
  assert.deepEqual(conversation.messages.map((m: { body: string }) => m.body), ['Hello from the core', 'Second message']);
  assert.ok((await client.api.conversations.page({ limit: 40 })).rows.some((row: { id: string }) => row.id === conversationId));

  const { slug } = await client.api.knowledge.write({ title: 'Core API note', body: 'Written through the named API.', tags: ['web-ui'] });
  assert.equal((await client.api.knowledge.read(slug.replace(/^kb:/, ''))).title, 'Core API note');
  const found = await client.api.knowledge.search({ query: 'named API', tags: [], types: ['articles'] });
  assert.ok(found.articles.some((a: { title: string }) => a.title === 'Core API note'));

  assert.deepEqual(Object.keys(await client.api.attention.decisions()).sort(), ['asked_by_you', 'asked_of_you']);
  assert.ok(Array.isArray(await client.api.attention.inbox()));
  assert.ok(Array.isArray(await client.api.roles.list()));
  assert.deepEqual(client.journal.unresolved(), [], 'definite outcomes leave nothing in the journal');
  // Reads offered as tools are not journalled: polling them writes nothing.
  const journalBefore = values.get([...values.keys()].find(key => key.endsWith('headcount.writes'))!);
  await client.api.attention.decisions();
  assert.equal(values.get([...values.keys()].find(key => key.endsWith('headcount.writes'))!), journalBefore);

  // A refusal from the server is a definite outcome with the server's reason.
  await assert.rejects(client.api.tickets.update({ ticket: 'T-999', now: 'no such ticket' }), /T-999|not found|No ticket/i);
  await assert.rejects(client.api.knowledge.read('no-such-article'), Error);
  assert.deepEqual(client.journal.unresolved(), []);

  // Live values: shared between views, and read again at once after a change made through the client.
  const watched = client.watch.ticket(ticketId);
  assert.equal(client.watch.ticket(ticketId), watched);
  const seen: string[] = [];
  const stop = watched.subscribe(v => { if (v.value) seen.push(v.value.now); });
  await watched.refresh();
  assert.deepEqual(seen, ['Checked through the named API']);
  await client.api.tickets.update({ ticket: ticketId, now: 'Changed while watched' });
  await watched.refresh();
  assert.deepEqual(seen, ['Checked through the named API', 'Changed while watched']);
  stop();

  client.memory.set('draft:conv:' + conversationId, 'unsent');
  assert.equal(client.memory.get('draft:conv:' + conversationId), 'unsent');
  await session.signOut();
  await assert.rejects(client.api.state(), Error);
  pass('a signed-in client at another origin reads and changes a real company through the names');
} finally {
  if (before === undefined) delete process.env.HARNESS_ALLOWED_ORIGINS; else process.env.HARNESS_ALLOWED_ORIGINS = before;
  await web?.close();
  h.db.raw.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
