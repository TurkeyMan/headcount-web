// Asking a company of another server for access, and checking who asks, as the app does it for a person signed in to
// both servers: what it asks of which server, when, and what stops it. The servers here are stand-ins that write down
// what they are asked; the person is a list of answers to what the app shows.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createAccess } from '../src/access.js';

const R = '11111111-2222-4333-8444-555555555555', OTHER = '99999999-2222-4333-8444-555555555555';
const NORTH = '/api/company/north/access', SOUTH = '/api/company/south/access';

/**
 * Two servers in use: `a` with the company North, whose window asks, and `b` with South. `calls` is every request the app
 * makes, as [host, person, path, body]; `says` what each server answers by path, a value or a function of the body that
 * may throw; `again` the servers asked anew who is signed in and whether the company is still there, in turn, which
 * `stays` answers for each.
 */
function world() {
  const of = host => { const one = { host, turn: 1 }; one.relay = { signedIn: () => one.turn }; return one; };
  const a = of('a'), b = of('b'), serving = new Map([['a', a], ['b', b]]);
  const kept = new Map([
    [a, { turn: 1, person: '7', server: 'S-A', companies: [{ id: 'north', name: 'North', uid: 'u-north' }] }],
    [b, { turn: 1, person: '9', server: 'S-B', companies: [{ id: 'south', name: 'South', uid: 'u-south' }] }]]);
  const asked = { request: R, direction: 'asked', state: 'asked', local: false, peer: { server: 'S-B', company: 'u-south' }, terms: 't-1', missing: ['grant', 'check'] };
  const here = { server: 'S-A', company: 'u-north', address: 'north.example:4780' }, there = { server: 'S-B', company: 'u-south', address: 'south.example:443' };
  const w = { a, b, serving, kept, calls: [], again: [], bound: true, stays: { a: true, b: true }, listed: [asked],
    says: {
      [`a ${NORTH}/ask`]: () => ({ access: asked, again: false }),
      [`a ${NORTH}`]: () => ({ server: 'S-A', company: 'u-north', address: here.address, access: w.listed }),
      [`a ${NORTH}/${R}`]: { record: 'record-of-a', self: here, other: { server: 'S-B', company: 'u-south', address: null } },
      [`b ${SOUTH}/deliver`]: { delivered: true },
      [`b ${SOUTH}/${R}`]: { record: 'record-of-b', self: there, other: { server: 'S-A', company: 'u-north', address: null } },
      [`a ${NORTH}/check`]: { access: { ...asked, missing: ['grant'] } },
    } };
  w.access = createAccess({ serving, called: one => one.host + '.example',
    seen: one => kept.get(one)?.turn === one.turn ? kept.get(one) : null,
    still: async ({ of, seen, company }) => { w.again.push(`${of.host} ${seen.person} ${company}`); return w.stays[of.host]; },
    ask: async (one, person, path, body) => {
      w.calls.push(body === undefined ? [one.host, person, path] : [one.host, person, path, body]);
      const says = w.says[`${one.host} ${path}`];
      if (says === undefined) throw Object.assign(new Error('Not found'), { code: 'not_found' });
      return typeof says === 'function' ? says(body) : structuredClone(says);
    } });
  return w;
}
/** The window of North, and a person who answers what is shown: `picks` a choice, and `confirms` each question in turn, each true, false or a function that does something first. `shown` is all they were shown. */
function flowOf(w, { pick = choices => choices[0], confirms = [] } = {}) {
  const shown = [], details = [], left = [...confirms];
  return { shown, details, from: w.a, company: 'north', bound: () => w.bound,
    pick: async choices => { shown.push(['pick', ...choices.map(one => `${one.under}: ${one.label}`)]); return pick(choices); },
    confirm: async given => { shown.push(['confirm', given.message, given.button]); details.push(given.detail); const next = left.shift(); return typeof next === 'function' ? next(given) : next === true; },
    say: async given => { shown.push(['say', given.message, given.detail]); } };
}
const refusal = (words, code) => () => { throw Object.assign(new Error(words), { code }); };
const paths = w => w.calls.map(([host, , path]) => `${host} ${path}`);

