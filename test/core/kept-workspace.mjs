// A workspace kept through the update that gives a server its ID: sealed before it, opened with a code after it.
import assert from 'node:assert/strict';
import { createCompanyClient } from '../../src/web/core/client.js';
import { NotAsked, thereIn } from '../../src/web/app/live/there.js';
import { NotKept, bring, bringChoices, discard, fits, gather, keep, keptName, namedIn, newCode, openNow, opened, tabsIn, textsIn } from '../../src/web/core/kept-workspace.js';
import * as L from '../../src/web/core/workspace-layout.js';

const storageOf = (values = new Map()) => ({ values, getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, String(value)); }, removeItem: key => { values.delete(key); }, keys: () => [...values.keys()] });
const sessionWith = (server, id = 1) => ({ fetch: async () => new Response(JSON.stringify({ id, username: 'ada', ...(server ? { server } : {}) })) });
let ids = 0;
const PC = 'http://127.0.0.1:4780', PAGE = 'http://127.0.0.1:8765', LINUX = 'https://headcount.example';
const clientOf = (storage, window, { server = null, where = PC, company, companyKey = company, user = 1 }) =>
  createCompanyClient({ session: sessionWith(server, user), company, companyKey, where, mine: 'workspace:', storage, windowStorage: window, newId: () => 'id-' + ++ids });
const tabs = (...addresses) => addresses.reduce((layout, address) => L.openInTab(layout, address), L.emptyLayout());
const addresses = layout => L.restoreLayout(layout).columns.flatMap(column => column.stacks.flatMap(stack => stack.views.map(L.addressOf)));
const json = (store, name) => JSON.parse(store.get(name));
const valid = address => /^(chat|ticket|article)\/\S+$/.test(address);
const sealing = { crypto: globalThis.crypto, btoa, atob, toText: bytes => new TextDecoder().decode(bytes) };

// The code: twelve of the letters and digits that are not mistaken for one another, in three fours. No two alike.
const code = newCode(sealing);
assert.match(code, /^[2-9A-HJKMNP-TV-Z]{4}-[2-9A-HJKMNP-TV-Z]{4}-[2-9A-HJKMNP-TV-Z]{4}$/);
assert.notEqual(newCode(sealing), code);

// Before the update. The PC gives no ID; the person is user 1 in companies "headcount" and "openwatt", and this window shows the first.
const storage = storageOf(), window = storageOf();
const before = await clientOf(storage, window, { company: 'headcount' }), beside = await clientOf(storage, window, { company: 'openwatt' });
before.windowMemory.set(keptName('layout', 'headcount'), JSON.stringify(tabs('chat/@walter', 'ticket/T-5', 'article/notes')));
before.memory.set(keptName('layout', 'headcount'), JSON.stringify(tabs('chat/@walter')));   // the device's is older than the window's
before.memory.set(keptName('read', 'headcount'), JSON.stringify({ 'C-1': 40, 'C-2': 7 }));
before.memory.set(keptName('unsent', 'headcount'), JSON.stringify({ 'chat/@walter': { w1: [{ unsent: { Chat: 'half a thought' } }] }, 'nonsense': { w1: [] } }));
before.memory.set(keptName('choices'), JSON.stringify({ theme: 'dark', mode: 'team' }));
beside.memory.set(keptName('layout', 'openwatt'), JSON.stringify(tabs('ticket/T-9')));
// Somebody else's, and another server's, in the same browser: neither is the person's to keep.
const stranger = await clientOf(storage, window, { company: 'headcount', user: 2 });
stranger.memory.set(keptName('layout', 'headcount'), JSON.stringify(tabs('chat/@nobody')));
const linux = await clientOf(storage, window, { server: { id: 'L1', name: 'Linux' }, where: LINUX, company: 'headcount', companyKey: 'uid-linux' });
linux.memory.set(keptName('layout', 'uid-linux'), JSON.stringify(tabs('ticket/T-1')));
const unanswered = [...storage.values.keys()].length;

