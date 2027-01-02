// The companies of every server in use, as the app keeps them for the one list at the company button: what is shown, for
// how long, and when a choice made in it still holds. The servers here are stand-ins that count what they are asked.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createCompanies, menuOf } from '../src/companies.js';

/** A server in use: `turn` is the sign-in its relay holds, `says` what it answers, `asked` how often it was asked. */
function serverOf(host, name = '') {
  const of = { host, name, turn: 1, asked: 0, down: false, wait: null, says: { person: '7', server: host + '-id', companies: [{ id: 'north', name: 'North' }] } };
  of.relay = { signedIn: () => of.turn };
  return of;
}
function appWith(...all) {
  const serving = new Map(all.map(one => [one.host, one]));
  let time = 0;
  const read = async of => { of.asked++; const says = structuredClone(of.says); if (of.wait) await of.wait; if (of.down) throw new Error('away'); return says; };
  return { serving, pass: ms => { time += ms; }, companies: createCompanies({ serving, read, now: () => time, called: of => ({ name: of.name, address: of.host + ':4780' }) }) };
}
const shownOf = (companies, from) => companies.list(from).map(one => [one.of.host, one.own, one.companies && one.companies.map(each => each.name).join()]);

test('a server is shown with the companies it named for the sign-in it holds, its own first', async () => {
  const a = serverOf('a'), b = serverOf('b'), { companies } = appWith(a, b);
  b.says.companies = [{ id: 'south', name: 'South', uid: 'u-1', secret: 'x' }, { id: '', name: 'No id' }, { id: 'n', name: 7 }, null];
  assert.deepEqual(shownOf(companies, a), [['a', true, null], ['b', false, null]], 'nothing is shown before a server was asked');
  await Promise.all([companies.look(a), companies.look(b)]);
  assert.deepEqual(shownOf(companies, a), [['a', true, 'North'], ['b', false, 'South']]);
  assert.deepEqual(shownOf(companies, b), [['b', true, 'South'], ['a', false, 'North']]);
  assert.deepEqual(companies.list(a)[1].companies, [{ id: 'south', name: 'South', uid: 'u-1' }], 'of a company its id, its name and the ID it has for good are kept, and no more');
  assert.deepEqual([companies.has(b).companies, companies.has(b).server, companies.list(b)[1].companies], [[{ id: 'south', name: 'South', uid: 'u-1' }], 'b-id', [{ id: 'north', name: 'North' }]]);
});

test('a server nobody is signed in to is asked nothing', async () => {
  const a = serverOf('a'), b = serverOf('b'), { companies } = appWith(a, b);
  b.turn = null;
  await companies.look(b);
  assert.equal(b.asked, 0);
  assert.deepEqual(shownOf(companies, a)[1], ['b', false, null]);
});

test('what a sign-in was told is shown to no other: not after a sign-out, another sign-in, or for a server no longer in use', async () => {
  const a = serverOf('a'), b = serverOf('b'), { companies, serving } = appWith(a, b);
  await companies.look(b);
  b.turn = null;
  assert.equal(shownOf(companies, a)[1][2], null, 'signed out');
  b.turn = 2;
  assert.equal(shownOf(companies, a)[1][2], null, 'signed in anew, and not asked since');
  await companies.look(b);
  assert.equal(shownOf(companies, a)[1][2], 'North');
  serving.delete('b');
  assert.deepEqual(shownOf(companies, a), [['a', true, null]]);
  // One that took its place at the same host is not shown what the first was told.
  const again = serverOf('b');
  serving.set('b', again);
  assert.equal(shownOf(companies, a)[1][2], null);
});

test('an answer that comes late says nothing: after what was kept was dropped, after a later question, or for a sign-in that is over', async () => {
  const a = serverOf('a'), b = serverOf('b'), { companies } = appWith(a, b);
  let go;
  b.wait = new Promise(done => { go = done; });
  const first = companies.look(b);
  companies.forget('b');
  go(); await first;
  assert.equal(shownOf(companies, a)[1][2], null, 'dropped while it was asked');
  b.wait = new Promise(done => { go = done; });
  const slow = companies.look(b);
  b.wait = null; b.says.companies = [{ id: 'late', name: 'Later' }];
  await companies.look(b);
  go(); await slow;
  assert.equal(shownOf(companies, a)[1][2], 'Later', 'the answer to the later question stands');
  b.wait = new Promise(done => { go = done; });
  const over = companies.look(b);
  b.turn = 3;
  go(); await over;
  assert.equal(shownOf(companies, a)[1][2], null, 'the sign-in changed while it was asked');
});

test('a server that does not say has nothing to show, and neither has one not asked for a while', async () => {
  const a = serverOf('a'), b = serverOf('b'), { companies, pass } = appWith(a, b);
  await companies.look(b);
  b.down = true;
  await companies.look(b);
  assert.equal(shownOf(companies, a)[1][2], null);
  b.down = false;
  await companies.look(b);
  pass(5 * 60_000);
  assert.equal(shownOf(companies, a)[1][2], 'North');
  pass(1);
  assert.equal(shownOf(companies, a)[1][2], null);
});

