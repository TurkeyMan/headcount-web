// What a device keeps is kept for the server it belongs to: two servers with the same user number and company never share it.
import assert from 'node:assert/strict';
import { createCompanyClient, keptKey } from '../../src/web/core/client.js';
import { moveKept, placeOf } from '../../src/web/core/place.js';

const storageOf = (values = new Map()) => ({ values, getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, String(value)); }, removeItem: key => { values.delete(key); }, keys: () => [...values.keys()] });
/** A signed-in session with a server that says it is `server`: { id, name }, or nothing for one from before servers had IDs. Every server has user 1. */
const sessionWith = server => ({ fetch: async path => { assert.equal(path, '/api/auth/me'); return new Response(JSON.stringify({ id: 1, username: 'ada', ...(server ? { server } : {}) })); } });
let ids = 0;
const PC = 'http://127.0.0.1:4780', LINUX = 'https://headcount.example';
const open = (storage, { server = null, where, company = 'headcount', companyKey = company, inherits = false, windowStorage = null }) =>
  createCompanyClient({ session: sessionWith(server), company, companyKey, where, mine: 'workspace:', inherits, storage, windowStorage, newId: () => 'id-' + ++ids });

// The place of a server is its ID, or its address while it gives none.
assert.equal(placeOf({ id: 'abc', origin: PC }), 'server:abc:');
assert.equal(placeOf({ origin: PC }), 'at:http://127.0.0.1:4780:');
assert.equal(placeOf({ id: '', origin: '' }), 'at::');
assert.notEqual(placeOf({ id: 'at', origin: 'x' }), placeOf({ origin: 'at:x' }), 'an ID is never taken for an address');

// 1. Two servers, each with user 1 and a company "headcount", reached from one page: neither sees what was kept for the other.
{
  const storage = storageOf(), window = storageOf();
  const pc = await open(storage, { where: PC, windowStorage: window }), linux = await open(storage, { server: { id: 'L1', name: 'Linux' }, where: LINUX, windowStorage: window });
  pc.memory.set('workspace:unsent:headcount', 'for the PC');
  pc.windowMemory.set('workspace:layout:headcount', 'tabs of the PC');
  assert.equal(linux.memory.get('workspace:unsent:headcount'), null);
  assert.equal(linux.windowMemory.get('workspace:layout:headcount'), null);
  linux.memory.set('workspace:unsent:headcount', 'for Linux');
  assert.deepEqual([pc.memory.get('workspace:unsent:headcount'), linux.memory.get('workspace:unsent:headcount')], ['for the PC', 'for Linux']);
  assert.deepEqual([...storage.values.keys()].sort(), ['at:http://127.0.0.1:4780:serve-user:1:harness:workspace:unsent:headcount', 'server:L1:serve-user:1:harness:workspace:unsent:headcount']);
  // The changes whose outcome is not known are each server's own too.
  assert.notEqual(pc.journal.key, linux.journal.key);
  assert.deepEqual([pc.journal.key, linux.journal.key], ['at:http://127.0.0.1:4780:serve-user:1:headcount.writes', 'server:L1:serve-user:1:headcount.writes']);
  assert.deepEqual([pc.server, linux.server], [null, { id: 'L1', name: 'Linux' }]);
  // A server keeps its place at another address, and a name is no part of it.
  const moved = await open(storage, { server: { id: 'L1', name: '' }, where: 'https://other.example' });
  assert.equal(moved.memory.get('workspace:unsent:headcount'), 'for Linux');
  assert.deepEqual(moved.server, { id: 'L1', name: '' });
  // What is kept for the person whatever the company, such as the company opened last, is found before a company is opened.
  pc.memory.set('workspace:company', 'headcount');
  assert.equal(storage.getItem(keptKey({ user: '1', server: null, where: PC })('workspace:company')), 'headcount');
  assert.equal(storage.getItem(keptKey({ user: '1', server: { id: 'L1', name: 'Linux' }, where: LINUX })('workspace:company')), null);
  assert.equal(storage.getItem(keptKey({ user: '1', server: { id: 'P1', name: '' }, where: PC })('workspace:company')), null, 'nor for a server that gives an ID at the same address');
  assert.equal(storage.getItem(keptKey({ user: '2', server: null, where: PC })('workspace:company')), null);
}

// 2. A server that gives an ID for the first time, after an update, and one that has taken its place at the address look
// the same from here. Either starts with nothing, and what was kept for the address stays as it was, for nobody.
{
  const storage = storageOf(), window = storageOf();
  const old = await open(storage, { where: PC, windowStorage: window });
  old.memory.set('workspace:unsent:headcount', 'typed before');
  old.memory.set('workspace:choices', 'dark');
  old.windowMemory.set('workspace:layout:headcount', 'tabs before');
  const kept = JSON.stringify([...storage.values]), keptOfWindow = JSON.stringify([...window.values]);
  for (const id of ['updated', 'replaced']) {
    const now = await open(storage, { server: { id, name: '' }, where: PC, windowStorage: window });
    assert.deepEqual([now.memory.get('workspace:unsent:headcount'), now.memory.get('workspace:choices'), now.windowMemory.get('workspace:layout:headcount')], [null, null, null], id);
    assert.deepEqual(now.journal.read(), [], id);
  }
  assert.deepEqual([JSON.stringify([...storage.values]), JSON.stringify([...window.values])], [kept, keptOfWindow], 'nothing of the address was moved, changed or removed');
  // An older program started again at the address finds what the address had, and nothing of the server with an ID.
  const updated = await open(storage, { server: { id: 'updated', name: '' }, where: PC });
  updated.memory.set('workspace:unsent:headcount', 'typed since');
  const back = await open(storage, { where: PC });
  assert.equal(back.memory.get('workspace:unsent:headcount'), 'typed before');
}

