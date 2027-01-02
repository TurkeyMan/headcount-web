// Two servers side by side: each window is of one server, and nothing of one reaches the other.
// Both have a company with the same id and a user with the same number and name, so that nothing but the server tells them apart.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { closing, companyList, driveApp, serve, signIn, team } from './driver.ts';

const pass = (name: string) => console.log('PASS ' + name);
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'headcount-servers-')));

type Asked = { method: string; path: string; origin: boolean; cookie: boolean; bearer: 'none' | 'own' | 'other' };
/**
 * Stands before a server and writes down what is asked of it: the path, whether an Origin or a cookie came, and whether
 * the credential that came was one this server gave out. No credential is written down. It also answers a few paths of
 * its own, to one who is signed in here, with what only this server has: its letter.
 * `says` is what it tells of itself and of who is signed in: an ID of its own with what it is called, or none as a server
 * from before they had one; and the person's number moved by `person`, as for somebody else.
 */
async function before(behind: Awaited<ReturnType<typeof serve>>, letter: string) {
  const asked: Asked[] = [], issued = new Set<string>(), json = { 'content-type': 'application/json' };
  const says: { id: string | null; name: string; person: number } = { id: null, name: '', person: 0 };
  const proxy = createServer((incoming, outgoing) => {
    const parts: Buffer[] = [];
    incoming.on('data', part => parts.push(part)).on('end', () => {
      const body = Buffer.concat(parts), path = incoming.url!, given = incoming.headers.authorization?.replace(/^Bearer /, '') ?? null;
      let renewing: string | null = null;
      if (path === '/api/auth/refresh') try { renewing = JSON.parse(body.toString()).refresh_token ?? null; } catch { /* not ours to read */ }
      const came = given ?? renewing;
      asked.push({ method: incoming.method!, path, origin: 'origin' in incoming.headers, cookie: 'cookie' in incoming.headers, bearer: came === null ? 'none' : issued.has(came) ? 'own' : 'other' });
      if (path.startsWith('/api/probe/')) {
        if (!given || !issued.has(given)) return void outgoing.writeHead(401, json).end('{"error":"Sign in"}');
        if (path === '/api/probe/download') return void outgoing.writeHead(200, { 'content-type': 'application/octet-stream' }).end(Buffer.alloc(64 * 1024, letter));
        return void outgoing.writeHead(200, json).end(JSON.stringify({ from: letter, took: path === '/api/probe/upload' ? body.length : body.toString() }));
      }
      const onward = request(behind.origin + path, { method: incoming.method, headers: { ...incoming.headers, host: new URL(behind.origin).host } }, answer => {
        const who = path === '/api/auth/me' && answer.statusCode === 200;
        if (!who && !/^\/api\/auth\/(login|refresh|setup)$/.test(path)) { outgoing.writeHead(answer.statusCode!, answer.headers); return void answer.pipe(outgoing); }
        const whole: Buffer[] = [];
        answer.on('data', part => whole.push(part)).on('end', () => {
          let body = Buffer.concat(whole);
          try {
            const said = JSON.parse(body.toString());
            if (who) body = Buffer.from(JSON.stringify({ ...said, id: said.id + says.person, ...(says.id ? { server: { id: says.id, name: says.name } } : {}) }));
            else {
              for (const key of ['token', 'refresh_token']) if (typeof said[key] === 'string') issued.add(said[key]);
              // A server that has an ID gives it with a sign-in and with each renewal too.
              if (says.id && typeof said.token === 'string') body = Buffer.from(JSON.stringify({ ...said, server_id: says.id }));
            }
          } catch { /* a refusal */ }
          const headers = { ...answer.headers, 'content-length': String(body.length) };
          delete headers['transfer-encoding'];
          outgoing.writeHead(answer.statusCode!, headers).end(body);
        });
      });
      onward.on('error', () => outgoing.destroy());
      onward.end(body);
    });
  });
  await new Promise<void>(listening => { proxy.listen(0, '127.0.0.1', listening); });
  const origin = 'http://127.0.0.1:' + (proxy.address() as AddressInfo).port;
  return { origin, host: new URL(origin).host, asked, says, account: behind.account, probes: () => asked.filter(one => one.path.startsWith('/api/probe/')).length,
    close: () => new Promise<void>(closed => { proxy.closeAllConnections(); proxy.close(() => closed()); }) };
}

const [north, south] = [await serve(join(root, 'a'), 'north', 'Ada'), await serve(join(root, 'b'), 'north', 'Bo')];
const [a, b] = [await before(north, 'a'), await before(south, 'b')];
Object.assign(b.says, { id: 'b-one', name: 'South' });   // the first is a server from before they had IDs, the added one has its own, and a name
const driven = driveApp(join(root, 'profile')), { problems } = driven;