test('a server is called as it calls itself, and by the address the person approved where that is not enough', () => {
  const a = serverOf('a', 'Home'), b = serverOf('b', 'Home'), c = serverOf('c', 'Work'), d = serverOf('d'), { companies } = appWith(a, b, c, d);
  assert.deepEqual(companies.list(a).map(one => one.label), ['Home · a:4780', 'Home · b:4780', 'Work', 'd:4780']);
});

test('a choice holds only for the server, sign-in, person and company it was listed for, asked again', async () => {
  const a = serverOf('a'), b = serverOf('b'), { companies, serving } = appWith(a, b);
  const listed = async () => { await companies.look(b); const { of, seen } = companies.list(a)[1]; return { of, seen, company: 'north' }; };
  let choice = await listed(), asked = b.asked;
  assert.equal(await companies.still(choice), true);
  assert.equal(b.asked, asked + 1, 'the server was asked again');
  assert.equal(await companies.still({ ...choice, company: 'elsewhere' }), false, 'a company that was not listed');

  // Another sign-in since the list was shown: nothing is asked under it for the old list.
  b.turn = 2; asked = b.asked;
  assert.equal(await companies.still(choice), false);
  assert.equal(b.asked, asked);

  for (const [what, change, back] of [
    ['another person', () => { b.says.person = '8'; }, () => { b.says.person = '7'; }],
    ['another server', () => { b.says.server = 'other-id'; }, () => { b.says.server = 'b-id'; }],
    ['no answer', () => { b.down = true; }, () => { b.down = false; }],
  ]) {
    choice = await listed();
    change();
    assert.equal(await companies.still(choice), false, what);
    assert.equal(companies.list(a)[1].companies, null, what + ': what was kept of it is dropped');
    back();
  }
  choice = await listed();
  b.says.companies = [];
  assert.equal(await companies.still(choice), false, 'the company is no longer theirs');
  b.says.companies = [{ id: 'north', name: 'North' }];

  // The server is asked anew while a list stands open, and under the same sign-in says it is another server, or that
  // somebody else is signed in. A choice in that list is held against what the list was made from: it leads nowhere,
  // and the server is not asked for it. Nor does it hold again later, while what is kept is the other's.
  for (const [what, change, back] of [
    ['another person', () => { b.says.person = '8'; }, () => { b.says.person = '7'; }],
    ['another server', () => { b.says.server = 'other-id'; }, () => { b.says.server = 'b-id'; }],
  ]) {
    choice = await listed();
    change();
    await companies.look(b);
    assert.deepEqual(companies.list(a)[1].companies, [{ id: 'north', name: 'North' }], 'the same company is named, now to the other');
    asked = b.asked;
    assert.equal(await companies.still(choice), false, what + ' since the list was made');
    assert.equal(b.asked, asked);
    back();
    assert.equal(await companies.still(choice), false, what + ' is what is kept, whatever the server says now');
    assert.equal(await companies.still(await listed()), true, 'a list made anew holds');
  }
  // Asked anew with the same answer, the list that stands open is as good as before.
  choice = await listed();
  await companies.look(b);
  assert.equal(await companies.still(choice), true);

  // The sign-in ends while the server is asked.
  choice = await listed();
  let go;
  b.wait = new Promise(done => { go = done; });
  const late = companies.still(choice);
  b.turn = null;
  go();
  assert.equal(await late, false, 'signed out while it was asked');
  b.wait = null; b.turn = 5;

  choice = await listed();
  serving.delete('b');
  assert.equal(await companies.still(choice), false, 'a server no longer in use');
});

test('the menu names each server above its companies, and says what was chosen', () => {
  const a = serverOf('a'), b = serverOf('b'), c = serverOf('c'), chosen = [];
  const listed = [
    { of: a, label: 'Home', own: true, seen: { turn: 1 }, companies: [{ id: 'north', name: 'North' }, { id: 'rd', name: 'R&D' }] },
    { of: b, label: 'Work & more', own: false, seen: { turn: 4 }, companies: [{ id: 'north', name: 'North' }] },
    { of: c, label: 'c:4780', own: false, seen: null, companies: null },
  ];
  const menu = menuOf(listed, { shown: 'north', adds: true, choose: what => chosen.push(what) });
  assert.deepEqual(menu.map(one => one.type === 'separator' ? '-' : (one.enabled === false ? '# ' : '') + (one.checked ? '* ' : '') + one.label),
    ['# Home', '* North', 'R&&D', '# Work && more', 'North', '# c:4780', 'Go to this server', '-', 'New company…', 'Another server…', '-', 'Sign out', 'Sign out and change server…']);
  for (const one of menu) one.click?.();
  assert.deepEqual(chosen, [{ company: 'north' }, { company: 'rd' }, { of: b, seen: { turn: 4 }, company: 'north' }, { go: c }, { act: 'new' }, { act: 'another' }, { act: 'sign-out' }, { act: 'leave' }]);
  const plain = menuOf([listed[0], { ...listed[1], companies: [] }], { shown: null, adds: false, choose() {} }).map(one => one.label ?? '-');
  assert.deepEqual(plain, ['Home', 'North', 'R&&D', 'Work && more', 'Go to this server', '-', 'Another server…', '-', 'Sign out', 'Sign out and change server…']);
});
