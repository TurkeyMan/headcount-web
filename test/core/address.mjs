// What the page's address names inside a company, and what the addresses of the earlier client named.
import assert from 'node:assert/strict';
import { cameFrom, fromOld, pathOf, thingIn } from '../../src/web/app/address.js';

// Each kind of thing has a path, and the path reads back as the thing.
for (const [address, post, path] of [
  ['ticket/T-12', null, 'ticket/T-12'], ['chat/C-5', null, 'chat/C-5'], ['chat/C-5', '812', 'chat/C-5/812'], ['chat/@ada', null, 'chat/@ada'],
  ['chat/@acme:ada', null, 'chat/@acme:ada'], ['kb/deploy-process', null, 'kb/deploy-process'], ['pr/example/site#7', null, 'pr/example/site/7'],
  ['pr/example/my.site-2#186', null, 'pr/example/my.site-2/186'], ['decision/D-7', null, 'decision/D-7'], ['cost/all', null, 'cost/all'], ['cost/@ada', null, 'cost/@ada'],
  ['cost/P:web', null, 'cost/P:web'], ['limits/all', null, 'limits/all'], ['stopped/all', null, 'stopped/all'], ['notices/all', null, 'notices/all'],
]) {
  assert.equal(pathOf(address, post), path, address);
  assert.deepEqual(thingIn(path), { address, post }, path);
}
assert.deepEqual(thingIn('chat/C-5/812'), { address: 'chat/C-5', post: '812' });
assert.equal(pathOf('chat/C-5', 812), 'chat/C-5/812', 'a post may be given as a number');
assert.equal(pathOf('chat/@ada', '812'), 'chat/@ada', 'a person\'s chat has no posts to name');
assert.equal(pathOf('ticket/T-12', '3'), 'ticket/T-12', 'only a chat has posts');
// Written with escapes, it is the same thing.
assert.deepEqual(thingIn('chat/%40ada'), { address: 'chat/@ada', post: null });
assert.equal(thingIn(''), null);
assert.equal(thingIn(undefined), null);

// What names nothing the page can open is unknown, and no address is made for it: nothing but ids and slugs passes.
for (const path of ['nothing/1', 'ticket', 'ticket/', 'ticket/T-12/extra', 'chat/C-5/abc', 'chat/@ada/812', 'chat/C-5/812/9', 'pr/7', 'pr/example/site', 'pr/example/site/x', 'pr/example/site/7/8',
  'kb/two%20words', 'kb/a%2Fb', 'ticket/%E0%A4%A', 'ticket/<b>', 'kb/' + 'a'.repeat(201), 'settings/people', 'session/1'])
  assert.deepEqual(thingIn(path), { unknown: true }, path);
for (const address of ['pr/https://example.org/x', 'pr/186', 'kb/two words', 'missing/1', 'ticket/a/b', 'chat/C-5?x=1', 'plain', ''])
  assert.equal(pathOf(address), null, address);

// The addresses of the earlier client, and what each opens here.
for (const [old, opens] of [
  ['#/team/ada', { address: 'chat/@ada', post: null }],
  ['#/team/ada/chat', { address: 'chat/@ada', post: null }],
  ['#/team/ada/activity', { address: 'chat/@ada', post: null }],
  ['#/team/ada/pane', { address: 'chat/@ada', post: null }],
  ['#/graveyard/ada', { address: 'chat/@ada', post: null }],
  ['#/conversations/C-5', { address: 'chat/C-5', post: null }],
  ['#/conversations/C-5/pane', { address: 'chat/C-5', post: null }],
  ['#/conversations/C-5/message/812', { address: 'chat/C-5', post: '812' }],
  ['#/conversations/C-5/message/x', { address: 'chat/C-5', post: null }],
  ['#/tickets/T-12', { address: 'ticket/T-12', post: null }],
  ['#/tickets/T-12/all', { address: 'ticket/T-12', post: null }],
  ['#/kb/deploy-process', { address: 'kb/deploy-process', post: null }],
  ['#/kb/deploy-process/edit', { address: 'kb/deploy-process', post: null }],
  ['#/inbox', { address: 'notices/all', post: null }],
  ['#/stoppages', { address: 'stopped/all', post: null }],
  ['#/burn', { address: 'cost/all', post: null }],
  ['#/burn/@ada', { address: 'cost/all', post: null }],
  // Its lists.
  ['#/team', { mode: 'team' }], ['#/graveyard', { mode: 'team' }], ['#/conversations', { mode: 'chats' }], ['#/conversations/new', { mode: 'chats' }],
  ['#/tickets', { mode: 'tickets' }], ['#/tickets/all', { mode: 'tickets' }], ['#/kb', { mode: 'knowledge' }], ['#/decisions', { mode: 'attention' }],
  ['#/team/two%20words', { mode: 'team' }], ['#/kb/a%2Fb', { mode: 'knowledge' }],
  // Pages that have no place of their own here, and no address at all: the company alone.
  ['#/roles', null], ['#/roles/coder/edit', null], ['#/company', null], ['#/accounts', null], ['#/settings', null], ['#/projects/web', null], ['#/create-role', null],
  ['', null], ['#', null], ['#/', null], [undefined, null], ['#/%E0%A4%A', null], ['#/acme', null],
  // A word that every object answers to is no page of the earlier client, and harms nothing.
  ['#/constructor', null], ['#/constructor/x', null], ['#/toString', null], ['#/__proto__', null], ['#/__proto__/T-1', null], ['#/hasOwnProperty/call', null], ['#/valueOf/a/b/c', null],
]) assert.deepEqual(fromOld(old), opens, String(old));

// Where the server led here from: the two forms it writes, and nothing else.
assert.deepEqual(cameFrom('?was=/c/acme/'), { company: 'acme' });
assert.deepEqual(cameFrom('?was=%2Fc%2Facme%2F'), { company: 'acme' });
assert.deepEqual(cameFrom('?was=/c/my%2520company/'), { company: 'my company' }, 'the id is written as it was in the path');
assert.deepEqual(cameFrom('?x=1&was=/'), { company: null });
for (const search of ['', '?', '?was=', '?was=/c/', '?was=/c/acme', '?was=c/acme/', '?was=/c/a/b/', '?was=//', '?was=/c/acme/extra', '?was=https://example.org/c/acme/', '?was=/app/', '?serve=x', '?was=/c/%25E0%25A4%25A/'])
  assert.equal(cameFrom(search), null, search);
