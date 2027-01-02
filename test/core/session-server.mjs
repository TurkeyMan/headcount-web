// A token sign-in is used only with the server it was made with. The server here is a stand-in that says which ID it
// has, or that it has none, and notes what it was asked.
import assert from 'node:assert/strict';
import { ServerChanged, SignInRequired } from '../../src/web/core/identity.js';
import { createSession, credentialsKey } from '../../src/web/core/session.js';

const ORIGIN = 'https://serve.example', KEY = credentialsKey(ORIGIN);
const storeOf = () => { const values = new Map(); return { values, getItem: key => values.get(key) ?? null, setItem: (key, value) => void values.set(key, String(value)), removeItem: key => void values.delete(key) }; };
const lock = async (name, run) => run();
/**
 * A server with the ID `id`, or none. Its tokens say which sign-in they are of; `asked` lists what it was asked, with the
 * token where one came. `says` has the ID it gives instead to what comes with one token, or renews one.
 */
function serverOf(id) {
  const server = { id, asked: [], live: new Set(), count: 0, says: {} };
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
      await server.renewing;
      if (server.failing) return answer(500, { error: 'Not now.' });
      if (server.refusing) return answer(server.refusing, { error: 'Ended.' });
      const n = ++server.count, token = 't' + n;
      server.live.add(token);
      return answer(200, { token, expires_at: new Date(Date.now() + 3_600_000).toISOString(), refresh_token: 'r' + n, ...(server.says[sent.refresh_token] ? { server_id: server.says[sent.refresh_token] } : named) });
    }
    if (path === '/api/auth/logout') { await server.parting; server.live.delete(bearer); return answer(200, {}); }
    if (!server.live.has(bearer)) return answer(401, { error: 'Sign in required.' });
    if (path === '/api/auth/me') await server.naming;
    const who = server.says[bearer] ?? ('who' in server ? server.who : server.id);   // what it says when asked who is signed in, where that is to differ
    if (path === '/api/auth/me') return answer(200, { ...('person' in server ? server.person === null ? {} : { id: server.person } : { id: 1 }), username: 'ada', ...(who ? { server: { id: who, name: '' } } : {}) });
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

// 7. The one server a host was set up with may have no ID, and a sign-in to it be remembered all the same. It is a
// sign-in to a server without one: it is renewed while the server gives none, and ends with the first ID the server gives,
// at a renewal or when asked who is signed in. Nothing is sent after that.
for (const at of ['renewal', 'who']) {
  const server = serverOf(null), stores = { session: storeOf(), remembered: storeOf() };
  const session = sessionOf(server, stores, { sameServer: 'orNone' });
  assert.deepEqual(await session.signIn({ login: 'ada', password: 'x', remember: true }), { remembered: true });
  assert.deepEqual([server.asked, kept(stores.remembered).server_id], [['/api/auth/login'], null]);
  assert.equal((await session.fetch('/api/auth/me')).status, 200);
  const later = sessionOf(server, stores, { sameServer: 'orNone', now: () => Date.now() + 3_590_000 });
  assert.equal((await later.fetch('/api/state')).status, 200);
  assert.deepEqual([kept(stores.remembered).token, kept(stores.remembered).server_id], ['t2', null], 'it is renewed as it was made, without an ID');
  server.id = 'S1';
  server.asked.length = 0;
  const back = sessionOf(server, stores, { sameServer: 'orNone', now: () => Date.now() + (at === 'renewal' ? 2 * 3_590_000 : 0) });
  await assert.rejects(back.fetch(at === 'renewal' ? '/api/state' : '/api/auth/me'), ServerChanged);
  assert.equal(stores.remembered.getItem(KEY), null);
  await assert.rejects(back.fetch('/api/company/acme/state'), ServerChanged);
  assert.deepEqual(server.asked, [at === 'renewal' ? '/api/auth/refresh' : '/api/auth/me t2']);
  // Signed in to anew, it is a server with an ID from then on, which has to stay the same: it is not one without again.
  await back.signIn({ login: 'ada', password: 'x', remember: true });
  assert.equal(kept(stores.remembered).server_id, 'S1');
  server.id = null;
  await assert.rejects(sessionOf(server, stores, { sameServer: 'orNone' }).fetch('/api/auth/me'), ServerChanged);
  assert.equal(stores.remembered.getItem(KEY), null);
  console.log(`PASS a remembered sign-in to the first server, which had no ID, ends with the first ID it gives (${at})`);
}
// What was kept for it before IDs were kept is such a sign-in: it goes on while the server gives no ID, and is given none
// from what the server says later.
{
  const server = serverOf(null), stores = { session: storeOf(), remembered: storeOf() };
  stores.remembered.setItem(KEY, JSON.stringify({ token: 'old', refresh_token: 'old-r', expires_at: new Date(Date.now() + 3_600_000).toISOString(), sign_in: 'before' }));
  server.live.add('old');
  assert.equal((await sessionOf(server, stores, { sameServer: 'orNone' }).fetch('/api/auth/me')).status, 200);
  assert.equal((await sessionOf(server, stores, { sameServer: 'orNone' }).fetch('/api/state')).status, 200);
  server.id = 'S1';
  const session = sessionOf(server, stores, { sameServer: 'orNone' });
  await assert.rejects(session.fetch('/api/auth/me'), ServerChanged);
  assert.deepEqual([stores.remembered.getItem(KEY), session.hasCredentials()], [null, false]);
  console.log('PASS one kept for the first server before IDs were kept is not taken for a sign-in to the server that now has one');
}

