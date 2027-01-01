// Member vocabulary: the core answers it without a page.
import assert from 'node:assert/strict';
import { STATE_HELP, STATE_LABEL, effortLabel, handleFromName, waitSummary, waits } from '../../src/web/core/staff.js';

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
console.log('PASS member vocabulary');
