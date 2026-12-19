// Local memory keys: drafts are kept per company and per signed-in user; other memory is shared across companies.
import assert from 'node:assert/strict';
import { userStorageKey } from '../../src/web/core/identity.js';
import { createLocalMemory, localMemoryKey } from '../../src/web/core/local-memory.js';

const bytes = new Map<string, string>([['harness:draft:conv:C-1', 'Unattributed legacy'], ['harness:draft:dm:peer', 'Old DM']]);
const storage = { getItem: (key: string) => bytes.get(key) ?? null, setItem: (key: string, value: string) => { bytes.set(key, value); }, removeItem: (key: string) => { bytes.delete(key); } };
const page = (company: string | null, user?: string) => createLocalMemory({ storage, keyFor: localMemoryKey(userStorageKey(user), company) });

const alpha = page('alpha'), beta = page('beta'), plain = page(null);
for (const key of ['draft:conv:C-1', 'draft:dm:peer']) {
  assert.equal(alpha.get(key), null); assert.equal(beta.get(key), null);
  alpha.set(key, 'Alpha text'); beta.set(key, 'Beta text');
  assert.equal(page('alpha').get(key), 'Alpha text'); assert.equal(page('beta').get(key), 'Beta text');
  alpha.set(key, ''); assert.equal(alpha.get(key), null); assert.equal(beta.get(key), 'Beta text');
}
// Draft text stored before company pages existed stays with the plain page and is never taken over.
assert.equal(plain.get('draft:conv:C-1'), 'Unattributed legacy'); assert.equal(plain.get('draft:dm:peer'), 'Old DM');
assert.equal(bytes.get('harness:draft:conv:C-1'), 'Unattributed legacy');
alpha.set('draft:conv:C-1', 'Shared sidechat');
assert.equal(alpha.get('draft:conv:C-1'), 'Shared sidechat'); assert.equal(alpha.get('draft:dm:peer'), null);
// Memory that is not a draft is shared by every company.
alpha.set('member-tab', 'context'); assert.equal(beta.get('member-tab'), 'context');
// Each signed-in user has their own drafts.
const signedIn = page('alpha', '11'), otherUser = page('alpha', '12');
assert.equal(signedIn.get('draft:conv:C-1'), null);
signedIn.set('draft:conv:C-1', 'Private text');
assert.equal(page('alpha', '11').get('draft:conv:C-1'), 'Private text');
assert.equal(otherUser.get('draft:conv:C-1'), null);
assert.equal(page('beta', '11').get('draft:conv:C-1'), null);
// Company ids that differ only in punctuation stay apart.
page('alpha:other').set('draft:conv:C-1', 'Distinct ID'); assert.equal(alpha.get('draft:conv:C-1'), 'Shared sidechat');
// Unreadable storage: get reports nothing stored, read reports that it could not tell, set is ignored.
const broken = createLocalMemory({ storage: { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } } });
assert.equal(broken.get('x'), null); assert.equal(broken.read('x'), undefined); broken.set('x', 'y');
console.log('PASS local memory: drafts per company and user, earlier draft text left in place, shared UI memory, blocked storage');
