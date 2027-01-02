// The relay on its own: what reaches the server, what reaches the page, and what never does.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ServerChanged, SignInRequired } from '../../src/web/core/identity.js';
import * as core from '../../src/web/core/session.js';
import { hostOf, pageHost, pageOf, serverNamedAt, serverOrigin } from '../src/addresses.js';
import { createFiles } from '../src/files.js';
import { startedByInstaller } from '../src/installer.js';
import { createRelay } from '../src/relay.js';
import { createVault } from '../src/vault.js';

const ORIGIN = 'https://serve.example';
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
/** A server with one user, that remembers each request asked of it. */
function setUp({ available = true, grantAfter = 0, answer = () => json({ said: 'hello' }) } = {}) {
  const asked = [], kept = new Map();
  let issued = 0;
  const vault = { available, getItem: key => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value); }, removeItem: key => { kept.delete(key); } };
  const fetch = async (url, init = {}) => {
    asked.push({ url, ...init });
    const path = new URL(url).pathname, body = path.startsWith('/api/auth/') && init.body ? JSON.parse(init.body) : null;
    if (path === '/api/auth/status') return json({ bootstrapped: true, remember_allowed: true });
    if (path === '/api/auth/login' && grantAfter) await new Promise(resolve => setTimeout(resolve, grantAfter));   // granted whether or not anyone still waits
    if (path === '/api/auth/login') return body.password !== 'right' ? json({ error: 'Not known' }, 401)
      : json({ token: 'secret-' + ++issued, expires_at: new Date(Date.now() + 3600e3).toISOString(), ...(body.remember ? { refresh_token: 'refresh-' + issued } : {}) });
    if (path === '/api/auth/setup') return body.company === 'Taken' ? json({ error: 'Set up already' }, 409) : json({ token: 'secret-' + ++issued, refresh_token: 'refresh-' + issued, expires_at: new Date(Date.now() + 3600e3).toISOString() });
    if (path === '/api/auth/refresh') return json({ token: 'secret-' + ++issued, refresh_token: 'refresh-' + issued, expires_at: new Date(Date.now() + 3600e3).toISOString() });
    return answer(url, init);
  };
  let ids = 0;
  const make = () => createRelay({ core, origin: ORIGIN, fetch, vault, newId: () => 'id-' + ++ids });
  const ask = (relay, path, body, headers = {}) => relay.answer(new Request('app://page' + path, body === undefined ? { headers } : { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } }));
  /** A relay that somebody is signed in to: without a sign-in a server is asked only how to sign in. */
  const inUse = async () => { const relay = make(); await ask(relay, '/api/auth/login', { login: 'ada', password: 'right' }); return relay; };
  return { asked, kept, make, ask, fetch, inUse };
}
const said = async response => JSON.stringify([...response.headers]) + await response.text();

test('signing in tells the page only that it worked; the credential goes with what it asks after', async () => {
  const { asked, make, ask } = setUp(), relay = make();
  const signedIn = await ask(relay, '/api/auth/login', { login: 'ada', password: 'right', remember: true });
  assert.equal(signedIn.status, 200);
  assert.doesNotMatch(await said(signedIn.clone()), /secret|refresh/);
  assert.deepEqual(await signedIn.json(), { ok: true, remembered: true });
  assert.equal((await (await ask(setUp({ available: false }).make(), '/api/auth/login', { login: 'ada', password: 'right', remember: true })).json()).remembered, false);
  const answer = await ask(relay, '/api/state?since=4', undefined, { 'x-headcount-user': '7', authorization: 'Bearer forged', cookie: 'a=b', 'x-other': 'no' });
  assert.deepEqual(await answer.json(), { said: 'hello' });
  const last = asked.at(-1);
  assert.equal(last.url, ORIGIN + '/api/state?since=4');
  assert.deepEqual(last.headers, { 'x-headcount-user': '7', authorization: 'Bearer secret-1' });
  assert.ok(asked.every(one => one.redirect === 'error' && one.credentials === 'omit' && one.url.startsWith(ORIGIN + '/')));
});

test('what the server says it is called is heard as the page is told it, and not kept past the sign-in', async () => {
  let name = 'North';
  const { make, ask } = setUp({ answer: url => json(url.endsWith('/api/auth/me') ? { id: 7, server: { id: 'one', name } } : { server: { name: 'Elsewhere' } }) }), relay = make();
  const heard = async path => { const told = await (await ask(relay, path)).json(); await new Promise(setImmediate); return [told.server.name, relay.name()]; };
  assert.equal(relay.name(), '');
  await ask(relay, '/api/auth/login', { login: 'ada', password: 'right' });
  assert.deepEqual(await heard('/api/auth/me'), ['North', 'North']);
  assert.deepEqual(await heard('/api/state'), ['Elsewhere', 'North'], 'another answer named it');
  name = 'Northern';
  assert.deepEqual(await heard('/api/auth/me'), ['Northern', 'Northern'], 'a new name was not heard');
  name = 7;
  assert.deepEqual(await heard('/api/auth/me'), [7, ''], 'what is no text was taken for a name');
  name = 'North';
  await heard('/api/auth/me');
  await ask(relay, '/api/auth/logout', {});
  assert.equal(relay.name(), '');
});

test('what an ended sign-in is told late does not name the server', async () => {
  let name = 'Before', holding = true, release;
  const held = new Promise(resolve => { release = resolve; });
  const { make, ask } = setUp({ answer: async () => { const said = json({ id: 7, server: { id: 'one', name } }); if (holding) { holding = false; await held; } return said; } }), relay = make();
  const signIn = () => ask(relay, '/api/auth/login', { login: 'ada', password: 'right' });
  await signIn();
  const late = ask(relay, '/api/auth/me').then(answer => answer.json(), () => null);   // answered only after the next sign-in
  await new Promise(setImmediate);
  await ask(relay, '/api/auth/logout', {});
  await signIn();
  name = 'Now';
  await (await ask(relay, '/api/auth/me')).json();
  await new Promise(setImmediate);
  assert.equal(relay.name(), 'Now');
  release();
  await late;
  await new Promise(setImmediate);
  assert.equal(relay.name(), 'Now', 'the server is called as a sign-in that ended was told');
});

test('a wrong password is said as the server said it', async () => {
  const { make, ask } = setUp();
  const refused = await ask(make(), '/api/auth/login', { login: 'ada', password: 'wrong' });
  assert.equal(refused.status, 401);
  assert.deepEqual(await refused.json(), { error: 'Not known' });
});

test('setting up a new server is a sign-in like any other', async () => {
  const { asked, kept, make, ask } = setUp(), relay = make(), words = { company: 'North', name: 'Ada', username: 'ada', password: 'long enough for this', remember: true };
  const refused = await ask(relay, '/api/auth/setup', { ...words, company: 'Taken' });
  assert.deepEqual([refused.status, await refused.json()], [409, { error: 'Set up already' }]);
  const done = await ask(relay, '/api/auth/setup', { ...words, mode: 'cookie', other: 1 });
  assert.equal(done.status, 200);
  assert.doesNotMatch(await said(done), /secret|refresh/);
  assert.deepEqual(JSON.parse(asked.at(-1).body), { ...words, mode: 'token' });
  assert.equal(kept.size, 1);
  await ask(relay, '/api/state');
  assert.equal(asked.at(-1).headers.authorization, 'Bearer secret-1');
  const before = asked.length;
  assert.equal((await ask(relay, '/api/auth/setup')).status, 404, 'it is only ever posted');
  assert.equal(asked.length, before);
});

