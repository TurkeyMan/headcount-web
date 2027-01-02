// Pairing a company with another, for whoever manages it: in a real browser on a company read from Serve. The server
// these tests run on pairs nobody, so what one that does would answer is played here, and what the page asks of it is kept.
import assert from 'node:assert/strict';
import { pass, signedIn } from '../fixtures/signed-in.ts';

const HERE = '11111111-aaaa-4aaa-8aaa-111111111111', OWN = '22222222-bbbb-4bbb-8bbb-222222222222';   // this server, and this company for good
const FAR = '33333333-cccc-4ccc-8ccc-333333333333', THEIRS = '44444444-dddd-4ddd-8ddd-444444444444', NEXT_DOOR = '55555555-eeee-4eee-8eee-555555555555';
const ELSEWHERE = '66666666-ffff-4fff-8fff-666666666666', OTHERS = '77777777-9999-4999-8999-777777777777';   // another server, and a company on it
const INVITATION = 'hc_pair_' + 'x'.repeat(300), CODE = 'ABCD-EFGH-JKLM';
const soon = () => new Date(Date.now() + 15 * 60_000).toISOString();

await signedIn(() => {}, async ({ page, shot }) => {
  page.setDefaultTimeout(8000);
  // What the server tells of its pairs, and what it is asked.
  const told = { status: 404, pairs: [] as any[], chats: [] as any[] }, asked: [string, any][] = [], refuses: Record<string, string> = {};
  let reads = 0, lost: 'before' | 'after' | null = null;   // lost: the next change never reaches the server, or its answer never arrives
  const pair = (more: object) => ({ pair: 'p-1', name: 'pc', state: 'invited', operations: ['chat'], peer: { server: FAR, company: THEIRS, id: '', title: '' }, local: false, dials: false,
    made_at: new Date().toISOString(), accepted_at: null, ended_at: null, trouble: null, code: null, ...more });
  let reading: object = {};
  await page.route(url => /\/api\/(company\/[\w-]+\/)?pairs(\/\w+)?$/.test(url.pathname), async route => {
    const request = route.request(), what = /pairs(?:\/(\w+))?$/.exec(new URL(request.url()).pathname)![1] ?? 'list';
    if (what === 'list') { reads += 1; return told.status === 200 ? route.fulfill({ json: { server: HERE, company: OWN, operations: ['chat'], pairs: told.pairs, chats: told.chats } })
      : route.fulfill({ status: told.status, json: { ok: false, error: told.status === 403 ? 'Interactive sign-in as a company manager required' : 'Not found' } }); }
    const body = request.postDataJSON();
    asked.push([what, body]);
    if (refuses[what]) return route.fulfill({ status: 400, json: { ok: false, error: refuses[what] } });
    if (what === 'read') return route.fulfill({ json: { invitation: reading } });
    const answer = (json: object) => { const gone = lost; lost = null; return gone ? route.abort('connectionreset') : route.fulfill({ json }); };
    if (lost === 'before') return answer({});
    if (what === 'invite') { told.pairs = [pair({ name: body.name, peer: { server: body.server ?? HERE, company: body.company, id: '', title: '' }, local: !body.server })]; return answer({ pair: 'p-1', invitation: INVITATION, until: soon() }); }
    if (what === 'accept') { const local = (reading as any).local; told.pairs = [pair({ pair: 'p-2', name: body.name, state: local ? 'active' : 'unconfirmed', code: local ? null : CODE, dials: !local, local, peer: (reading as any).from })]; return answer({ pair: told.pairs[0] }); }
    if (what === 'confirm') { told.pairs = told.pairs.map(one => one.pair === body.pair ? { ...one, state: 'active' } : one); return route.fulfill({ json: { pair: told.pairs[0] } }); }
    if (what === 'end') { told.pairs = told.pairs.filter(one => one.pair !== body.pair); return route.fulfill({ json: { pair: pair({ pair: body.pair, state: 'ended' }) } }); }
    told.chats = told.chats.map(one => one.name === body.name ? { ...one, waiting: 0, since: null } : one);
    return route.fulfill({ json: { dropped: 2 } });
  });
  const settings = page.locator('.settings'), entry = settings.locator('nav .row:not([hidden])', { hasText: 'Other companies' });
  const section = (title: string) => settings.locator('.settings-section', { has: page.locator('h4', { hasText: title }) });
  const flat = async (locator: ReturnType<typeof section>) => (await locator.innerText()).replace(/\s+/g, ' ').trim();
  const row = (title: string, called: string) => section(title).locator('tbody tr', { hasText: called });
  const openSettings = async () => { await page.getByRole('button', { name: 'Settings', exact: true }).first().click(); await settings.locator('nav .row', { hasText: 'Appearance' }).waitFor(); };
  const closeSettings = () => settings.getByRole('button', { name: 'Close settings' }).first().click();
  /** Whether the server was asked for its pairs again since it had been asked so many times, waiting for it a while. */
  const askedSince = async (since: number) => { for (let tries = 0; reads <= since && tries < 60; tries++) await page.waitForTimeout(100); return reads > since; };

  // A server from before pairs has no such page, nor has a person who does not manage the company.
  for (const status of [404, 403]) {
    told.status = status;
    const since = reads;
    await openSettings();
    assert.ok(await askedSince(since), 'the server was asked');
    await page.waitForTimeout(300);
    assert.equal(await entry.isVisible(), false, `no page where the server answers ${status}`);
    await closeSettings();
  }
  pass('a server that pairs nobody, and a person who does not manage the company, are offered no such page');

  // Whoever manages it finds the two IDs another manager needs, and nothing paired.
  told.status = 200;
  await openSettings();
  await entry.click();
  await section('To be invited').waitFor();
  assert.deepEqual([await settings.locator('[data-key="own-company"] code').innerText(), await settings.locator('[data-key="own-server"] code').innerText()], [OWN, HERE]);
  assert.match(await flat(section('Paired companies')), /None\./);
  assert.deepEqual([await section('Chats with other companies').count(), await section('Older chats').count()], [0, 0], 'with no chat to another company nothing is said of any');
  pass('a manager finds the company\'s two IDs to hand over, and nothing paired');

  // Inviting: asked once, with what was typed; the invitation is shown to hand over and is kept nowhere.
  await section('Paired companies').getByRole('button', { name: 'Invite a company' }).click();
  const inviting = section('Paired companies').locator('.add-form:not([hidden])');
  await inviting.getByLabel('Their company ID').fill(` ${THEIRS} `); await inviting.getByLabel('Their server ID').fill(FAR); await inviting.getByLabel('Call it').fill('pc');
  await inviting.getByRole('button', { name: 'Invite a company' }).click();
  await section('Invitation for pc').waitFor();
  assert.deepEqual(asked.splice(0), [['invite', { company: THEIRS, server: FAR, name: 'pc' }]]);
  assert.equal(await settings.locator('[data-key="invitation"] code').innerText(), INVITATION);
  assert.match(await flat(section('Invitation for pc')), /whoever holds it can take it up\. It works once, until \d.*and is not shown again\. When they have taken it up, their page shows a code\./);
  assert.match(await flat(row('Paired companies', 'pc')), new RegExp(`^pc Not known yet Company ID ${THEIRS} Server ID ${FAR} another server Invited\\. Waiting for a manager of theirs to take it up\\. Withdraw$`));
  const kept = await page.evaluate(() => location.href + JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  assert.equal(kept.includes('hc_pair_'), false, 'the invitation is in no address and in nothing the page keeps');
  await shot('pair-invited');
  pass('inviting asks the server once and shows the invitation to hand over, kept nowhere');

  // Read again with nothing new, the page leaves what is on it alone: a row is the same one after the server was asked again.
  await row('Paired companies', 'pc').evaluate(one => { (one as any).mine = true; });
  assert.ok(await askedSince(reads), 'the page reads again while a pair is being made');
  await page.waitForTimeout(300);
  assert.equal(await row('Paired companies', 'pc').evaluate(one => (one as any).mine), true);
  pass('a page read again with nothing new moves nothing under the reader');

  // The other side takes it up: that shows by itself, the invitation is gone, and the code is asked for. A wrong one is
  // refused in the server's words; the right one pairs.
  told.pairs = [pair({ state: 'accepted', peer: { server: FAR, company: THEIRS, id: 'headcount', title: 'Headcount' } })];
  await section('Confirm pc').waitFor();
  assert.equal(await section('Invitation for pc').count(), 0);
  assert.match(await flat(section('Confirm pc')), /A server took up your invitation and says it is Headcount \(headcount\)\. That is only its word.* On pairing Nothing written here waits for it\.$/);
  refuses.confirm = 'That is not the code the other company\'s manager is shown.';
  await section('Confirm pc').getByLabel('Code').fill('aaaa-bbbb-cccc');
  await section('Confirm pc').getByRole('button', { name: 'Confirm', exact: true }).click();
  assert.equal(await section('Confirm pc').locator('.refused').innerText(), refuses.confirm);
  assert.match(await flat(row('Paired companies', 'pc')), /Taken up\. Waiting for you to enter their code\./);
  delete refuses.confirm;
  await section('Confirm pc').getByLabel('Code').fill(` ${CODE} `);
  await section('Confirm pc').getByRole('button', { name: 'Confirm', exact: true }).click();
  await row('Paired companies', 'pc').getByText('In use', { exact: true }).waitFor();
  assert.deepEqual(asked.splice(0), [['confirm', { pair: 'p-1', code: 'aaaa-bbbb-cccc' }], ['confirm', { pair: 'p-1', code: CODE }]]);
  assert.equal(await section('Confirm pc').count(), 0);
  pass('the acceptance shows by itself; a wrong code is refused in the server\'s words, and the right one pairs');

  // Ending asks first, and says what follows.
  await row('Paired companies', 'pc').getByRole('button', { name: 'End', exact: true }).click();
  assert.match(await row('Paired companies', 'pc').locator('.confirm').innerText(), /^End the pair with pc\? Nothing more is sent either way until a manager of each agrees again\. Their chats stay to be read\.$/);
  assert.deepEqual(asked, [], 'nothing is asked of the server before the answer');
  await row('Paired companies', 'pc').getByRole('button', { name: 'End', exact: true }).click();
  await row('Paired companies', 'pc').waitFor({ state: 'detached' });
  assert.deepEqual(asked.splice(0), [['end', { pair: 'p-1' }]]);
  pass('ending a pair asks first');

  // Taking an invitation up: it is read first, and nothing is taken up by reading it. The page says who invites, in
  // whose words, where the server would connect, and what of this company's would be sent. Only what is certain counts.
  told.chats = [{ name: 'linux', server: FAR, company: THEIRS, paired: false, chats: 3, waiting: 2, since: '2026-12-28T10:00:00.000Z', certain: true },
    { name: 'gone', server: null, company: null, paired: false, chats: 1, waiting: 2, since: '2026-12-20T10:00:00.000Z', certain: false },
    { name: 'beta', server: HERE, company: NEXT_DOOR, paired: true, chats: 4, waiting: 0, since: null, certain: true }];
  reading = { pair: 'p-2', from: { server: FAR, company: THEIRS, id: 'headcount', title: 'Headcount' }, address: 'https://linux.example', until: soon(), operations: ['chat'], local: false };
  const takeUp = async () => {
    await section('Paired companies').getByRole('button', { name: 'Take up an invitation' }).click();
    const taking = section('Paired companies').locator('.add-form:not([hidden])');
    assert.equal(await taking.getByLabel('The invitation you were given').getAttribute('type'), 'password');
    await taking.getByLabel('The invitation you were given').fill(INVITATION);
    await taking.getByRole('button', { name: 'Take up an invitation' }).click();
  };
  await takeUp();
  const from = section('Invitation from Headcount');
  await from.waitFor();
  assert.deepEqual(asked.splice(0), [['read', { invitation: INVITATION }]], 'it is read, and not taken up');
  const says = await flat(from);
  assert.match(says, /From a company on another server\. This is what the invitation says of it: nothing is checked until their manager has entered your code\./);
  for (const part of ['Company Headcount (headcount)', 'Company ID ' + THEIRS, 'Server ID ' + FAR, 'https://linux.example', '2 messages written here wait for it, since Dec 28. They are sent at once when their manager has entered your code.'])
    assert.ok(says.includes(part), `the page says "${part}": ${says}`);
  assert.equal(await from.getByLabel('Call it').inputValue(), 'headcount', 'the name it has there is offered');
  await shot('pair-looked');
  await from.getByRole('button', { name: 'Not now' }).click();
  await from.waitFor({ state: 'detached' });
  assert.deepEqual(asked, [], 'left alone, nothing is asked');
  pass('an invitation is read before it is taken up: who invites, where the server would connect and what would be sent');

  // Taken up, it shows the code to tell, to this manager, and waits.
  await takeUp();
  await from.getByLabel('Call it').fill('linux');
  await from.getByRole('button', { name: 'Pair', exact: true }).click();
  await section('Tell linux this code').waitFor();
  assert.deepEqual(asked.splice(0), [['read', { invitation: INVITATION }], ['accept', { invitation: INVITATION, name: 'linux' }]]);
  assert.equal(await settings.locator('[data-key^="code:"] code').innerText(), CODE);
  assert.match(await flat(row('Paired companies', 'linux')), new RegExp(`^linux Headcount \\(headcount\\) Company ID ${THEIRS} Server ID ${FAR} another server Waiting for their manager to enter your code\\. 2 messages Withdraw$`));
  assert.equal(await from.count(), 0);
  await shot('pair-code');
  told.pairs = told.pairs.map(one => ({ ...one, state: 'active', code: null }));
  await row('Paired companies', 'linux').getByText('In use', { exact: true }).waitFor();
  assert.equal(await section('Tell linux this code').count(), 0);
  pass('taking it up shows the code to tell, and the pair comes into use by itself once the other manager has entered it');

  // From a company on the same server: no address and no code, and the server's own knowledge of who it is. A name this
  // company may not use is not offered.
  // A pair in use is looked at less often than one being made: that it ended over there shows within a quarter of a minute.
  told.pairs = [];
  await row('Paired companies', 'linux').waitFor({ state: 'detached', timeout: 25_000 });
  reading = { pair: 'p-3', from: { server: HERE, company: NEXT_DOOR, id: 'fixture', title: 'Next Door' }, address: null, until: soon(), operations: ['chat'], local: true };
  await takeUp();
  const near = section('Invitation from Next Door');
  await near.waitFor();
  const nearSays = await flat(near);
  assert.match(nearSays, /^Invitation from Next Door From a company on this server\./);
  assert.deepEqual([nearSays.includes('Server ID'), nearSays.includes('connects to'), nearSays.includes('Nothing written here waits for it.')], [false, false, true]);
  assert.equal(await near.getByLabel('Call it').inputValue(), '', 'this company\'s own ID is not offered as the name of another');
  refuses.accept = 'A pair cannot be called by the ID of your own company.';
  await near.getByLabel('Call it').fill('fixture');
  await near.getByRole('button', { name: 'Pair', exact: true }).click();
  assert.equal(await near.locator('.refused').innerText(), refuses.accept);
  delete refuses.accept;
  await near.getByLabel('Call it').fill('nextdoor');
  await near.getByRole('button', { name: 'Pair', exact: true }).click();
  await row('Paired companies', 'nextdoor').getByText('In use', { exact: true }).waitFor();
  assert.deepEqual([await settings.locator('[data-key^="code:"]').count(), await flat(row('Paired companies', 'nextdoor'))], [0, `nextdoor Next Door (fixture) Company ID ${NEXT_DOOR} this server In use End`]);
  asked.splice(0);
  pass('an invitation from a company on the same server needs no address and no code');

  // What waits is counted only where the company is certain. An older chat that cannot be tied to one stands apart: it
  // cannot be paired, only given up, and that asks first.
  const chats = section('Chats with other companies'), older = section('Older chats with no company to pair');
  assert.match(await flat(row('Chats with other companies', 'linux')), /^linux 3 2 messages, since Dec 28 Not paired Invite Give up what waits$/);
  assert.match(await flat(row('Chats with other companies', 'beta')), /^beta 4 Nothing Paired$/);
  assert.equal(await chats.locator('tbody tr').count(), 2);
  assert.match(await flat(older), /Pairing sends nothing of these\. What waits in them can only be given up\./);
  assert.match(await flat(row('Older chats', 'gone')), /^gone 1 2 messages, since Dec 20 Give up what waits$/);
  await shot('pair-chats');
  await row('Older chats', 'gone').getByRole('button', { name: 'Give up what waits' }).click();
  assert.equal(await row('Older chats', 'gone').locator('.confirm').innerText(), 'Give up the 2 messages waiting under the name gone? They are never sent, and whoever wrote them is told.');
  assert.deepEqual(asked, []);
  await row('Older chats', 'gone').getByRole('button', { name: 'Give up what waits' }).click();
  await row('Older chats', 'gone').getByText('Nothing', { exact: true }).waitFor();
  assert.deepEqual(asked.splice(0), [['drop', { name: 'gone' }]]);
  await row('Chats with other companies', 'linux').getByRole('button', { name: 'Give up what waits' }).click();
  assert.match(await row('Chats with other companies', 'linux').locator('.confirm').innerText(), /^Give up the 2 messages waiting for linux\?/);
  await row('Chats with other companies', 'linux').getByRole('button', { name: 'Keep' }).click();
  assert.deepEqual(asked, [], 'kept, nothing is asked');
  // A company there are chats with is invited from its row, by the IDs the server has for it.
  await row('Chats with other companies', 'linux').getByRole('button', { name: 'Invite', exact: true }).click();
  await section('Invitation for linux').waitFor();
  assert.deepEqual(asked.splice(0), [['invite', { company: THEIRS, server: FAR, name: 'linux' }]]);
  assert.match(await flat(section('Invitation for linux')), /On pairing 2 messages written here wait for it, since Dec 28\. They are sent at once when you have entered their code\./, 'whoever invites is told what pairing sends');
  assert.equal(await row('Chats with other companies', 'linux').getByRole('button', { name: 'Invite', exact: true }).count(), 0, 'once invited it is not invited again from there');
  await section('Invitation for linux').getByRole('button', { name: 'Forget it here' }).click();
  await section('Invitation for linux').waitFor({ state: 'detached' });
  pass('what waits is counted only where the company is certain; older chats stand apart and can only be given up');

  // What goes wrong. An invitation is withdrawn, which asks first. One for another company, or one that is over, is
  // refused in the server's words and nothing comes of it.
  told.pairs = told.pairs.map(one => ({ ...one, state: 'accepting' }));
  await row('Paired companies', 'linux').getByText('Their server has not answered yet. Take up the same invitation again.').waitFor();
  await row('Paired companies', 'linux').getByRole('button', { name: 'Withdraw', exact: true }).click();
  assert.equal(await row('Paired companies', 'linux').locator('.confirm').innerText(), 'Withdraw this? linux is not paired, and the invitation is over.');
  await row('Paired companies', 'linux').getByRole('button', { name: 'Withdraw', exact: true }).click();
  await row('Paired companies', 'linux').waitFor({ state: 'detached' });
  assert.deepEqual(asked.splice(0), [['end', { pair: 'p-1' }]]);
  const taking = section('Paired companies').locator('.add-form:not([hidden])');
  refuses.read = 'This invitation is for another company.';
  await takeUp();
  assert.equal(await taking.locator('.refused').innerText(), refuses.read);
  refuses.read = 'This invitation is over. Ask for a new one.';
  await taking.getByRole('button', { name: 'Take up an invitation' }).click();
  await taking.locator('.refused', { hasText: 'is over' }).waitFor();
  assert.deepEqual([await section('Invitation from').count(), await section('Paired companies').locator('tbody tr').count()], [0, 0], 'nothing is read, and nobody paired');
  delete refuses.read;
  asked.splice(0);
  pass('a withdrawn, wrong or ended invitation pairs nobody');

  // An answer that never comes leaves nothing in doubt: the page asks the server what stands. Not taken up, it says so
  // and keeps what was read; taken up, it goes on. An invitation made whose text was lost is marked, to be withdrawn.
  reading = { pair: 'p-2', from: { server: FAR, company: THEIRS, id: 'headcount', title: 'Headcount' }, address: 'https://linux.example', until: soon(), operations: ['chat'], local: false };
  await taking.getByRole('button', { name: 'Take up an invitation' }).click();
  await from.waitFor();
  await from.getByLabel('Call it').fill('linux');
  lost = 'before';
  await from.getByRole('button', { name: 'Pair', exact: true }).click();
  assert.equal(await from.locator('.refused').innerText(), 'No answer came, and the invitation is not taken up yet. Pair again: it is taken up only once.');
  assert.equal(await from.getByLabel('Call it').inputValue(), 'linux', 'what was read and typed is still there');
  lost = 'after';
  await from.getByRole('button', { name: 'Pair', exact: true }).click();
  await section('Tell linux this code').waitFor();
  assert.deepEqual(asked.splice(0), [['read', { invitation: INVITATION }], ['accept', { invitation: INVITATION, name: 'linux' }], ['accept', { invitation: INVITATION, name: 'linux' }]], 'it is not asked a third time');
  assert.deepEqual([await from.count(), await section('Paired companies').locator('tbody tr').count()], [0, 1], 'one pair comes of it');
  const invite = async () => {
    await section('Paired companies').getByRole('button', { name: 'Invite a company' }).click();
    await taking.getByLabel('Their company ID').fill(NEXT_DOOR); await taking.getByLabel('Call it').fill('nextdoor');
    await taking.getByRole('button', { name: 'Invite a company' }).click();
  };
  lost = 'after';
  await invite();
  await row('Paired companies', 'nextdoor').getByText('Invited, but the invitation was lost on its way here and cannot be shown again. Withdraw it and invite once more.').waitFor();
  assert.equal(await section('Invitation for').count(), 0);
  await shot('pair-lost');
  await row('Paired companies', 'nextdoor').getByRole('button', { name: 'Withdraw', exact: true }).click();
  await row('Paired companies', 'nextdoor').getByRole('button', { name: 'Withdraw', exact: true }).click();
  await row('Paired companies', 'nextdoor').waitFor({ state: 'detached' });
  lost = 'before';
  await invite();
  assert.equal(await taking.locator('.refused').innerText(), 'No answer came, and no invitation was made. Invite again.');
  await taking.getByRole('button', { name: 'Invite a company' }).click();
  await section('Invitation for nextdoor').waitFor();
  assert.match(await flat(row('Paired companies', 'nextdoor')), /Invited\. Waiting for a manager of theirs to take it up\./);
  const left = await page.evaluate(() => location.href + JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  assert.equal(left.includes('hc_pair_'), false, 'what the page keeps of a change with no answer has no invitation in it');
  pass('where no answer comes the page asks what stands: it says what to do again, or goes on');

  // Two servers took up two invitations and say the same of themselves, name and ID. Each is told apart by the two IDs
  // that were invited, at the code and in the list, and the code entered goes to the one it stands by.
  const same = { id: 'headcount', title: 'Headcount' };
  told.pairs = [pair({ pair: 'p-a', name: 'pc', state: 'accepted', peer: { server: FAR, company: THEIRS, ...same } }),
    pair({ pair: 'p-b', name: 'laptop', state: 'accepted', peer: { server: ELSEWHERE, company: OTHERS, ...same }, address: 'https://laptop.example' })];
  await section('Confirm laptop').waitFor();
  const [first, second] = [await flat(section('Confirm pc')), await flat(section('Confirm laptop'))];
  for (const says of [first, second]) assert.match(says, /says it is Headcount \(headcount\)\. That is only its word: another company can go by the same name\. The IDs below are those you invited\..* Ask them for it yourself, by a way you trust such as a call you make.* Do not use a code that reaches you unasked\./);
  assert.deepEqual([first.includes(`Company ID ${THEIRS} Server ID ${FAR}`), first.includes(OTHERS), first.includes('Their server is at')], [true, false, false]);
  assert.deepEqual([second.includes(`Company ID ${OTHERS} Server ID ${ELSEWHERE} Their server is at https://laptop.example`), second.includes(THEIRS)], [true, false]);
  assert.match(await flat(row('Paired companies', 'pc')), new RegExp(`^pc Headcount \\(headcount\\) Company ID ${THEIRS} Server ID ${FAR} another server Taken up`));
  assert.match(await flat(row('Paired companies', 'laptop')), new RegExp(`^laptop Headcount \\(headcount\\) Company ID ${OTHERS} Server ID ${ELSEWHERE} At https://laptop\\.example another server Taken up`));
  await shot('pair-same-names');
  await row('Paired companies', 'laptop').scrollIntoViewIfNeeded();
  await shot('pair-same-names-list');
  asked.splice(0);
  await section('Confirm laptop').getByLabel('Code').fill(CODE);
  await section('Confirm laptop').getByRole('button', { name: 'Confirm', exact: true }).click();
  await row('Paired companies', 'laptop').getByText('In use', { exact: true }).waitFor();
  assert.deepEqual(asked.splice(0), [['confirm', { pair: 'p-b', code: CODE }]]);
  assert.deepEqual([await section('Confirm laptop').count(), await section('Confirm pc').count()], [0, 1], 'the other still waits for its own code');
  pass('two companies of one name and ID are told apart by the IDs that were invited, at the code and in the list');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});
