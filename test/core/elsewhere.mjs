// The companies of a person's other servers, for the one list: each server is asked with its own sign-in, one with
// none is asked nothing, and what a server said is shown only for the sign-in it said it to, and only for a while.
// What the Serve that hosts the page said is shown only as its answer to the list that is about to open.
import assert from 'node:assert/strict';
import { SignInRequired } from '../../src/web/core/identity.js';
import { otherCompanies } from '../../src/web/app/live/elsewhere.js';

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
/**
 * Servers by address: { signedIn, signIn, user, name, companies, fails, held }, and what each was asked. `signIn` names
 * the sign-in this browser holds, `user` is who the server takes the one asking for, and `held` keeps back its answer
 * about companies until it is done. The last is the Serve that hosts the page, asked with a cookie.
 */
const servers = {
  'https://one.example': { signedIn: true, signIn: 'first', user: 1, name: 'Linux', companies: [{ id: 'headcount', name: 'Headcount', uid: 'u-1' }, { id: 'lab', name: 'Lab', uid: 'u-2' }] },
  'https://two.example': { signedIn: true, signIn: 'only', user: 1, name: '', companies: [{ id: 'headcount', name: 'Headcount' }] },
  'https://none.example': { signedIn: false, signIn: null, user: 1, name: '', companies: [{ id: 'secret', name: 'Not to be named' }] },
  '': { signedIn: null, signIn: null, user: 1, name: '', companies: [{ id: 'home', name: 'Home' }] },
};
const asked = [];
const sessionOf = origin => ({
  hasCredentials: () => servers[origin].signedIn,
  heldSignIn: () => servers[origin].signedIn ? servers[origin].signIn : null,
  async fetch(path, { headers = {} } = {}) {
    const server = servers[origin];
    asked.push(origin + path);
    if (server.fails === 'away') throw new TypeError('Failed to fetch');
    if (server.fails === 'changed') throw new (class extends SignInRequired {})();
    if (server.fails) return json(server.fails, { error: 'Not now' });
    if (path === '/api/auth/me') return json(200, { id: server.user, username: 'pat', server: origin ? { id: 'id of ' + origin, name: server.name } : undefined });
    if (path !== '/api/company-registry') return json(404, { error: 'Not found' });
    if (headers['X-Headcount-User'] !== String(server.user)) return json(401, { error: 'Another account is signed in' });
    const answer = json(200, { companies: server.companies });
    await server.held;
    return answer;
  },
});
let time = 0, giveUp = () => {};
const wait = () => new Promise(done => { giveUp = done; });
const all = Object.keys(servers), list = otherCompanies({ servers: all, sessionOf, now: () => time, wait });
const lines = known => known.map(one => [one.origin, one.name, one.companies.map(company => company.id).join(',')]);
/** What is shown without asking, and what a list about to open shows. */
const shown = () => lines(list.known()), opened = async () => lines(await list.ready());
const one = servers['https://one.example'], home = servers[''];

// Before any has answered, none is named.
assert.deepEqual(shown(), all.map(origin => [origin, null, '']));
await list.look();
assert.deepEqual(shown(), [['https://one.example', 'Linux', 'headcount,lab'], ['https://two.example', null, 'headcount'], ['https://none.example', null, ''], ['', null, '']]);
assert.deepEqual(await opened(), [['https://one.example', 'Linux', 'headcount,lab'], ['https://two.example', null, 'headcount'], ['https://none.example', null, ''], ['', null, 'home']]);
assert.ok(!asked.some(what => what.startsWith('https://none.example')), 'a server with no sign-in here is asked nothing');
assert.ok(asked.indexOf('https://one.example/api/auth/me') < asked.indexOf('https://one.example/api/company-registry'), 'who is signed in is asked before the companies');
assert.deepEqual(Object.keys(list.known()[0].companies[0]).sort(), ['id', 'name'], 'no more of a company than its id and name');

// A sign-in that ended since, as in another tab, takes its companies off the list at once.
one.signedIn = false;
assert.deepEqual(shown()[0], ['https://one.example', null, '']);
one.signedIn = true;
assert.deepEqual(shown()[0], ['https://one.example', 'Linux', 'headcount,lab']);

// So does another sign-in in its place: what the server said to the one before is not shown to the next, who has what
// the server says to them once it has been asked again.
Object.assign(one, { signIn: 'second', user: 2, companies: [{ id: 'other', name: 'Of the next person' }] });
assert.deepEqual(shown()[0], ['https://one.example', null, ''], 'the companies of the sign-in before are shown to the next');
await list.look();
assert.deepEqual(shown()[0], ['https://one.example', 'Linux', 'other']);

