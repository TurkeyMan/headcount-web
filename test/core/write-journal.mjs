// The write journal: recorded before sending, removed only on a definite outcome, never resent.
import assert from 'node:assert/strict';
import { acceptRoute, acceptTool, createWriteJournal, STALE_PENDING_MS, writeRefs } from '../../src/web/core/write-journal.js';

const reply = (status, text) => ({ ok: status >= 200 && status < 300, status, statusText: 'status ' + status, text: async () => text });
function setup({ company = 'alpha', pageId = 'page-1', bytes = new Map() } = {}) {
  let id = 0, changes = 0, unauthorized = 0, next = async () => reply(200, '{"ok":true,"result":7}');
  const sent = [];
  const storage = { failing: false,
    getItem: key => { if (storage.failing) throw new Error('blocked'); return bytes.get(key) ?? null; },
    setItem: (key, value) => { if (storage.failing) throw new Error('blocked'); bytes.set(key, value); } };
  const journal = createWriteJournal({ storage, key: 'writes', pageId, newId: () => pageId + '-' + ++id, company,
    fetch: async (url, init) => { sent.push({ url, init }); return next(); }, headers: { 'X-Headcount-User': '5' },
    hrefFor: (c, route) => (c ? `/c/${c}/` : '/') + route, onChange: () => changes++, onUnauthorized: () => unauthorized++ });
  return { journal, storage, bytes, sent, respond: fn => { next = fn; }, changes: () => changes, unauthorized: () => unauthorized };
}

// Judging acknowledgements.
assert.equal(acceptTool(reply(200), { ok: true, result: 1 }), 'ok');
assert.equal(acceptTool(reply(409), { ok: false, error: 'no' }), 'refused');
assert.equal(acceptTool(reply(500), { ok: false }), 'unknown');
assert.equal(acceptTool(reply(200), { ok: false }), 'unknown');
assert.equal(acceptTool(reply(200), 'text'), 'unknown');
assert.equal(acceptRoute(reply(200), {}), 'ok');
assert.equal(acceptRoute(reply(403), { ok: false }), 'refused');
assert.equal(acceptRoute(reply(403), {}), 'unknown');
assert.equal(writeRefs({ ticket: 3, slug: 'a', handle: 'x', other: 1 }), '3 a');
assert.equal(writeRefs(undefined), '');