const until = async (what: string, holds: () => Promise<boolean> | boolean) => { for (let tries = 0; !await holds(); tries++) { assert.ok(tries < 160, what); await new Promise(done => setTimeout(done, 50)); } };
const pages = () => driven.app.windows().filter(page => page.url().startsWith('app://'));
const titles = async () => (await Promise.all(pages().map(page => page.title().catch(() => '')))).sort();
const stand = async (...wanted: string[]) => { let now: string[] = []; await until(`the windows are not ${wanted}`, async () => String(now = await titles()) === String([...wanted].sort())).catch(error => { throw new Error(`${error.message} but ${now}`); }); };
const opened = async (act: () => Promise<unknown>): Promise<Page> => { const [page] = await Promise.all([driven.app.waitForEvent('window'), act()]); page.setDefaultTimeout(9000); return page; };
// The list at the company button is the page's own menu with one server in use, and the app's with more: see companyList.
// `nth`: which of the items of one name, as two servers may each have a company called the same.
const list = companyList(() => driven.app);
const account = async (page: Page, item: string, nth = 0) => { if (await list.open(page)) { await list.pick(item, nth); await list.close(); } else await page.getByRole('menuitem', { name: item, exact: true }).click(); };
const items = async (page: Page) => {
  if (await list.open(page)) { const all = await list.labels(); await list.close(); return all; }
  const all = await page.getByRole('menuitem').allInnerTexts();
  await page.keyboard.press('Escape');
  return all.map(one => one.trim());
};
const shut = (page: Page) => driven.app.browserWindow(page).then(window => window.evaluate(one => one.close()));
// Which window the person has before them is what the test says, whatever the desktop of the machine makes of it. The app is told as it is by a real one.
const lookAt = (page: Page | null) => page ? driven.app.browserWindow(page).then(window => window.evaluate(one => one.focus())) : driven.app.evaluate(() => { (globalThis as any).front = null; });
const watchFront = () => driven.app.evaluate(({ app, BrowserWindow }) => {
  BrowserWindow.getFocusedWindow = () => { const { front } = globalThis as any; return front && !front.isDestroyed() ? front : null; };
  BrowserWindow.prototype.focus = function () { (globalThis as any).front = this; app.emit('browser-window-focus', {}, this); };
});
const front = () => driven.app.evaluate(() => (globalThis as any).front?.getTitle() ?? null);
const bridge = (page: Page, call: string, ...given: unknown[]) => page.evaluate(([call, given]) => (globalThis as any).headcountDesktop[call as string](...given as unknown[]).then((said: unknown) => said ?? null, (refused: Error) => 'refused: ' + refused.message), [call, given] as const);
const probe = (page: Page, what: string, body?: string) => page.evaluate(([what, body]) => fetch('/api/probe/' + what, body === undefined ? {} : { method: 'POST', body }).then(async answer => answer.ok ? what === 'download' ? new TextDecoder().decode((await answer.arrayBuffer()).slice(0, 1)) : (await answer.json()).from : answer.status), [what, body] as const);
/** Asks `url` from where the pages of one server are kept, as a page there could: what comes of it. */
const askFrom = (part: string | null, url: string, method = 'GET') => driven.app.evaluate(({ session }, [part, url, method]) =>
  (part ? session.fromPartition(part) : session.defaultSession).fetch(url, { method, ...(method === 'POST' ? { body: 'x' } : {}) }).then(answer => answer.status, () => 0), [part, url, method] as const);
/** Has the app load an address in a window, as no page can: what a window shows of an address that is not its own is seen so. */
const forced = async (page: Page, url: string) => { await driven.app.browserWindow(page).then(window => window.evaluate((one, url) => one.loadURL(url).catch(() => {}), url)); await page.waitForURL(url); };
const named = (company: string, server: string) => `${company} · ${server} – Headcount`;
const choices = () => JSON.parse(readFileSync(join(root, 'profile', 'servers.json'), 'utf8'));
const tone = () => driven.app.evaluate(({ nativeTheme }) => nativeTheme.themeSource);
const typed = (page: Page) => page.locator('.stack.focused').getByLabel('Message');
const chatWith = async (page: Page, name: string) => { await team(page, name); await page.locator('.navigator .row', { hasText: name }).first().click(); await typed(page).waitFor(); };
const cookies = (part: string | null) => driven.app.evaluate(({ session }, part) => (part ? session.fromPartition(part) : session.defaultSession).cookies.get({}).then(all => all.length), part);
const dress = async (page: Page, theme: string) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Theme').selectOption(theme);
  await page.keyboard.press('Escape');
};
const remembered = () => Object.keys(JSON.parse(readFileSync(join(root, 'profile', 'sign-ins.json'), 'utf8')));

