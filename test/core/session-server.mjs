// A token sign-in is used only with the server it was made with. The server here is a stand-in that says which ID it
// has, or that it has none, and notes what it was asked.
import assert from 'node:assert/strict';
import { ServerChanged, SignInRequired } from '../../src/web/core/identity.js';
import { createSession, credentialsKey } from '../../src/web/core/session.js';

const ORIGIN = 'https://serve.example', KEY = credentialsKey(ORIGIN);
const storeOf = () => { const values = new Map(); return { values, getItem: key => values.get(key) ?? null, setItem: (key, value) => void values.set(key, String(value)), removeItem: key => void values.delete(key) }; };
const lock = async (name, run) => run();
/** A server with the ID `id`, or none. Its tokens say which sign-in they are of; `asked` lists what it was asked, with the token where one came. */
function serverOf(id) {
  const server = { id, asked: [], live: new Set(), count: 0 };
  const answer = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  server.fetch = async (url, init = {}) => {
    const path = url.slice(ORIGIN.length), sent = init.body ? JSON.parse(init.body) : null, bearer = init.headers?.authorization?.slice(7) ?? null;
    server.asked.push(path + (bearer ? ' ' + bearer : ''));
    const named = server.id ? { server_id: server.id } : {};
    if (path === '/api/auth/login') {
      const n = ++server.count, token = 't' + n;
      server.live.add(token);
      return answer(200, { token, expires_at: new Date(Date.now() + 3_600_000).toISOString(), ...(sent.remember ? { refresh_token: 'r' + n } : {}), ...named });
    }
    if (path === '/api/auth/refresh') {
      if (server.failing) return answer(500, { error: 'Not now.' });
      const n = ++server.count, token = 't' + n;
      server.live.add(token);
      return answer(200, { token, expires_at: new Date(Date.now() + 3_600_000).toISOString(), refresh_token: 'r' + n, ...named });
    }
    if (path === '/api/auth/logout') { server.live.delete(bearer); return answer(200, {}); }
    if (!server.live.has(bearer)) return answer(401, { error: 'Sign in required.' });
    const who = 'who' in server ? server.who : server.id;   // what it says when asked who is signed in, where that is to differ
    if (path === '/api/auth/me') return answer(200, { id: 1, username: 'ada', ...(who ? { server: { id: who, name: '' } } : {}) });
    return answer(200, { ok: true });
  };
  return server;
}
let ids = 0;
const sessionOf = (server, stores, more = {}) => createSession({ fetch: server.fetch, origin: ORIGIN, stores, lock, newId: () => 'sign-in-' + ++ids, sameServer: true, ...more });
const kept = store => JSON.parse(store.getItem(KEY));

// 1. A server with an ID: the sign-in is remembered with that ID, and renewed while the server gives the same.
{
  const server = serverOf('S1'), stores = { session: storeOf(), remembered: storeOf() };
  const session = sessionOf(server, stores);
  assert.deepEqual(await session.signIn({ login: 'ada', password: 'x', remember: true }), { remembered: true });
  assert.equal(kept(stores.remembered).server_id, 'S1');
  assert.equal((await session.fetch('/api/auth/me')).status, 200);
  // Started again later, as after a reload: the remembered one is used, and renewed when it is about to end.
  const later = sessionOf(server, stores, { now: () => Date.now() + 3_590_000 });
  assert.equal((await later.fetch('/api/state')).status, 200);
  assert.ok(server.asked.includes('/api/auth/refresh'));
  assert.equal(kept(stores.remembered).server_id, 'S1');
  assert.notEqual(kept(stores.remembered).token, 't1');
  console.log('PASS a sign-in to a server with an ID is remembered with it and renewed');

  // A renewal that fails for a passing reason holds nothing up: the request goes with the token still held.
  server.failing = true;
  const meanwhile = sessionOf(server, stores, { now: () => Date.now() + 2 * 3_590_000 });
  assert.equal((await meanwhile.fetch('/api/state')).status, 200);
  assert.deepEqual(server.asked.slice(-2), ['/api/auth/refresh', '/api/state ' + kept(stores.remembered).token]);
  server.failing = false;

  // 2. Another server answers at the address. At renewal it gives another ID: the sign-in is forgotten, and the request
  // the renewal was made for is not sent, nor any after it: not what it asks for, and not what it would write.
  let told = 0;
  const other = serverOf('S2'), back = sessionOf(other, stores, { now: () => Date.now() + 2 * 3_590_000, onServerChanged: () => told++ });
  other.live.add(kept(stores.remembered).token);   // even one that would take the token
  await assert.rejects(back.fetch('/api/company/acme/state'), ServerChanged);
  assert.equal(stores.remembered.getItem(KEY), null);
  assert.equal(back.hasCredentials(), false);
  assert.equal(told, 1);
  await assert.rejects(back.fetch('/api/company/acme/tool/ticket_note', { method: 'POST', body: '{"text":"kept to itself"}' }), ServerChanged);
  assert.deepEqual(other.asked, ['/api/auth/refresh'], 'the server was asked to renew and nothing else');
  // Signing in anew, which the person does once they know the server, is a sign-in to that one.
  await back.signIn({ login: 'ada', password: 'x', remember: true });
  assert.equal((await back.fetch('/api/auth/me')).status, 200);
  assert.equal(kept(stores.remembered).server_id, 'S2');
  console.log('PASS another server at renewal ends the sign-in before the request it was renewed for');
}