// An answer on its way while the sign-in is replaced says nothing here: it was given to the one before. The server is
// then due to be asked again, though it was asked only now.
let release;
one.held = new Promise(done => { release = done; });
asked.length = 0;
const late = list.look();
while (!asked.includes('https://one.example/api/company-registry')) await new Promise(setImmediate);
Object.assign(one, { signIn: 'third', user: 3, companies: [{ id: 'third', name: 'Of the third' }], held: null });
release();
await late;
assert.deepEqual(shown()[0], ['https://one.example', null, ''], 'an answer to the sign-in before was kept');
assert.deepEqual(shown()[1], ['https://two.example', null, 'headcount'], 'the others stay');
const again = list.ready();
assert.ok(again, 'the server whose answer was dropped is not asked again');
await again;
assert.deepEqual(shown()[0], ['https://one.example', 'Linux', 'third']);
// With all asked just now, a list about to open asks only the Serve that hosts the page; and nothing without that one.
asked.length = 0;
await list.ready();
assert.deepEqual(asked, ['/api/auth/me', '/api/company-registry'], 'all was asked just now');
const apart = otherCompanies({ servers: all.filter(Boolean), sessionOf, now: () => time, wait });
await apart.look();
assert.equal(apart.ready(), null, 'all was asked just now');

// One that refuses, does not answer, fails, or turns out to be another server is not named the next time it is asked.
for (const fails of [401, 'away', 500, 'changed']) {
  servers['https://two.example'].fails = fails;
  await list.look();
  assert.deepEqual(shown()[1], ['https://two.example', null, ''], String(fails));
  assert.deepEqual(shown()[0], ['https://one.example', 'Linux', 'third'], 'the others stay');
  servers['https://two.example'].fails = null;
  await list.look();
  assert.deepEqual(shown()[1], ['https://two.example', null, 'headcount']);
}

// The Serve that hosts the page is asked with the browser's cookie. Somebody else signed in with it between its two
// answers is refused the companies, which were asked for as the one before.
asked.length = 0;
const meanwhile = list.ready();
while (!asked.includes('/api/auth/me')) await Promise.resolve();
home.user = 2;   // the cookie is another person's before the companies are asked for
assert.deepEqual(lines(await meanwhile)[3], ['', null, ''], 'the companies were read for another person than was asked after');
assert.deepEqual((await opened())[3], ['', null, 'home']);

// Nothing here tells when the cookie came to be another person's, or nobody's: another tab does that. So what the
// hosting Serve said is never shown from what is kept, and each list about to open asks it anew.
assert.deepEqual(shown()[3], ['', null, ''], 'what the hosting Serve said before is shown without asking it');
Object.assign(home, { user: 5, companies: [{ id: 'theirs', name: 'Of whoever signed in since' }] });
assert.deepEqual((await opened())[3], ['', null, 'theirs'], 'the companies of the person before are shown to the next');
home.fails = 401;   // signed out in another tab
assert.deepEqual((await opened())[3], ['', null, ''], 'the companies of a person who signed out are shown');
home.fails = null;
// An answer under way when the list is asked for may be to the person before: the Serve is asked once more after it.
Object.assign(home, { user: 1, companies: [{ id: 'home', name: 'Home' }], held: new Promise(done => { release = done; }) });
asked.length = 0;
const before = list.look();
while (!asked.includes('/api/company-registry')) await new Promise(setImmediate);
Object.assign(home, { user: 5, companies: [{ id: 'theirs', name: 'Of whoever signed in since' }], held: null });
const opening = list.ready();
release();
await before;
assert.deepEqual(lines(await opening)[3], ['', null, 'theirs'], 'an answer from before the list was asked for is shown');
// Where it does not answer in the moment the list waits, the list opens without its companies, whatever is kept.
home.held = new Promise(done => { release = done; });
asked.length = 0;
const slow = list.ready();
while (!asked.includes('/api/company-registry')) await new Promise(setImmediate);
giveUp();
assert.deepEqual(lines(await slow).map(([, , companies]) => companies), ['third', 'headcount', '', ''], 'the hosting Serve did not answer in time, and is shown');
release();
home.held = null;
await list.look();

// What was said to a sign-in held here is fresh for half a minute: a list about to open asks no such server before
// that, and all of them after. It is shown for five minutes, and then no more.
asked.length = 0;
time += 29_000;
await list.ready();
assert.ok(!asked.some(what => what.startsWith('https:')), 'a server asked of late is asked again');
time += 2000;
assert.deepEqual(shown().map(([, , companies]) => companies), ['third', 'headcount', '', '']);
assert.deepEqual((await opened()).map(([, , companies]) => companies), ['third', 'headcount', '', 'theirs']);
assert.ok(asked.includes('https://one.example/api/company-registry') && asked.includes('https://two.example/api/company-registry'), 'asked again');
time += 5 * 60_000 + 1;
assert.deepEqual(shown().map(([, , companies]) => companies), ['', '', '', '']);
await list.look();
assert.deepEqual(shown()[0], ['https://one.example', 'Linux', 'third']);
console.log('elsewhere: ok');
