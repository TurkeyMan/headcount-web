// The relay on its own: what reaches the server, what reaches the page, and what never does.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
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
  return { asked, kept, make, ask, fetch };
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
  const { asked, make } = setUp(), bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
  const answer = await make().answer(new Request('app://page/api/serve/update/upload', { method: 'POST', body: bytes, headers: { 'content-type': 'application/octet-stream' } }));
  assert.equal(answer.status, 200);
  assert.deepEqual(new Uint8Array(asked.at(-1).body), bytes);
  assert.equal(asked.at(-1).headers['content-type'], 'application/octet-stream');
});

test('a page cannot ask for a credential to be renewed', async () => {
  const { asked, make, ask } = setUp();
  assert.equal((await ask(make(), '/api/auth/refresh', { refresh_token: 'x' })).status, 404);
  assert.equal(asked.length, 0);
});

test('what the server sets for a browser does not reach the page', async () => {
  const { make, ask } = setUp({ answer: () => json({}, 200, { 'set-cookie': 'headcount_session=1', 'x-inner': '1', 'retry-after': '3' }) });
  const answer = await ask(make(), '/api/state');
  assert.deepEqual([...answer.headers.keys()].sort(), ['content-security-policy', 'content-type', 'retry-after', 'x-content-type-options']);
});

test('what a server answers can be read and never run', async () => {
  let type = null;
  const { make, ask } = setUp({ answer: () => new Response('<script>1</script>', { headers: type ? { 'content-type': type } : {} }) }), relay = make();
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