// The same where the token was refused first: the renewal after it names another server, and the request is not sent again.
{
  const server = serverOf('S1'), stores = { session: storeOf(), remembered: storeOf() };
  let told = 0;
  const session = sessionOf(server, stores, { onServerChanged: () => told++ });
  await session.signIn({ login: 'ada', password: 'x', remember: true });
  server.live.clear();
  server.id = 'S2';
  await assert.rejects(session.fetch('/api/company/acme/state'), ServerChanged);
  await assert.rejects(session.fetch('/api/company/acme/state'), ServerChanged);
  assert.deepEqual(server.asked.slice(-2), ['/api/company/acme/state t1', '/api/auth/refresh']);
  assert.deepEqual([stores.remembered.getItem(KEY), session.hasCredentials(), told], [null, false, 1]);
  console.log('PASS another server at the renewal after a refusal ends the sign-in, and nothing is sent again');
}

// 3. Another server, found when it is asked who is signed in: before anything of a company is asked.
for (const [now, what] of [['S2', 'another ID'], [null, 'no ID']]) {
  const server = serverOf('S1'), stores = { session: storeOf(), remembered: storeOf() };
  await sessionOf(server, stores).signIn({ login: 'ada', password: 'x', remember: true });
  server.id = now;
  let told = 0;
  const session = sessionOf(server, stores, { onServerChanged: () => told++ });
  await assert.rejects(session.fetch('/api/auth/me'), error => error instanceof ServerChanged && error instanceof SignInRequired, what);
  assert.equal(stores.remembered.getItem(KEY), null, what);
  assert.equal([session.hasCredentials(), told].join(), 'false,1', what);
  console.log(`PASS a server that gives ${what} when asked who is signed in ends the sign-in`);
}

// A request that is refused is sent again once the sign-in is renewed. The renewal may name the server the sign-in was
// made with while the answer to the request itself names another, or none: that answer is compared as the first is.
for (const [who, what] of [['S2', 'another ID'], [null, 'no ID']]) {
  const server = serverOf('S1'), stores = { session: storeOf(), remembered: storeOf() };
  let told = 0;
  const session = sessionOf(server, stores, { onServerChanged: () => told++ });
  await session.signIn({ login: 'ada', password: 'x', remember: true });
  server.live.clear();   // the token is taken no longer, so who is signed in is asked twice: before the renewal and after
  server.who = who;
  await assert.rejects(session.fetch('/api/auth/me'), ServerChanged, what);
  assert.deepEqual(server.asked.slice(-3), ['/api/auth/me t1', '/api/auth/refresh', '/api/auth/me t2'], what);
  assert.deepEqual([stores.remembered.getItem(KEY), session.hasCredentials(), told], [null, false, 1], what);
  // Two requests at once: the second is sent again with what the first renewed, and its answer is compared too.
  const again = serverOf('S1'), both = { session: storeOf(), remembered: storeOf() }, twice = sessionOf(again, both);
  await twice.signIn({ login: 'ada', password: 'x', remember: true });
  again.live.clear();
  again.who = who;
  const ends = await Promise.allSettled([twice.fetch('/api/auth/me'), twice.fetch('/api/auth/me')]);
  assert.ok(ends.every(end => end.status === 'rejected' ? end.reason instanceof ServerChanged : end.value.status === 401), what + ': neither is answered');
  assert.ok(ends.some(end => end.status === 'rejected'), what);
  assert.deepEqual([both.remembered.getItem(KEY), twice.hasCredentials()], [null, false], what);
  console.log(`PASS a server that gives ${what} to a request sent again after a renewal ends the sign-in`);
}

