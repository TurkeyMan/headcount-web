// When a usage limit resets, in words.
import assert from 'node:assert/strict';
import { resetsAt } from '../../src/web/core/format.js';

const pass = (name: string) => console.log('PASS ' + name);

// A limit says when it resets: at a time today, tomorrow at a time, or on a date.
const noon = new Date(2026, 11, 24, 12, 0).getTime(), hours = (n: number) => new Date(noon + n * 3_600_000).toISOString();
const clock = (n: number) => new Date(noon + n * 3_600_000).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
assert.equal(resetsAt(hours(2), noon), 'resets at ' + clock(2));
assert.equal(resetsAt(hours(13), noon), 'resets tomorrow at ' + clock(13));
assert.equal(resetsAt(hours(35), noon), 'resets tomorrow at ' + clock(35));
assert.match(resetsAt(hours(37), noon), /^resets (?=.*26).* at /);
assert.equal(resetsAt(hours(-1), noon), 'resetting');
assert.equal(resetsAt(null), '');
pass('a limit says when it resets');
