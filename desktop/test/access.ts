// Asking a company of another server for access, and checking one that asks, as a person does it in the app who is
// signed in to both servers. The list of companies and each question are the app's own: they are held here as the app
// made them and answered as a click does. Each server writes down what it is asked, so that it is seen what was asked
// of which, when, and that the page that began it is told only whether something was done.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { boxes, closing, companyList, driveApp, serve, signIn, team } from './driver.ts';

const pass = (name: string) => console.log('PASS ' + name);
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'headcount-access-')));
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));
/** What came of `asked`, which the app is to say before long: a question still standing then is one too many. */
const outcome = <T>(asked: Promise<T>) => { let late: NodeJS.Timeout; return Promise.race([asked, new Promise<never>((_, none) => { late = setTimeout(() => none(new Error('The app did not say what came of it')), 15_000); })]).finally(() => clearTimeout(late)); };

type Row = { request: string; asks: boolean; state: string; checked: boolean; peer: { server: string; company: string }; address: string; until?: string };
/**
 * Stands before a server and gives it what one that keeps access between companies has: an ID of its own, a lasting ID
 * for its company, and that company's requests for access, which are kept here and answered as Serve does. `address` is
 * where it says other servers reach it. `asked` is every request that came, as "METHOD path"; no credential is written
 * down. Access is answered only to a sign-in this server gave out. `is` says what it takes whoever is signed in for
 * and what it holds: `manages`, whether it answers them what only a manager of the company is answered; `waits`, how
 * much written in its company waits for another.
 */
