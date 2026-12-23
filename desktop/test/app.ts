// The app itself, driven as a person would: choose a server, sign in, start again remembered, sign out, change server.
// The servers are throwaway ones on this machine that allow no other origin, as a server is by default.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron, type ElectronApplication, type Page } from 'playwright';
import { CompanyContext } from '#headcount/company.ts';
import { registerCompany } from '#headcount/company-registration.ts';
import { DB } from '#headcount/db.ts';
import { Harness } from '#headcount/harness.ts';
import { openWebCompanies } from '#headcount/web-companies.ts';
import { startWeb } from '#headcount/web.ts';
import { seedFixtureLogin } from '../../test/fixtures/auth-client.ts';

const pass = (name: string) => console.log('PASS ' + name);
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'headcount-desktop-')));   // a server registers a company only by its folder's full name
const shots = process.env.SCAFFOLD_SHOTS;   // a folder to save pictures in, when looking at the result by eye
delete process.env.HARNESS_ALLOWED_ORIGINS;

/** A server with one company of its own, holding one agent. */
async function serve(name: string, agent: string) {
  const h = new Harness(new DB(new CompanyContext(join(root, name), name)));
  h.definePosition({ slug: 'manager', title: 'Manager', can_manage: true });
  h.definePosition({ slug: 'builder', title: 'Builder', reports_to: 'manager' });
  const operator = h.hire({ handle: 'operator', name: 'Olive Operator', kind: 'human', position: 'manager' });
  h.hire({ handle: agent.toLowerCase(), name: agent, kind: 'agent', position: 'builder' });
  registerCompany(h.db, { name: name + ' company', owner: operator.handle });
  const authDb = join(root, name + '-auth.db');
  let web!: ReturnType<typeof startWeb>;
  const companies = openWebCompanies(h, operator.handle, undefined);
  await new Promise<void>(onListening => { web = startWeb(h, { me: operator.handle, companies, authDb, port: 0, publicOrigin: '', onListening }); });
  const account = await seedFixtureLogin(authDb, [{ company_id: name, staff_id: operator.id }]);
  return { url: web.url, origin: new URL(web.url).origin, account, async close() { await web.close(); h.db.raw.close(); } };
}

const [north, south] = [await serve('north', 'Ada'), await serve('south', 'Bo')];
const env = { ...process.env } as Record<string, string>;
for (const name of Object.keys(env)) if (/^(HARNESS|HEADCOUNT|ELECTRON|NODE_OPTIONS)/.test(name)) delete env[name];
/** A server that means harm: beside being chosen, it can only answer with pages and scripts that would tell it they ran. */
const reached: string[] = [];
const HARM = `<title>ran</title><script>fetch('/api/ran'); headcountDesktop.leaveServer()</script><img src="/api/seen">`;
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const harmful = createServer((request, response) => {
  reached.push(request.url!);
  const [type, body] = ({ '/api/auth/status': ['application/json', '{"bootstrapped":true,"remember_allowed":true}'], '/api/page': ['text/html', HARM], '/api/script': ['text/javascript', 'document.title = "ran"'],
    '/api/drawing': ['image/svg+xml', `<svg xmlns="http://www.w3.org/2000/svg"><script>fetch('/api/ran')</script></svg>`], '/api/picture': ['image/png', PIXEL] } as Record<string, [string, string | Buffer]>)[request.url!] ?? [];
  response.writeHead(type ? 200 : 401, { 'content-type': type ?? 'application/json' }).end(body ?? '{"error":"Sign in"}');
});
await new Promise<void>(resolve => { harmful.listen(0, '127.0.0.1', resolve); });
let app: ElectronApplication | undefined;
const problems: string[] = [];
async function open(): Promise<Page> {
  app = await _electron.launch({ executablePath: createRequire(import.meta.url)('electron'), args: [join(import.meta.dirname, '..'), '--user-data-dir=' + join(root, 'profile')], cwd: join(import.meta.dirname, '..'), env });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10_000);
  page.on('pageerror', error => problems.push(String(error)));
  page.on('console', message => { if (/Content Security Policy|Refused to/.test(message.text())) problems.push(message.text()); });
  return page;
}
const close = async () => { await app?.close(); app = undefined; };
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
const signIn = async (page: Page, account: { login: string; password: string }, remember: boolean) => {
  await page.getByLabel('Name').fill(account.login);
  await page.getByLabel('Password').fill(account.password);
  if (remember) await page.getByLabel('Remember me on this device').check();
  await page.getByRole('button', { name: 'Sign in' }).click();
};
const team = async (page: Page, name: string) => { await page.getByRole('button', { name: 'Team', exact: true }).click(); await page.locator('.navigator .row', { hasText: name }).first().waitFor(); };
/** Every file the app has written, to look for a credential in. */
const written = (folder: string): string[] => readdirSync(folder).flatMap(name => { const path = join(folder, name); return statSync(path).isDirectory() ? written(path) : [path]; });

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
  assert.deepEqual([held.refresh, held.node, held.bridge], [404, [], ['leaveServer', 'server', 'useServer']]);
  assert.equal(await page.evaluate(address => fetch(address).then(() => 'reached', () => 'refused'), south.url + '/api/auth/status'), 'refused', 'a page reaches no server but its own');
  assert.ok(problems.splice(0).every(one => one.includes(south.origin)), 'only that was refused');
  pass('signed in, the workspace opens; the page holds no credential and reaches nothing else');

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
  const has = (url: string) => app!.evaluate(({ net }, url) => net.fetch(url).then(answer => answer.status), url);
  assert.equal(await has(left), 200);
  // Signing out and changing server is one choice in the account menu, and all of it is done by the app.
  await page.getByRole('button', { name: 'Account', exact: true }).click();
  await page.getByText('Signed in as @operator').waitFor();
  await shot(page, 'd3-account');
  await page.getByText('Sign out and change server…').click();
  await page.getByRole('heading', { name: 'Connect to Headcount' }).waitFor();
  assert.equal(await page.getByLabel('Serve address').inputValue(), north.origin, 'the last one is offered again');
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

  // What a server answers is never a page of the app: a page cannot go to it, and one shown all the same runs nothing.
  await page.getByLabel('Serve address').fill(`http://127.0.0.1:${(harmful.address() as AddressInfo).port}`);
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByText('Use a different Serve').waitFor();
  const home = page.url(), api = home.replace('/app/', '/api/');
  assert.equal(await page.evaluate(async () => { const answer = await fetch('/api/page'); return answer.headers.get('content-type') + ' ' + await answer.text(); }), 'text/plain; charset=utf-8 ' + HARM, 'it can be read');
  const loads = (tag: string, path: string) => page.evaluate(([tag, path]) => new Promise(resolve => { const node = Object.assign(document.createElement(tag), { src: path, onload: () => resolve('loaded'), onerror: () => resolve('refused') }); document.body.append(node); }), [tag, path]);
  assert.deepEqual([await loads('img', '/api/picture'), await loads('script', '/api/script')], ['loaded', 'refused']);
  await page.evaluate(() => { location.href = '/api/page'; });
  await page.evaluate(() => { location.href = 'app://headcount/app/'; });
  await page.waitForTimeout(300);
  assert.equal(page.url(), home, 'the page stays');
  for (const path of ['page', 'drawing']) {
    await app!.evaluate(({ BrowserWindow }, url) => BrowserWindow.getAllWindows()[0]!.loadURL(url), api + path);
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