test('asking: until the person has confirmed, no server is asked anything', async () => {
  let w = world(), flow = flowOf(w, { pick: () => null });
  assert.equal(await w.access.ask(flow), false);
  assert.deepEqual([w.calls, w.again, flow.shown], [[], [], [['pick', 'b.example: South']]], 'a list closed without a choice');
  w = world(); flow = flowOf(w, { pick: () => ({ to: { of: w.b, has: w.kept.get(w.b) }, theirs: { id: 'south', name: 'South', uid: 'u-south' } }) });
  assert.equal(await w.access.ask(flow), false);
  assert.deepEqual([w.calls, w.again], [[], []], 'a choice that is not one of those shown');
  // A company chosen and the question not confirmed: neither server was asked anything, also not who is signed in.
  w = world(); flow = flowOf(w, { confirms: [false] });
  assert.equal(await w.access.ask(flow), false);
  assert.deepEqual([w.calls, w.again], [[], []], 'not confirmed');
  assert.deepEqual(flow.shown[1], ['confirm', 'Ask South for access?', 'Ask']);
  // What is to be confirmed names both companies, each with the address the person approved for its server, and what is asked for.
  for (const part of ['Your company: North, on a.example', 'Their company: South, on b.example', 'Asked for: chat, both ways']) assert.ok(flow.details.at(-1).includes(part), part);
  // Confirmed, each server says again who is signed in, this one first. Where either says otherwise, nothing is asked for.
  w = world(); w.stays.b = false; flow = flowOf(w, { confirms: [true] });
  assert.equal(await w.access.ask(flow), false);
  assert.deepEqual([w.calls, w.again, flow.shown.length], [[], ['a 7 north', 'b 9 south'], 2], 'a company that is no longer there for this person');
  w = world(); w.stays.a = false; flow = flowOf(w, { confirms: [true] });
  assert.equal(await w.access.ask(flow), false);
  assert.deepEqual([w.calls, w.again], [[], ['a 7 north']], 'this server no longer says the same, and the other is asked nothing');
});

test('asking: confirmed, the request is made, laid before the other company, read there and checked, each at its own server', async () => {
  const w = world(), flow = flowOf(w, { confirms: [true, true] });
  assert.equal(await w.access.ask(flow), true);
  assert.deepEqual(w.again, ['a 7 north', 'b 9 south']);
  assert.deepEqual(w.calls, [
    ['a', '7', `${NORTH}/ask`, { to: { server: 'S-B', company: 'u-south' }, permissions: { ours: ['chat'], theirs: ['chat'] } }],
    ['a', '7', NORTH],
    ['a', '7', `${NORTH}/${R}`],
    ['b', '9', `${SOUTH}/deliver`, { record: 'record-of-a' }],
    ['b', '9', `${SOUTH}/${R}`],
    ['a', '7', `${NORTH}/check`, { request: R, terms: 't-1', record: 'record-of-b', address: 'south.example:443' }],
  ]);
  // The address the other server gives for itself is the person's to approve, before their own server is told of it.
  assert.deepEqual(flow.shown.slice(1), [['confirm', 'Ask South for access?', 'Ask'], ['confirm', 'Check South for this request?', 'Approve and check']]);
  assert.ok(flow.details.at(-1).includes('south.example:443'));
});

test('asking: the way the servers meet is not approved, so nothing is checked; and with no address to approve, it is checked at once', async () => {
  let w = world(), flow = flowOf(w, { confirms: [true, false] });
  assert.equal(await w.access.ask(flow), true);
  assert.deepEqual(paths(w).slice(-2), [`b ${SOUTH}/deliver`, `b ${SOUTH}/${R}`]);
  w = world(); flow = flowOf(w, { confirms: [true] });
  w.says[`b ${SOUTH}/${R}`].self.address = null;
  assert.equal(await w.access.ask(flow), true);
  assert.deepEqual(w.calls.at(-1), ['a', '7', `${NORTH}/check`, { request: R, terms: 't-1', record: 'record-of-b', address: '' }]);
  assert.equal(flow.shown.length, 2, 'the person was asked to approve an address that there is not');
  // One that the other company asks first is not laid before it again, and nothing is read there.
  w = world(); flow = flowOf(w, { confirms: [true, true] });
  w.says[`b ${SOUTH}/deliver`] = { delivered: false };
  assert.equal(await w.access.ask(flow), true);
  assert.equal(paths(w).at(-1), `b ${SOUTH}/deliver`);
});