// 4. A server with no ID. Asked to remember, the sign-in it grants for that is ended there, and one for the window is taken.
{
  const server = serverOf(null), stores = { session: storeOf(), remembered: storeOf() };
  const session = sessionOf(server, stores);
  assert.deepEqual(await session.signIn({ login: 'ada', password: 'x', remember: true }), { remembered: false });
  assert.deepEqual(server.asked, ['/api/auth/login', '/api/auth/logout t1', '/api/auth/login']);
  assert.equal(stores.remembered.getItem(KEY), null);
  assert.deepEqual([kept(stores.session).token, kept(stores.session).server_id, 'refresh_token' in kept(stores.session)], ['t2', null, false]);
  assert.ok(!server.live.has('t1'));
  assert.equal((await session.fetch('/api/auth/me')).status, 200);
  // The same window after a reload goes on with it. Should the server give an ID by then, it is not the one signed in to.
  assert.equal((await sessionOf(server, stores).fetch('/api/auth/me')).status, 200);
  server.id = 'S9';
  await assert.rejects(sessionOf(server, stores).fetch('/api/auth/me'), ServerChanged);
  assert.equal(stores.session.getItem(KEY), null);
  console.log('PASS a sign-in to a server with no ID lasts for the window and is never remembered');
}

// 5. What an earlier version kept. A remembered sign-in with no ID beside it is forgotten and never renewed, and no ID
// is taken for it from what the server says now. One of the window alone goes on, unchecked, until the window closes.
{
  const server = serverOf('S1'), stores = { session: storeOf(), remembered: storeOf() };
  stores.remembered.setItem(KEY, JSON.stringify({ token: 'old', refresh_token: 'old-r', expires_at: new Date(Date.now() - 1000).toISOString(), sign_in: 'before' }));
  server.live.add('old');
  const session = sessionOf(server, stores);
  assert.equal(session.hasCredentials(), false);
  assert.equal(stores.remembered.getItem(KEY), null);
  assert.equal((await session.fetch('/api/state')).status, 401);
  assert.deepEqual(server.asked, ['/api/state'], 'neither the token nor what renews it was sent');
  stores.session.setItem(KEY, JSON.stringify({ token: 'old', expires_at: new Date(Date.now() + 60_000).toISOString(), sign_in: 'before' }));
  assert.equal((await sessionOf(server, stores).fetch('/api/auth/me')).status, 200);
  assert.equal('server_id' in kept(stores.session), false, 'and it is given no ID after the fact');
  console.log('PASS a remembered sign-in kept without an ID is forgotten; a window\'s own goes on');
}

// 6. A host that sees to the server itself, as the desktop app does, asks for none of this: it is as it was.
{
  const server = serverOf(null), stores = { session: storeOf(), remembered: storeOf() };
  const session = sessionOf(server, stores, { sameServer: false });
  assert.deepEqual(await session.signIn({ login: 'ada', password: 'x', remember: true }), { remembered: true });
  assert.deepEqual(server.asked, ['/api/auth/login']);
  assert.equal('server_id' in kept(stores.remembered), false);
  server.id = 'S1';
  assert.equal((await sessionOf(server, stores, { sameServer: false }).fetch('/api/auth/me')).status, 200);
  console.log('PASS a host that does not ask for it gets sign-ins as before');
}

// 7. A Serve that hosts the client signs in by cookie, which is not looked at here.
{
  const server = serverOf(null), asked = [];
  const session = createSession({ fetch: async (url, init) => { asked.push(url); return server.fetch(ORIGIN + url, { ...init, headers: { authorization: 'Bearer cookie' } }); } });
  server.live.add('cookie');
  assert.equal((await session.fetch('/api/auth/me')).status, 200);
  server.id = 'S1';
  assert.equal((await session.fetch('/api/auth/me')).status, 200);
  console.log('PASS the cookie of a hosting Serve is left alone');
}