// A definite success sends once and leaves nothing behind.
{
  const t = setup();
  const json = await t.journal.send('/api/tool/x', { a: 1 }, 'x 3', acceptTool, '#/tickets/T-3');
  assert.deepEqual(json, { ok: true, result: 7 });
  assert.equal(t.sent.length, 1); assert.equal(t.sent[0].init.method, 'POST');
  assert.equal(t.sent[0].init.headers['X-Headcount-User'], '5'); assert.equal(t.sent[0].init.body, '{"a":1}');
  assert.deepEqual(t.journal.read(), []); assert.equal(t.journal.hasInFlight(), false); assert.ok(t.changes() > 0);
}
// The entry is stored before the request leaves, and names where to check it.
{
  const t = setup(); let during;
  t.respond(async () => { during = t.journal.read(); return reply(200, '{"ok":true}'); });
  await t.journal.send('/u', {}, 'conv_post C-1', acceptTool, '#/conversations/C-1', 'conv:C-1');
  assert.equal(during.length, 1);
  assert.deepEqual({ ...during[0], at: 'time' }, { id: 'page-1-1', page: 'page-1', state: 'pending', company: 'alpha', what: 'conv_post C-1', route: '#/conversations/C-1', at: 'time', draft: 'conv:C-1' });
}
// A refusal is definite: the server's reason is thrown and nothing is left.
{
  const t = setup(); t.respond(async () => reply(409, '{"ok":false,"error":"Ticket is closed"}'));
  await assert.rejects(t.journal.send('/u', {}, 'x', acceptTool), /Ticket is closed/);
  assert.deepEqual(t.journal.read(), []);
  t.respond(async () => reply(409, '{"ok":false,"error":"At version 4 now","code":"VERSION_CHANGED"}'));
  assert.equal((await t.journal.send('/u', {}, 'x', acceptTool).catch(e => e)).code, 'VERSION_CHANGED', 'with the code the server gave it');
}
// An ended session is reported as well as refused.
{
  const t = setup(); t.respond(async () => reply(401, '{"ok":false,"error":"Sign in"}'));
  await assert.rejects(t.journal.send('/u', {}, 'x', acceptTool), /Sign in/); assert.equal(t.unauthorized(), 1);
}
// Anything else is unknown: kept, marked, never resent.
for (const failure of [async () => { throw new Error('network'); }, async () => reply(200, '{"ok":tr'), async () => reply(502, '{"ok":false}')]) {
  const t = setup(); t.respond(failure);
  const error = await t.journal.send('/u', {}, 'ticket_update 3', acceptTool, '#/tickets/T-3').catch(e => e);
  assert.equal(error.code, 'OUTCOME_UNKNOWN'); assert.match(error.message, /Outcome unknown: ticket_update 3\. It was not resent/);
  assert.deepEqual(error.journal, { id: 'page-1-1', href: '/c/alpha/#/tickets/T-3' });
  assert.equal(t.sent.length, 1);
  const rows = t.journal.read(); assert.equal(rows.length, 1); assert.equal(rows[0].state, 'unknown');
  assert.deepEqual(t.journal.unresolved().map(row => row.id), ['page-1-1']);
  assert.equal(t.journal.entryHref(rows[0]), '/c/alpha/#/tickets/T-3');
  assert.equal(t.journal.dismiss('page-1-1'), true); assert.deepEqual(t.journal.read(), []);
}
// If the change cannot be recorded first, it is not sent.
{
  const t = setup(); t.storage.failing = true;
  await assert.rejects(t.journal.send('/u', {}, 'x', acceptTool), /Not sent: this change could not be recorded first \(browser storage is unavailable\)\. Nothing was changed\./);
  assert.equal(t.sent.length, 0); assert.throws(() => t.journal.read(), /unavailable/); assert.equal(t.journal.dismiss('any'), false);
}
// A damaged journal is left untouched and refuses every send.
{
  const t = setup({ bytes: new Map([['writes', '{not json']]) });
  await assert.rejects(t.journal.send('/u', {}, 'x', acceptTool), /Not sent.*damaged/);
  assert.equal(t.bytes.get('writes'), '{not json'); assert.equal(t.sent.length, 0);
}
// Leaving the page turns what is still in flight into unknown; waiting is bounded.
{
  const t = setup(); let release;
  t.respond(() => new Promise(done => { release = () => done(reply(200, '{"ok":true}')); }));
  const pending = t.journal.send('/u', {}, 'slow', acceptTool);
  await Promise.resolve();
  assert.equal(t.journal.hasInFlight(), true); assert.equal(t.journal.isInFlight('page-1-1'), true);
  assert.deepEqual(t.journal.unresolved(), []);
  await t.journal.settle(10); assert.equal(t.journal.hasInFlight(), true);
  t.journal.abandonInFlight(); assert.equal(t.journal.read()[0].state, 'unknown');
  release(); await pending; await t.journal.settle();
  assert.deepEqual(t.journal.read(), []);
}
// Another page's pending entry is unknown only once it is old; this page's is unknown when nothing is running for it.
{
  const now = Date.parse('2026-01-01T00:10:00Z');
  const row = (id, page, at, state = 'pending') => ({ id, page, state, company: null, what: id, route: '', at });
  const rows = [row('mine', 'page-1', '2026-01-01T00:09:59Z'), row('fresh', 'page-2', new Date(now - STALE_PENDING_MS + 1000).toISOString()),
    row('stale', 'page-2', new Date(now - STALE_PENDING_MS - 1000).toISOString()), row('marked', 'page-2', '2026-01-01T00:09:59Z', 'unknown')];
  const t = setup({ company: null, bytes: new Map([['writes', JSON.stringify(rows)]]) });
  assert.deepEqual(t.journal.unresolved(undefined, now).map(r => r.id), ['mine', 'stale', 'marked']);
  assert.equal(t.journal.entryHref(rows[0]), '/');
}
console.log('PASS write journal: recorded first, definite outcomes clear, unknown kept and never resent, refusal before send, leaving, other pages');