async function between(behind: Awaited<ReturnType<typeof serve>>, { id, company, uid, address }: { id: string; company: string; uid: string; address: string }) {
  const asked: string[] = [], issued = new Set<string>(), rows: Row[] = [], json = { 'content-type': 'application/json' };
  const is: { manages: boolean; waits: { server: string; company: string; waiting: number } | null } = { manages: true, waits: null };
  const waiting = (peer: Row['peer']) => is.waits && is.waits.server === peer.server && is.waits.company === peer.company ? is.waits.waiting : 0;
  const base = `/api/company/${company}/access`, soon = new Date(Date.now() + 14 * 24 * 3600_000).toISOString(), self = { server: id, company: uid, address: address || null };
  const view = (one: Row) => ({ request: one.request, direction: one.asks ? 'asked' : 'received', state: one.state, name: null, local: false,
    peer: { server: one.peer.server, company: one.peer.company, id: null, title: null, address: one.address || null }, identity: one.checked ? 'checked' : 'claimed',
    permissions: { ours: ['chat'], theirs: ['chat'] }, made_at: soon, deadline: one.until ?? soon, active_at: null, ended_at: null, asked_by: one.asks ? 'operator' : null, granted_by: null, ended_by: null,
    missing: ['grant', ...(one.checked ? [] : ['check'])], code: null, code_until: null, terms: `${one.state} ${one.checked}`, crossed: null, waiting: waiting(one.peer), trouble: null });
  const row = (request: unknown) => rows.find(one => one.request === request);
  /** What this server answers about access: the status and what it says. */
  function access(method: string, rest: string, body: any): [number, unknown] {
    if (!is.manages && (rest === '' || rest === '/check' || rest === '/grant')) return [403, { error: 'Only a manager of the company can do that.', code: 'not_manager' }];
    if (method === 'GET' && rest === '') return [200, { server: id, company: uid, address: address || null, operations: ['chat'], access: rows.map(view),
      chats: is.waits ? [{ name: '', server: is.waits.server, company: is.waits.company, certain: true, chats: 1, waiting: is.waits.waiting, since: soon, paired: false }] : [] }];
    if (method === 'POST' && rest === '/ask') {
      const one = { request: randomUUID(), asks: true, state: 'asked', checked: false, peer: { server: String(body.to.server), company: String(body.to.company) }, address: '', until: soon };
      rows.push(one);
      return [200, { access: view(one), again: false }];
    }
    if (method === 'POST' && rest === '/deliver') {
      const record = JSON.parse(body.record);
      if (!record.asks || record.with.server !== id || record.with.company !== uid) return [400, { error: 'This request is for another company.', code: 'mismatch' }];
      if (!row(record.request)) rows.push({ request: record.request, asks: false, state: 'asked', checked: false, peer: { server: record.of.server, company: record.of.company }, address: record.of.address ?? '', until: record.until });
      return [200, { delivered: true }];
    }
    if (method === 'POST' && rest === '/check') {
      const one = row(body.request), record = JSON.parse(body.record);
      if (!one) return [404, { error: 'No such request.' }];
      if (body.terms !== view(one).terms) return [400, { error: 'The request is no longer what you were shown.', code: 'changed' }];
      if (record.request !== one.request || record.asks === one.asks || record.of.server !== one.peer.server || record.of.company !== one.peer.company) return [400, { error: "That is not the other company's record of this request.", code: 'mismatch' }];
      if (body.address !== (record.of.address ?? '')) return [400, { error: 'The other server gives another address than the one you approved.', code: 'bad_address' }];
      Object.assign(one, { checked: true, address: body.address });
      return [200, { access: view(one) }];
    }
    if (method === 'POST' && rest === '/grant') {
      const one = row(body.request);
      if (!one || one.asks) return [404, { error: 'No such request.' }];
      if (body.terms !== view(one).terms) return [400, { error: 'The request is no longer what you were shown.', code: 'changed' }];
      one.state = one.checked ? 'granted' : 'pending';
      return [200, { access: view(one) }];
    }
    const one = method === 'GET' ? row(rest.slice(1)) : undefined;
    return one ? [200, { record: JSON.stringify({ request: one.request, asks: one.asks, of: self, with: one.peer, until: one.until }), self, other: { ...one.peer, address: null } }] : [404, { error: 'Not found' }];
  }
  const proxy = createServer((incoming, outgoing) => {
    const parts: Buffer[] = [];
    incoming.on('data', part => parts.push(part)).on('end', () => {
      const sent = Buffer.concat(parts), path = incoming.url!, given = incoming.headers.authorization?.replace(/^Bearer /, '') ?? null;
      asked.push(`${incoming.method} ${path}`);
      if (path === base || path.startsWith(base + '/')) {
        if (!given || !issued.has(given)) return void outgoing.writeHead(401, json).end('{"error":"Sign in"}');
        let body: unknown = null;
        try { body = sent.length ? JSON.parse(sent.toString()) : null; } catch { /* nothing to read */ }
        const [status, said] = access(incoming.method!, path.slice(base.length), body);
        return void outgoing.writeHead(status, json).end(JSON.stringify(said));
      }
      // A server that keeps access has no pairs of companies from before.
      if (/^\/api\/company\/[^/]+\/pairs/.test(path)) return void outgoing.writeHead(404, json).end('{"error":"Not found"}');
      const onward = request(behind.origin + path, { method: incoming.method, headers: { ...incoming.headers, host: new URL(behind.origin).host } }, answer => {
        const who = path === '/api/auth/me', list = path === '/api/company-registry', signing = /^\/api\/auth\/(login|refresh|setup)$/.test(path);
        if (answer.statusCode !== 200 || !who && !list && !signing) { outgoing.writeHead(answer.statusCode!, answer.headers); return void answer.pipe(outgoing); }
        const whole: Buffer[] = [];
        answer.on('data', part => whole.push(part)).on('end', () => {
          let body = Buffer.concat(whole);
          try {
            const said = JSON.parse(body.toString());
            if (signing) for (const key of ['token', 'refresh_token']) if (typeof said[key] === 'string') issued.add(said[key]);
            body = Buffer.from(JSON.stringify(who ? { ...said, server: { id, name: '' } } : signing ? { ...said, ...(typeof said.token === 'string' ? { server_id: id } : {}) }
              : { ...said, companies: said.companies.map((one: { id: string }) => one.id === company ? { ...one, uid } : one) }));
          } catch { /* not ours to read */ }
          const headers = { ...answer.headers, 'content-length': String(body.length) };
          delete headers['transfer-encoding'];
          outgoing.writeHead(200, headers).end(body);
        });
      });
      onward.on('error', () => outgoing.destroy());
      onward.end(sent);
    });
  });
  await new Promise<void>(listening => { proxy.listen(0, '127.0.0.1', listening); });
  const origin = 'http://127.0.0.1:' + (proxy.address() as AddressInfo).port;
  return { origin, host: new URL(origin).host, asked, rows, is, account: behind.account, base,
    /** What was asked of it that a request for access leads to: who is signed in, which companies are theirs, and access itself. */
    told: () => asked.filter(one => one === 'GET /api/auth/me' || one === 'GET /api/company-registry' || one.includes('/access')),
    close: () => new Promise<void>(closed => { proxy.closeAllConnections(); proxy.close(() => closed()); }) };
}