const gathered = gather({ memory: before.memory, windowMemory: before.windowMemory, companies: [{ id: 'headcount', name: 'Headcount' }, { id: 'openwatt', name: 'OpenWatt' }], open: 'headcount' });
assert.deepEqual(gathered.companies.map(one => [one.id, tabsIn(one.layout), textsIn(one.unsent)]), [['headcount', 3, 2], ['openwatt', 1, 0]], 'the window\'s own tabs where it shows the company, the device\'s otherwise');
assert.deepEqual(gathered.choices, { theme: 'dark', mode: 'team' });
assert.ok(!JSON.stringify(gathered).includes('@nobody') && !JSON.stringify(gathered).includes('T-1"'), 'nothing of another account or another server');

// It is sealed: nothing beside it says whose it is or what is in it, and only its code opens it.
const what = { origin: PAGE, address: PC, user: { number: '1', name: 'ada' }, made: '2027-01-02T03:00:00Z', ...gathered };
const copy = await keep(sealing, storage, code, what);
const sealed = storage.getItem('headcount:kept:' + copy);
for (const secret of ['ada', 'Headcount', 'walter', '4780', 'half a thought', '2027']) assert.ok(!sealed.includes(secret), secret + ' is not to be read');
assert.deepEqual(Object.keys(JSON.parse(sealed)).sort(), ['iv', 'salt', 'sealed']);
assert.deepEqual(await opened(sealing, storage, newCode(sealing)), [], 'a wrong code opens nothing');
assert.deepEqual(await opened(sealing, storageOf(), code), [], 'and a page with no copy answers the same');
const [found] = await opened(sealing, storage, code.toLowerCase().replaceAll('-', ' '));
assert.equal(found.id, copy);
assert.deepEqual(found.companies, gathered.companies);
// A copy moved under another's name is not taken for it.
storage.setItem('headcount:kept:other', sealed);
assert.deepEqual((await opened(sealing, storage, code)).map(one => one.id), [copy]);
storage.removeItem('headcount:kept:other');
// A second copy has its own code.
const second = newCode(sealing), later = await keep(sealing, storage, second, { ...what, made: '2027-01-03T03:00:00Z' });
assert.deepEqual((await opened(sealing, storage, second)).map(one => one.id), [later]);
discard(storage, later);
assert.deepEqual(await opened(sealing, storage, second), []);

// Whose it is: this page, this address, this account by number and name.
const now = { origin: PAGE, address: PC, user: 1, name: 'ada' };
assert.ok(fits(found, now));
for (const other of [{ origin: PC }, { address: LINUX }, { user: 2 }, { name: 'eve' }]) assert.ok(!fits(found, { ...now, ...other }), JSON.stringify(other));
// What the sign-in may open now: found by the number the company kept; one it may not open is not named.
assert.deepEqual(openNow(found, [{ id: 'headcount', uid: 'u-h', name: 'Headcount' }]).map(one => [one.from.id, one.to, one.renamed]), [['headcount', 'u-h', false]]);
assert.deepEqual(openNow(found, [{ id: 'headcount', uid: 'u-h', name: 'HQ' }, { id: 'openwatt', uid: 'u-o', name: 'OpenWatt' }, { id: 'third', uid: 'u-t', name: 'Third' }]).map(one => [one.to, one.renamed]), [['u-h', true], ['u-o', false]]);
assert.deepEqual(openNow(found, [{ id: 'headcount', name: 'Headcount' }]), [], 'a server that gives a company no lasting ID takes nothing');