test('a file reaches the server as it is', async () => {
  const { asked, inUse } = setUp(), bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
  const answer = await (await inUse()).answer(new Request('app://page/api/serve/update/upload', { method: 'POST', body: bytes, headers: { 'content-type': 'application/octet-stream' } }));
  assert.equal(answer.status, 200);
  assert.deepEqual(new Uint8Array(asked.at(-1).body), bytes);
  assert.equal(asked.at(-1).headers['content-type'], 'application/octet-stream');
});

test('without a sign-in a server is asked only how to sign in', async () => {
  const { asked, make, ask } = setUp(), relay = make();
  for (const path of ['/api/state', '/api/auth/me', '/api/company/acme/state']) assert.equal((await ask(relay, path)).status, 401);
  assert.equal((await ask(relay, '/api/company/acme/tool/ticket_note', { text: 'a' })).status, 401);
  assert.deepEqual(asked, []);
  assert.equal((await ask(relay, '/api/auth/status')).status, 200);
  assert.deepEqual(asked.map(one => new URL(one.url).pathname), ['/api/auth/status']);
});

test('a page cannot ask for a credential to be renewed', async () => {
  const { asked, make, ask } = setUp();
  assert.equal((await ask(make(), '/api/auth/refresh', { refresh_token: 'x' })).status, 404);
  assert.equal(asked.length, 0);
});

test('what the server sets for a browser does not reach the page', async () => {
  const { inUse, ask } = setUp({ answer: () => json({}, 200, { 'set-cookie': 'headcount_session=1', 'x-inner': '1', 'retry-after': '3' }) });
  const answer = await ask(await inUse(), '/api/state');
  assert.deepEqual([...answer.headers.keys()].sort(), ['content-security-policy', 'content-type', 'retry-after', 'x-content-type-options']);
});

test('what a server answers can be read and never run', async () => {
  let type = null;
  const { inUse, ask } = setUp({ answer: () => new Response('<script>1</script>', { headers: type ? { 'content-type': type } : {} }) }), relay = await inUse();
  const told = async given => { type = given; const answer = await ask(relay, '/api/x'); assert.equal(await answer.text(), '<script>1</script>'); assert.match(answer.headers.get('content-security-policy'), /default-src 'none'; sandbox/); return answer.headers.get('content-type'); };
  for (const active of ['text/html', 'Text/HTML; charset=utf-8', 'application/xhtml+xml', 'text/xml', 'text/javascript', 'application/ecmascript', 'text/css', 'application/wasm']) assert.equal(await told(active), 'text/plain; charset=utf-8', active);
  for (const data of ['application/json', 'text/event-stream; charset=utf-8', 'image/png', 'image/svg+xml', 'text/plain', 'application/octet-stream']) assert.equal(await told(data), data);
});

test('a relay that is closed signs out, ends what is under way and answers nothing more', async () => {
  const { asked, kept, make, ask } = setUp({ answer: (url, init) => url.endsWith('/logout') ? json({}) : new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason))) });
  const relay = make();
  await ask(relay, '/api/auth/login', { login: 'ada', password: 'right', remember: true });
  const waiting = assert.rejects(ask(relay, '/api/slow'));
  await new Promise(resolve => setImmediate(resolve));
  await relay.close();
  await waiting;
  assert.equal(asked.at(-1).url, ORIGIN + '/api/auth/logout');
  assert.equal(asked.at(-1).headers.authorization, 'Bearer secret-1');
  assert.equal(kept.size, 0);
  await assert.rejects(ask(relay, '/api/state'));
  // One that was never used since the app started forgets what was remembered all the same.
  await ask(make(), '/api/auth/login', { login: 'ada', password: 'right', remember: true });
  assert.equal(kept.size, 1);
  await make().close();
  assert.equal(kept.size, 0);
});

test('a sign-in under way when the relay closes leaves nothing behind', async () => {
  // Its words have not all come yet: it is never asked of the server.
  const { asked, kept, make } = setUp(), relay = make();
  let finish;
  const body = new ReadableStream({ start(controller) { finish = () => { controller.enqueue(new TextEncoder().encode(JSON.stringify({ login: 'ada', password: 'right', remember: true }))); controller.close(); }; } });
  const late = assert.rejects(relay.answer(new Request('app://page/api/auth/login', { method: 'POST', body, duplex: 'half' })), /No longer in use/);
  await relay.close();
  finish();
  await late;
  assert.ok(!asked.some(one => one.url.endsWith('/login')));
  assert.equal(kept.size, 0);
  // The server grants it while the relay closes: it is signed out of.
  const second = setUp({ grantAfter: 20 }), other = second.make(), granted = second.ask(other, '/api/auth/login', { login: 'ada', password: 'right', remember: true });
  await new Promise(resolve => setTimeout(resolve, 5));
  await other.close();
  await granted;
  assert.deepEqual([second.asked.at(-1).url, second.asked.at(-1).headers.authorization], [ORIGIN + '/api/auth/logout', 'Bearer secret-1']);
  assert.equal(second.kept.size, 0);
  const before = second.asked.length;
  await assert.rejects(second.ask(other, '/api/auth/login', { login: 'ada', password: 'right', remember: true }));
  assert.equal(second.asked.length, before);
});

test('a remembered sign-in outlives the app and ends with signing out; an ordinary one does neither', async () => {
  const { asked, kept, make, ask } = setUp();
  const first = make();
  await ask(first, '/api/auth/login', { login: 'ada', password: 'right', remember: false });
  assert.equal(kept.size, 0, 'an ordinary sign-in is written nowhere');
  await ask(make(), '/api/state');
  assert.equal(asked.at(-1).headers.authorization, undefined, 'and a new start does not have it');
  await ask(first, '/api/auth/login', { login: 'ada', password: 'right', remember: true });
  assert.equal(kept.size, 1);
  const again = make();
  await ask(again, '/api/state');
  assert.equal(asked.at(-1).headers.authorization, 'Bearer secret-2');
  assert.equal((await ask(again, '/api/auth/logout', {})).status, 200);
  assert.equal(kept.size, 0);
});

test('without encryption nothing is offered to be remembered, or is', async () => {
  const { kept, make, ask } = setUp({ available: false }), relay = make();
  assert.equal((await (await ask(relay, '/api/auth/status')).json()).remember_allowed, false);
  await ask(relay, '/api/auth/login', { login: 'ada', password: 'right', remember: true });
  assert.equal(kept.size, 0);
});

