// Asking another company for access and granting it, for whoever manages a company: in a real browser on a company read
// from Serve. The server these tests run on keeps no such access, so what one that does would answer is played here, and
// what the page asks of it is kept. The carrying between two servers is tested without a browser, in test/core/access.mjs.
import assert from 'node:assert/strict';
import { pass, signedIn } from '../fixtures/signed-in.ts';

const HERE = '11111111-aaaa-4aaa-8aaa-111111111111', OWN = '22222222-bbbb-4bbb-8bbb-222222222222';   // this server, and this company for good
const THEIRS = '44444444-dddd-4ddd-8ddd-444444444444', ASKED = '88888888-1111-4111-8111-888888888888', RECEIVED = '99999999-2222-4222-8222-999999999999';
const later = () => new Date(Date.now() + 14 * 24 * 3600_000).toISOString();

await signedIn(() => {}, async ({ page, shot }) => {
  page.setDefaultTimeout(8000);
  // What the server tells of the access it keeps, and what it is asked.
  const told = { status: 404, access: [] as any[] }, asked: [string, any][] = [], refuses: Record<string, { error: string; code?: string }> = {};
  let reads = 0;
  const entry = (more: object) => ({ request: ASKED, direction: 'asked', state: 'asked', name: 'lab', local: true, peer: { server: HERE, company: THEIRS, id: 'lab', title: 'Lab', address: null }, identity: 'checked',
    permissions: { ours: ['chat'], theirs: ['chat'] }, made_at: new Date().toISOString(), deadline: later(), active_at: null, ended_at: null, asked_by: 'operator', granted_by: null, ended_by: null,
    missing: ['grant'], code: null, code_until: null, terms: 't-1', crossed: null, waiting: 0, trouble: null, ...more });
  // A server with access keeps no pairs: the page of those is not offered beside this one.
  await page.route(url => /\/api\/(company\/[\w-]+\/)?pairs$/.test(url.pathname), route => route.fulfill({ status: 404, json: { ok: false, error: 'Not found' } }));
  await page.route(url => /\/api\/(company\/[\w-]+\/)?access(\/[\w-]+)?$/.test(url.pathname), async route => {
    const request = route.request(), what = /access(?:\/([\w-]+))?$/.exec(new URL(request.url()).pathname)![1] ?? 'list';
    if (what === 'list') { reads += 1; return told.status === 200 ? route.fulfill({ json: { server: HERE, company: OWN, address: null, operations: ['chat'], access: told.access, chats: [] } })
      : route.fulfill({ status: told.status, json: { ok: false, error: told.status === 403 ? 'Interactive sign-in as a company manager required' : 'Not found' } }); }
    const body = request.postDataJSON();
    asked.push([what, body]);
    if (refuses[what]) { const refusal = refuses[what]; delete refuses[what]; return route.fulfill({ status: 400, json: { ok: false, ...refusal } }); }
    if (what === 'ask') { told.access = [entry({ name: body.name, peer: { server: HERE, company: body.to.company, id: 'lab', title: 'Lab', address: null } })]; return route.fulfill({ json: { access: told.access[0], again: false } }); }
    if (what === 'grant') { told.access = told.access.map(one => one.request === body.request ? { ...one, state: 'active', name: body.name, missing: [], granted_by: 'operator' } : one); return route.fulfill({ json: { access: told.access[0] } }); }
    told.access = told.access.map(one => one.request === body.request ? { ...one, state: one.state === 'active' ? 'ended' : one.direction === 'asked' ? 'withdrawn' : 'refused', ended_at: new Date().toISOString(), ended_by: 'operator', missing: [], terms: null } : one);
    return route.fulfill({ json: { access: told.access.find(one => one.request === body.request) } });
  });
  const settings = page.locator('.settings'), nav = settings.locator('nav .row:not([hidden])', { hasText: 'Other companies' });
  const section = (title: string) => settings.locator('.settings-section', { has: page.locator('h4', { hasText: title }) });
  const flat = async (locator: ReturnType<typeof section>) => (await locator.innerText()).replace(/\s+/g, ' ').trim();
  const row = (title: string, called: string) => section(title).locator('tbody tr', { hasText: called });
  const setting = (key: string) => settings.locator(`[data-key="${key}"]`);
  const openSettings = async () => { await page.getByRole('button', { name: 'Settings', exact: true }).first().click(); await settings.locator('nav .row', { hasText: 'Appearance' }).waitFor(); };
  const closeSettings = () => settings.getByRole('button', { name: 'Close settings' }).first().click();
  const askedSince = async (since: number) => { for (let tries = 0; reads <= since && tries < 60; tries++) await page.waitForTimeout(100); return reads > since; };

  // A server that keeps no access has no such page, nor has a person who does not manage the company.
  for (const status of [404, 403]) {
    told.status = status;
    const since = reads;
    await openSettings();
    assert.ok(await askedSince(since), 'the server was asked');
    await page.waitForTimeout(300);
    assert.equal(await nav.isVisible(), false, `no page where the server answers ${status}`);
    await closeSettings();
  }
  pass('a server that keeps no access between companies, and a person who does not manage the company, are offered no such page');

  // Whoever manages it finds the IDs another manager needs, and how the server is reached.
  told.status = 200;
  await openSettings();
  await nav.click();
  await section('To be asked by its IDs').waitFor();
  assert.deepEqual([await setting('own-company').locator('code').innerText(), await setting('own-server').locator('code').innerText()], [OWN, HERE]);
  assert.match(await flat(section('To be asked by its IDs')), /No address of its own: this server connects to the other one/);
  assert.match(await flat(section('Companies with access')), /None\./);
  // With no other company to open, none is offered to choose: one is asked by its IDs.
  await section('Companies with access').getByText('You can open no other company, here or on another server you are signed in to. Ask one by its IDs.').waitFor();

  // Asking: the person is shown of whom and for what, and nothing is asked before they say so.
  const byIds = async () => {
    await section('Companies with access').getByRole('button', { name: 'Ask a company by its IDs' }).click();
    const asking = section('Companies with access').locator('.add-form:not([hidden])');
    await asking.getByLabel('Their company ID').fill(` ${THEIRS} `); await asking.getByLabel('Call it').fill('lab');
    await asking.getByRole('button', { name: 'Ask a company by its IDs' }).click();
    await section('Ask a company for access').waitFor();
  };
  await byIds();
  assert.match(await flat(section('Ask a company for access')), new RegExp(`Nothing is sent until you ask\\..*Their company ID ${THEIRS} Their server ID ${HERE} \\(this server\\).*Asked for Chat, both ways`));
  await section('Ask a company for access').getByRole('button', { name: 'Not now' }).click();
  await section('Ask a company for access').waitFor({ state: 'detached' });
  assert.deepEqual(asked, [], 'something was asked of the server before the person said so');
  await byIds();
  await shot('access-asking');
  await section('Ask a company for access').getByRole('button', { name: 'Ask', exact: true }).click();
  await row('Companies with access', 'lab').waitFor();
  assert.deepEqual(asked.splice(0), [['ask', { to: { company: THEIRS, server: '' }, permissions: { ours: ['chat'], theirs: ['chat'] }, name: 'lab' }]]);
  assert.match(await flat(row('Companies with access', 'lab')), new RegExp(`^lab Lab \\(lab\\) Company ID ${THEIRS} .* Asked\\. Waiting for a manager of theirs to grant it\\. Open Withdraw$`));
  // The request just made is shown in full, and can be closed.
  await section('Your request to Lab').waitFor();
  await section('Your request to Lab').getByRole('button', { name: 'Close', exact: true }).click();
  await section('Your request to Lab').waitFor({ state: 'detached' });
  await row('Companies with access', 'lab').getByRole('button', { name: 'Withdraw', exact: true }).click();
  assert.match(await row('Companies with access', 'lab').locator('.confirm').innerText(), /^Withdraw your request to Lab\? It is final/);
  await row('Companies with access', 'lab').getByRole('button', { name: 'Withdraw', exact: true }).click();
  await row('No longer in use', 'lab').waitFor();
  assert.deepEqual(asked.splice(0), [['end', { request: ASKED }]]);
  assert.match(await flat(row('No longer in use', 'lab')), /Withdrawn by @operator/);
  pass('a manager asks a company for access after seeing of whom and for what, and withdraws it');

  // A request that lies here is shown in full with what waits for it. A grant names what was shown.
  told.access = [entry({ request: RECEIVED, direction: 'received', name: null, asked_by: null, waiting: 3 })];
  const mine = section('Lab asks for access');
  await mine.waitFor({ timeout: 25_000 });
  assert.match(await flat(mine), /Company Lab \(lab\).*Who it is A company of this server.*It asks for Chat, both ways.*On granting 3 messages written here wait for it, and are sent at once when access begins\./);
  await shot('access-received');
  // It changed since it was shown: the server refuses, and the page shows it anew with what to look at.
  refuses.grant = { error: 'The request is no longer what you were shown. Look at it again before you grant it.', code: 'changed' };
  // A name other than the one offered keeps the form as it is while the page reads the request again.
  const granting = mine.locator('[data-key="grant:' + RECEIVED + '"] .add-form');
  await granting.getByLabel('Call it').fill('hq');
  told.access = [entry({ request: RECEIVED, direction: 'received', name: null, asked_by: null, waiting: 5, terms: 't-2' })];
  await granting.getByRole('button', { name: 'Grant', exact: true }).click();
  await setting('note').getByText('The request is no longer what you were shown. It is shown anew below: look at it again.').waitFor();
  await mine.getByText('5 messages written here wait for it').waitFor();
  assert.deepEqual(asked.splice(0), [['grant', { request: RECEIVED, terms: 't-1', name: 'hq' }]]);
  await granting.getByLabel('Call it').fill('lab');
  await granting.getByRole('button', { name: 'Grant', exact: true }).click();
  await row('Companies with access', 'lab').getByText('In use', { exact: true }).waitFor();
  assert.deepEqual(asked.splice(0), [['grant', { request: RECEIVED, terms: 't-2', name: 'lab' }]]);
  await setting('note').waitFor({ state: 'detached' });
  await closeSettings();
  pass('a request that lies here is granted as it was shown, and one that changed meanwhile is refused and shown anew');

  // A notice about a request leads to it.
  told.access = [entry({ request: RECEIVED, direction: 'received', name: null, asked_by: null, waiting: 1 })];
  await page.route(url => /\/api\/(company\/[\w-]+\/)?inbox$/.test(url.pathname) && !url.search, async route => {
    const real = await route.fetch(), rows = await real.json().catch(() => []);
    return route.fulfill({ json: [{ id: 990001, body: 'Lab asks for access to your company: chat.', created_at: new Date().toISOString(), read: false, urgent: false, type: 'access.asked', target: { type: 'access', id: RECEIVED } }, ...(Array.isArray(rows) ? rows : [])] });
  });
  await page.locator('.navigator .row', { hasText: 'Notices' }).click();
  const notice = page.locator('.notice-view .notice-row', { hasText: 'Lab asks for access to your company' });
  await notice.waitFor({ timeout: 25_000 });
  await notice.getByRole('button', { name: 'Open the request' }).click();
  await section('Lab asks for access').waitFor();
  await settings.locator(`[data-key="request:${RECEIVED}"].found`).waitFor();
  await shot('access-from-notice');
  pass('a notice about a request opens it');
});