// After the update the PC gives an ID and its companies theirs. The place is new and empty.
const after = await clientOf(storage, window, { server: { id: 'P1', name: '' }, company: 'headcount', companyKey: 'u-h' });
assert.equal(after.memory.get(keptName('layout', 'u-h')), null);
const [headcount, openwatt] = found.companies;
const kept = [...storage.values.entries()].filter(([key]) => key.startsWith('at:')).map(pair => pair.join('='));
assert.deepEqual(bring({ memory: after.memory, windowMemory: after.windowMemory, from: headcount, to: 'u-h', copy, valid, here: true }), { tabs: 3, texts: 0, unsure: 0 });
assert.deepEqual(addresses(json(after.memory, keptName('layout', 'u-h'))), ['chat/@walter', 'ticket/T-5', 'article/notes']);
assert.deepEqual(addresses(json(after.windowMemory, keptName('layout', 'u-h'))), ['chat/@walter', 'ticket/T-5', 'article/notes']);
assert.deepEqual(json(after.memory, keptName('read', 'u-h')), { 'C-1': 40, 'C-2': 7 });
assert.equal(after.memory.get(keptName('unsent', 'u-h')), null, 'what was typed comes only when asked for');
assert.deepEqual([...storage.values.entries()].filter(([key]) => key.startsWith('at:')).map(pair => pair.join('=')), kept, 'what was kept for the address stays as it was');
assert.equal(json(linux.memory, keptName('layout', 'uid-linux')).columns.length, 1);
assert.deepEqual(addresses(json(linux.memory, keptName('layout', 'uid-linux'))), ['ticket/T-1'], 'another server with the same numbers is not touched');
// Again, as after an interruption: nothing comes twice.
const once = JSON.stringify([...storage.values.entries()]);
assert.deepEqual(bring({ memory: after.memory, windowMemory: after.windowMemory, from: headcount, to: 'u-h', copy, valid, here: true }), { tabs: 0, texts: 0, unsure: 0 });
assert.equal(JSON.stringify([...storage.values.entries()]), once);
// The text, asked for apart: only for what the workspace can show, and only where none is.
assert.deepEqual(bring({ memory: after.memory, from: headcount, to: 'u-h', copy, valid, text: true }), { tabs: 0, texts: 1, unsure: 0 });
// It is under a name of the copy's own, which no window has: whichever window shows the chat first takes it.
assert.deepEqual(json(after.memory, keptName('unsent', 'u-h')), { 'chat/@walter': { ['kept:' + copy]: [{ unsent: { Chat: 'half a thought' } }] } });
assert.deepEqual(bring({ memory: after.memory, from: headcount, to: 'u-h', copy, valid, text: true }), { tabs: 0, texts: 0, unsure: 0 });

// A place that was used since keeps what it has: tabs not open are added, its own marks and text win.
const used = await clientOf(storage, window, { server: { id: 'P1', name: '' }, company: 'openwatt', companyKey: 'u-o' });
used.memory.set(keptName('layout', 'u-o'), JSON.stringify(tabs('chat/@morgan', 'ticket/T-9')));
used.memory.set(keptName('read', 'u-o'), JSON.stringify({ 'C-1': 99 }));
used.memory.set(keptName('unsent', 'u-o'), JSON.stringify({ 'chat/@walter': { w9: [{ unsent: { Chat: 'newer' } }] } }));
const mixed = { ...headcount, id: 'openwatt' };
assert.deepEqual(bring({ memory: used.memory, windowMemory: used.windowMemory, from: mixed, to: 'u-o', copy, valid, text: true }), { tabs: 3, texts: 0, unsure: 0 });
assert.deepEqual(addresses(json(used.memory, keptName('layout', 'u-o'))), ['chat/@morgan', 'ticket/T-9', 'chat/@walter', 'ticket/T-5', 'article/notes']);
assert.equal(used.windowMemory.get(keptName('layout', 'u-o')), null, 'a window that shows another company keeps its own');
assert.deepEqual(json(used.memory, keptName('read', 'u-o')), { 'C-1': 99, 'C-2': 7 });
assert.deepEqual(json(used.memory, keptName('unsent', 'u-o')), { 'chat/@walter': { w9: [{ unsent: { Chat: 'newer' } }] } });

// A tab the workspace cannot show is left out; a copy with none it can show brings none.
const third = await clientOf(storage, window, { server: { id: 'P1', name: '' }, company: 'third', companyKey: 'u-t' });
assert.deepEqual(bring({ memory: third.memory, from: { id: 'third', layout: tabs('ticket/T-2', 'weird/thing'), read: null, unsent: null }, to: 'u-t', copy, valid }), { tabs: 1, texts: 0, unsure: 0 });
assert.deepEqual(addresses(json(third.memory, keptName('layout', 'u-t'))), ['ticket/T-2']);
const fourth = await clientOf(storage, window, { server: { id: 'P1', name: '' }, company: 'fourth', companyKey: 'u-f' });
assert.deepEqual(bring({ memory: fourth.memory, from: { id: 'fourth', layout: { columns: 'no' }, read: 'no', unsent: 'no' }, to: 'u-f', copy, valid, text: true }), { tabs: 0, texts: 0, unsure: 0 });
assert.equal(fourth.memory.get(keptName('layout', 'u-f')), null);