const [north, south] = [await serve(join(root, 'a'), 'north', 'Ada'), await serve(join(root, 'b'), 'south', 'Bo')];
const a = await between(north, { id: 'S-A', company: 'north', uid: 'u-north', address: '' }), b = await between(south, { id: 'S-B', company: 'south', uid: 'u-south', address: 'https://south.example' });
// At first the person is one of the other company and no manager of it.
b.is.manages = false;
const driven = driveApp(join(root, 'profile')), { problems } = driven;
const list = companyList(() => driven.app), box = boxes(() => driven.app);

const until = async (what: string, holds: () => Promise<boolean> | boolean, tries = 160) => { for (let tried = 0; !await holds(); tried++) { assert.ok(tried < tries, what); await sleep(50); } };
const opened = async (act: () => Promise<unknown>): Promise<Page> => { const [page] = await Promise.all([driven.app.waitForEvent('window'), act()]); page.setDefaultTimeout(9000); return page; };
// Which window the person has before them is what the test says, whatever the desktop of the machine makes of it.
const lookAt = (page: Page) => driven.app.browserWindow(page).then(window => window.evaluate(one => one.focus()));
const watchFront = () => driven.app.evaluate(({ app, BrowserWindow }) => {
  BrowserWindow.getFocusedWindow = () => { const { front } = globalThis as any; return front && !front.isDestroyed() ? front : null; };
  BrowserWindow.prototype.focus = function () { (globalThis as any).front = this; app.emit('browser-window-focus', {}, this); };
});
/** What a page is told when it asks the app for something: the answer, and nothing else. */
const bridge = (page: Page, call: string, ...given: unknown[]) => page.evaluate(([call, given]) => (globalThis as any).headcountDesktop[call as string](...given as unknown[]).then((said: unknown) => said ?? null, (refused: Error) => 'refused: ' + refused.message), [call, given] as const);
/** What each server was asked since `since`, which `now()` gives. */
const now = () => [a.told().length, b.told().length] as const;
const since = ([ofA, ofB]: readonly [number, number]) => [a.told().slice(ofA), b.told().slice(ofB)];
/**
 * The app asks every server every half minute by itself who is signed in and which companies are theirs. This lets what
 * is under way come to rest and then waits until the app has just done so: for the next twenty seconds and more,
 * whatever a server is asked of that kind is asked for what is done here.
 */
const afterItsLook = async () => {
  await sleep(2500);
  const had = b.told().length;
  await until('the app did not look at its servers by itself', () => b.told().length >= had + 2, 900);
  await sleep(1500);
};
const WHO = ['GET /api/auth/me', 'GET /api/company-registry'];

