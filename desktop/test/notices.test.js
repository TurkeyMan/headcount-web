// What is told of while the person looks elsewhere.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createNotices } from '../src/notices.js';

function caught() {
  const shown = [], opened = [], at = { front: false };
  class Notification {
    static isSupported() { return true; }
    constructor(words) { Object.assign(this, words, { does: {}, open: true }); shown.push(this); }
    on(name, act) { this.does[name] = act; }
    show() {}
    close() { this.open = false; this.does.close?.(); }
  }
  return { shown, opened, at, notices: createNotices({ Notification, inFront: () => at.front, open: address => opened.push(address) }) };
}
const one = { address: 'decision/D-1', title: 'Ada needs a decision', body: 'Which way?' }, two = { address: 'chat/@bo', title: 'Bo wrote to you', body: 'New' }, three = { address: 'decision/D-3', title: 'Cy needs a decision', body: 'When?' };

test('news is told once, while the person looks elsewhere, and goes when it no longer waits', () => {
  const { shown, opened, at, notices } = caught();
  notices.report([one]);
  notices.report([one, two]); notices.report([one, two]);
  assert.deepEqual(shown.map(each => [each.title, each.body]), [['Bo wrote to you', 'New']]);
  shown[0].does.click();
  assert.deepEqual(opened, ['chat/@bo']);
  notices.report([one]);
  assert.equal(shown[0].open, false);
  notices.report([one, two]);
  assert.equal(shown.length, 2, 'the same place can have news again');
  notices.seen();
  assert.equal(shown[1].open, false);
  at.front = true;
  notices.report([one, two, three]);
  at.front = false;
  notices.report([one, two, three]);
  assert.equal(shown.length, 2, 'what came while they had the app before them is not told after');
  for (const bad of [null, {}, [null, {}, { address: 5 }]]) notices.report(bad);
});

test('what waited before the first list came is not news, however late it came', t => {
  t.mock.timers.enable({ apis: ['Date'] });
  const { shown, notices } = caught();
  notices.report(null);
  t.mock.timers.tick(60_000);
  notices.report(null);
  notices.report([one, two]);
  assert.equal(shown.length, 0);
});

test('what comes right after the first list is news, though that list was empty', () => {
  const { shown, notices } = caught();
  notices.report(null);
  notices.report([]);
  notices.report([one]);
  assert.deepEqual(shown.map(each => each.title), ['Ada needs a decision']);
});

test('another company starts over', () => {
  const { shown, notices } = caught();
  notices.report([]);
  notices.report([one]);
  notices.report(null);
  assert.equal(shown[0].open, false);
  notices.seen();
  notices.report([two, three]);
  assert.equal(shown.length, 1, 'what waited there already is not news');
  notices.report([two, three, one]);
  assert.equal(shown.length, 2);
});

test('news names its company where that needs saying', () => {
  const { shown, notices } = caught();
  notices.report([], 'North');
  notices.report([one], 'North');
  notices.report([one, two]);
  assert.deepEqual(shown.map(each => each.title), ['Ada needs a decision (North)', 'Bo wrote to you']);
});