test('another sign-in on either server, a server left or another window, midway: nothing more is asked', async () => {
  const cases = [
    ['their sign-in changes while the question stands', w => ({ confirms: [() => { w.b.turn = 2; return true; }] }), []],
    ['this sign-in changes while the question stands', w => ({ confirms: [() => { w.a.turn = 2; return true; }] }), []],
    ['the window shows another company while the question stands', w => ({ confirms: [() => { w.bound = false; return true; }] }), []],
    ['their sign-in changes while the request is made', w => { const made = w.says[`a ${NORTH}/ask`]; w.says[`a ${NORTH}/ask`] = () => { w.b.turn = 2; return made(); }; return { confirms: [true] }; }, [`a ${NORTH}/ask`]],
    ['their server is left while this one gives its record', w => { w.says[`a ${NORTH}/${R}`] = () => { w.serving.delete('b'); return { record: 'record-of-a', self: { server: 'S-A', company: 'u-north' }, other: { server: 'S-B', company: 'u-south' } }; }; return { confirms: [true] }; }, [`a ${NORTH}/ask`, `a ${NORTH}`, `a ${NORTH}/${R}`]],
    ['this sign-in changes while the address stands to be approved', w => ({ confirms: [true, () => { w.a.turn = 2; return true; }] }), [`a ${NORTH}/ask`, `a ${NORTH}`, `a ${NORTH}/${R}`, `b ${SOUTH}/deliver`, `b ${SOUTH}/${R}`]],
  ];
  for (const [what, person, wanted] of cases) {
    const w = world(), flow = flowOf(w, person(w));
    await w.access.ask(flow);
    assert.deepEqual([paths(w), w.again.length], [wanted, wanted.length ? 2 : 0], what);
  }
  // While this server says again who is signed in, the other's sign-in changes: the other is asked nothing.
  const w = world(), flow = flowOf(w, { confirms: [true] });
  w.stays = { get a() { w.b.turn = 2; return true; }, b: true };
  await w.access.ask(flow);
  assert.deepEqual([paths(w), w.again], [[], ['a 7 north']]);
});

test('a record that is of other companies leads nowhere', async () => {
  // Their own server says the request is of another company: it is not laid before the one chosen.
  let w = world();
  w.says[`a ${NORTH}/${R}`].other.company = 'u-else';
  await w.access.ask(flowOf(w, { confirms: [true, true] }));
  assert.deepEqual(paths(w), [`a ${NORTH}/ask`, `a ${NORTH}`, `a ${NORTH}/${R}`]);
  // The request their server made is with another company than the one chosen.
  w = world();
  w.says[`a ${NORTH}/ask`] = () => ({ access: { request: R, direction: 'asked', state: 'asked', local: false, peer: { server: 'S-B', company: 'u-else' }, terms: 't-1' } });
  await w.access.ask(flowOf(w, { confirms: [true, true] }));
  assert.deepEqual(paths(w), [`a ${NORTH}/ask`]);
  // The other server's record is of another company, on either side: nothing is checked with it, and nothing approved.
  for (const change of [told => { told.self.company = 'u-else'; }, told => { told.other.server = 'S-C'; }, told => { delete told.record; }]) {
    w = world();
    change(w.says[`b ${SOUTH}/${R}`]);
    const flow = flowOf(w, { confirms: [true, true] });
    await w.access.ask(flow);
    assert.deepEqual([paths(w).at(-1), flow.shown.length], [`b ${SOUTH}/${R}`, 2]);
  }
});

test('only a company that can be told from every other is offered', async () => {
  const none = async (change, what) => {
    const w = world(), flow = flowOf(w);
    change(w);
    assert.equal(await w.access.ask(flow), false, what);
    assert.deepEqual([w.calls, flow.shown.map(one => one[0])], [[], what === 'own' ? [] : ['say']], what);
  };
  await none(w => { w.kept.get(w.b).server = 'S-A'; }, 'a server with the ID of this one');
  await none(w => { w.kept.get(w.b).server = null; }, 'a server without an ID');
  await none(w => { delete w.kept.get(w.b).companies[0].uid; }, 'a company without a lasting ID');
  await none(w => { w.b.turn = 2; }, 'a server signed in to anew, and not asked since');
  await none(w => { delete w.kept.get(w.a).companies[0].uid; }, 'own');
  // Two other servers with one ID: neither is offered, as it cannot be told which is meant.
  const w = world(), c = { host: 'c', turn: 1, relay: { signedIn: () => 1 } }, flow = flowOf(w);
  w.serving.set('c', c);
  w.kept.set(c, { turn: 1, person: '3', server: 'S-B', companies: [{ id: 'east', name: 'East', uid: 'u-east' }] });
  assert.equal(await w.access.ask(flow), false);
  assert.deepEqual([w.calls, flow.shown.map(one => one[0])], [[], ['say']]);
});

const received = more => ({ request: R, direction: 'received', state: 'asked', local: false, peer: { server: 'S-B', company: 'u-south' }, terms: 't-7', missing: ['grant', 'check'], ...more });