try {
  const first = await driven.open();
  first.setDefaultTimeout(9000);
  await watchFront();
  await list.watch();
  await box.watch();
  await first.getByLabel('Serve address').fill(a.origin);
  await first.getByRole('button', { name: 'Connect' }).click();
  await signIn(first, a.account, true);
  await team(first, 'Ada');
  // With one server in use there is nobody to ask: no list, no question, and nothing is asked of the server.
  let mark = now();
  assert.deepEqual([await bridge(first, 'accessAsk'), await list.count(), await box.count(), since(mark)[0].filter(one => one.includes('/access'))], [false, 0, 0, []]);

  // The other server is added, and signed in to, in a window of its own.
  await first.getByRole('button', { name: 'Company', exact: true }).click();
  const asks = await opened(() => first.getByRole('menuitem', { name: 'Another server…', exact: true }).click());
  await asks.getByLabel('Serve address').fill(b.origin);
  const second = await opened(() => closing(asks.getByRole('button', { name: 'Connect' }).click()));
  await signIn(second, b.account, false);
  await team(second, 'Bo');
  // All that the app tells the first page by itself from here on is written down.
  await first.evaluate(() => {
    const heard = (globalThis as any).heard = [] as unknown[], desk = (globalThis as any).headcountDesktop;
    for (const name of Object.keys(desk)) if (name.startsWith('on')) desk[name]((given: unknown) => heard.push([name, given]));
  });
  await lookAt(first);
  const settings = first.locator('.settings');
  const openAccess = async () => {
    await first.getByRole('button', { name: 'Settings', exact: true }).first().click();
    await settings.locator('nav .row:not([hidden])', { hasText: 'Other companies' }).click();
    await settings.getByRole('button', { name: 'Ask a company of another server…' }).waitFor();
  };
  const closeSettings = () => settings.getByRole('button', { name: 'Close settings' }).first().click();

  // 1. The page's own button has the app show the companies of the other server, under the address the person gave for
  // it. Closed without a choice, nothing came of it. A company chosen, the app asks in a box of its own, naming both
  // companies and where each is. For that each server was read once, as its managers read it, which the other refuses
  // this person. Not confirmed, neither server was asked anything more: also not who is signed in.
  await afterItsLook();
  await openAccess();
  mark = now();
  let [lists, shown] = [await list.count(), await box.count()];
  await settings.getByRole('button', { name: 'Ask a company of another server…' }).click();
  await list.held(lists + 1);
  assert.deepEqual(await list.labels(), ['# ' + b.host, 'south company']);
  await list.close();
  await sleep(400);
  assert.deepEqual([await box.count(), since(mark)[1], since(mark)[0].filter(one => one.startsWith('POST'))], [shown, [], []], 'a list closed without a choice led to something');
  await closeSettings();
  mark = now(); lists = await list.count();
  let asking = bridge(first, 'accessAsk');
  await list.held(lists + 1);
  await list.pick('south company');
  await box.held(shown + 1);
  let said = await box.shown();
  assert.deepEqual([said.message, said.buttons], ['Ask south company for access?', ['Ask', 'Cancel']]);
  for (const part of [`Your company: north company, on ${a.host}`, `Their company: south company, on ${b.host}`, 'Asked for: chat, both ways']) assert.ok(said.detail.includes(part), `${part} is not in: ${said.detail}`);
  const LOOKED = [[`GET ${a.base}`], [`GET ${b.base}`]];
  assert.deepEqual(since(mark), LOOKED, 'a server was asked more than what is between the companies before the person confirmed');
  await box.press('Cancel');
  assert.equal(await outcome(asking), false);
  assert.deepEqual([since(mark), a.rows.length, b.rows.length], [LOOKED, 0, 0], 'a question that was not confirmed led to something');
  pass('the app shows the companies of the other server and asks in a box of its own; closed or not confirmed, each server was only read');

  // 2. Confirmed, each server says again who is signed in, the request is made at this one, laid before the other
  // company there and read there. The address the other server gives is the person's to approve: until then nothing is
  // checked. Approved, this server is told, and the page learns that something was done and no more.
  await afterItsLook();
  mark = now(); lists = await list.count(); shown = await box.count();
  asking = bridge(first, 'accessAsk');
  await list.held(lists + 1);
  await list.pick('south company');
  await box.held(shown + 1);
  await box.press('Ask');
  await box.held(shown + 2);
  said = await box.shown();
  assert.deepEqual([said.message, said.buttons], ['Check south company for this request?', ['Approve and check', 'Cancel']]);
  assert.ok(said.detail.includes('https://south.example'), said.detail);
  const made = a.rows[0].request;
  assert.deepEqual(since(mark), [[`GET ${a.base}`, ...WHO, `POST ${a.base}/ask`, `GET ${a.base}`, `GET ${a.base}/${made}`], [`GET ${b.base}`, ...WHO, `POST ${b.base}/deliver`, `GET ${b.base}/${made}`]]);
  assert.equal(a.rows[0].checked, false);
  await box.press('Approve and check');
  assert.equal(await outcome(asking), true);
  assert.deepEqual(since(mark), [[`GET ${a.base}`, ...WHO, `POST ${a.base}/ask`, `GET ${a.base}`, `GET ${a.base}/${made}`, `POST ${a.base}/check`], [`GET ${b.base}`, ...WHO, `POST ${b.base}/deliver`, `GET ${b.base}/${made}`]]);
  assert.deepEqual([a.rows.map(one => [one.asks, one.checked, one.address, one.peer]), b.rows.map(one => [one.asks, one.checked, one.peer])],
    [[[true, true, 'https://south.example', { server: 'S-B', company: 'u-south' }]], [[false, false, { server: 'S-A', company: 'u-north' }]]]);
  // The page reads what came of it from its own server, which knows the other company by its IDs alone.
  await openAccess();
  await settings.locator('tbody tr', { hasText: 'u-south' }).filter({ hasText: 'Asked. Waiting for a manager of theirs to grant it.' }).waitFor();
  assert.equal(await first.getByText('south company').count(), 0, 'the page shows what only the other server knows');
  await closeSettings();
  pass('confirmed, the request is made, laid before the other company and checked, each at its own server, once the person approved the address');

  // 3. Checking a request that came in. The page names one of its own requests and no more. Its own server says whether
  // there is such a one to check; only then is the person asked, and the other server only once they said so.
  const came = randomUUID();
  b.rows.push({ request: came, asks: true, state: 'asked', checked: false, peer: { server: 'S-A', company: 'u-north' }, address: '' });
  a.rows.push({ request: came, asks: false, state: 'asked', checked: false, peer: { server: 'S-B', company: 'u-south' }, address: '' });
  await afterItsLook();
  mark = now(); shown = await box.count();
  assert.deepEqual([await bridge(first, 'accessCheck', 'x'), await bridge(first, 'accessCheck', randomUUID()), await bridge(first, 'accessCheck', made)], [false, false, false]);
  assert.deepEqual([since(mark), await box.count()], [[[`GET ${a.base}`, `GET ${a.base}`], []], shown], 'a request that is not there to check led to a question or to the other server');
  mark = now();
  asking = bridge(first, 'accessCheck', came);
  await box.held(shown + 1);
  said = await box.shown();
  assert.deepEqual([said.message, said.buttons], [`Check south company over your sign-in to ${b.host}?`, ['Read it', 'Cancel']]);
  await box.press('Cancel');
  assert.equal(await outcome(asking), false);
  assert.deepEqual(since(mark), [[`GET ${a.base}`], []], 'the other server was asked before the person said so');
  mark = now();
  asking = bridge(first, 'accessCheck', came);
  await box.held(shown + 2);
  await box.press('Read it');
  await box.held(shown + 3);
  said = await box.shown();
  assert.deepEqual([said.message, said.buttons], ['Check south company for this request?', ['Approve and check', 'Cancel']]);
  assert.deepEqual(since(mark), [[`GET ${a.base}`], [...WHO, `GET ${b.base}/${came}`]]);
  await box.press('Approve and check');
  assert.equal(await outcome(asking), true);
  assert.deepEqual([since(mark)[0], a.rows[1].checked, a.rows[1].address], [[`GET ${a.base}`, `POST ${a.base}/check`], true, 'https://south.example']);
  assert.deepEqual(problems, []);
  pass('a request that came in is checked over the sign-in to the other server, which is asked only once the person said so');

  // 4. The person manages the other company too, and nothing is between the two. One box asks them for both: it names
  // both companies and where each is, what each may do, the address each server gives for itself, and what is sent at
  // once, each way by itself. Not confirmed, each server was only read, and there is no request at either.
  a.rows.length = 0; b.rows.length = 0;
  b.is.manages = true;
  a.is.waits = { server: 'S-B', company: 'u-south', waiting: 2 }; b.is.waits = { server: 'S-A', company: 'u-north', waiting: 1 };
  const GIVE = ['Give south company and north company access to each other?', ['Give access', 'Cancel']];
  const sentOf = (all: string[][]) => all.map(one => one.filter(each => each.startsWith('POST')));
  /** Has the app show its list, chooses the company there, and waits for the box. What comes of it is given in a list, as it is not there before the box is answered. */
  const choose = async () => {
    lists = await list.count(); shown = await box.count();
    const came = bridge(first, 'accessAsk');
    await list.held(lists + 1);
    await list.pick('south company');
    await box.held(shown + 1);
    return [came];
  };
  await afterItsLook();
  mark = now();
  [asking] = await choose();
  said = await box.shown();
  assert.deepEqual([said.message, said.buttons], GIVE);
  for (const part of [`Your company: north company, on ${a.host}`, `Their company: south company, on ${b.host}`, 'Each may: chat, both ways',
    'Their server says that others reach it at https://south.example: yours connects there. Yours has no address that others can reach.',
    '2 messages written in your company wait for south company, and 1 message written in south company waits for yours. Giving access sends them at once.',
    'expires within 14 days']) assert.ok(said.detail.includes(part), `${part} is not in: ${said.detail}`);
  assert.deepEqual(since(mark), LOOKED, 'a server was asked more than what is between the companies before the person confirmed');
  await box.press('Cancel');
  assert.equal(await outcome(asking), false);
  assert.deepEqual([since(mark), a.rows.length, b.rows.length], [LOOKED, 0, 0], 'a question that was not confirmed led to something');
  pass('who manages both companies is asked once for both, in a box of the app that says all of it; not confirmed, each server was only read');

  // 5. While the question stands, more comes to wait at the other server. Confirmed, nothing is sent: the box is shown
  // anew with what is so now. Then somebody else asks for the same. Confirmed again, nothing is sent either, and the
  // app says so: that request is theirs, and waits as any other.
  await afterItsLook();
  [asking] = await choose();
  b.is.waits!.waiting = 4;
  mark = now();
  await box.press('Give access');
  await box.held(shown + 2);
  said = await box.shown();
  assert.deepEqual([said.message, said.buttons], GIVE);
  assert.ok(said.detail.startsWith('Something was no longer as you were shown, and nothing was sent.') && said.detail.includes('4 messages written in south company wait for yours'), said.detail);
  a.rows.push({ request: randomUUID(), asks: true, state: 'asked', checked: false, peer: { server: 'S-B', company: 'u-south' }, address: '' });
  await box.press('Give access');
  await box.held(shown + 3);
  said = await box.shown();
  assert.deepEqual([said.message, said.buttons], ['Nothing was sent', ['Close']]);
  await box.press('Close');
  assert.equal(await outcome(asking), false);
  assert.deepEqual([sentOf(since(mark)), a.rows.length, b.rows.length], [[[], []], 1, 0], 'a yes to what was no longer so sent something');
  a.rows.length = 0; b.is.waits!.waiting = 1;
  pass('what is no longer as shown by the time of the yes is shown anew, and a request somebody else made meanwhile is left to them: nothing is sent');

  // 6. Confirmed, each server says again who is signed in and is read again. Then the request is made at this one,
  // laid before the other company, checked at each by the other's own record, and granted there: each call at its own
  // server, and one question was all. The page learns that something was done and no more.
  await afterItsLook();
  mark = now();
  [asking] = await choose();
  await box.press('Give access');
  assert.equal(await outcome(asking), true);
  const given = a.rows[0].request;
  assert.deepEqual(since(mark), [
    [`GET ${a.base}`, ...WHO, `GET ${a.base}`, `POST ${a.base}/ask`, `GET ${a.base}/${given}`, `GET ${a.base}`, `POST ${a.base}/check`, `GET ${a.base}/${given}`],
    [`GET ${b.base}`, ...WHO, `GET ${b.base}`, `POST ${b.base}/deliver`, `GET ${b.base}`, `GET ${b.base}/${given}`, `POST ${b.base}/check`, `POST ${b.base}/grant`]]);
  assert.deepEqual([a.rows.map(one => [one.asks, one.state, one.checked, one.address]), b.rows.map(one => [one.asks, one.state, one.checked]), await box.count()],
    [[[true, 'asked', true, 'https://south.example']], [[false, 'granted', true]], shown + 1]);
  assert.deepEqual(problems, []);
  pass('confirmed once, the app asks as the one company and grants as the other, each call at its own server');

  // 7. The sign-in to the other server ends while the question stands. Confirmed all the same, nothing is asked for.
  await afterItsLook();
  lists = await list.count(); shown = await box.count();
  asking = bridge(first, 'accessAsk');
  await list.held(lists + 1);
  await list.pick('south company');
  await box.held(shown + 1);
  assert.equal(await second.evaluate(() => fetch('/api/auth/logout', { method: 'POST' }).then(answer => answer.status)), 200);
  mark = now();
  await box.press('Ask');
  assert.equal(await outcome(asking), false);
  assert.deepEqual([since(mark).map(all => all.filter(one => one.includes('/access'))), a.rows.length, b.rows.length, await box.count()], [[[], []], 1, 1, shown + 1], 'a request went out under a sign-in that had ended');
  // Through it all the page that asked was told nothing of the other server by the app.
  const heard = await first.evaluate(() => JSON.stringify((globalThis as any).heard));
  assert.ok(!/south|S-B/.test(heard) && !heard.includes(b.host), heard);
  pass('a sign-in that ends while the question stands ends it; the page that asked was told only whether something was done');
} catch (error) { console.error(error); process.exitCode = 1; } finally {
  await driven.close();
  await a.close(); await b.close(); await north.close(); await south.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