// 8. A host that asks for it has a sign-in held to the person it was made for, whom the server names at once.
{
  const server = serverOf('S1'), stores = { session: storeOf(), remembered: storeOf() };
  let changed = 0, ended = 0;
  const more = { samePerson: true, onServerChanged: () => changed++, onSignedOut: () => ended++ };
  const session = sessionOf(server, stores, more);
  assert.deepEqual(await session.signIn({ login: 'ada', password: 'x', remember: true }), { remembered: true });
  assert.deepEqual(server.asked, ['/api/auth/login', '/api/auth/me t1']);
  assert.equal(kept(stores.remembered).person, 1);
  // Renewed, it is for the same person still; and the server may call that person what it likes.
  const later = sessionOf(server, stores, { ...more, now: () => Date.now() + 3_590_000 });
  assert.equal((await later.fetch('/api/state')).status, 200);
  assert.deepEqual([kept(stores.remembered).person, kept(stores.remembered).token], [1, 't2']);
  // The same server, which takes the sign-in, names another person, or nobody: the sign-in ends, and it is not the server that changed.
  for (const person of [2, null, '1']) {
    const again = sessionOf(server, stores, more), before = server.asked.length;
    assert.equal((await again.fetch('/api/auth/me')).status, 200, 'the sign-in kept for the one it was made for does not work');
    server.person = person;
    ended = 0;
    const thrown = await again.fetch('/api/auth/me').then(() => null, error => error);
    assert.ok(thrown instanceof SignInRequired && !(thrown instanceof ServerChanged), `a server that names ${person} is taken at its word`);
    assert.deepEqual([stores.remembered.getItem(KEY), again.hasCredentials(), ended, changed], [null, false, 1, 0]);
    assert.equal(sessionOf(server, stores, more).hasCredentials(), false);
    assert.equal(server.asked.length, before + 2);
    delete server.person;
    await sessionOf(server, stores, more).signIn({ login: 'ada', password: 'x', remember: true });
  }
  // One kept without a person, as before this was done, is forgotten at the start: nobody can say whose it was.
  const { person, ...old } = kept(stores.remembered);
  stores.remembered.setItem(KEY, JSON.stringify(old));
  assert.equal(sessionOf(server, stores, more).hasCredentials(), false);
  assert.equal(stores.remembered.getItem(KEY), null);
  // A server that names nobody right after the sign-in is not signed in to.
  server.person = null;
  await assert.rejects(sessionOf(server, stores, more).signIn({ login: 'ada', password: 'x', remember: true }), /not a Headcount server/);
  assert.equal(stores.remembered.getItem(KEY), null);
  // A host that does not ask for it has none of this.
  delete server.person;
  server.asked.length = 0;
  const plain = sessionOf(server, stores);
  await plain.signIn({ login: 'ada', password: 'x', remember: true });
  assert.deepEqual([server.asked.length, 'person' in kept(stores.remembered)], [1, false]);
  server.person = 2;
  assert.equal((await plain.fetch('/api/auth/me')).status, 200);
  console.log('PASS a sign-in held to its person is kept with the ID the server gives for them, and ends when it names another or nobody');
}

