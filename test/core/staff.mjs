// Member vocabulary: the core answers it without a page.
import assert from 'node:assert/strict';
import { STATE_LABEL, WAIT_WHY, handleFromName, restLine, startLine } from '../../src/web/core/staff.js';

assert.equal(STATE_LABEL.sleeping, 'asleep');
assert.equal(WAIT_WHY.decision, 'to decide');
assert.equal(handleFromName('Zoë  Ångström!'), 'zoe-angstrom');
assert.equal(handleFromName('--_x'.padEnd(60, 'y')).length, 40);
assert.equal(restLine({ category: 'blocked', on: 'T-9', reason: 'needs access' }), 'blocked on T-9: needs access');
assert.equal(restLine({ category: 'done' }), 'done');
assert.equal(startLine({ reason: 'no account' }), 'no account');
console.log('PASS member vocabulary');