test('checking: a request that is not this company\'s to check now asks the other server nothing, and the person nothing', async () => {
  const cases = [
    ['not an ID', R.slice(0, 35) + '/', w => {}, []],
    ['not in the list', OTHER, w => {}, [`a ${NORTH}`]],
    ['with a company of this server', R, w => { w.listed = [received({ local: true })]; }, [`a ${NORTH}`]],
    ['over', R, w => { w.listed = [received({ state: 'ended' })]; }, [`a ${NORTH}`]],
    ['checked already', R, w => { w.listed = [received({ missing: ['grant'] })]; }, [`a ${NORTH}`]],
    ['with a company of a server the person is not signed in to', R, w => { w.listed = [received({ peer: { server: 'S-C', company: 'u-south' } })]; }, [`a ${NORTH}`]],
    ['with a company the person cannot open there', R, w => { w.listed = [received({ peer: { server: 'S-B', company: 'u-else' } })]; }, [`a ${NORTH}`]],
    ['in the list of another company', R, w => { w.listed = [received()]; w.says[`a ${NORTH}`] = () => ({ server: 'S-A', company: 'u-else', access: w.listed }); }, [`a ${NORTH}`]],
    ['not for this person to list', R, w => { w.says[`a ${NORTH}`] = refusal('Managers only', 'not_manager'); }, [`a ${NORTH}`]],
  ];
  for (const [what, request, change, wanted] of cases) {
    const w = world(), flow = flowOf(w, { confirms: [true, true] });
    change(w);
    assert.equal(await w.access.check(flow, request), false, what);
    assert.deepEqual([paths(w), w.again, flow.shown], [wanted, [], []], what);
  }
});

test('checking: the other server is asked only once the person said so, and the way the servers meet is theirs to approve', async () => {
  let w = world(), flow = flowOf(w, { confirms: [false] });
  w.listed = [received()];
  assert.equal(await w.access.check(flow, R), false);
  assert.deepEqual([paths(w), w.again], [[`a ${NORTH}`], []]);
  assert.deepEqual(flow.shown, [['confirm', 'Check South over your sign-in to b.example?', 'Read it']]);
  // Said so: the other server says again who is signed in, its record is read, and the check is made with the terms that were listed.
  w = world(); flow = flowOf(w, { confirms: [true, true] });
  w.listed = [received()];
  assert.equal(await w.access.check(flow, R), true);
  assert.deepEqual([w.again, w.calls.slice(1)], [['b 9 south'], [['b', '9', `${SOUTH}/${R}`], ['a', '7', `${NORTH}/check`, { request: R, terms: 't-7', record: 'record-of-b', address: 'south.example:443' }]]]);
  assert.deepEqual(flow.shown[1], ['confirm', 'Check South for this request?', 'Approve and check']);
  // For a request that came in, also where the other server has no address: then it connects here, which is said.
  w = world(); flow = flowOf(w, { confirms: [true, false] });
  w.listed = [received({ state: 'pending' })];
  w.says[`b ${SOUTH}/${R}`].self.address = null;
  assert.equal(await w.access.check(flow, R), true);
  assert.deepEqual([paths(w).at(-1), flow.shown[1]], [`b ${SOUTH}/${R}`, ['confirm', 'Check South for this request?', 'Check']]);
  assert.ok(flow.details.at(-1).includes('north.example:4780') && flow.details.at(-1).includes('Checking now completes that grant'), flow.details.at(-1));
  // No longer there for this person, or another sign-in by then: nothing is read there.
  w = world(); w.stays.b = false; flow = flowOf(w, { confirms: [true, true] });
  w.listed = [received()];
  assert.equal(await w.access.check(flow, R), false);
  assert.deepEqual(paths(w), [`a ${NORTH}`]);
  w = world(); flow = flowOf(w, { confirms: [() => { w.b.turn = 2; return true; }, true] });
  w.listed = [received()];
  assert.equal(await w.access.check(flow, R), false);
  assert.deepEqual([paths(w), w.again], [[`a ${NORTH}`], []]);
});

test('what a server refuses is said by the app, and the page is told only that something was done', async () => {
  // The other server's words are not the page's to hear.
  let w = world(), flow = flowOf(w, { confirms: [true, true] });
  w.says[`b ${SOUTH}/deliver`] = refusal('South takes no requests from u-north', 'limit');
  const done = await w.access.ask(flow);
  assert.equal(done, true);
  assert.deepEqual(flow.shown.at(-1), ['say', 'That did not go through', 'South takes no requests from u-north']);
  assert.equal(paths(w).at(-1), `b ${SOUTH}/deliver`);
  // Their own server's too, as the app asked it.
  w = world(); flow = flowOf(w, { confirms: [true] });
  w.says[`a ${NORTH}/ask`] = refusal('There is a request open with that company already.', 'open_request');
  assert.equal(await w.access.ask(flow), true);
  assert.deepEqual([paths(w), flow.shown.at(-1)[2]], [[`a ${NORTH}/ask`], 'There is a request open with that company already.']);
  // A request that is no longer what was listed is not an error: the page shows it anew.
  w = world(); flow = flowOf(w, { confirms: [true, true] });
  w.listed = [received()];
  w.says[`a ${NORTH}/check`] = refusal('It changed', 'changed');
  assert.equal(await w.access.check(flow, R), true);
  assert.deepEqual(flow.shown.map(one => one[0]), ['confirm', 'confirm']);
});
