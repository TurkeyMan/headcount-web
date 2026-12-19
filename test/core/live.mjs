// Live values: shared reads, timed refresh only while watched, no overlap, changes only when something changed.
import assert from 'node:assert/strict';
import { createLive } from '../../src/web/core/live.js';

function setup() {
  const timers = new Map(); let ids = 0;
  const live = createLive({ setTimer: (run, ms) => { timers.set(++ids, { run, ms }); return ids; }, clearTimer: id => void timers.delete(id) });
  /** Runs the one pending timer. */
  const tick = () => { assert.equal(timers.size, 1, 'one timer pending'); const [[id, timer]] = timers; timers.delete(id); timer.run(); return timer.ms; };
  return { live, timers, tick };
}
const settle = () => new Promise(resolve => setImmediate(resolve));
function source(first) {
  let next = first, reads = 0; const waiting = []; let hold = false; const signals = [];
  return {
    load: signal => { reads++; signals.push(signal); return hold ? new Promise((resolve, reject) => waiting.push({ resolve, reject })) : Promise.resolve(typeof next === 'function' ? next() : next); },
    set: value => { next = value; }, reads: () => reads, signals,
    hold: () => { hold = true; }, release: value => waiting.shift().resolve(value), fail: error => waiting.shift().reject(error),
  };
}

{
  const { live, timers, tick } = setup(), state = source({ unread: 1 });
  const value = live.watch('state', state.load, { every: 3000 });
  assert.equal(state.reads(), 0, 'nothing is read until someone watches');
  assert.equal(value.loaded, false);
  const seen = [];
  const stop = value.subscribe(v => seen.push(v.value));
  await settle();
  assert.deepEqual(seen, [{ unread: 1 }]);
  assert.equal(tick(), 3000);
  await settle();
  assert.equal(state.reads(), 2);
  assert.equal(seen.length, 1, 'an unchanged value tells nobody');
  state.set({ unread: 2 });
  tick(); await settle();
  assert.deepEqual(seen, [{ unread: 1 }, { unread: 2 }]);

  // A second view of the same thing shares the value and the read.
  const other = live.watch('state', () => { throw new Error('the first load is kept'); });
  assert.equal(other, value);
  const seenToo = [];
  const stopToo = other.subscribe(v => seenToo.push(v.value));
  await settle();
  assert.equal(state.reads(), 3, 'a later subscriber adds no read of its own');
  stop();
  assert.equal(timers.size, 1, 'still watched by the other view');
  stopToo();
  assert.equal(timers.size, 0, 'no timer once nobody watches');
  console.log('PASS shared value, timed refresh while watched, silent when unchanged');
}

{
  const { live, timers } = setup(), ticket = source({ now: 'a' });
  ticket.hold();
  const value = live.watch('ticket:T-1', ticket.load, { every: 4000 });
  const seen = [];
  value.subscribe(v => seen.push(v.error ? 'error: ' + v.error.message : v.value.now));
  const first = value.refresh(), second = value.refresh();
  assert.equal(ticket.reads(), 1, 'reads never overlap');
  ticket.release({ now: 'a' });
  await settle();
  assert.equal(ticket.reads(), 2, 'a refresh asked for during a read runs one more read after it');
  ticket.release({ now: 'b' });
  await Promise.all([first, second]); await settle();
  assert.deepEqual(seen, ['a', 'b']);
  assert.equal(timers.size, 1);

  // A failed read keeps the last good value and is reported once.
  const failing = value.refresh();
  ticket.fail(new Error('offline'));
  await failing; await settle();
  assert.equal(value.value.now, 'b');
  assert.deepEqual(seen, ['a', 'b', 'error: offline']);
  const failingAgain = value.refresh();
  ticket.fail(new Error('offline'));
  await failingAgain; await settle();
  assert.equal(seen.length, 3, 'the same failure is not repeated');
  const recovered = value.refresh();
  ticket.release({ now: 'b' });
  await recovered; await settle();
  assert.deepEqual(seen, ['a', 'b', 'error: offline', 'b'], 'recovery is told even when the value is the same');
  assert.equal(value.error, null);
  console.log('PASS no overlapping reads, refresh after a change, failures keep the last value');
}

{
  const { live, timers } = setup(), a = source(1), b = source(1), c = source(1);
  const stopA = live.watch('conversation:C-1', a.load).subscribe(() => {});
  live.watch('conversation:C-2', b.load).subscribe(() => {});
  live.watch('state', c.load).subscribe(() => {});
  await settle();
  live.invalidate('conversation:');
  await settle();
  assert.deepEqual([a.reads(), b.reads(), c.reads()], [2, 2, 1], 'only the named values are read again');

  live.pause();
  assert.equal(timers.size, 0, 'a hidden window reads nothing');
  live.invalidate();
  await settle();
  assert.deepEqual([a.reads(), b.reads(), c.reads()], [2, 2, 1]);
  live.resume();
  await settle();
  assert.deepEqual([a.reads(), b.reads(), c.reads()], [3, 3, 2], 'coming back reads everything watched at once');
  assert.equal(timers.size, 3);

  // Leaving while a read is under way gives it up.
  a.hold();
  const value = live.watch('conversation:C-1', a.load);
  void value.refresh();
  const signal = a.signals.at(-1);
  stopA();
  assert.equal(signal.aborted, true);
  assert.notEqual(live.watch('conversation:C-1', a.load), value, 'a value nobody watches is let go');
  console.log('PASS invalidate by prefix, pause and resume, giving up an unwatched read');
}