test('a server that says nothing before a sign-in is told of as silent, and signed in to', async () => {
  const { ask } = setUp(), failed = { status: null, login: null };
  const closed = new Error('net::ERR_EMPTY_RESPONSE'), nowhere = new Error('net::ERR_NAME_NOT_RESOLVED');
  const server = setUp();
  const relay = createRelay({ core, origin: ORIGIN, vault: { available: false }, newId: () => 'id', mayBeSilent: error => error !== nowhere,
    fetch: async (url, init) => { const why = failed[url.split('/').at(-1)]; if (why) throw why; return server.fetch(url, init); } });
  failed.status = closed;
  assert.deepEqual(await (await ask(relay, '/api/auth/status')).json(), { bootstrapped: true, remember_allowed: false, silent: true, signed_in: false });
  failed.login = closed;
  await assert.rejects(ask(relay, '/api/auth/login', { login: 'ada', password: 'right' }), 'no answer is no answer for the page either');
  failed.login = null;
  assert.equal((await ask(relay, '/api/auth/login', { login: 'ada', password: 'right' })).status, 200);
  assert.equal((await (await ask(relay, '/api/auth/status')).json()).signed_in, true);
  failed.status = nowhere;
  await assert.rejects(ask(relay, '/api/auth/status'), 'an address with no server is not a silent one');
});

test('a server that leaves the connection open holds nothing up for long', async t => {
  // Long waits pass a hundred times as fast here.
  const wait = globalThis.setTimeout;
  globalThis.setTimeout = (run, ms = 0) => wait(run, ms >= 5000 ? ms / 100 : ms);
  t.after(() => { globalThis.setTimeout = wait; });
  let stalls = [];
  const server = setUp(), { kept, ask } = server;
  const make = () => createRelay({ core, origin: ORIGIN, newId: () => 'id', vault: { available: true, getItem: key => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value); }, removeItem: key => { kept.delete(key); } },
    fetch: (url, init) => stalls.includes(url.split('/').at(-1)) ? new Promise((_, fail) => { init.signal.throwIfAborted(); init.signal.addEventListener('abort', () => fail(init.signal.reason)); }) : server.fetch(url, init) });
  await ask(make(), '/api/auth/login', { login: 'ada', password: 'right', remember: true });
  // The app starts with a remembered sign-in that is due to be renewed.
  const [[key, value]] = kept;
  kept.set(key, JSON.stringify({ ...JSON.parse(value), expires_at: new Date(Date.now() + 1000).toISOString() }));
  stalls = ['status', 'refresh', 'login'];
  const relay = make();
  assert.deepEqual(await (await ask(relay, '/api/auth/status')).json(), { bootstrapped: true, remember_allowed: true, silent: true, signed_in: true });
  assert.equal((await ask(relay, '/api/auth/me')).status, 200, 'it goes on with the sign-in it has');
  assert.equal(server.asked.at(-1).headers.authorization, 'Bearer secret-1');
  await assert.rejects(ask(relay, '/api/auth/login', { login: 'ada', password: 'right' }));
  // The page gives up what takes it too long, and it is given up here too.
  stalls = ['me', 'refresh'];
  const given = new AbortController(), late = assert.rejects(relay.answer(new Request('app://page/api/auth/me', { signal: given.signal })));
  given.abort();
  await late;
  stalls = ['logout', 'refresh'];
  assert.equal((await ask(relay, '/api/auth/logout', {})).status, 200);
  assert.equal(kept.size, 0);
});

test('two requests that find the sign-in spent renew it once', async () => {
  const { asked, make, ask } = setUp({ answer: (url, init) => init.headers.authorization === 'Bearer secret-1' ? json({ error: 'spent' }, 401) : json({ ok: true }) });
  const relay = make();
  await ask(relay, '/api/auth/login', { login: 'ada', password: 'right', remember: true });
  const answers = await Promise.all([ask(relay, '/api/a'), ask(relay, '/api/b')]);
  assert.deepEqual(answers.map(one => one.status), [200, 200]);
  assert.equal(asked.filter(one => one.url.endsWith('/refresh')).length, 1);
});

/**
 * Two servers that know nothing of each other, each with user 1 under the same name, and a vault they are both kept in.
 * Each issues credentials that say whose they are, refuses any other, and remembers what was asked of it: the path, and
 * whether the credential that came was its own. `hold(origin, path)` keeps answers to that path back until it is let go.
 */
function twoServers() {
  const kept = new Map(), vault = { available: true, getItem: key => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value); }, removeItem: key => { kept.delete(key); } };
  const held = new Map(), ended = { a: [], b: [] };
  const servers = Object.fromEntries(['a', 'b'].map(name => {
    const origin = `https://${name}.example`, asked = [], spent = new Set();
    let issued = 0, ids = 0, revoked = false;
    const pair = (who, remember = true) => ({ token: `${name}-${who}-token-${++issued}`, expires_at: new Date(Date.now() + 3600e3).toISOString(), ...(remember ? { refresh_token: `${name}-${who}-refresh-${issued}` } : {}) });
    const fetch = async (url, init = {}) => {
      assert.ok(url.startsWith(origin + '/'), 'asked of its own server only');
      const path = url.slice(origin.length), body = path.startsWith('/api/auth/') && init.body ? JSON.parse(init.body) : null;
      const came = init.headers?.authorization?.slice(7) ?? body?.refresh_token ?? null;
      asked.push({ path, own: came === null ? null : came.startsWith(name + '-'), came });
      await held.get(origin + path)?.wait;
      if (path === '/api/auth/status') return json({ bootstrapped: true, remember_allowed: true });
      if (path === '/api/auth/login') return body.password !== name + '-' + body.login ? json({ error: 'Not known' }, 401) : json(pair(body.login, body.remember));
      if (path === '/api/auth/refresh') return revoked || spent.has(came) || !came?.startsWith(name + '-') ? json({ error: 'spent' }, 401) : (spent.add(came), json(pair(came.split('-')[1])));
      if (path === '/api/auth/logout') return json({});
      return revoked || !came?.startsWith(name + '-') || spent.has(came) ? json({ error: 'Sign in' }, 401) : json({ from: name, as: came.split('-')[1] });
    };
    const relay = createRelay({ core, origin, fetch, vault, newId: () => `${name}-id-${++ids}`, ended: how => ended[name].push(how) });
    return [name, { origin, asked, relay, spend: () => { for (const one of asked) if (one.came) spent.add(one.came); }, revoke: () => { revoked = true; } }];
  }));
  const hold = (origin, path) => { let go; held.set(origin + path, { wait: new Promise(resolve => { go = resolve; }) }); return () => { held.delete(origin + path); go(); }; };
  const ask = (relay, path, body) => relay.answer(new Request('app://page' + path, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }));
  return { ...servers, kept, ended, hold, ask };
}

test('two servers with the same user share no sign-in: each is asked with its own, renews its own and ends alone', async () => {
  const { a, b, kept, ended, ask } = twoServers();
  await ask(a.relay, '/api/auth/login', { login: 'ada', password: 'a-ada', remember: true });
  await ask(b.relay, '/api/auth/login', { login: 'ada', password: 'b-ada', remember: true });
  assert.deepEqual([...kept.keys()].sort(), [core.credentialsKey(a.origin), core.credentialsKey(b.origin)]);
  assert.deepEqual([await (await ask(a.relay, '/api/state')).json(), await (await ask(b.relay, '/api/state')).json()], [{ from: 'a', as: 'ada' }, { from: 'b', as: 'ada' }]);
  // Both sign-ins are spent at the same moment, with requests of each under way.
  a.spend(); b.spend();
  const answers = await Promise.all([ask(a.relay, '/api/one'), ask(b.relay, '/api/one'), ask(a.relay, '/api/two'), ask(b.relay, '/api/two')]);
  assert.deepEqual(await Promise.all(answers.map(one => one.json())), [{ from: 'a', as: 'ada' }, { from: 'b', as: 'ada' }, { from: 'a', as: 'ada' }, { from: 'b', as: 'ada' }]);
  for (const one of [a, b]) assert.equal(one.asked.filter(({ path }) => path === '/api/auth/refresh').length, 1, 'each renews once');
  // One of them refuses the sign-in from now on: that one ends and is forgotten, and the other goes on.
  b.revoke();
  assert.equal((await ask(b.relay, '/api/state')).status, 401);
  assert.deepEqual([[...kept.keys()], ended.b, ended.a], [[core.credentialsKey(a.origin)], [{ byPerson: false }], []]);
  assert.deepEqual(await (await ask(a.relay, '/api/state')).json(), { from: 'a', as: 'ada' });
  // Signing out of the other leaves nothing of it either, and no server was ever shown a credential of the other.
  await ask(a.relay, '/api/auth/logout', {});
  assert.deepEqual([kept.size, ended.a, ended.b.length], [0, [{ byPerson: true }], 1]);
  for (const one of [a, b]) assert.ok(one.asked.every(({ own }) => own !== false));
});