// 9. A request that names the sign-in it is for goes under that one or not at all.
{
  const server = serverOf('S1'), stores = { session: storeOf(), remembered: storeOf() };
  const session = sessionOf(server, stores, { now: () => Date.now() + 3_590_000 });
  await session.signIn({ login: 'ada', password: 'x', remember: true });
  const first = session.heldSignIn();
  server.asked.length = 0;
  const refusal = await session.fetch('/api/state', { signIn: 'another' }).then(() => null, error => error);
  assert.ok(refusal instanceof SignInRequired && server.asked.length === 0, 'a request for another sign-in than the one held was sent');
  // It is about to expire, so it is renewed first. While that is under way somebody else signs in: the request is for
  // the sign-in before, and is not sent under this one.
  let renew;
  server.renewing = new Promise(done => { renew = done; });
  const asking = session.fetch('/api/state', { signIn: first }).then(() => null, error => error);
  await new Promise(done => setTimeout(done, 10));
  delete server.renewing;
  await session.signIn({ login: 'bo', password: 'x', remember: true });
  renew();
  assert.ok(await asking instanceof SignInRequired, 'a request for the sign-in before was answered');
  assert.deepEqual(server.asked.filter(one => one.startsWith('/api/state')), [], 'it was sent under the sign-in that took its place');
  assert.notEqual(session.heldSignIn(), first);
  assert.equal((await session.fetch('/api/state', { signIn: session.heldSignIn() })).status, 200);
  console.log('PASS a request that names its sign-in is sent under that one or not at all');
}

// 10. What a server says to a sign-in that another took the place of meanwhile says nothing of that one: it is not
// ended, and nobody is told that the server is another.
for (const at of ['when asked who is signed in', 'at a renewal']) {
  const server = serverOf('S1'), stores = { session: storeOf(), remembered: storeOf() }, renewal = at === 'at a renewal';
  let told = 0, ended = 0, late = 0, say;
  const session = sessionOf(server, stores, { now: () => Date.now() + late, onServerChanged: () => told++, onSignedOut: () => ended++ });
  await session.signIn({ login: 'ada', password: 'x', remember: true });
  const first = session.heldSignIn();
  Object.assign(server.says, { t1: 'S2', r1: 'S2' });
  server[renewal ? 'renewing' : 'naming'] = new Promise(done => { say = done; });
  if (renewal) late = 3_590_000;
  const asking = session.fetch(renewal ? '/api/state' : '/api/auth/me', { signIn: first }).then(() => null, error => error);
  await new Promise(done => setTimeout(done, 10));
  late = 0;
  await session.signIn({ login: 'bo', password: 'x', remember: true });
  const next = session.heldSignIn();
  say();
  const came = await asking;
  assert.ok(came instanceof SignInRequired && !(came instanceof ServerChanged), 'the one before was not just ended, ' + at);
  assert.deepEqual([told, ended, session.heldSignIn(), kept(stores.remembered).refresh_token], [0, 0, next, 'r2'], 'the sign-in made since was touched, ' + at);
  delete server.renewing; delete server.naming;
  assert.equal((await session.fetch('/api/auth/me', { signIn: next })).status, 200);
  assert.equal((await session.fetch('/api/state', { signIn: next })).status, 200);
  assert.deepEqual([told, ended, session.hasCredentials()], [0, 0, true]);
  console.log(`PASS another server named ${at} to a sign-in that was replaced meanwhile leaves the one that replaced it`);
}

