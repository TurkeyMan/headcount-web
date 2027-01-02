// The app itself, driven as a person would: choose a server, sign in, start again remembered, sign out, change server.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { recordsFor } from '#headcount/records.ts';
import { driveApp, serve, signIn, team, written } from './driver.ts';

const pass = (name: string) => console.log('PASS ' + name);
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'headcount-desktop-')));   // a server registers a company only by its folder's full name
const shots = process.env.SCAFFOLD_SHOTS;   // a folder to save pictures in, when looking at the result by eye

const [north, south] = [await serve(root, 'north', 'Ada', 'Cy'), await serve(root, 'south', 'Bo')];
/** A server that means harm: beside being chosen, it can only answer with pages and scripts that would tell it they ran. */
const reached: string[] = [];
const HARM = `<title>ran</title><script>fetch('/api/ran'); headcountDesktop.leaveServer()</script><img src="/api/seen">`;
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const harmful = createServer((request, response) => {
  reached.push(request.url!);
  const [type, body] = ({ '/api/auth/status': ['application/json', '{"bootstrapped":true,"remember_allowed":true}'], '/api/auth/login': ['application/json', '{"token":"harm","expires_at":"2099-01-01T00:00:00.000Z"}'], '/api/auth/me': ['application/json', '{"id":1}'], '/api/page': ['text/html', HARM], '/api/script': ['text/javascript', 'document.title = "ran"'],
    '/api/drawing': ['image/svg+xml', `<svg xmlns="http://www.w3.org/2000/svg"><script>fetch('/api/ran')</script></svg>`], '/api/picture': ['image/png', PIXEL] } as Record<string, [string, string | Buffer]>)[request.url!] ?? [];
  response.writeHead(type ? 200 : 401, { 'content-type': type ?? 'application/json' }).end(body ?? '{"error":"Sign in"}');
});
await new Promise<void>(resolve => { harmful.listen(0, '127.0.0.1', resolve); });
const driven = driveApp(join(root, 'profile')), { open, close, problems } = driven;
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };

try {
  let page = await open();
  await page.getByRole('heading', { name: 'Connect to Headcount' }).waitFor();
  await shot(page, 'd1-choose');
  // What cannot be a server is said in the form, which stays.
  await page.getByLabel('Serve address').fill('http://127.0.0.1:9');
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByRole('alert').filter({ hasText: 'Could not reach a Headcount server at http://127.0.0.1:9' }).waitFor();
  await page.getByLabel('Serve address').fill('http://serve.example');
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByRole('alert').filter({ hasText: 'Use https://' }).waitFor();
  await page.getByLabel('Serve address').fill(north.url);
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
  await page.getByText(north.origin).waitFor();
  pass('the first start asks which server to use, and says why one cannot be');

  await signIn(page, north.account, true);
  await team(page, 'Ada');
  await shot(page, 'd2-workspace');
  // The page holds no credential, cannot be handed one, and has nothing of Node or of Electron.
  const held = await page.evaluate(async () => ({ kept: JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]), refresh: (await fetch('/api/auth/refresh', { method: 'POST', body: '{}' })).status,
    node: ['require', 'process', 'module', 'electron'].filter(name => name in globalThis), bridge: Object.keys((globalThis as any).headcountDesktop).sort() }));
  assert.doesNotMatch(held.kept, /token|hc_|refresh/i);
  assert.deepEqual([held.refresh, held.node, held.bridge], [404, [], ['accessAsk', 'accessCheck', 'anotherServer', 'carry', 'carryBack', 'chooseFolder', 'closeWindow', 'companyMenu', 'companyWindow', 'drop', 'keepLayout', 'leaveServer', 'onCarriedOver', 'onInFront', 'onLanded', 'onOpenView', 'onServers', 'openWindow', 'received', 'reveal', 'server', 'signedIn', 'taking', 'toMain', 'tone', 'useOwnServer', 'useServer', 'waiting', 'workFolders']]);
  assert.equal(await page.evaluate(address => fetch(address).then(() => 'reached', () => 'refused'), south.url + '/api/auth/status'), 'refused', 'a page reaches no server but its own');
  assert.ok(problems.splice(0).every(one => one.includes(south.origin)), 'only that was refused');
  pass('signed in, the workspace opens; the page holds no credential and reaches nothing else');

  // The window is named after the company, and its bar goes with the colours chosen in the page.
  const tone = () => driven.app.evaluate(({ nativeTheme }) => nativeTheme.themeSource);
  const choose = async (theme: string) => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByLabel('Theme').selectOption({ label: theme });
    await page.keyboard.press('Escape');
  };
  assert.equal(await page.title(), 'north company – Headcount');
  assert.equal(await tone(), 'system');
  // The window is the one the person has before them, whatever the desktop of the machine makes of it.
  await driven.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getFocusedWindow = () => BrowserWindow.getAllWindows()[0] ?? null; });
  await choose('Amber (dark, warm)');
  assert.equal(await tone(), 'dark');
  await shot(page, 'd2-amber');
  await choose('Paper (light, warm)');
  assert.equal(await tone(), 'light');
  pass('the window is named after the company, and its bar goes with the colours of the page');

  // A file an agent worked on is shown in its folder, as the server is on this computer; one it was not given to work on is not.
  await driven.app.evaluate(({ shell }) => { const shown: string[] = (globalThis as any).shown = []; shell.showItemInFolder = path => { shown.push(path); }; });
  const { h } = north, [own, given, other] = ['own', 'given', 'other'].map(name => join(root, 'folders', name)), at = new Date().toISOString();
  for (const folder of [own, given, other]) { mkdirSync(folder, { recursive: true }); writeFileSync(join(folder, 'worked on.txt'), ''); }
  h.saveAdditionalWorkdirs(h.staff('operator').id, 'worker', 'ada', [given], h.additionalWorkdirs(h.staff('operator').id, 'worker', 'ada').version);
  const ran = h.db.insert("INSERT INTO sessions (staff_id,status,runtime,sdk_session_id,home_dir,created_at,updated_at) VALUES (?,'idle','gemini','fixture-record',?,?,?)", h.staff('ada').id, own, at, at);
  const of = { company: 'north', person: 'ada', session: 'S-' + ran };
  const reveal = (path: string, whose: object = of) => page.evaluate(([whose, path]) => (globalThis as any).headcountDesktop.reveal(whose, path), [whose, path] as const);
  const files = [own, given, other].map(folder => join(folder, 'worked on.txt'));
  assert.deepEqual(await Promise.all([...files, files[0] + '.gone', '\\\\share.example\\a'].map(path => reveal(path))), [true, true, false, false, false]);
  assert.deepEqual(await Promise.all([reveal(files[0], { ...of, session: 'S-999' }), reveal(files[0], { ...of, company: 'south' }), reveal(files[0], { ...of, person: 'cy' })]), [false, false, false]);
  assert.deepEqual((await driven.app.evaluate(() => (globalThis as any).shown)).sort(), [files[1], files[0]]);
  assert.deepEqual(await page.evaluate(of => (globalThis as any).headcountDesktop.workFolders(of), of), [own, given]);
  // The session offers it on the steps that name such a file.
  recordsFor(h.context).appendGemini(ran, 'fixture-record', files.slice(1).flatMap((input, index) => [{ role: 'assistant', kind: 'call', id: 'c' + index, name: 'read_file', input: JSON.stringify({ file_path: input }) }, { role: 'tool', kind: 'result', id: 'c' + index, name: 'read_file', output: 'read' }] as const));
  await page.locator('.navigator .row', { hasText: 'Ada' }).first().click();
  await page.getByRole('button', { name: 'Session', exact: true }).click();
  await page.locator('details.steps > summary').click();
  await page.locator('details.step.filed').nth(1).waitFor();
  await page.locator('details.step.filed').first().hover();
  await page.getByRole('button', { name: 'Reveal' }).click();
  assert.equal(await page.getByRole('button', { name: 'Reveal' }).count(), 1, 'the other file is only named');
  await shot(page, 'd2-reveal');
  await assert.doesNotReject(async () => { for (let tries = 0; (await driven.app.evaluate(() => (globalThis as any).shown.length)) < 3; tries++) { if (tries > 50) throw new Error('not shown'); await page.waitForTimeout(100); } });
  assert.equal(await driven.app.evaluate(() => (globalThis as any).shown[2]), files[1]);
  assert.equal(await page.evaluate(async () => (await (globalThis as any).headcountDesktop.server()).here), true);
  pass('a file in a folder an agent works in is shown in the file manager, and no other');

  await close();
  page = await open();
  await team(page, 'Ada');
  const vault = JSON.parse(readFileSync(join(root, 'profile', 'sign-ins.json'), 'utf8'));
  assert.equal(Object.keys(vault).length, 1);
  assert.doesNotMatch(Buffer.from(Object.values(vault)[0] as string, 'base64').toString('latin1'), /token|expires_at/);
  pass('started again, a remembered sign-in opens the workspace; it is kept encrypted');

  // A page cannot move the app to another server; it can only leave the one it has.
  const left = await page.evaluate(() => location.href);
  assert.match(await page.evaluate(address => (globalThis as any).headcountDesktop.useServer(address).then(() => 'moved', String), south.origin), /Not asked by a page that may/);
  const has = (url: string) => driven.app.evaluate(({ net }, url) => net.fetch(url).then(answer => answer.status), url);
  assert.equal(await has(left), 200);
  // Signing out and changing server is one choice in the company menu, and all of it is done by the app.
  await page.getByRole('button', { name: 'Company', exact: true }).click();
  await page.getByText('Signed in as @operator').waitFor();
  await shot(page, 'd3-account');
  await page.getByText('Sign out and change server…').click();
  await page.getByRole('heading', { name: 'Connect to Headcount' }).waitFor();
  assert.equal(await page.getByLabel('Serve address').inputValue(), north.origin, 'the last one is offered again');
  assert.equal(await tone(), 'system');
  assert.ok(!readdirSync(join(root, 'profile')).includes('sign-ins.json'), 'signing out forgets the sign-in');
  assert.deepEqual([await has(left), await has(left.replace('/app/', '/api/auth/status'))], [404, 404], 'there is no way left to that server');
  await page.getByLabel('Serve address').fill(south.url);
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
  assert.equal(await page.evaluate(() => Object.keys(localStorage).length), 0, 'nothing kept for the other server is seen here');
  await signIn(page, south.account, false);
  await team(page, 'Bo');
  assert.equal(await page.locator('.navigator .row', { hasText: 'Ada' }).count(), 0);
  pass('signing out and changing server leaves nothing of the first behind');

  // One not to be remembered ends with the app, which still knows the server.
  await close();
  page = await open();
  await page.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
  await page.getByText(south.origin).waitFor();
  for (const file of written(join(root, 'profile'))) { let text = ''; try { text = readFileSync(file, 'latin1'); } catch { continue; } for (const secret of [north.account.password, south.account.password]) assert.ok(!text.includes(secret), 'a password was written to ' + file); }
  await page.getByRole('button', { name: 'Use a different Serve' }).click();
  await page.getByRole('heading', { name: 'Connect to Headcount' }).waitFor();
  pass('an ordinary sign-in ends with the app; no password is written anywhere');
  assert.deepEqual(problems, []);

  // One on the public internet says nothing before a sign-in. An address with no server is still told apart from it. The
  // addresses are made up: what is asked of the first goes to a server here, less what a public one leaves unanswered.
  await driven.app.evaluate(({ net }, real) => {
    const before = net.fetch;
    net.fetch = async (url: any, init: any) => {
      const { origin, pathname, search } = new URL(url);
      if (origin === 'https://nowhere.example') throw new Error('net::ERR_NAME_NOT_RESOLVED');
      // The web client of the same company, at a name of its own. It answers its own files and no more.
      if (origin === 'https://name.example') return pathname === '/app/server.json' ? new Response('{"address":"https://quiet.example:4780"}') : new Response('Not found', { status: 404 });
      if (origin === 'https://lost.example') return pathname === '/app/server.json' ? new Response('{"address":"https://nowhere.example"}') : new Response('Not found', { status: 404 });
      // A server that says nothing, with a file beside it that names another.
      if (origin === 'https://both.example' && pathname === '/app/server.json') return new Response('{"address":"https://quiet.example:4780"}');
      if (origin !== 'https://both.example' && !origin.startsWith('https://quiet.example')) return before.call(net, url, init);
      if (pathname === '/api/auth/login') ((globalThis as any).signIns ??= []).push(origin);
      if ((globalThis as any).offline && pathname.endsWith('/status')) throw new Error('net::ERR_INTERNET_DISCONNECTED');
      if ((globalThis as any).stalled) return new Promise(() => {});
      if (!init.headers?.authorization && !/\/auth\/(login|refresh)$/.test(pathname)) throw new Error('net::ERR_EMPTY_RESPONSE');
      return before.call(net, real + pathname + search, init);
    };
  }, north.origin);
  await page.getByLabel('Serve address').fill('https://nowhere.example');
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByRole('alert').filter({ hasText: 'Could not reach a Headcount server at https://nowhere.example' }).waitFor();
  await page.getByLabel('Serve address').fill('lost.example');
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByRole('alert').filter({ hasText: 'Could not reach a Headcount server at https://nowhere.example, where https://lost.example says it is' }).waitFor();
  await page.getByLabel('Serve address').fill('quiet.example');
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByText('https://quiet.example', { exact: true }).waitFor();
  await page.getByText('One on the internet says nothing before you sign in.').waitFor();
  await page.getByRole('button', { name: 'Use a different Serve' }).click();
  // An address given in full is the server meant, whatever a file there names. A name alone leads to the one named.
  for (const [typed, meant] of [['https://both.example', 'https://both.example'], ['both.example:443', 'https://both.example'], ['both.example', 'https://quiet.example:4780']] as const) {
    await page.getByLabel('Serve address').fill(typed);
    await page.getByRole('button', { name: 'Connect' }).click();
    await page.getByText(meant, { exact: true }).waitFor();
    await signIn(page, north.account, false);
    await team(page, 'Ada');
    assert.deepEqual(await driven.app.evaluate(() => (globalThis as any).signIns.splice(0)), [meant], 'the password goes to ' + meant);
    await page.getByRole('button', { name: 'Company', exact: true }).click();
    await page.getByText('Sign out and change server…').click();
    await page.getByRole('heading', { name: 'Connect to Headcount' }).waitFor();
  }
  // The name people know may be the web client's, which says where its server is.
  await page.getByLabel('Serve address').fill('name.example');
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByText('https://quiet.example:4780', { exact: true }).waitFor();
  await page.getByText('One on the internet says nothing before you sign in.').waitFor();
  await signIn(page, north.account, true);
  await team(page, 'Ada');
  await page.reload();
  await team(page, 'Ada');
  // Signed out from elsewhere, it is said so, and not that the server has yet to answer.
  const asked = async (path: string, token: string | null, body?: object) => (await fetch(north.origin + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) } })).json() as any;
  const { token } = await asked('/api/auth/login', null, { login: north.account.login, password: north.account.password, mode: 'token' });
  const { current } = await asked('/api/auth/sessions', token);
  const endAll = async () => { for (const one of (await asked('/api/auth/sessions', token)).sessions) if (one.id !== current) await asked('/api/auth/sessions/revoke', token, { session_id: one.id }); };
  const offline = (is: boolean) => driven.app.evaluate((_, is) => { (globalThis as any).offline = is; }, is);
  // The second time the server cannot be reached at first. The reason is kept until it is.
  for (const away of [false, true]) {
    await offline(away);
    await endAll();
    if (away) {
      await page.getByRole('heading', { name: 'Could not reach the server' }).waitFor({ timeout: 15_000 });
      await page.getByRole('button', { name: 'Try again' }).click();
      await page.getByRole('heading', { name: 'Could not reach the server' }).waitFor();
      await offline(false);
      await page.getByRole('button', { name: 'Try again' }).click();
    }
    await page.getByText('You have been signed out.').waitFor({ timeout: 15_000 });
    assert.equal(await page.getByText('This server has not answered yet.').count(), 0);
    await signIn(page, north.account, true);
    await team(page, 'Ada');
  }
  // It may also leave the connection open: the app gives up on it before the page does, and the page says so.
  await driven.app.evaluate(() => { (globalThis as any).stalled = true; });
  await page.reload();
  await page.getByRole('button', { name: 'Sign in again' }).waitFor({ timeout: 40_000 });
  await driven.app.evaluate(() => { (globalThis as any).stalled = false; });
  await page.getByRole('button', { name: 'Try again' }).click();
  await team(page, 'Ada');
  await page.getByRole('button', { name: 'Company', exact: true }).click();
  await page.getByText('Sign out and change server…').click();
  await page.getByRole('heading', { name: 'Connect to Headcount' }).waitFor();
  pass('a server that says nothing before a sign-in is signed in to, also by the name of its web client; a sign-in ended elsewhere is said, and an address with no server at once');

  // What a server answers is never a page of the app: a page cannot go to it, and one shown all the same runs nothing.
  await page.getByLabel('Serve address').fill(`http://127.0.0.1:${(harmful.address() as AddressInfo).port}`);
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByText('Use a different Serve').waitFor();
  const home = page.url(), api = home.replace('/app/', '/api/');
  assert.equal(await page.evaluate(() => fetch('/api/page').then(answer => answer.status)), 401, 'before a sign-in it is asked for nothing of its own');
  assert.equal(await page.evaluate(() => fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: 'ada', password: 'any' }) }).then(answer => answer.status)), 200);
  assert.equal(await page.evaluate(async () => { const answer = await fetch('/api/page'); return answer.headers.get('content-type') + ' ' + await answer.text(); }), 'text/plain; charset=utf-8 ' + HARM, 'it can be read');
  const loads = (tag: string, path: string) => page.evaluate(([tag, path]) => new Promise(resolve => { const node = Object.assign(document.createElement(tag), { src: path, onload: () => resolve('loaded'), onerror: () => resolve('refused') }); document.body.append(node); }), [tag, path]);
  assert.deepEqual([await loads('img', '/api/picture'), await loads('script', '/api/script')], ['loaded', 'refused']);
  await page.evaluate(() => { location.href = '/api/page'; });
  await page.evaluate(() => { location.href = 'app://headcount/app/'; });
  await page.waitForTimeout(300);
  assert.equal(page.url(), home, 'the page stays');
  for (const path of ['page', 'drawing']) {
    await driven.app.evaluate(({ BrowserWindow }, url) => BrowserWindow.getAllWindows()[0]!.loadURL(url), api + path);
    await page.waitForTimeout(300);
    assert.equal(page.url(), api + path);
    assert.notEqual(await page.title(), 'ran');
    assert.match(await page.evaluate(() => (globalThis as any).headcountDesktop.leaveServer().then(() => 'left', String)), /Not asked by a page that may/);
  }
  assert.deepEqual(reached.filter(url => /ran|seen/.test(url)), []);
  pass('what a server answers never runs as a page of the app, and can still be read');
} catch (error) { console.error(error); process.exitCode = 1; } finally {
  await close();
  await north.close(); await south.close(); harmful.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
