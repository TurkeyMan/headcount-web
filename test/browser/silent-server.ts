// The new interface with a server on the public internet, which answers nothing before a sign-in: signing in, too many
// wrong passwords, and a sign-in it no longer knows. The address is made up, and what is asked of it goes to a real server
// here, less what a public one would leave unanswered.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { CompanyContext } from '#headcount/company.ts';
import { registerCompany } from '#headcount/company-registration.ts';
import { DB } from '#headcount/db.ts';
import { Harness } from '#headcount/harness.ts';
import { openWebCompanies } from '#headcount/web-companies.ts';
import { startWeb } from '#headcount/web.ts';
import { seedFixtureLogin } from '../fixtures/auth-client.ts';
import { startFileServer } from '../fixtures/file-server.ts';
import { webDir } from '../../tools/server-checkout.ts';

const pass = (name: string) => console.log('PASS ' + name);
const root = mkdtempSync(join(tmpdir(), 'headcount-silent-server-')), authDb = join(root, 'auth.db');
const h = new Harness(new DB(new CompanyContext(join(root, 'company'), 'fixture')));
h.definePosition({ slug: 'manager', title: 'Manager', can_manage: true });
const operator = h.hire({ handle: 'operator', name: 'Olive Operator', kind: 'human', position: 'manager' });
registerCompany(h.db, { name: 'Fixture Company', owner: operator.handle });
const files = await startFileServer(webDir), allowedBefore = process.env.HARNESS_ALLOWED_ORIGINS, shots = process.env.SCAFFOLD_SHOTS;
process.env.HARNESS_ALLOWED_ORIGINS = files.origin;
let web: ReturnType<typeof startWeb> | undefined;
const browser = await chromium.launch({ executablePath: process.env.WEB_BOOT_CHROMIUM });
try {
  await new Promise<void>(onListening => { web = startWeb(h, { me: operator.handle, companies: openWebCompanies(h, operator.handle, undefined), authDb, port: 0, publicOrigin: '', onListening }); });
  const account = await seedFixtureLogin(authDb, [{ company_id: 'fixture', staff_id: operator.id }]);
  const PUBLIC = 'https://headcount.example', problems: string[] = [], dropped: string[] = [], logins: any[] = [];
  let up = true, knows = true, hold = 0, remembers = true, behindProxy = false, stalls: string[] = [], users = Infinity;
  const open = new Set<object>();   // what was asked and is left without an answer
  const context = await browser.newContext({ viewport: { width: 1000, height: 800 } });
  await context.route(PUBLIC + '/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname, headers = { 'access-control-allow-origin': files.origin, 'access-control-expose-headers': 'Retry-After' };
    const drop = () => { dropped.push(path); return behindProxy ? route.fulfill({ status: 502, headers, body: 'Bad Gateway' }) : route.abort('connectionclosed'); };
    // A server on the public internet has an ID, which the one these tests run has not: it is given here, with a sign-in, with its renewal, and when it is asked who is signed in.
    const on = (changes = {}) => route.fetch({ url: web!.url + path + new URL(request.url()).search, ...changes }).then(async response => {
      if (!response.ok() || !['/api/auth/login', '/api/auth/refresh', '/api/auth/me'].includes(path)) return route.fulfill({ response });
      const given = await response.json();
      return route.fulfill({ response, json: path === '/api/auth/me' ? { ...given, server: { id: 'P1', name: '' } } : typeof given?.token === 'string' ? { ...given, server_id: 'P1' } : given });
    });
    if (stalls.some(one => path.startsWith(one)) || path === '/api/auth/me' && users-- <= 0) return void open.add(request);   // the connection stays open
    if (!up) return drop();
    if (path === '/api/auth/login') {
      logins.push(request.postDataJSON());
      if (hold > 1) return drop();
      if (hold === 1) { hold = 2; return route.fulfill({ status: 429, headers: { ...headers, 'retry-after': '3' }, json: { error: 'Too many attempts' } }); }
      return on(remembers ? {} : { postData: JSON.stringify({ ...request.postDataJSON(), remember: false }) });
    }
    if (path === '/api/auth/refresh') return on();
    return knows && request.headers().authorization ? on() : drop();
  });
  let named: string | null = null;
  await context.route(files.origin + '/app/server.json', route => named ? route.fulfill({ json: { address: named } }) : route.fulfill({ status: 404, body: 'Not found' }));
  const page = await context.newPage();
  page.on('pageerror', error => problems.push(String(error)));
  page.on('requestfailed', request => open.delete(request));
  const form = page.getByRole('heading', { name: 'Sign in to Headcount' }), shell = page.locator('.shell'), button = page.getByRole('button', { name: 'Sign in', exact: true });
  const signIn = async (password = account.password, remember = false) => {
    await page.getByLabel('Name').fill(account.login);
    await page.getByLabel('Password').fill(password);
    await page.getByLabel('Remember me on this device').setChecked(remember);
    await button.click();
  };
  const signOut = async () => { await page.getByRole('button', { name: 'Company', exact: true }).click(); await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click(); };

  await page.goto(files.origin + '/app/');
  await page.getByLabel('Serve address').fill('http://127.0.0.1:9');
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByRole('alert').getByText('Could not reach a Headcount Serve at http://127.0.0.1:9').waitFor();
  await page.getByLabel('Serve address').fill(PUBLIC);
  await page.getByRole('button', { name: 'Connect' }).click();
  await form.waitFor();
  await page.getByText('One on the internet says nothing before you sign in.').waitFor();
  assert.deepEqual(dropped, ['/api/auth/status'], 'nothing else is asked without a sign-in');
  if (shots) await page.screenshot({ path: shots + '/q1-silent.png' });
  await signIn('not it');
  await page.getByRole('alert').getByText('That name and password do not match.').waitFor();
  await signIn();
  await shell.waitFor();
  await page.reload();
  await shell.waitFor();
  pass('a server that says nothing before a sign-in is signed in to, and an http address with nothing there is said at once');

  await signOut();
  await form.waitFor();
  await signIn(account.password, true);
  await shell.waitFor();
  assert.equal(logins.at(-1).remember, true);
  assert.equal(await page.getByRole('status').filter({ hasText: 'could not be remembered' }).count(), 0);
  assert.ok(await page.evaluate(address => JSON.parse(localStorage.getItem('headcount:session:' + address)!).refresh_token, PUBLIC));
  await signOut();
  await form.waitFor();
  remembers = false;
  await signIn(account.password, true);
  await shell.waitFor();
  assert.equal(await page.evaluate(address => localStorage.getItem('headcount:session:' + address), PUBLIC), null);
  const notice = page.getByRole('status').filter({ hasText: 'could not be remembered here' });
  await notice.waitFor();
  if (shots) await page.screenshot({ path: shots + '/q3-forgotten.png' });
  await notice.getByRole('button', { name: 'Dismiss' }).click();
  await notice.waitFor({ state: 'detached' });
  pass('signing out of it leads back to the form; a sign-in it does not remember still works, and says so');

  // It says once that it has had too many wrong passwords. Until the time is up nothing more is sent.
  await signOut();
  await form.waitFor();
  hold = 1;
  await signIn('not it');
  await page.getByRole('alert').getByText(/^Too many attempts\. Try again in 0:0\d\.$/).waitFor();
  assert.equal(await button.isDisabled(), true);
  if (shots) await page.screenshot({ path: shots + '/q2-held.png' });
  const asked = logins.length;
  await page.getByLabel('Password').press('Enter');
  await page.getByRole('button', { name: 'Use a different Serve' }).click();
  await page.getByRole('button', { name: 'Connect' }).click();
  await form.waitFor();
  assert.equal(await button.isDisabled(), true, 'also when the form is left and opened again');
  assert.equal(logins.length, asked);
  hold = 0;
  await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('button[type=submit]')!.disabled);
  assert.equal(await page.getByRole('alert').innerText(), '');
  await signIn();
  await shell.waitFor();
  pass('after too many wrong passwords no more are sent until the time is up');

  // A sign-in it has forgotten looks the same as no server at all, so both ways on are offered.
  for (const proxy of [false, true]) {
    behindProxy = proxy; knows = false;
    await page.reload();
    await page.getByRole('heading', { name: 'Could not reach the server' }).waitFor();
    if (shots && !proxy) await page.screenshot({ path: shots + '/q3-unanswered.png' });
    await page.getByRole('button', { name: 'Sign in again' }).click();
    await form.waitFor();
    up = false;
    await signIn();
    await page.getByRole('alert').getByText('No answer from ' + PUBLIC).waitFor();
    up = knows = true;
    await signIn();
    await shell.waitFor();
    up = false;
    await page.reload();
    await page.getByRole('heading', { name: 'Could not reach the server' }).waitFor();
    up = true;
    await page.getByRole('button', { name: 'Try again' }).click();
    await shell.waitFor();
  }
  pass('when it does not answer someone signed in, they can try again or sign in again');

  // Nor is it waited for without end when it leaves the connection open instead. The page's clock is moved on here,
  // but only while something is left without an answer: what is answered has the time it needs, however busy the machine.
  behindProxy = false; remembers = true;
  await page.clock.install();
  const unreached = page.getByRole('heading', { name: 'Could not reach the server' });
  const passes = async (until: typeof unreached) => { for (const end = Date.now() + 30_000; Date.now() < end && !await until.isVisible();) { if (open.size) await page.clock.fastForward(2000); await new Promise(done => setTimeout(done, 100)); } assert.ok(await until.isVisible()); };
  await signOut();
  await form.waitFor();
  stalls = ['/api/auth/login'];
  await signIn(account.password, true);
  await passes(page.getByRole('alert').getByText('No answer from ' + PUBLIC));
  // It takes the sign-in and then says no more.
  stalls = ['/api/auth/me'];
  await signIn(account.password, true);
  await passes(unreached);
  stalls = [];
  await page.getByRole('button', { name: 'Try again' }).click();
  await shell.waitFor();
  const due = () => page.evaluate(address => { const key = 'headcount:session:' + address, held = JSON.parse(localStorage.getItem(key)!); localStorage.setItem(key, JSON.stringify({ ...held, expires_at: new Date(Date.now() + 1000).toISOString() })); }, PUBLIC);
  for (const [stalling, renewal] of [[['/api/'], false], [['/api/auth/status', '/api/auth/me'], false], [['/api/auth/refresh'], true], [['/api/company-registry'], false]] as const) {
    if (renewal) await due();
    stalls = [...stalling];
    await page.reload();
    await passes(unreached);
    await page.getByRole('button', { name: 'Sign in again' }).waitFor();
    stalls = [];
    await page.getByRole('button', { name: 'Try again' }).click();
    await shell.waitFor();
  }
  // It says who is signed in once, and is silent when the workspace asks again. What is given up is not left under way.
  const given: string[] = [], failed = (request: { url(): string }) => { given.push(new URL(request.url()).pathname); };
  users = 1;
  page.on('requestfailed', failed);
  await page.reload();
  await passes(unreached);
  assert.ok(users < 0, 'it was asked twice');
  assert.ok(given.includes('/api/auth/me'), 'the second was called off');
  page.off('requestfailed', failed);
  users = Infinity;
  await page.getByRole('button', { name: 'Try again' }).click();
  await shell.waitFor();
  stalls = ['/api/'];
  await signOut();
  await passes(form);
  stalls = [];
  await signIn();
  await shell.waitFor();
  pass('one that leaves the connection open is not waited for without end');

  // A page hosted apart from its server finds the address beside it, unless the person has named another.
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  named = PUBLIC;
  await page.goto(files.origin + '/app/');   // the address named the server too
  await form.waitFor();
  await page.getByText(PUBLIC, { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('headcount:serve')), null, 'the file goes on saying which');
  await page.getByRole('button', { name: 'Use a different Serve' }).click();
  await page.getByLabel('Serve address').fill(web!.url);
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByText(new URL(web!.url).origin, { exact: true }).waitFor();
  await page.reload();
  await page.getByText(new URL(web!.url).origin, { exact: true }).waitFor();
  // Whatever stands where the page is hosted may leave a question open as well.
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await context.route(files.origin + '/api/auth/status', () => {});
  await page.reload();
  await passes(page.getByText(PUBLIC, { exact: true }));
  await context.route(files.origin + '/app/server.json', () => {});
  await page.reload();
  await passes(page.getByRole('heading', { name: 'Connect to Headcount' }));
  pass('the address of the server is read from the file beside the page');
  await context.unrouteAll({ behavior: 'ignoreErrors' });   // Serve is asked again now and then
  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  if (allowedBefore === undefined) delete process.env.HARNESS_ALLOWED_ORIGINS; else process.env.HARNESS_ALLOWED_ORIGINS = allowedBefore;
  await web?.close();
  files.close();
  h.db.raw.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