test('a renewal and a change that are answered after a sign-out and another sign-in touch neither', async () => {
  const { a, b, kept, hold, ask } = twoServers();
  await ask(a.relay, '/api/auth/login', { login: 'ada', password: 'a-ada', remember: true });
  await ask(b.relay, '/api/auth/login', { login: 'ada', password: 'b-ada', remember: true });
  const before = b.asked.length, ofB = kept.get(core.credentialsKey(b.origin));
  // A change is under way, and a renewal for a second one, when the person signs out and someone else signs in.
  const letChange = hold(a.origin, '/api/change'), change = ask(a.relay, '/api/change', { text: 'from ada' });
  await new Promise(resolve => setImmediate(resolve));
  a.spend();
  const letRenew = hold(a.origin, '/api/auth/refresh'), second = ask(a.relay, '/api/second', { text: 'from ada too' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(a.asked.at(-1).path, '/api/auth/refresh');
  const out = ask(a.relay, '/api/auth/logout', {});
  await new Promise(resolve => setImmediate(resolve));
  letRenew(); letChange();
  await out;
  const [first, other] = await Promise.all([change, second]);
  assert.deepEqual([first.status, other.status], [401, 401], 'neither was carried out');
  assert.equal(kept.has(core.credentialsKey(a.origin)), false, 'the renewal that came late restored nothing');
  await ask(a.relay, '/api/auth/login', { login: 'bo', password: 'a-bo', remember: true });
  assert.deepEqual(await (await ask(a.relay, '/api/state')).json(), { from: 'a', as: 'bo' });
  assert.match(kept.get(core.credentialsKey(a.origin)), /a-bo-refresh/);
  assert.doesNotMatch(kept.get(core.credentialsKey(a.origin)), /ada/);
  assert.ok(a.asked.filter(({ path }) => path === '/api/change' || path === '/api/second').every(({ came }) => came.includes('-ada-')), 'what ada asked went with nothing of bo');
  // The other server saw none of it, and its sign-in is as it was.
  assert.deepEqual([b.asked.length, kept.get(core.credentialsKey(b.origin))], [before, ofB]);
  assert.deepEqual(await (await ask(b.relay, '/api/state')).json(), { from: 'b', as: 'ada' });
});

test('an address is taken only where a password may be sent to it', () => {
  assert.equal(serverOrigin(' https://serve.example/some/page '), 'https://serve.example');
  assert.equal(serverOrigin('http://127.0.0.1:4780/'), 'http://127.0.0.1:4780');
  for (const bad of ['http://serve.example', 'http://localhost.example', 'ftp://serve.example', 'file:///c:/x', 'serve.example', '']) assert.throws(() => serverOrigin(bad), bad);
  assert.notEqual(hostOf('https://a.example'), hostOf('https://b.example'));
  assert.equal(pageHost(pageOf('https://a.example') + '?x#y'), hostOf('https://a.example'));
  for (const not of ['https://a.example/app/', 'app://headcount/api/page', 'app://headcount/app/main.js', 'app://headcount/app', 'about:blank', undefined]) assert.equal(pageHost(not), null, not);
});

test('a web client names its server, and only one that a person could have named there', async () => {
  const asked = [], says = (body, status) => (url, init) => { asked.push([url, init.redirect, init.credentials]); return Promise.resolve(typeof body === 'string' ? new Response(body, { status }) : json(body, status)); };
  const named = (address, from = 'https://name.example') => serverNamedAt(from, says({ address }));
  assert.equal(await named('https://name.example:4780'), 'https://name.example:4780');
  assert.deepEqual(asked, [['https://name.example/app/server.json', 'error', 'omit']]);
  assert.equal(await named('http://127.0.0.1:4780', 'http://127.0.0.1:80'), 'http://127.0.0.1:4780');
  for (const bad of ['http://name.example:4780', 'http://127.0.0.1:4780', 'https://127.0.0.1:4780', 'https://localhost', 'https://serve.localhost', 'https://[::1]', 'file:///c:/x', '', undefined]) assert.equal(await named(bad), null, bad);
  assert.equal(await serverNamedAt('https://name.example', says('<!doctype html>')), null);
  assert.equal(await serverNamedAt('https://name.example', says({ address: 'https://name.example:4780' }, 404)), null);
  assert.equal(await serverNamedAt('https://name.example', () => Promise.reject(new Error('net::ERR_FAILED'))), null);
});

test('only the interface and its core are given as files', async () => {
  const files = createFiles(join(import.meta.dirname, '..', '..', 'src', 'web'));
  const page = await files('/app/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'; script-src 'self'/);
  assert.equal((await files('/core/session.js')).status, 200);
  for (const path of ['/index.html', '/app/../index.html', '/app/%2e%2e/index.html', '/app/..%2f..%2f..%2fpackage.json', '/app/%', '/app/none.js', '/app/live']) assert.equal((await files(path)).status, 404, path);
});

test('the vault writes nothing in the open, and leaves no file behind when it is empty', () => {
  const folder = mkdtempSync(join(tmpdir(), 'headcount-vault-')), file = join(folder, 'in', 'sign-ins.json');
  const turned = text => [...text].reverse().join('');
  const safeStorage = { isEncryptionAvailable: () => true, encryptString: text => Buffer.from(turned(text)), decryptString: bytes => turned(bytes.toString()) };
  try {
    const vault = createVault({ file, safeStorage });
    vault.setItem('one', 'a secret');
    assert.doesNotMatch(readFileSync(file, 'utf8'), /a secret/);
    assert.equal(createVault({ file, safeStorage }).getItem('one'), 'a secret');
    vault.removeItem('one');
    assert.equal(existsSync(file), false);
    const plain = createVault({ file, safeStorage: { ...safeStorage, getSelectedStorageBackend: () => 'basic_text' } });
    assert.equal(plain.available, false);
    assert.throws(() => plain.setItem('one', 'x'));
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('the installer has its shortcuts made and removed, and the app does not open', () => {
  const ran = [], run = (program, args) => { ran.push(args); return { on: (name, act) => { if (name === 'close') act(); } }; };
  let ended = 0;
  const started = word => startedByInstaller({ platform: 'win32', argv: ['Headcount.exe', word], execPath: 'C:\\apps\\app-1\\Headcount.exe' }, () => { ended += 1; }, run);
  assert.equal(started('--squirrel-install'), true);
  assert.equal(started('--squirrel-uninstall'), true);
  assert.equal(started('--squirrel-obsolete'), true);
  assert.equal(ended, 3);
  assert.equal(started('--squirrel-firstrun'), false, 'the first start after installing opens the app');
  assert.equal(started(undefined), false);
  assert.deepEqual(ran.map(([one]) => one.split('=')[0]), ['--createShortcut', '--removeShortcut']);
});

test('which sign-in is held is told by a number that is another after each sign-in and sign-out, and by none where there is none', async () => {
  const { asked, kept, fetch } = setUp();
  let began = 0, ended = 0, ids = 0;
  const make = () => createRelay({ core, origin: ORIGIN, fetch, vault: { available: true, getItem: key => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value); }, removeItem: key => { kept.delete(key); } },
    newId: () => 'id-' + ++ids, began: () => began++, ended: () => ended++ });
  const ask = (relay, path, body) => relay.answer(new Request('app://page' + path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }));
  const relay = make();
  assert.equal(relay.signedIn(), null);
  assert.equal((await ask(relay, '/api/auth/login', { login: 'ada', password: 'wrong' })).status, 401);
  assert.deepEqual([relay.signedIn(), began], [null, 0]);
  await ask(relay, '/api/auth/login', { login: 'ada', password: 'right', remember: true });
  const first = relay.signedIn();
  assert.deepEqual([typeof first, began, ended], ['number', 1, 0]);
  await ask(relay, '/api/auth/logout', {});
  assert.deepEqual([relay.signedIn(), began, ended], [null, 1, 1]);
  await ask(relay, '/api/auth/login', { login: 'ada', password: 'right', remember: true });
  assert.deepEqual([typeof relay.signedIn(), relay.signedIn() !== first, began], ['number', true, 2]);
  // One the app remembered is held from the start, with no sign-in made; and none is held once the relay is closed.
  const later = make();
  assert.equal(typeof later.signedIn(), 'number');
  await later.close();
  assert.equal(later.signedIn(), null);
  assert.ok(asked.length > 0);
});

/**
 * A server that says which one it is: `id`, or null for one that has none, or what `says` has for the token it is asked
 * with. It knows the tokens it gave out. `whoHolds` holds back who is signed in, for the token `heldFor` or for all. `asked` is every
 * path asked of it, `under` what was asked of a company with the token it came under, `kept` what the app keeps for it from one start to the next, and `due` the app's note that it turned out
 * to be another. relay() is the app started once more: a relay that finds what was kept.
 */
function namedServer(id, sameServer = true) {
  const server = { id, who: 7, asked: [], under: [], kept: new Map(), due: false, refuses: false, lasts: 3600e3, hold: null, silentOn: null, holds: null, parting: null, whoHolds: null, heldFor: null, says: {}, silentFor: null, began: 0 };
  const live = new Set();
  let issued = 0, ids = 0;
  const grant = remember => { const n = ++issued; live.add('t' + n); return json({ token: 't' + n, expires_at: new Date(Date.now() + server.lasts).toISOString(), ...(remember ? { refresh_token: 'r' + n } : {}), ...(server.id ? { server_id: server.id } : {}) }); };
  const fetch = async (url, init = {}) => {
    const path = new URL(url).pathname, bearer = init.headers?.authorization?.slice(7) ?? null;
    server.asked.push(path);
    if (path === '/api/auth/status') return json({ bootstrapped: true, remember_allowed: true });
    if (path === '/api/auth/login') return grant(JSON.parse(init.body).remember);
    if (path === '/api/auth/refresh') { await server.hold; return server.refuses ? json({ error: 'Ended' }, 401) : grant(true); }
    if (path === '/api/auth/logout') { await server.parting; live.delete(bearer); return json({}); }
    if (server.refuses || !live.has(bearer)) return json({ error: 'Sign in required.' }, 401);
    if (path === '/api/auth/me' && (!server.heldFor || server.heldFor === bearer)) await server.whoHolds;
    if (path === '/api/auth/me' && server.silentOn && (!server.silentFor || server.silentFor === bearer)) { if (server.silentOn === 'lost') throw new TypeError('fetch failed'); return json({ error: 'Not now' }, 500); }
    if (path === '/api/auth/me') { const id = server.says[bearer] ?? server.id; return json({ id: server.who, ...(id ? { server: { id, name: 'Named' } } : {}) }); }
    // What it answers may be held back: it is given, or the asking is given up, whichever comes first.
    server.under.push(`${path} ${bearer}`);
    if (server.holds) await (server.deaf ? server.holds : Promise.race([server.holds, new Promise((_, gone) => init.signal?.addEventListener('abort', () => gone(init.signal.reason)))]));
    return json({ said: 'hello for ' + bearer });
  };
  const vault = { available: true, getItem: key => server.kept.get(key) ?? null, setItem: (key, value) => { server.kept.set(key, value); }, removeItem: key => { server.kept.delete(key); } };
  server.relay = () => createRelay({ core: { ...core, ServerChanged, SignInRequired }, origin: ORIGIN, fetch, vault, newId: () => 'id-' + ++ids, sameServer, began: () => server.began++, verify: { due: () => server.due, set: is => { server.due = is; } } });
  server.ask = (relay, path, body) => relay.answer(new Request('app://page' + path, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }));
  server.keptOne = () => JSON.parse([...server.kept.values()][0]);
  /** Signs in to be remembered, as in an earlier run, and forgets what was asked for it. */
  server.signedIn = async () => { assert.equal((await server.ask(server.relay(), '/api/auth/login', { login: 'ada', password: 'right', remember: true, verified: true })).status, 200); server.asked.length = 0; };
  return server;
}

test('a sign-in kept from an earlier run is answered for by its server before anything is asked with it', async () => {
  const server = namedServer('one'), first = server.relay();
  // One made in this run is the server's own word: it is asked whom it is for, and what is asked after goes out at once.
  assert.deepEqual(await (await server.ask(first, '/api/auth/login', { login: 'ada', password: 'right', remember: true })).json(), { ok: true, remembered: true });
  assert.equal((await server.ask(first, '/api/company/acme/state')).status, 200);
  assert.deepEqual(server.asked, ['/api/auth/login', '/api/auth/me', '/api/company/acme/state']);
  assert.deepEqual([server.kept.size, server.keptOne().person], [1, 7]);
  // Started again: the server is first asked who is signed in, which says which server it is, and then what was asked. Once.
  server.asked.length = 0;
  const again = server.relay();
  assert.deepEqual(await (await server.ask(again, '/api/company/acme/state')).json(), { said: 'hello for t1' });
  assert.deepEqual(server.asked, ['/api/auth/me', '/api/company/acme/state']);
  await server.ask(again, '/api/company/acme/tool/ticket_note', { text: 'a' });
  assert.deepEqual(server.asked.slice(2), ['/api/company/acme/tool/ticket_note']);
  // The app asks the same of it before it shows anything of that server. With nothing kept it asks nothing.
  server.asked.length = 0;
  assert.equal(await server.relay().proved(), true);
  assert.deepEqual(server.asked, ['/api/auth/me']);
  const none = namedServer('one');
  assert.equal(await none.relay().proved(), false);
  assert.deepEqual(none.asked, []);
});

for (const [what, now] of [['another ID', 'two'], ['no ID any more', null]]) test(`a server that gives ${what} gets the kept sign-in once, to say who is signed in, and nothing that was asked`, async () => {
  const server = namedServer('one');
  await server.signedIn();
  server.id = now;   // it takes the tokens of the one before, as one that was moved or copied would
  const relay = server.relay(), answer = await server.ask(relay, '/api/company/acme/tool/ticket_note', { text: 'not for it' });
  assert.deepEqual([answer.status, (await answer.json()).verify], [401, true]);
  assert.deepEqual(server.asked, ['/api/auth/me'], 'what was asked went out, or more than who is signed in');
  assert.deepEqual([server.kept.size, server.due, relay.signedIn(), await relay.proved()], [0, true, null, false], 'the sign-in is kept still, or the app does not note the server');
  assert.equal((await server.ask(relay, '/api/company/acme/state')).status, 401);
  assert.deepEqual(server.asked, ['/api/auth/me']);
  // The app is closed before anyone saw it. Started again, it knows still: it says so, and takes no password for that
  // server from one who does not say they found out that it is the one they mean.
  const again = server.relay();
  assert.equal((await (await server.ask(again, '/api/auth/status')).json()).verify, true);
  const unsure = await server.ask(again, '/api/auth/login', { login: 'ada', password: 'right', remember: true });
  assert.deepEqual([unsure.status, (await unsure.json()).verify, server.asked.includes('/api/auth/login')], [409, true, false]);
  assert.equal((await server.ask(again, '/api/auth/login', { login: 'ada', password: 'right', remember: true, verified: true })).status, 200);
  assert.equal(server.due, false);
  assert.equal('verify' in await (await server.ask(again, '/api/auth/status')).json(), false);
  assert.equal(server.kept.size, now ? 1 : 0, 'a sign-in to a server with an ID is kept, one to a server without is not');
});

test('a kept sign-in that the server refuses ends, and what was asked under it is not sent', async () => {
  const server = namedServer('one');
  await server.signedIn();
  server.refuses = true;
  const relay = server.relay(), answer = await server.ask(relay, '/api/company/acme/state');
  assert.equal(answer.status, 401);
  assert.deepEqual(server.asked, ['/api/auth/me', '/api/auth/refresh'], 'something of a company was asked without the sign-in');
  assert.deepEqual([server.kept.size, server.due, relay.signedIn()], [0, false, null]);
});

for (const [what, who] of [['another person', 8], ['nobody', undefined]]) test(`a kept sign-in that its server answers for with ${what} ends, and nothing of a company is asked with it`, async () => {
  const server = namedServer('one');
  await server.signedIn();
  server.who = who;   // the same server, which takes the sign-in: for one who may open the same companies
  const relay = server.relay();
  const answers = await Promise.all([server.ask(relay, '/api/company/acme/state'), server.ask(relay, '/api/company/acme/tool/ticket_note', { text: 'not theirs' })]);
  assert.deepEqual(answers.map(one => one.status), [401, 401]);
  assert.equal('verify' in await answers[0].json(), false, 'the server is the same one: there is nothing to find out about it');
  assert.deepEqual(server.asked, ['/api/auth/me'], 'something of a company was asked for the one before');
  assert.deepEqual([server.kept.size, server.due, relay.signedIn(), await relay.proved(), relay.owner()], [0, false, null, false, null]);
  // What is asked after that is not sent bare either.
  assert.equal((await server.ask(relay, '/api/company/acme/state')).status, 401);
  assert.deepEqual(server.asked, ['/api/auth/me']);
  // Started again, nobody is signed in and nothing is asked by itself. Who signs in then is the one it is for.
  server.asked.length = 0;
  const again = server.relay();
  assert.deepEqual([again.signedIn(), await again.proved(), server.asked], [null, false, []]);
  if (who === undefined) {
    await assert.rejects(server.ask(again, '/api/auth/login', { login: 'bob', password: 'right', remember: true }), 'a server that names nobody is signed in to');
    assert.deepEqual([server.kept.size, again.signedIn()], [0, null]);
  } else {
    assert.equal((await server.ask(again, '/api/auth/login', { login: 'bob', password: 'right', remember: true })).status, 200);
    assert.equal(server.keptOne().person, 8);
    assert.equal((await server.ask(server.relay(), '/api/company/acme/state')).status, 200);
  }
});

test('whom a sign-in is for is kept when it is renewed, and held to whenever the page asks who is signed in', async () => {
  const server = namedServer('one');
  server.lasts = 1000;   // about to end, so that it is renewed before it is used
  await server.signedIn();
  const before = server.keptOne(), relay = server.relay();
  assert.equal((await server.ask(relay, '/api/company/acme/state')).status, 200);
  assert.deepEqual(server.asked.slice(0, 2), ['/api/auth/refresh', '/api/auth/me']);
  assert.deepEqual([server.keptOne().person, server.keptOne().token !== before.token], [7, true]);
  assert.equal((await server.ask(relay, '/api/auth/me')).status, 200);
  server.who = 8;
  const told = await server.ask(relay, '/api/auth/me');
  assert.deepEqual([told.status, await told.json()], [401, { error: 'Sign in required.' }], 'the page is told who the server names now');
  assert.deepEqual([server.kept.size, server.due, relay.signedIn()], [0, false, null]);
});

for (const how of ['lost', 'failed']) test(`a sign-in is used once the server has said whom it is for; its answer ${how}, nothing of a company is asked and the note about the server stays`, async () => {
  const server = namedServer('one'), relay = server.relay();
  server.due = true;   // the server turned out to be another, earlier, and the person says they found out
  server.silentOn = how;
  assert.equal((await server.ask(relay, '/api/auth/login', { login: 'ada', password: 'right', remember: true, verified: true })).status, 200);
  assert.deepEqual(server.asked, ['/api/auth/login', '/api/auth/me']);
  assert.deepEqual([server.due, server.began, relay.owner(), await relay.proved(), server.keptOne().person], [true, 0, null, false, null]);
  await assert.rejects(server.ask(relay, '/api/company/acme/state'));
  assert.ok(!server.asked.some(path => path.startsWith('/api/company/')), 'something of a company was asked before the server said whom the sign-in is for');
  // Started again before it said: what was kept names nobody, so it is forgotten.
  const unsaid = server.relay();
  assert.deepEqual([unsaid.signedIn(), server.due], [null, true]);
  // Once it says, the sign-in is used, the note is done with, and the app is told, once.
  assert.equal((await server.ask(relay, '/api/auth/login', { login: 'ada', password: 'right', remember: true, verified: true })).status, 200);
  server.silentOn = null;
  assert.deepEqual(await (await server.ask(relay, '/api/company/acme/state')).json(), { said: 'hello for t2' });
  assert.deepEqual([server.due, server.began, relay.owner(), server.keptOne().person], [false, 1, '["one",7]', 7]);
});

test('a sign-in to a server that names nobody for it is none: the note about the server stays, and nothing is kept', async () => {
  const server = namedServer('one'), relay = server.relay();
  server.due = true;
  server.who = 0;
  await assert.rejects(server.ask(relay, '/api/auth/login', { login: 'ada', password: 'right', remember: true, verified: true }));
  assert.deepEqual([server.due, server.began, relay.signedIn(), relay.owner(), server.kept.size], [true, 0, null, null, 0]);
  assert.equal((await server.ask(relay, '/api/company/acme/state')).status, 401);
  assert.deepEqual(server.asked, ['/api/auth/login', '/api/auth/me']);
});

for (const [what, ends] of [
  ['a sign-out', (server, relay) => server.ask(relay, '/api/auth/logout', {})],
  ['another sign-in', (server, relay) => server.ask(relay, '/api/auth/login', { login: 'bob', password: 'right' })],
  ['the server naming another person', async (server, relay) => { server.who = 8; await server.ask(relay, '/api/auth/me'); }],
]) for (const deaf of [false, true]) test(`what was asked under a sign-in is not answered after ${what}${deaf ? ', also where the server answers all the same' : ''}`, async () => {
  const server = namedServer('one'), relay = server.relay();
  await server.ask(relay, '/api/auth/login', { login: 'ada', password: 'right', remember: true });
  let give;
  server.holds = new Promise(done => { give = done; });
  server.deaf = deaf;
  const asking = server.ask(relay, '/api/company/acme/state');
  while (!server.asked.includes('/api/company/acme/state')) await new Promise(setImmediate);
  server.holds = null;   // what is asked from now on is answered at once
  await ends(server, relay);
  // The asking is given up with the sign-in, so the answer is not waited for. A server that answers all the same is not heard.
  if (deaf) give();
  const late = await Promise.race([asking, new Promise(done => setTimeout(done, 2000, null))]);
  assert.ok(late, 'what was under way for the sign-in went on after it');
  give();
  assert.deepEqual([late.status, await late.json()], [401, { error: 'Sign in required.' }], 'what the server answered for the sign-in before was given to the page');
});

test('a sign-in that takes the place of one the server answered for is used only once the server has said whom it is for', async () => {
  const soon = () => new Promise(done => setTimeout(done, 20));
  const signedIn = async () => {
    const server = namedServer('S-1'), relay = server.relay();
    assert.equal((await server.ask(relay, '/api/auth/login', { login: 'ada', password: 'right', remember: true })).status, 200);
    assert.deepEqual(await (await server.ask(relay, '/api/company/acme/state')).json(), { said: 'hello for t1' });
    return { server, relay, before: relay.signedIn(), began: server.began };
  };
  // The server grants the next sign-in and takes its time to say whom it is for. What is asked of a company meanwhile
  // waits for that: it goes out neither under the sign-in that is held and not answered for, nor under the one before.
  {
    const { server, relay, before, began } = await signedIn();
    let say;
    server.whoHolds = new Promise(done => { say = done; });
    const signing = server.ask(relay, '/api/auth/login', { login: 'bo', password: 'right', remember: true });
    await soon();
    server.under.length = 0;
    const asking = server.ask(relay, '/api/company/acme/state');
    await soon();
    assert.deepEqual(server.under, [], 'something of a company was asked under a sign-in the server had not answered for');
    assert.deepEqual([relay.signedIn() === before, relay.owner(), server.began], [false, null, began], 'the sign-in before still counts, or the app was told of the next one');
    say();
    assert.equal((await signing).status, 200);
    assert.deepEqual([await (await asking).json(), server.under, server.began], [{ said: 'hello for t2' }, ['/api/company/acme/state t2'], began + 1]);
  }
  // The server grants the next sign-in and then does not answer for it. Nothing of a company is asked, and a note to
  // find out about the server stays, until it does answer.
  for (const how of ['lost', 'failed']) {
    const { server, relay, began } = await signedIn();
    Object.assign(server, { due: true, silentOn: how });
    assert.equal((await server.ask(relay, '/api/auth/login', { login: 'bo', password: 'right', remember: true, verified: true })).status, 200);
    server.under.length = 0;
    await server.ask(relay, '/api/company/acme/state').then(answer => assert.notEqual(answer.status, 200), () => {});
    assert.deepEqual([server.under, server.due, relay.owner(), server.began], [[], true, null, began], how);
    server.silentOn = null;
    assert.deepEqual([await (await server.ask(relay, '/api/company/acme/state')).json(), server.due, relay.owner(), server.began], [{ said: 'hello for t2' }, false, JSON.stringify(['S-1', 7]), began + 1], how);
  }
});

test('an answer for the sign-in before does not count for the one that took its place', async () => {
  const soon = () => new Promise(done => setTimeout(done, 20));
  // A kept sign-in is still being answered for when another takes its place, which the server then does not answer for.
  const server = namedServer('S-1');
  await server.signedIn();
  const relay = server.relay();
  let say;
  server.whoHolds = new Promise(done => { say = done; });
  const early = server.ask(relay, '/api/company/acme/state');
  await soon();
  Object.assign(server, { silentOn: 'failed', silentFor: 't2' });
  const signing = server.ask(relay, '/api/auth/login', { login: 'bo', password: 'right', remember: true });
  await soon();
  const asking = server.ask(relay, '/api/company/acme/state').then(answer => answer.status, () => 'failed');
  await soon();
  say();
  assert.equal((await signing).status, 200);
  assert.deepEqual([(await early).status, await asking !== 200, server.under, relay.owner()], [401, true, [], null], 'what was asked under the next sign-in went out on the answer for the one before');
});

test('a server that turns out to be another for the sign-in before says nothing of the one that took its place', async () => {
  const soon = () => new Promise(done => setTimeout(done, 20));
  // A kept sign-in is still being answered for when another takes its place. The server then names itself otherwise to the
  // one before. The next is answered for at once as it is made, or only when something is asked with it.
  for (const how of ['answered for as it was made', 'answered for when it is asked with']) {
    const server = namedServer('S-1'), later = how.endsWith('asked with');
    await server.signedIn();
    const relay = server.relay(), began = server.began;
    let say;
    Object.assign(server, { whoHolds: new Promise(done => { say = done; }), heldFor: 't1', says: { t1: 'S-2' } });
    const early = server.ask(relay, '/api/company/acme/state');
    await soon();
    if (later) Object.assign(server, { silentOn: 'failed', silentFor: 't2' });
    assert.equal((await server.ask(relay, '/api/auth/login', { login: 'bo', password: 'right', remember: true })).status, 200, how);
    server.silentOn = null;
    // It is asked for by itself, and does not wait for what the one before is told.
    const own = await Promise.race([server.ask(relay, '/api/company/acme/state'), soon().then(soon).then(() => null)]);
    assert.ok(own, how + ': it waited for what the server says to the one before');
    assert.deepEqual([await own.json(), server.began], [{ said: 'hello for t2' }, began + 1], how);
    say();
    const refusal = await early;
    assert.deepEqual([refusal.status, await refusal.json(), server.due], [401, { error: 'Sign in required.' }, false], how + ': the note about the server was made for a sign-in the answer was not for');
    assert.deepEqual([relay.owner(), server.keptOne().token, server.under], [JSON.stringify(['S-1', 7]), 't2', ['/api/company/acme/state t2']], how);
    assert.deepEqual([await (await server.ask(relay, '/api/company/acme/state')).json(), server.due, server.began], [{ said: 'hello for t2' }, false, began + 1], how);
    // Started again, it is the sign-in that is kept, and the server is not asked about anew.
    const again = server.relay();
    assert.deepEqual([await again.proved(), server.due, again.owner()], [true, false, JSON.stringify(['S-1', 7])], how);
  }
});

test('a renewal the server refuses after a sign-in for this run took its place ends only the one it was for', async () => {
  const soon = () => new Promise(done => setTimeout(done, 20));
  // A kept sign-in is about to expire, so it is renewed before the server is asked who it is for. While that is held
  // somebody signs in without asking to be remembered, which does not wait for the renewal. Then the renewal is refused.
  // The kept one was renewed once as it was made, so the next token is the third.
  const server = namedServer('S-1');
  server.lasts = 30e3;
  await server.signedIn();
  const relay = server.relay(), began = server.began;
  let renew;
  server.hold = new Promise(done => { renew = done; });
  const early = server.ask(relay, '/api/company/acme/state');
  await soon();
  assert.equal(server.asked.at(-1), '/api/auth/refresh');
  assert.deepEqual(await (await server.ask(relay, '/api/auth/login', { login: 'bo', password: 'right' })).json(), { ok: true, remembered: false });
  const held = relay.signedIn();
  server.refuses = true;
  renew();
  assert.equal((await early).status, 401);
  server.refuses = false;
  assert.deepEqual([relay.signedIn(), server.due, server.kept.size, server.began, relay.owner()], [held, false, 0, began + 1, JSON.stringify(['S-1', 7])], 'the sign-in made since was ended with the one that was refused');
  assert.deepEqual([await (await server.ask(relay, '/api/company/acme/state')).json(), server.under], [{ said: 'hello for t3' }, ['/api/company/acme/state t3']]);
});

test('a sign-out the server answers after another sign-in ends only the one it was asked for', async () => {
  const soon = () => new Promise(done => setTimeout(done, 20));
  const server = namedServer('S-1'), relay = server.relay();
  assert.equal((await server.ask(relay, '/api/auth/login', { login: 'ada', password: 'right', remember: true })).status, 200);
  let part;
  server.parting = new Promise(done => { part = done; });
  const leaving = server.ask(relay, '/api/auth/logout', {});
  await soon();
  assert.equal(server.asked.at(-1), '/api/auth/logout');
  assert.equal((await server.ask(relay, '/api/auth/login', { login: 'bo', password: 'right', remember: true })).status, 200);
  const held = relay.signedIn(), began = server.began;
  part();
  assert.equal((await leaving).status, 200);
  assert.deepEqual([relay.signedIn(), server.keptOne().token, server.due, server.began], [held, 't2', false, began], 'the sign-in made since was signed out with the one before');
  assert.deepEqual([await (await server.ask(relay, '/api/company/acme/state')).json(), server.under], [{ said: 'hello for t2' }, ['/api/company/acme/state t2']]);
});

test('what is asked while a sign-in is renewed is not sent under one that took its place meanwhile', async () => {
  const soon = () => new Promise(done => setTimeout(done, 20));
  const server = namedServer('S-1');
  server.lasts = 30e3;   // about to expire, so it is renewed before anything is asked with it
  const relay = server.relay();
  assert.equal((await server.ask(relay, '/api/auth/login', { login: 'ada', password: 'right', remember: true })).status, 200);
  assert.equal((await server.ask(relay, '/api/company/acme/state')).status, 200);
  let renew;
  server.hold = new Promise(done => { renew = done; });
  server.under.length = 0;
  const asking = server.ask(relay, '/api/company/acme/state');
  await soon();
  const signing = server.ask(relay, '/api/auth/login', { login: 'bo', password: 'right', remember: true });
  await soon();
  server.hold = null;
  renew();
  assert.deepEqual([(await signing).status, (await asking).status, server.under], [200, 401, []]);
});

test('what a page began to ask under one sign-in is not sent under the next', async () => {
  for (const signsOut of [true, false]) {
    const server = namedServer('S-1'), relay = server.relay();
    assert.equal((await server.ask(relay, '/api/auth/login', { login: 'ada', password: 'right', remember: true })).status, 200);
    // A page begins to send something, and what it sends is still on its way when the sign-in is another.
    let send;
    const body = new ReadableStream({ start(controller) { send = () => { controller.enqueue(new TextEncoder().encode('{"text":"written under the first"}')); controller.close(); }; } });
    const writing = relay.answer(new Request('app://page/api/company/acme/notes', { method: 'POST', body, duplex: 'half', headers: { 'content-type': 'application/json' } }));
    await new Promise(done => setTimeout(done, 20));
    if (signsOut) assert.equal((await server.ask(relay, '/api/auth/logout', {})).status, 200);
    assert.equal((await server.ask(relay, '/api/auth/login', { login: 'bo', password: 'right', remember: true })).status, 200);
    assert.deepEqual(await (await server.ask(relay, '/api/company/acme/state')).json(), { said: 'hello for t2' });
    server.under.length = 0;
    send();
    assert.equal((await writing).status, 401);
    assert.deepEqual(server.under, [], 'what was begun under one sign-in was sent under the next');
  }
});

test('a sign-in kept before it was known whom it is for is forgotten, and nothing is asked with it', async () => {
  const server = namedServer('one');
  await server.signedIn();
  const [[key, value]] = [...server.kept], { person, ...old } = JSON.parse(value);
  assert.equal(person, 7);
  server.kept.set(key, JSON.stringify(old));
  const relay = server.relay();
  assert.deepEqual([relay.signedIn(), await relay.proved(), server.kept.size, server.asked], [null, false, 0, []]);
});

test('the server the app was set up with may have no ID: a sign-in to it is kept, and ends when it comes to have one', async () => {
  const server = namedServer(null, 'orNone');
  await server.signedIn();
  assert.equal(server.kept.size, 1);
  assert.equal((await server.ask(server.relay(), '/api/company/acme/state')).status, 200);
  assert.deepEqual(server.asked, ['/api/auth/me', '/api/company/acme/state']);
  server.id = 'one';
  server.asked.length = 0;
  const answer = await server.ask(server.relay(), '/api/company/acme/state');
  assert.deepEqual([answer.status, server.asked, server.kept.size, server.due], [401, ['/api/auth/me'], 0, true]);
  // An added server has no such leave: without an ID its sign-in is for this run.
  const added = namedServer(null);
  assert.deepEqual(await (await added.ask(added.relay(), '/api/auth/login', { login: 'ada', password: 'right', remember: true })).json(), { ok: true, remembered: false });
  assert.equal(added.kept.size, 0);
});

test('a renewal answered after its server was left keeps nothing', async () => {
  const server = namedServer('one');
  server.lasts = 1000;   // about to end, so that it is renewed before it is used
  await server.signedIn();
  let answered;
  server.hold = new Promise(done => { answered = done; });
  const relay = server.relay(), asking = server.ask(relay, '/api/company/acme/state').catch(() => 'failed');
  while (!server.asked.includes('/api/auth/refresh')) await new Promise(setImmediate);
  const left = relay.close();
  answered();
  await Promise.all([asking, left]);
  assert.equal(server.kept.size, 0, 'what the renewal gave is kept for a server that was left');
  assert.ok(!server.asked.includes('/api/company/acme/state'), 'what was asked went out after the server was left');
  await assert.rejects(server.ask(relay, '/api/company/acme/state'));
});