// Several companies at once. Each is asked what it has now for who is signed in, and gets only that: a ticket both
// name and only one has, a chat and a pull request that only one may read, and nothing for what no address can name.
{
  const asked = [], answer = (status, json) => new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } });
  const has = { alpha: ['ticket/T-1', 'staff/ada', 'conversation/C-5', 'pr:owner/name/12'], beta: ['ticket/T-1', 'ticket/T-9', 'kb:notes', 'D-7'] };
  let down = null, failing = [], busy = false;   // how the server fails, where it does; what it fails for; whether GitHub is slow
  const serve = async (path, { method = 'GET', headers = {}, body } = {}) => {
    if (down === 'away') throw new TypeError('Failed to fetch');
    if (down) return answer(down, { error: 'Not now' });
    if (headers['X-Headcount-User'] !== '1') return answer(401, { error: 'Another account is signed in' });
    const [, company, rest] = /^\/api\/company\/([^/]+)\/(.*)$/.exec(path), given = body ? JSON.parse(body) : null, mine = has[company];
    asked.push(company + ' ' + rest);
    if (failing.includes(rest)) return answer(500, { error: 'Something broke' });
    if (method === 'GET') return rest === 'conversation/C-5' && !mine.includes(rest) ? answer(403, { error: 'Not yours to read' }) : mine.includes(rest) ? answer(200, {}) : answer(404, { error: 'No such thing' });
    if (rest === 'tool/pr_get') return mine.some(one => one.startsWith('pr:')) ? answer(200, { ok: true, result: { status: 'pending', operation: 1 } }) : answer(400, { ok: false, error: 'No repository of this company' });
    if (rest === 'tool/forge_artifact_status') return answer(200, { ok: true, result: busy ? { status: 'pending', operation: 1 } : { status: 'ready', pull_request: {} } });
    return mine.includes(given.slug ?? given.request) ? answer(200, { ok: true, result: {} }) : answer(400, { ok: false, error: 'No such thing' });
  };
  const one = await clientOf(storage, window, { server: { id: 'P1', name: '' }, company: 'alpha', companyKey: 'u-alpha' }), other = await clientOf(storage, window, { server: { id: 'P1', name: '' }, company: 'beta', companyKey: 'u-beta' });
  const alpha = { id: 'alpha', layout: tabs('ticket/T-1', 'ticket/T-9', 'chat/@ada', 'chat/C-5', 'pr/owner/name#12'), read: { 'C-5': 3 }, unsent: { 'ticket/T-1': { w: [{ note: 'for alpha' }] }, 'ticket/T-9': { w: [{ note: 'not alpha\'s' }] } } };
  const beta = { id: 'beta', layout: tabs('ticket/T-1', 'ticket/T-9', 'kb/notes', 'kb/gone', 'decision/D-7', 'chat/C-5', 'pr/owner/name#12', 'settings/everything', 'chat/has space'), read: { 'C-5': 9 },
    unsent: { 'ticket/T-1': { w: [{ note: 'for beta' }] }, 'chat/C-5': { w: [{ note: 'not to be read' }] }, 'javascript:alert(1)': { w: [{ note: 'no' }] } } };
  const thereFor = (from, user = '1') => thereIn({ fetch: serve, user, company: from.id, addresses: namedIn(from, true), wait: async () => {}, within: 50 });
  const validIn = said => address => said.there.has(address) ? true : said.unsure.has(address) ? null : false;
  const shown = (client, key) => addresses(json(client.memory, keptName('layout', key))), typed = (client, key) => Object.entries(json(client.memory, keptName('unsent', key)) ?? {}).map(([address, by]) => [address, Object.values(by)[0][0].note]);

  // The first time the server fails for one of alpha's tickets, and GitHub does not tell of the pull request in time. Neither is known to be
  // gone: the rest comes, those two are not marked, and they come once the server can say.
  failing = ['ticket/T-1'];
  busy = true;
  const first = await thereFor(alpha);
  assert.deepEqual([[...first.there].sort(), [...first.unsure].sort()], [['chat/@ada', 'chat/C-5'], ['pr/owner/name#12', 'ticket/T-1']]);
  assert.deepEqual(bring({ memory: one.memory, from: alpha, to: 'u-alpha', copy, valid: validIn(first), text: true }), { tabs: 2, texts: 0, unsure: 3 });
  assert.deepEqual(shown(one, 'u-alpha'), ['chat/@ada', 'chat/C-5']);
  assert.deepEqual(json(one.memory, keptName('brought', 'u-alpha')), { [copy]: { tabs: ['ticket/T-9', 'chat/@ada', 'chat/C-5'], text: ['ticket/T-9'] } }, 'what the server could not say of is not marked');
  failing = [];
  busy = false;
  const inAlpha = await thereFor(alpha), inBeta = await thereFor(beta);
  assert.deepEqual([[...inAlpha.there].sort(), [...inAlpha.unsure]], [['chat/@ada', 'chat/C-5', 'pr/owner/name#12', 'ticket/T-1'], []]);
  assert.deepEqual([[...inBeta.there].sort(), [...inBeta.unsure]], [['decision/D-7', 'kb/notes', 'ticket/T-1', 'ticket/T-9'], []]);
  assert.ok(asked.includes('alpha ticket/T-9') && asked.includes('beta conversation/C-5') && asked.includes('beta tool/kb_read'), 'each company is asked of its own');
  assert.ok(!asked.some(what => /settings|space|javascript/.test(what)), 'what no address can name is not asked of anyone');
  assert.deepEqual(bring({ memory: one.memory, from: alpha, to: 'u-alpha', copy, valid: validIn(inAlpha), text: true }), { tabs: 2, texts: 1, unsure: 0 });
  assert.deepEqual(bring({ memory: other.memory, from: beta, to: 'u-beta', copy, valid: validIn(inBeta), text: true }), { tabs: 4, texts: 1, unsure: 0 });
  assert.deepEqual(shown(one, 'u-alpha'), ['chat/@ada', 'chat/C-5', 'ticket/T-1', 'pr/owner/name#12']);
  assert.deepEqual(shown(other, 'u-beta'), ['ticket/T-1', 'ticket/T-9', 'kb/notes', 'decision/D-7']);
  assert.deepEqual([json(one.memory, keptName('read', 'u-alpha')), json(other.memory, keptName('read', 'u-beta'))], [{ 'C-5': 3 }, { 'C-5': 9 }]);
  assert.deepEqual([typed(one, 'u-alpha'), typed(other, 'u-beta')], [[['ticket/T-1', 'for alpha']], [['ticket/T-1', 'for beta']]]);
  assert.deepEqual([json(one.memory, keptName('brought', 'u-alpha')), json(other.memory, keptName('brought', 'u-beta'))], [{ [copy]: { tabs: true, text: true } }, { [copy]: { tabs: true, text: true } }]);
  // All of it is settled now: a ticket that alpha gets later does not come, nor one that was closed since.
  has.alpha.push('ticket/T-9');
  one.memory.set(keptName('layout', 'u-alpha'), JSON.stringify(tabs('chat/@ada')));
  assert.deepEqual(bring({ memory: one.memory, from: alpha, to: 'u-alpha', copy, valid: validIn(await thereFor(alpha)), text: true }), { tabs: 0, texts: 0, unsure: 0 });
  assert.deepEqual(shown(one, 'u-alpha'), ['chat/@ada']);
  // A server that does not answer, fails, or is too busy says nothing certain of anything. One asked as another account refuses, and nothing is to be brought.
  for (down of ['away', 500, 502, 503, 429]) assert.deepEqual([[...(await thereFor(alpha)).there], (await thereFor(alpha)).unsure.size], [[], 5], String(down));
  down = null;
  await assert.rejects(thereFor(alpha, '2'), NotAsked);
}