// 11. A renewal that the server refuses ends the sign-in it was for. One made for the window alone while the server
// answered does not wait for that renewal, and is not the one refused: it stays, and nobody is told of a sign-out.
for (const status of [401, 403]) {
  const server = serverOf('S1'), stores = { session: storeOf(), remembered: storeOf() };
  let told = 0, ended = 0, late = 3_590_000, renew;
  const session = sessionOf(server, stores, { now: () => Date.now() + late, onServerChanged: () => told++, onSignedOut: () => ended++ });
  await session.signIn({ login: 'ada', password: 'x', remember: true });
  const first = session.heldSignIn();
  server.renewing = new Promise(done => { renew = done; });
  const asking = session.fetch('/api/state', { signIn: first }).then(() => null, error => error);
  await new Promise(done => setTimeout(done, 10));
  assert.equal(server.asked.at(-1), '/api/auth/refresh');
  late = 0;
  assert.deepEqual(await session.signIn({ login: 'bo', password: 'x', remember: false }), { remembered: false });
  const next = session.heldSignIn();
  server.refusing = status;
  renew();
  assert.ok(await asking instanceof SignInRequired, 'what was asked under the sign-in that was refused was answered');
  assert.deepEqual([told, ended, session.heldSignIn(), kept(stores.session)?.sign_in, stores.remembered.getItem(KEY)], [0, 0, next, next, null], `the sign-in made since was ended by a renewal refused with ${status}, or the refused one is still kept`);
  delete server.renewing; delete server.refusing;
  assert.deepEqual(server.asked.filter(one => one.startsWith('/api/state')), []);
  assert.equal((await session.fetch('/api/state', { signIn: next })).status, 200);
  assert.deepEqual([ended, session.hasCredentials()], [0, true]);
  console.log(`PASS a renewal refused with ${status} after a sign-in for the window took its place ends only the one it was for`);
}

// 12. Signing out ends the sign-in held as it is asked. One made while the server answered is not signed out with it.
{
  const server = serverOf('S1'), stores = { session: storeOf(), remembered: storeOf() };
  let ended = 0, part;
  const session = sessionOf(server, stores, { onSignedOut: () => ended++ });
  await session.signIn({ login: 'ada', password: 'x', remember: true });
  server.parting = new Promise(done => { part = done; });
  const leaving = session.signOut();
  await new Promise(done => setTimeout(done, 10));
  assert.equal(server.asked.at(-1), '/api/auth/logout t1');
  await session.signIn({ login: 'bo', password: 'x', remember: true });
  const next = session.heldSignIn();
  part();
  await leaving;
  delete server.parting;
  assert.deepEqual([ended, session.heldSignIn(), kept(stores.remembered)?.sign_in, [...server.live]], [0, next, next, ['t2']], 'a sign-out answered late ended the sign-in made since');
  assert.equal((await session.fetch('/api/state', { signIn: next })).status, 200);
  await session.signOut();
  assert.deepEqual([ended, session.hasCredentials(), stores.remembered.getItem(KEY), [...server.live]], [1, false, null, []]);
  console.log('PASS a sign-out answered after another sign-in ends only the one it was asked for');
}

// 13. A Serve that hosts the client signs in by cookie, which is not looked at here.
{
  const server = serverOf(null), asked = [];
  const session = createSession({ fetch: async (url, init) => { asked.push(url); return server.fetch(ORIGIN + url, { ...init, headers: { authorization: 'Bearer cookie' } }); } });
  server.live.add('cookie');
  assert.equal((await session.fetch('/api/auth/me')).status, 200);
  server.id = 'S1';
  assert.equal((await session.fetch('/api/auth/me')).status, 200);
  console.log('PASS the cookie of a hosting Serve is left alone');
}
