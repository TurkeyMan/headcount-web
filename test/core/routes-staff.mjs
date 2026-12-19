// Routes and member vocabulary: the core answers these without a page.
import assert from 'node:assert/strict';
import { destinationRoute, hashParts, isConversationId, isDeletedRef, paneRoute, refHref } from '../../src/web/core/routes.js';
import { STATE_HELP, STATE_LABEL, effortLabel, handleFromName, waitSummary, waits } from '../../src/web/core/staff.js';

assert.deepEqual(hashParts('#/team/sam%20b/chat'), ['team', 'sam b', 'chat']);
assert.deepEqual(hashParts(''), ['']);
assert.equal(refHref('@sam'), '#/team/sam');
assert.equal(refHref('D-4'), '#/decisions');
assert.equal(refHref('T-12'), '#/tickets/T-12');
assert.equal(refHref('C-5'), '#/conversations/C-5');
assert.equal(refHref('C-5:812'), '#/conversations/C-5/message/812');
assert.equal(refHref('kb:build-notes'), '#/kb/build-notes');
assert.ok(isDeletedRef('@deleted-worker-7') && !isDeletedRef('@sam') && !isDeletedRef(undefined));
assert.ok(isConversationId('C-12') && !isConversationId('C-0') && !isConversationId('T-12'));
assert.equal(destinationRoute({ kind: 'worker', id: 'sam b' }), '#/team/sam%20b/activity');
assert.equal(destinationRoute({ kind: 'conversation', id: 'C-5' }), '#/conversations/C-5');
assert.equal(paneRoute({ kind: 'worker', id: 'sam' }), '#/team/sam/pane');
assert.equal(paneRoute({ kind: 'conversation', id: 'C-5' }), '#/conversations/C-5/pane');

for (const state of Object.keys(STATE_LABEL)) assert.ok(STATE_HELP[state], `help for ${state}`);
assert.equal(handleFromName('Zoë  Ångström!'), 'zoe-angstrom');
assert.equal(handleFromName('--_x'.padEnd(60, 'y')).length, 40);
assert.equal(effortLabel('xhigh'), 'Extra high');
assert.equal(effortLabel('low'), 'Low');
assert.equal(waits({}), false);
assert.equal(waitSummary({}), '');
const waiting = { waiting: [{ who: '@sam', why: 'decision', ref: 'D-4' }], rest: { category: 'blocked', on: 'T-9', reason: 'needs access' }, start_error: { reason: 'no account' } };
assert.equal(waits(waiting), true);
assert.equal(waitSummary(waiting), 'Waiting on @sam to decide D-4 · Says: blocked on T-9: needs access · Cannot start: no account');
console.log('PASS routes and member vocabulary');