// Two copies for one company. Each is marked by itself: the text of the first having come does not keep the second's back.
{
  const twice = await clientOf(storage, window, { server: { id: 'P1', name: '' }, company: 'gamma', companyKey: 'u-gamma' });
  const first = { id: 'gamma', layout: tabs('ticket/T-1'), read: null, unsent: { 'ticket/T-1': { w: [{ note: 'first' }] } } }, next = { id: 'gamma', layout: tabs('ticket/T-2'), read: null, unsent: { 'ticket/T-2': { w: [{ note: 'second' }] } } };
  assert.deepEqual(bring({ memory: twice.memory, from: first, to: 'u-gamma', copy: 'copy-1', valid, text: true }), { tabs: 1, texts: 1, unsure: 0 });
  assert.deepEqual(bring({ memory: twice.memory, from: next, to: 'u-gamma', copy: 'copy-2', valid }), { tabs: 1, texts: 0, unsure: 0 });
  assert.deepEqual(bring({ memory: twice.memory, from: next, to: 'u-gamma', copy: 'copy-2', valid, text: true }), { tabs: 0, texts: 1, unsure: 0 });
  assert.deepEqual(Object.keys(json(twice.memory, keptName('unsent', 'u-gamma'))), ['ticket/T-1', 'ticket/T-2']);
  assert.deepEqual(json(twice.memory, keptName('brought', 'u-gamma')), { 'copy-1': { tabs: true, text: true }, 'copy-2': { tabs: true, text: true } });
}