// 3. What was kept before servers were told apart has no server on it. Where the page had used one server only, it is
// that address's: its own while it gives no ID, and nobody's once it gives one. Only what the interface keeps is moved.
{
  const before = () => storageOf(new Map([['serve-user:1:harness:workspace:unsent:headcount', 'typed'], ['serve-user:1:harness:workspace:choices', 'dark'], ['serve-user:2:harness:workspace:choices', 'light'],
    ['serve-user:1:harness:company:headcount:draft:dm:ada', 'of the earlier page'], ['serve-user:1:headcount.writes', '[{"id":"w1","state":"unknown"}]']]));
  const storage = before(), window = storageOf(new Map([['serve-user:1:harness:workspace:layout:headcount', 'tabs']]));
  const pc = await open(storage, { where: PC, inherits: true, windowStorage: window });
  assert.deepEqual([pc.memory.get('workspace:unsent:headcount'), pc.memory.get('workspace:choices'), pc.windowMemory.get('workspace:layout:headcount')], ['typed', 'dark', 'tabs']);
  assert.deepEqual([...storage.values.keys()].sort(), ['at:http://127.0.0.1:4780:serve-user:1:harness:workspace:choices', 'at:http://127.0.0.1:4780:serve-user:1:harness:workspace:unsent:headcount',
    'serve-user:1:harness:company:headcount:draft:dm:ada', 'serve-user:1:headcount.writes', 'serve-user:2:harness:workspace:choices'], 'another user\'s, the earlier page\'s and the changes not known stay where they were');
  assert.deepEqual(pc.journal.read(), [], 'no change of before is taken for this server\'s, so none can be sent again');
  // Something kept for the address since is not overwritten by what was there before.
  storage.setItem('serve-user:1:harness:workspace:choices', 'older');
  assert.equal((await open(storage, { where: PC, inherits: true })).memory.get('workspace:choices'), 'dark');
  assert.equal(storage.getItem('serve-user:1:harness:workspace:choices'), 'older');
  // A server that gives an ID: it goes to the address, and is not shown.
  const fresh = before(), linux = await open(fresh, { server: { id: 'L1', name: 'Linux' }, where: LINUX, inherits: true });
  assert.deepEqual([linux.memory.get('workspace:unsent:headcount'), linux.memory.get('workspace:choices')], [null, null]);
  assert.equal(fresh.getItem('at:https://headcount.example:serve-user:1:harness:workspace:unsent:headcount'), 'typed');
  // Where the page had used several servers, or this is not the one, nothing is touched.
  const several = before(), was = JSON.stringify([...several.values]);
  assert.equal((await open(several, { where: PC })).memory.get('workspace:unsent:headcount'), null);
  assert.equal(JSON.stringify([...several.values]), was);
}

// 4. A company is told from the others of its server by what lasts: one that takes the id of another does not get what was kept for that.
{
  const storage = storageOf(), server = { id: 'L1', name: '' };
  const first = await open(storage, { server, where: LINUX, companyKey: 'uid-1' }), second = await open(storage, { server, where: LINUX, companyKey: 'uid-2' });
  first.memory.set('draft:dm:ada', 'for the first');
  assert.deepEqual([first.memory.get('draft:dm:ada'), second.memory.get('draft:dm:ada')], ['for the first', null]);
  // It is asked of the server by its id all the same.
  assert.deepEqual([first.company, second.company, first.base], ['headcount', 'headcount', '/api/company/headcount/']);
}

// 5. Storage that cannot list what it holds, or refuses, moves nothing and stops nothing.
{
  const values = new Map([['serve-user:1:harness:workspace:choices', 'dark']]);
  const closed = { getItem: key => values.get(key) ?? null, setItem: () => { throw new Error('full'); }, removeItem: key => { values.delete(key); }, keys: () => [...values.keys()] };
  moveKept(closed, 'serve-user:1:', 'at:x:serve-user:1:');
  assert.deepEqual([...values.keys()], ['serve-user:1:harness:workspace:choices'], 'what could not be written where it goes is not removed where it was');
  moveKept(null, 'a', 'b');
  moveKept({ getItem: () => null }, 'a', 'b');
  const client = await open({ getItem: () => { throw new Error('closed'); }, setItem: () => { throw new Error('closed'); }, removeItem: () => {} }, { where: PC, inherits: true });
  assert.equal(client.memory.get('workspace:choices'), null);
}
