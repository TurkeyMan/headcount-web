// Drafts: one per destination, a send owns only the snapshot it started with, and failures keep the draft.
import assert from 'node:assert/strict';
import { createDrafts } from '../../src/web/core/drafts.js';

const stored = new Map(), released = [];
let changes = 0, blocked = false;
const memory = { get: k => stored.get(k) ?? null, read: k => stored.get(k) ?? null, set: (k, v) => { if (v) stored.set(k, v); else stored.delete(k); } };
const drafts = createDrafts({ memory, onChange: () => changes++, isBlocked: () => blocked, releaseItem: item => released.push(item.url) });
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

stored.set('draft:conv:C-9', 'kept from before');
assert.equal(drafts.draft('conv:C-9').text, 'kept from before');

const a = drafts.draft('dm:alice'), b = drafts.draft('conv:C-2');
a.text = 'first'; a.items.push({ name: 'first.png', url: 'first' });
b.text = 'other'; b.items.push({ name: 'other.png', url: 'other' });
assert.equal(drafts.draft('dm:alice'), a); assert.equal(drafts.draft('conv:C-2'), b);

// A second send while one is pending does nothing.
const read = deferred(); let posts = 0, taken;
const sending = drafts.post('dm:alice', items => { taken = items; return read.promise; }, async (text, files) => { posts++; assert.equal(text, 'first'); assert.equal(files, 'bytes'); });
assert.equal(a.sending, true);
await drafts.post('dm:alice', () => assert.fail('duplicate read'), () => assert.fail('duplicate post'));
// Edits made while the files are being read belong to the next send.
a.items.splice(0, 1); a.items.push({ name: 'later.png', url: 'later' }); a.text = 'later text'; a.revision++;
stored.set('draft:dm:alice', a.text);
read.resolve('bytes'); assert.deepEqual(await sending, { result: undefined });
assert.equal(posts, 1); assert.equal(taken[0].name, 'first.png');
assert.equal(a.text, 'later text'); assert.equal(a.items[0].name, 'later.png');
assert.equal(b.text, 'other'); assert.equal(b.items[0].name, 'other.png');
assert.equal(a.sending, false);

// Failures to read the files or to post leave the draft and say why.
await drafts.post('dm:alice', async () => { throw Error('read failed'); }, () => assert.fail());
assert.equal(a.error, 'read failed'); assert.equal(a.items.length, 1); assert.equal(a.text, 'later text');
await drafts.post('dm:alice', async () => 'bytes', async () => { throw Error('server refused'); });
assert.equal(a.error, 'server refused'); assert.equal(a.items.length, 1);

// An unresolved earlier send blocks a resend.
blocked = true;
await drafts.post('dm:alice', () => assert.fail('blocked read'), () => assert.fail('blocked post'));
assert.match(a.error, /unknown outcome/); assert.equal(a.text, 'later text');
blocked = false;

// A sent draft is cleared and its file previews released.
await drafts.post('dm:alice', async () => 'bytes', async () => 'sent');
assert.equal(a.text, ''); assert.equal(a.items.length, 0); assert.ok(released.includes('later'));
assert.equal(stored.has('draft:dm:alice'), false); assert.equal(a.error, '');

// Another composer sharing the stored key wrote during the send: its text is kept.
const c = drafts.draft('conv:C-3'); c.text = 'mine';
const gate = deferred();
const shared = drafts.post('conv:C-3', async () => [], () => gate.promise);
stored.set('draft:conv:C-3', 'typed elsewhere'); gate.resolve(); await shared;
assert.equal(c.text, 'typed elsewhere'); assert.equal(stored.get('draft:conv:C-3'), 'typed elsewhere');

// Nothing to send.
assert.equal(await drafts.post('conv:C-4', () => assert.fail(), () => assert.fail()), undefined);
assert.ok(changes > 0);
console.log('PASS drafts: per destination, snapshot sends, duplicate guard, failures, blocked resend, shared stored text, cleanup');