// A browser that does not keep what it is given, as one whose storage is full: it is said, nothing is marked as brought,
// and the next time brings it. A store does not say that it refused, so what was written is read back.
{
  const full = await clientOf(storage, window, { server: { id: 'P1', name: '' }, company: 'delta', companyKey: 'u-delta' });
  const refuses = (memory, refused) => ({ get: name => memory.get(name), set: (name, value) => { if (!refused(name)) memory.set(name, value); } });
  const from = { id: 'delta', layout: tabs('ticket/T-1'), read: { 'C-1': 2 }, unsent: { 'ticket/T-1': { w: [{ note: 'typed' }] } } };
  for (const part of ['layout', 'read', 'brought']) {
    assert.throws(() => bring({ memory: refuses(full.memory, name => name === keptName(part, 'u-delta')), from, to: 'u-delta', copy: 'copy-3', valid }), NotKept, part);
    assert.equal(full.memory.get(keptName('brought', 'u-delta')), null, part + ': nothing is marked');
  }
  assert.deepEqual(bring({ memory: full.memory, from, to: 'u-delta', copy: 'copy-3', valid }), { tabs: 0, texts: 0, unsure: 0 }, 'the tabs had come before the store refused; now the part is marked');
  assert.deepEqual(addresses(json(full.memory, keptName('layout', 'u-delta'))), ['ticket/T-1']);
  assert.deepEqual(json(full.memory, keptName('brought', 'u-delta')), { 'copy-3': { tabs: true } });
  assert.throws(() => bring({ memory: refuses(full.memory, name => name === keptName('unsent', 'u-delta')), from, to: 'u-delta', copy: 'copy-3', valid, text: true }), NotKept);
  assert.deepEqual(json(full.memory, keptName('brought', 'u-delta')), { 'copy-3': { tabs: true } }, 'the text is not marked as brought');
  assert.deepEqual(bring({ memory: full.memory, from, to: 'u-delta', copy: 'copy-3', valid, text: true }), { tabs: 0, texts: 1, unsure: 0 });
  assert.throws(() => bringChoices(refuses(full.memory, () => true), { theme: 'dark' }), NotKept);
}

// How it looked comes back only where nothing was chosen since.
assert.equal(bringChoices(after.memory, found.choices), true);
assert.deepEqual(json(after.memory, keptName('choices')), { theme: 'dark', mode: 'team' });
after.memory.set(keptName('choices'), JSON.stringify({ theme: 'light' }));
assert.equal(bringChoices(after.memory, found.choices), false);
assert.deepEqual(json(after.memory, keptName('choices')), { theme: 'light' });

// Nothing of a sign-in, and no change whose outcome is not known, is ever in a copy.
assert.ok(unanswered > 0 && !JSON.stringify(found).includes('headcount.writes') && !JSON.stringify(found).includes('session'));

// A long copy seals and opens: text with pictures may run to a million letters.
const long = { ...what, companies: [{ ...headcount, unsent: { 'chat/@walter': { w1: [{ note: 'x'.repeat(1_200_000) }] } } }] };
const longCode = newCode(sealing), longCopy = await keep(sealing, storage, longCode, long);
assert.equal((await opened(sealing, storage, longCode))[0].companies[0].unsent['chat/@walter'].w1[0].note.length, 1_200_000);
discard(storage, longCopy);
console.log('kept-workspace: ok');