try {
  let first = await driven.open();
  first.setDefaultTimeout(9000);
  await watchFront();
  await list.watch();
  await first.getByLabel('Serve address').fill(a.origin);
  await first.getByRole('button', { name: 'Connect' }).click();
  await signIn(first, a.account, true);
  await team(first, 'Ada');
  assert.equal(await first.title(), 'north company – Headcount');
  assert.deepEqual((await items(first)).filter(item => item.startsWith('Go to')), []);
  // All that the app tells this page by itself from here on is written down, to be read once the other server is in use.
  await first.evaluate(() => {
    const heard = (globalThis as any).heard = [] as unknown[], desk = (globalThis as any).headcountDesktop;
    for (const name of Object.keys(desk)) if (name.startsWith('on')) desk[name]((given: unknown) => heard.push([name, given]));
  });

  // 1. Another server is added from the company menu, in a window of its own. The first stays as it is.
  let asks = await opened(() => account(first, 'Another server…'));
  await asks.getByRole('heading', { name: 'Connect to Headcount' }).waitFor();
  assert.match(String(await bridge(asks, 'leaveServer')), /Not asked by a page that may/);
  assert.match(String(await bridge(asks, 'companyMenu', { x: 0, y: 0 })), /Not asked by a page that may/);
  assert.match(String(await bridge(asks, 'accessAsk')), /Not asked by a page that may/);
  assert.match(String(await bridge(asks, 'workFolders', { company: 'north', person: 'ada', session: 'S-1' })), /Not asked by a page that may/);
  await asks.getByLabel('Serve address').fill(b.origin);
  let second = await opened(() => closing(asks.getByRole('button', { name: 'Connect' }).click()));
  await second.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
  await second.getByText(b.origin).waitFor();
  await until('the page that asked is still there', () => asks.isClosed());
  // A sign-in to a server that was added is kept on this computer where the person asks for it, as this server says which one it is.
  await signIn(second, b.account, true);
  await team(second, 'Bo');
  assert.equal(await second.locator('.navigator .row', { hasText: 'Ada' }).count(), 0);
  assert.equal(await first.locator('.navigator .row', { hasText: 'Bo' }).count(), 0);
  await stand(named('north company', a.host), named('north company', b.says.name));
  assert.deepEqual(choices(), { current: a.origin, last: a.origin, folder: null, beside: [b.origin], verify: [] }, 'the added server is written down as added, beside the first');
  assert.equal(remembered().length, 2);
  pass('a second server is added in a window of its own; each window names its server, and each sign-in is kept for its own');

  // The list at the company button is the app's own from now on, and the same kind in both windows: every server with its
  // companies under it, that of the window first and its company ticked. The two companies have one name; the server each
  // stands under tells them apart. No page shows a menu of its own beside it, or has the other server's company in it.
  const rest = ['Another server…', 'Sign out', 'Sign out and change server…'];
  const listOf = async (page: Page) => { await lookAt(page); return (await items(page)).filter(item => item !== 'New company…'); };
  const lists = async (page: Page, wanted: string[]) => { let now: string[] = []; await until('the list is not as it should be', async () => String(now = await listOf(page)) === String(wanted)).catch(error => { throw new Error(`${error.message}: ${now}, not ${wanted}`); }); };
  await lists(first, ['# ' + a.host, '* north company', '# ' + b.says.name, 'north company', ...rest]);
  await lists(second, ['# ' + b.says.name, '* north company', '# ' + a.host, 'north company', ...rest]);
  assert.deepEqual([await first.getByRole('menu').count(), await second.getByRole('menu').count()], [0, 0]);
  pass('with two servers in use the app lists the companies of both at the company button, each under its server');

  // 2. Each page is kept apart from the other's, and is answered by its own server alone.
  const [hostA, hostB] = [new URL(first.url()).hostname, new URL(second.url()).hostname], apart = 'persist:' + hostB;
  assert.notEqual(hostA, hostB);
  await first.evaluate(() => localStorage.setItem('probe', 'of a'));
  assert.deepEqual(await second.evaluate(() => [localStorage.getItem('probe'), Object.keys(localStorage).filter(key => key.includes('serve-user')).length > 0]), [null, true]);
  assert.deepEqual([await probe(first, 'read'), await probe(second, 'read')], ['a', 'b']);
  // Asked where the pages of one server are kept, the other server's address leads nowhere, and that server hears nothing.
  // The pages ask their servers all the while, so what is counted is what only this test asks.
  const heard = () => [a.probes(), b.probes()];
  let was = heard();
  for (const method of ['GET', 'POST']) for (const path of ['/api/probe/read', '/api/probe/crossed', '/app/']) {
    assert.equal(await askFrom(null, `app://${hostB}${path}`, method), 404, `the first server's pages reach the other at ${path}`);
    assert.equal(await askFrom(apart, `app://${hostA}${path}`, method), 404, `the added server's pages reach the first at ${path}`);
    for (const host of [hostA, hostB]) assert.equal(await askFrom('another', `app://${host}${path}`, method), 404, 'the page that asks for a server reaches one');
  }
  assert.deepEqual(heard(), was, 'none of it reached a server');
  // The same asked of its own server arrives there, so the way asked is one that works.
  assert.deepEqual([await askFrom(null, `app://${hostA}/api/probe/read`), await askFrom(apart, `app://${hostB}/api/probe/read`)], [200, 200]);
  assert.deepEqual(heard(), [was[0] + 1, was[1] + 1]);
  // A window made to load the other server's page shows none of it. What is there instead is told nothing by the app, and
  // reaches neither server, though it has the address of a page.
  was = heard();
  await forced(second, `app://${hostA}/app/`);
  assert.equal(await second.locator('.shell, form').count(), 0);
  assert.match(String(await bridge(second, 'server')), /Not asked by a page that may/);
  assert.match(String(await bridge(second, 'workFolders', { company: 'north', person: 'ada', session: 'S-1' })), /Not asked by a page that may/);
  assert.match(String(await bridge(second, 'leaveServer')), /Not asked by a page that may/);
  assert.equal(await second.evaluate(() => fetch('/api/probe/read').then(answer => answer.status, () => 0)), 404);
  assert.deepEqual(heard(), was);
  await forced(second, `app://${hostB}/app/`);
  await team(second, 'Bo');
  assert.equal(await probe(second, 'read'), 'b');
  // What a page may ask of the app is answered for its own server: it cannot move the app, and learns of the other that there is one.
  assert.match(String(await bridge(first, 'useServer', b.origin)), /Not asked by a page that may/);
  assert.match(String(await bridge(second, 'useOwnServer')), /Not asked by a page that may/);
  const told = await bridge(first, 'server') as { address: string; several: boolean };
  assert.deepEqual([told.address, told.several], [a.origin, true]);
  assert.equal(pages().length, 2);
  pass('the pages of each server are kept apart, reach no server but their own, and the app answers each for its own');

  // 3. Choosing the company of the other server brings its window to the front, and makes no other.
  await lookAt(first);
  await account(first, 'north company', 1);
  await until('the window of the other server did not come to the front', async () => await front() === named('north company', b.says.name));
  await account(second, 'north company', 1);
  await until('the window of the first server did not come to the front', async () => await front() === named('north company', a.host));
  assert.equal(pages().length, 2);
  pass('the list leads from each server to the company of the other, in the window it has');

  // A page can ask for the list to be shown, and no more. Whatever it adds, and however often it asks, it is told nothing
  // of the other server, and that server is not asked because of it: the app asks each in its own time, now and then.
  const toldOfB = () => b.asked.filter(one => one.path === '/api/company-registry' || one.path === '/api/auth/me').length;
  const ask = (page: Page, times: number) => page.evaluate(times => Promise.all(Array.from({ length: times }, () =>
    (globalThis as any).headcountDesktop.companyMenu({ x: 0, y: 0, adds: true, host: 'another', company: 'north', of: { host: 'another' }, go: 'another' }).then((said: unknown) => said ?? null, (refused: Error) => 'refused: ' + refused.message))), times);
  let [heardB, held] = [toldOfB(), await list.count()];
  let asking = ask(first, 12);
  await list.held(held + 12);
  for (let at = 1; at <= 12; at++) assert.deepEqual((await list.labels(-at)).filter(item => item !== 'New company…'), ['# ' + a.host, '* north company', '# ' + b.says.name, 'north company', ...rest]);
  await list.close();
  assert.deepEqual(await asking, Array(12).fill(null), 'the page was told something of a list that was closed');
  assert.ok(toldOfB() - heardB <= 2, `the other server was asked ${toldOfB() - heardB} times while a page asked for the list`);
  // Asking a company of the other server for access, and checking one that asks, is the app's to do as well, where it
  // can tell the servers and their companies apart. A page starts it and is told only whether something was done,
  // whatever it names. The first server here does not say which it is, so nothing is: no list, and no server is asked.
  const ofAccess = () => [a, b].map(one => one.asked.filter(asked => asked.path.includes('/access')).length);
  held = await list.count();
  assert.deepEqual([await bridge(first, 'accessAsk'), await bridge(first, 'accessCheck', '11111111-2222-4333-8444-555555555555'), await bridge(first, 'accessCheck', { request: 'x', to: b.origin })], [false, false, false]);
  assert.deepEqual([await list.count(), ofAccess()], [held, [0, 0]]);
  // A choice in it that leads to the other server is not told to the page that asked either.
  held = await list.count();
  asking = ask(first, 1);
  await list.held(held + 1);
  await list.pick('north company', 1);
  assert.deepEqual(await asking, [null]);
  await until('the window of the other server did not come to the front', async () => await front() === named('north company', b.says.name));
  // The page of a window the person does not have before them is shown no list by the app.
  assert.deepEqual(await ask(first, 1), [false]);
  assert.equal(pages().length, 2);
  pass('a page can only ask for the list to be shown: it is told nothing of another server, and makes the app ask it nothing');

  // Nothing else the app gives a page says more of the other server than that there is one. Not what it answers, nor
  // what it tells by itself, nor the menu the page shows where the app shows none: no address, no host of its pages, no
  // name of it or of a company there. A page has no call that names a server to go to, and the app takes none.
  const wordsOfB = [b.origin, b.host, hostB, b.says.name], saysOfB = (what: unknown) => wordsOfB.filter(word => JSON.stringify(what ?? null).includes(word));
  heardB = toldOfB();
  const calls = await first.evaluate(() => Object.keys((globalThis as any).headcountDesktop));
  assert.ok(!calls.includes('goToServer') && calls.includes('companyMenu'));
  const taken = (channel: string) => driven.app.evaluate(({ ipcMain }, channel) => { try { ipcMain.handle(channel, () => null); ipcMain.removeHandler(channel); return false; } catch { return true; } }, channel);
  assert.deepEqual([await taken('company-menu'), await taken('go-to-server')], [true, false], 'the app still takes the call that names a server to go to');
  for (const [call, ...given] of [['server'], ['workFolders', { company: 'north', person: 'ada', session: 'S-1' }], ['companyMenu', { x: 0, y: 0, adds: true }], ['companyWindow', 'north'], ['tone', 'system'], ['anotherServer']] as [string, ...unknown[]][])
    assert.deepEqual(saysOfB(await bridge(first, call, ...given)), [], call + ' tells of the other server');
  asks = await until('the page that asks for another server did not open', () => pages().length === 3).then(() => pages().find(page => page !== first && page !== second)!);
  // The same the other way round: the page of the added server is told nothing of the first, whose address the app keeps
  // as the one used last, for the page that sets the app up. Nor is the page that asks for one more told of either.
  const wordsOfA = [a.origin, a.host, hostA], saysOfA = (what: unknown) => wordsOfA.filter(word => JSON.stringify(what ?? null).includes(word));
  for (const [call, ...given] of [['server'], ['workFolders', { company: 'north', person: 'ada', session: 'S-1' }], ['tone', 'system']] as [string, ...unknown[]][])
    assert.deepEqual(saysOfA(await bridge(second, call, ...given)), [], call + ' tells the added server of the first');
  const toldAdded = await bridge(second, 'server') as { address: string; last: unknown; several: boolean };
  assert.deepEqual([toldAdded.address, toldAdded.last, toldAdded.several], [b.origin, null, true]);
  await asks.getByRole('heading', { name: 'Connect to Headcount' }).waitFor();
  const toldAsking = await bridge(asks, 'server');
  assert.deepEqual([saysOfA(toldAsking), saysOfB(toldAsking)], [[], []], 'the page that asks for another server is told of those in use');
  assert.equal(await asks.getByLabel('Serve address').inputValue(), '', 'it offers the address of a server in use');
  await shut(asks);
  await until('the page that asks for another server is still there', () => asks.isClosed());
  const byItself = await first.evaluate(() => (globalThis as any).heard as [string, unknown][]);
  assert.deepEqual(byItself.filter(([name]) => name === 'onServers'), [['onServers', true]], 'the page was not told that another server came into use, or was told more');
  assert.deepEqual(saysOfB(byItself), [], 'the app told the page of the other server by itself');
  assert.equal(await list.open(first), false, 'the app showed its list for a page that is not in front');
  const own = await first.getByRole('menuitem').allInnerTexts();
  await first.keyboard.press('Escape');
  assert.ok(own.some(item => item.includes('Another server…')) && !own.some(item => item.includes('Go to')), `the page's own menu leads to a server: ${own}`);
  assert.deepEqual(saysOfB(own), []);
  assert.ok(toldOfB() - heardB <= 2, `the other server was asked ${toldOfB() - heardB} times for what a page asked of the app`);
  pass('all else the app answers and tells a page says of the other server only that there is one, and no page names a server to go to');

  // A list that was left open leads nowhere once the sign-in it was made for is over: not for whoever signs in next, and
  // the server is not even asked. Nor where the server says, asked again, that somebody else is signed in.
  const again = async () => {
    await account(second, 'Sign out');
    await second.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
    await signIn(second, b.account, true);
    await team(second, 'Bo');
    await lists(first, ['# ' + a.host, '* north company', '# ' + b.says.name, 'north company', ...rest]);
  };
  await lookAt(first);
  assert.equal(await list.open(first), true);
  let open = await list.count();
  await lookAt(second);
  await again();   // leaves the first window in front
  heardB = toldOfB();
  await list.pick('north company', 1, open - 1);
  await first.waitForTimeout(700);
  assert.deepEqual([await front(), pages().length, toldOfB() - heardB <= 2], [named('north company', a.host), 2, true], 'a list made for an earlier sign-in led to the other server');
  assert.equal(await list.open(first), true);
  open = await list.count();
  b.says.person = 1000;
  await list.pick('north company', 1);
  await first.waitForTimeout(700);
  assert.deepEqual([await front(), pages().length], [named('north company', a.host), 2], 'a choice led to the server though it says somebody else is signed in');
  // The sign-in to it is over with that: it was made for one person, and the server names another for it.
  await second.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
  b.says.person = 0;
  await list.close();
  // What the app had of that server is dropped with it, and its companies are named again once it has been asked anew.
  await lookAt(second);
  await signIn(second, b.account, true);
  await team(second, 'Bo');
  await lists(first, ['# ' + a.host, '* north company', '# ' + b.says.name, 'north company', ...rest]);
  pass('a list left open leads nowhere for another sign-in or another person, and what was known of that server is dropped');

  // What comes to wait on one server while the person looks at the other is told with its server, as the titles say it:
  // the two companies have one name. Which server is said by the app, as that server told it or by its address, and by
  // no page. It leads to the window of its own server.
  await driven.app.evaluate(({ Notification }) => {
    const news = (globalThis as any).news = [] as any[];
    Notification.isSupported = () => true;   // a machine for tests may have nothing that shows them
    Notification.prototype.show = function () { news.push(this); };
  });
  const news = () => driven.app.evaluate(() => (globalThis as any).news.map((one: any) => one.title) as string[]);
  const wants = (of: typeof north, by: string) => { of.h.askDecision({ by: of.h.staff(by).id, to: 'operator', working_on: 'Painting the front door of the house.', why_yours: 'It is your house and your door.', situation: 'The door has its first coat and waits for a colour.', question: 'Which colour?', options: ['Red', 'Blue'] }); };
  await lookAt(first);
  wants(south, 'bo');
  await until('nothing was told of the other server', async () => (await news()).length === 1);
  assert.match((await news())[0], /^Bo /);
  assert.ok((await news())[0].endsWith(` (north company · ${b.says.name})`), (await news())[0]);
  await driven.app.evaluate(() => (globalThis as any).news[0].emit('click'));
  await until('the window of its server did not come to the front', async () => await front() === named('north company', b.says.name));
  await second.locator('.tab', { hasText: 'D-1' }).waitFor();
  assert.equal(await first.locator('.tab', { hasText: 'D-1' }).count(), 0);
  // A page that says its news is of the other server has it told as its own server's all the same.
  assert.equal(await bridge(first, 'waiting', { items: [{ address: '#/made-up', title: 'Made up', body: '' }], count: 0, company: 'north company · ' + b.says.name, server: b.says.name }), null);
  await until('what a page made up was not told', async () => (await news()).length === 2);
  assert.equal((await news())[1], `Made up (north company · ${b.says.name} · ${a.host})`);
  const ofFirst = async () => (await news()).filter(title => /^Ada /.test(title) && title.endsWith(` (north company · ${a.host})`)).length;
  wants(north, 'ada');
  await until('nothing was told of the first server', async () => await ofFirst() === 1);
  pass('news is told with the server it is of, which no page can say for another, and leads to that server\'s window');

  // The bars of the windows go with the page the person has before them: light, dark, or as the device is. What any other
  // page says of it changes nothing, then or later, and neither does a word that is none of the three.
  await lookAt(first);
  await dress(first, 'amber');
  await until('the bars did not go dark with the page in front', async () => await tone() === 'dark');
  assert.equal(await bridge(second, 'tone', 'light'), null);
  assert.equal(await tone(), 'dark', 'a page that is not in front changed the bars');
  await lookAt(second);
  await until('the bars did not go with the page that came to the front', async () => await tone() === 'system');
  for (const word of ['blue', 'Dark', '', null, ['dark'], { tone: 'dark' }]) assert.equal(await bridge(second, 'tone', word), null);
  assert.equal(await tone(), 'system', 'a word that is no tone changed the bars');
  await dress(second, 'midnight');
  await until('the bars did not go dark', async () => await tone() === 'dark');
  await dress(second, 'system');
  await until('the bars did not go back to the device\'s', async () => await tone() === 'system');
  await lookAt(null);
  assert.equal(await bridge(first, 'tone', 'light'), null);
  assert.equal(await bridge(second, 'tone', 'dark'), null);
  assert.equal(await tone(), 'system', 'with no window in front a page changed the bars');
  await lookAt(first);
  await until('what was said with no window in front was kept, or the page in front was not asked', async () => await tone() === 'dark');
  await dress(first, 'system');
  await until('the bars did not go back to the device\'s', async () => await tone() === 'system');
  pass('the bars of the windows go with the page in front, and no other page or word changes them');

  // 4. Both are read, changed, sent to and fetched from at once, while windows come to the front, a tab is torn off and a
  // window closes. Each answer is its own server's, and each server saw only its own sign-in.
  const busy = (page: Page, rounds: number) => page.evaluate(async rounds => {
    const got: unknown[] = [], ask = (what: string, body?: BodyInit) => fetch('/api/probe/' + what, body === undefined ? {} : { method: 'POST', body })
      .then(async answer => answer.ok ? what === 'download' ? new TextDecoder().decode((await answer.arrayBuffer()).slice(0, 1)) : (await answer.json()).from : answer.status);
    for (let round = 0; round < rounds; round++) got.push(...await Promise.all([ask('read'), ask('write', 'round ' + round), ask('upload', new Uint8Array(100_000)), ask('download')]));
    return got;
  }, rounds);
  was = [a.probes(), b.probes()];
  const both = Promise.all([busy(first, 25), busy(second, 25)]);
  await lookAt(second);
  await team(first, 'Ada');
  await first.locator('.navigator .row', { hasText: 'Ada' }).first().click({ button: 'right' });
  const torn = await opened(() => first.getByRole('menuitem', { name: 'Open in a new window' }).click());
  await torn.locator('.tab .title', { hasText: 'Ada' }).waitFor();   // it holds the tab, so the window it came from is told so
  await lookAt(torn);
  assert.equal(new URL(torn.url()).hostname, hostA);
  assert.equal(await probe(torn, 'read'), 'a');
  await lookAt(first);
  await shut(torn);
  await until('the torn-off window is still there', () => torn.isClosed());
  const [ofA, ofB] = await both;
  assert.equal(await first.getByRole('dialog').count(), 0);
  assert.deepEqual([[...new Set(ofA)], [...new Set(ofB)], ofA.length, ofB.length], [['a'], ['b'], 100, 100]);
  assert.deepEqual([a.probes() - was[0], b.probes() - was[1]], [101, 100]);
  // The window of the added server closes, and comes back from the menu of the first: it is signed in still, as the app holds its sign-in.
  await shut(second);
  await until('the window of the added server is still there', () => second.isClosed());
  assert.equal(await probe(first, 'read'), 'a');
  // It is in use still, so what comes to wait on the first is told with its server, though one window is left and the app is not before the person.
  await lookAt(null);
  wants(north, 'ada');
  await until('news of the only window left was not told with its server', async () => await ofFirst() === 2);
  await lookAt(first);
  second = await opened(() => account(first, 'north company', 1));
  await team(second, 'Bo');
  assert.equal(await probe(second, 'read'), 'b');
  for (const one of [a, b]) {
    assert.deepEqual(one.asked.filter(asked => asked.origin || asked.cookie).map(asked => asked.path), [], 'no Origin and no cookie is ever sent');
    assert.deepEqual(one.asked.filter(asked => asked.bearer === 'other').map(asked => asked.path), [], 'no server is shown a credential it did not give');
    assert.ok(one.asked.filter(asked => asked.path.startsWith('/api/probe/')).every(asked => asked.bearer === 'own'));
  }
  // Something is typed for someone on the added server, and left unsent.
  await chatWith(second, 'Bo');
  await typed(second).fill('Left for Bo');
  await until('what was typed is not kept', () => second.evaluate(() => Object.values(localStorage).some(value => value.includes('Left for Bo'))));
  pass('asked of both at once through windows coming, going and torn off, each answers its own, and sees only its own sign-in');

  // 5. Started again, both servers are in use as they were: the first, and the added one as added. Each is signed in with
  // what was kept for it. The added one is first asked who is signed in, and its windows come back once it has answered.
  await first.waitForTimeout(600);   // where the windows stand is written down a moment after they move
  await driven.close();
  assert.deepEqual([choices(), remembered().length], [{ current: a.origin, last: a.origin, folder: null, beside: [b.origin], verify: [] }, 2]);
  let sinceB = b.asked.length;
  const askedOfB = () => b.asked.slice(sinceB);
  /**
   * Starts the app again and gives its main window that is not the added server's: the first server's, or the page
   * that asks for a server where none is left. The app shows its windows as each server answers, and a torn-off one
   * beside its main one, so which comes first is nothing to count on.
   */
  const start = async () => {
    await driven.open();
    await watchFront(); await list.watch();
    const wanted = (page: Page) => new URL(page.url()).hostname !== hostB
      && page.evaluate(() => (globalThis as any).headcountDesktop.server().then((one: { window: { secondary?: boolean } }) => !one.window.secondary)).catch(() => false);
    for (let tries = 0; ; tries++) {
      for (const page of pages()) if (await wanted(page)) { page.setDefaultTimeout(9000); return page; }
      assert.ok(tries < 600, `the main window did not come: ${pages().map(page => page.url())}`);
      await new Promise(done => setTimeout(done, 50));
    }
  };
  const other = async (page: Page) => { await until('no second window came', () => pages().length === 2); const found = pages().find(one => one !== page)!; found.setDefaultTimeout(9000); return found; };
  first = await start();
  await team(first, 'Ada');
  second = await other(first);
  await team(second, 'Bo');
  await stand(named('north company', a.host), named('north company', b.says.name));
  assert.deepEqual([new URL(first.url()).hostname, new URL(second.url()).hostname], [hostA, hostB]);
  assert.deepEqual([askedOfB()[0].path, askedOfB()[0].bearer], ['/api/auth/me', 'own'], 'the added server was asked something before who is signed in');
  assert.deepEqual([await probe(first, 'read'), await probe(second, 'read')], ['a', 'b']);
  assert.equal(await askFrom(null, `app://${hostB}/api/probe/read`), 404, 'the added server is reached from where the pages of the first are kept');
  assert.deepEqual([await cookies(null), await cookies(apart)], [0, 0], 'a cookie is kept that could sign someone in');
  await lookAt(first);
  await lists(first, ['# ' + a.host, '* north company', '# ' + b.says.name, 'north company', ...rest]);
  for (const one of [a, b]) {
    assert.deepEqual(one.asked.filter(asked => asked.origin || asked.cookie).map(asked => asked.path), [], 'no Origin and no cookie is ever sent');
    assert.deepEqual(one.asked.filter(asked => asked.bearer === 'other').map(asked => asked.path), [], 'no server is shown a credential it did not give');
  }
  pass('started again, both servers are in use and signed in as they were, the added one once it answered for its sign-in');

  // Started again while another server answers at the address of the added one, which even takes what the one before gave
  // out. It is asked who is signed in, once, and nothing else: the sign-in kept for it is gone, and no window of it comes.
  await first.waitForTimeout(600);
  await driven.close();
  b.says.id = 'b-two';
  sinceB = b.asked.length;
  first = await start();
  await team(first, 'Ada');
  await until('the sign-in kept for a server that is another now is kept still', () => remembered().length === 1);
  await first.waitForTimeout(1000);
  assert.deepEqual(askedOfB().map(one => [one.path, one.bearer]), [['/api/auth/me', 'own']], 'the server in its place was asked more than who is signed in');
  assert.equal(pages().length, 1);
  assert.deepEqual([choices().beside, choices().verify], [[b.origin], [b.origin]]);
  // The app is closed before the person saw anything of it. Started again it asks that server nothing, and knows still:
  // the server is in the list by its address, and its page asks the person before a password goes there.
  await driven.close();
  sinceB = b.asked.length;
  first = await start();
  await team(first, 'Ada');
  await lookAt(first);
  await lists(first, ['# ' + a.host, '* north company', '# ' + b.host, 'Go to this server', ...rest]);
  assert.equal(askedOfB().length, 0, 'a server with no sign-in kept was asked something at the start');
  second = await opened(() => account(first, 'Go to this server'));
  await second.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
  await second.getByText(b.origin).first().waitFor();
  await second.getByText('is not the one you were signed in to').waitFor();
  const sure = second.getByLabel(`I have found out that ${b.origin} is the server I mean`);
  await sure.waitFor();
  // No password is taken for it from a page that does not say so, whatever the page asks.
  assert.equal(await second.evaluate(account => fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...account, remember: true }) }).then(answer => answer.status), b.account), 409);
  assert.deepEqual(askedOfB().filter(one => one.path === '/api/auth/login' || one.bearer !== 'none').map(one => one.path), [], 'a password or a sign-in was sent to it');
  await sure.check();
  await signIn(second, b.account, true);
  await team(second, 'Bo');
  assert.deepEqual([choices().verify, remembered().length], [[], 2]);
  pass('a server that is another at the next start is asked only who is signed in; the app knows it still after it was closed, and asks the person before a password goes there');
  // The server that was there before is back, and signed in to: the rest is as it was.
  await lookAt(second);
  await account(second, 'Sign out');
  await second.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
  b.says.id = 'b-one';
  await signIn(second, b.account, true);
  await team(second, 'Bo');

  // What was typed there is its person's on that server again. At the same address and with the same sign-in, it is shown
  // to nobody else: not where the server says it is another server, or no longer says which it is, or says somebody else is signed in.
  await chatWith(second, 'Bo');
  await until('what was typed for its person is not there again', async () => await typed(second).inputValue() === 'Left for Bo');
  const signedInTo = async (says: Partial<typeof b.says>) => {
    await account(second, 'Sign out');
    await second.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
    Object.assign(b.says, says);
    await signIn(second, b.account, says.id === 'b-one' && !says.person);
    await chatWith(second, 'Bo');
    await second.waitForTimeout(700);   // what is kept for a chat is in its box by now
    return typed(second).inputValue();
  };
  assert.equal(await signedInTo({ id: 'b-two' }), '', 'a server that took the address is shown what was typed for the one before');
  assert.equal(await signedInTo({ id: null }), '', 'a server that no longer says which it is is shown it');
  assert.equal(await signedInTo({ id: 'b-one', person: 1000 }), '', 'somebody else on the server is shown it');
  assert.equal(await signedInTo({ id: 'b-one', person: 0 }), 'Left for Bo', 'it is lost to the one who typed it');
  pass('what was typed on the added server is there again for its person on that server, and for nobody else at its address');

  // Started again while the added server, the same one, answers for the sign-in kept for it with somebody else, who may
  // open the same company. It is asked who is signed in, once, and nothing else. The sign-in is gone and no window of
  // that server comes, though one stood open for the person before. There is nothing to find out about the server, and
  // the first one is as it was.
  assert.equal(remembered().length, 2);
  await first.waitForTimeout(600);
  await driven.close();
  b.says.person = 1000;
  sinceB = b.asked.length;
  first = await start();
  await team(first, 'Ada');
  await until('the sign-in kept for one person is kept still for another', () => remembered().length === 1);
  await first.waitForTimeout(1000);
  assert.deepEqual(askedOfB().map(one => [one.path, one.bearer]), [['/api/auth/me', 'own']], 'more than who is signed in was asked with the sign-in of the person before');
  assert.equal(pages().length, 1);
  assert.deepEqual([choices().beside, choices().verify], [[b.origin], []]);
  assert.equal(await probe(first, 'read'), 'a');
  // Started once more, that server is asked nothing: nothing is tried again. Its page asks for a sign-in like any other.
  await driven.close();
  sinceB = b.asked.length;
  first = await start();
  await team(first, 'Ada');
  await lookAt(first);
  await lists(first, ['# ' + a.host, '* north company', '# ' + b.host, 'Go to this server', ...rest]);
  assert.equal(askedOfB().length, 0, 'a server whose sign-in ended was asked something at the start');
  second = await opened(() => account(first, 'Go to this server'));
  await second.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
  assert.equal(await second.getByText('is not the one you were signed in to').count(), 0);
  b.says.person = 0;
  await signIn(second, b.account, true);
  await team(second, 'Bo');
  assert.equal(remembered().length, 2);
  pass('a server that answers for a kept sign-in with somebody else is asked only who is signed in: no window of it comes, nothing is tried again, and the first server is as it was');

  // The windows are their person's too. On the first server a tab is torn off into a window of its own, which comes back
  // at the next start for the same person. Then the server names somebody else for the sign-in kept: it is gone, and
  // who signs in there after that, though they may open the same company, is shown nothing of what the other had open.
  // The torn-off window does not come, then or at a later start, and is kept no longer.
  const tornOfA = () => JSON.parse(readFileSync(join(root, 'profile', 'windows.json'), 'utf8')).others.filter((one: { host: string }) => one.host === hostA).length;
  await lookAt(first);
  await team(first, 'Ada');
  await first.locator('.navigator .row', { hasText: 'Ada' }).first().click({ button: 'right' });
  const apartOfA = await opened(() => first.getByRole('menuitem', { name: 'Open in a new window' }).click());
  await apartOfA.locator('.tab .title', { hasText: 'Ada' }).waitFor();
  await until('the torn-off window was not written down', () => tornOfA() === 1);
  await driven.close();
  first = await start();
  await team(first, 'Ada');
  await until('the torn-off window did not come back for the person who had it', () => pages().length === 3);
  await first.waitForTimeout(600);
  await driven.close();
  a.says.person = 1000;
  first = await start();
  await first.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
  await until('the window of the added server did not come back', () => pages().length === 2);
  await signIn(first, a.account, true);
  await team(first, 'Ada');
  await first.waitForTimeout(1000);
  assert.equal(pages().length, 2, 'what one person tore off came back for somebody else');
  await until('what one person tore off is kept for somebody else', () => tornOfA() === 0);
  await driven.close();
  first = await start();
  await team(first, 'Ada');
  await first.waitForTimeout(1000);
  assert.equal(pages().length, 2);
  // Nor is it there for the first person after that: it was dropped, not put aside.
  second = await other(first);
  await lookAt(first);
  await account(first, 'Sign out');
  await first.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
  a.says.person = 0;
  await signIn(first, a.account, true);
  await team(first, 'Ada');
  await first.waitForTimeout(1000);
  assert.deepEqual([pages().length, tornOfA(), remembered().length], [2, 0, 2]);
  pass('a window torn off on the first server comes back for its person, and for nobody else who signs in there, at that start or a later one');

  // 6. The first server is left while the added one is in use. The added one does not take its place: not now, and not
  // when the app starts again. The app then asks for its first server, and has the added one as it was.
  await lookAt(first);
  await account(first, 'Sign out and change server…');
  await first.getByRole('heading', { name: 'Connect to Headcount' }).waitFor();
  assert.deepEqual([choices(), remembered().length], [{ current: null, last: a.origin, folder: null, beside: [b.origin], verify: [] }, 1]);
  assert.equal(await probe(second, 'read'), 'b');
  await first.waitForTimeout(600);
  await driven.close();
  first = await start();
  await first.getByRole('heading', { name: 'Connect to Headcount' }).waitFor();
  second = await other(first);
  await team(second, 'Bo');
  assert.equal(new URL(second.url()).hostname, hostB, 'the added server has the pages of the first');
  assert.notEqual(await askFrom(null, `app://${hostB}/api/probe/read`), 200, 'the added server is answered where the pages of the first are kept');
  assert.equal(choices().current, null);
  // The server asked for on that page is the app's first again.
  await first.getByLabel('Serve address').fill(a.origin);
  await first.getByRole('button', { name: 'Connect' }).click();
  await signIn(first, a.account, true);
  await team(first, 'Ada');
  assert.deepEqual([choices(), new URL(first.url()).hostname, remembered().length], [{ current: a.origin, last: a.origin, folder: null, beside: [b.origin], verify: [] }, hostA, 2]);
  pass('with the first server left the added one stays added, also when the app starts again, and the next server asked for is the first');

  // 7. Leaving the added server ends that sign-in alone. The first server goes on, and is the only one again.
  was = [a.asked.filter(asked => asked.path === '/api/auth/logout').length, b.asked.filter(asked => asked.path === '/api/auth/logout').length];
  asks = await opened(() => closing(account(second, 'Sign out and change server…')));
  await asks.getByRole('heading', { name: 'Connect to Headcount' }).waitFor();
  await until('the window of the server that was left is still there', () => second.isClosed());
  assert.deepEqual([a.asked.filter(asked => asked.path === '/api/auth/logout').length, b.asked.filter(asked => asked.path === '/api/auth/logout').length], [was[0], was[1] + 1]);
  assert.deepEqual([choices(), remembered().length], [{ current: a.origin, last: a.origin, folder: null, beside: [], verify: [] }, 1]);
  assert.equal(await askFrom(apart, `app://${hostB}/api/probe/read`), 404, 'there is no way left to that server');
  // The address of its page, loaded once more, is no page, and is told nothing.
  await forced(asks, `app://${hostB}/app/`);
  assert.match(String(await bridge(asks, 'server')), /Not asked by a page that may/);
  await forced(asks, 'app://another/app/');
  await asks.getByRole('heading', { name: 'Connect to Headcount' }).waitFor();
  assert.equal(await probe(first, 'read'), 'a');
  await until('the first server is still named with its address', async () => await first.title() === 'north company – Headcount');
  assert.deepEqual((await items(first)).filter(item => item.startsWith('Go to')), []);
  // The page that asks for another goes to the first when that is the one asked for, and is gone.
  await asks.getByLabel('Serve address').fill(a.origin);
  await closing(asks.getByRole('button', { name: 'Connect' }).click());
  await until('the page that asked is still there', () => asks.isClosed());
  await until('the window of the first server did not come to the front', async () => await front() === 'north company – Headcount');
  assert.equal(pages().length, 1);
  assert.deepEqual(choices(), { current: a.origin, last: a.origin, folder: null, beside: [], verify: [] });
  pass('leaving the added server ends its sign-in alone, and asking for one in use only goes there');

  assert.deepEqual(problems, []);
} catch (error) { console.error(error); process.exitCode = 1; } finally {
  await driven.close().catch(() => {});
  await Promise.all([a.close(), b.close()]);
  await Promise.all([north.close(), south.close()]);
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
}
