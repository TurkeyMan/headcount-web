// The client served by a plain file server at one address, working with a Serve at another:
// connect, sign in, live data in the workspace, a kept session, remember me and sign-out, in a real browser.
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
import { givesId } from '../fixtures/server-id.ts';
import { webDir } from '../../tools/server-checkout.ts';

const pass = (name: string) => console.log('PASS ' + name);

const files = await startFileServer(webDir);
const clientOrigin = files.origin;

const root = mkdtempSync(join(tmpdir(), 'headcount-hosted-elsewhere-'));
const authDb = join(root, 'auth.db');
const h = new Harness(new DB(new CompanyContext(join(root, 'company'), 'fixture')));
h.definePosition({ slug: 'manager', title: 'Manager', can_manage: true });
const operator = h.hire({ handle: 'operator', name: 'Olive Operator', kind: 'human', position: 'manager' });
registerCompany(h.db, { name: 'Fixture Company', owner: operator.handle });
const allowedBefore = process.env.HARNESS_ALLOWED_ORIGINS;
process.env.HARNESS_ALLOWED_ORIGINS = clientOrigin;
let web: ReturnType<typeof startWeb> | undefined;
const browser = await chromium.launch({ executablePath: process.env.WEB_BOOT_CHROMIUM });
try {
  const companies = openWebCompanies(h, operator.handle, undefined);
  // Serve is started without the client's files: everything the page loads must come from the file server.
  await new Promise<void>(onListening => { web = startWeb(h, { me: operator.handle, companies, authDb, port: 0, publicOrigin: '', onListening }); });
  const serve = web!.url;
  const account = await seedFixtureLogin(authDb, [{ company_id: 'fixture', staff_id: operator.id }]);

  const context = await browser.newContext();
  // The server these tests run is from before servers had IDs. One that has an ID is what a sign-in is remembered for.
  await givesId(context, serve, () => ({ id: 'S1', name: '' }));
  const requests: string[] = [], problems: string[] = [];
  const watch = (page: import('playwright').Page) => {
    page.on('request', request => requests.push(request.url()));
    page.on('pageerror', error => problems.push(String(error)));
  };
  const page = await context.newPage();
  watch(page);
  /** Signed in and in the workspace of the company: the company menu says who. */
  const signedIn = async (target: import('playwright').Page) => {
    await target.locator('.company-mark[title="Fixture Company"]').waitFor();
    await target.getByRole('button', { name: 'Company' }).click();
    await target.getByRole('menuitem', { name: /Signed in as @operator/ }).waitFor();
    await target.keyboard.press('Escape');
  };
  const signOut = async (target: import('playwright').Page) => {
    await target.getByRole('button', { name: 'Company' }).click();
    await target.getByRole('menuitem', { name: 'Sign out' }).click();
  };
  const stored = (target: import('playwright').Page) => target.evaluate(() => ({
    window: Object.entries(sessionStorage).map(([key, value]) => key + '=' + value).join('\n'),
    device: Object.entries(localStorage).map(([key, value]) => key + '=' + value).join('\n') }));

  await page.goto(clientOrigin + '/app/');
  await page.getByRole('heading', { name: 'Connect to Headcount' }).waitFor();
  await page.getByLabel('Serve address').fill('http://127.0.0.1:9');
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByText('Could not reach a Headcount Serve at http://127.0.0.1:9').waitFor();
  await page.getByLabel('Serve address').fill('https://');
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByRole('alert').getByText('Enter an address, such as').waitFor();
  await page.getByLabel('Serve address').fill(serve.replace('http://', ''));
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
  pass('a wrong address is explained; the right one reaches sign-in');

  await page.getByLabel('Name').fill(account.login);
  await page.getByLabel('Password').fill('not the password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText('That name and password do not match.').waitFor();
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await signedIn(page);
  let kept = await stored(page);
  assert.match(kept.window, /hc_sess_/, 'an ordinary sign-in is kept for the window');
  assert.doesNotMatch(kept.device, /hc_(sess|ref)_/, 'and not on the device');
  pass('sign-in shows the company from a page hosted elsewhere');

  // Live data: someone joins and the page shows them without being asked.
  await page.getByRole('button', { name: 'Team', exact: true }).click();
  h.hire({ handle: 'newcomer', name: 'Nia Newcomer', kind: 'human', position: 'manager' });
  await page.getByText('Nia Newcomer').waitFor({ timeout: 10_000 });
  pass('a change on Serve appears without a reload');

  await page.reload();
  await signedIn(page);
  pass('the session survives a reload of the window');

  await signOut(page);
  await page.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
  kept = await stored(page);
  assert.doesNotMatch(kept.window + kept.device, /hc_(sess|ref)_/, 'sign-out leaves no credential');

  await page.getByLabel('Name').fill(account.login);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Remember me on this device').check();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await signedIn(page);
  kept = await stored(page);
  assert.match(kept.device, /hc_ref_/, 'a remembered sign-in is kept on the device');
  const second = await context.newPage();
  watch(second);
  await second.goto(clientOrigin + '/app/');
  await signedIn(second);
  const status = /\/api\/auth\/status$/;
  await page.route(status, route => route.abort());
  await signOut(second);
  await second.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
  assert.equal(await second.getByRole('alert').innerText(), '', 'who signs out knows it');
  assert.doesNotMatch((await stored(second)).device, /hc_(sess|ref)_/);
  // The first window finds out on its next read: Serve ended the device. It says so once it can reach Serve again.
  await page.getByText('Could not reach a Headcount Serve at ' + serve).waitFor({ timeout: 10_000 });
  await page.unroute(status);
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByText('You have been signed out.').waitFor({ timeout: 10_000 });
  await page.reload();
  await page.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
  assert.equal(await page.getByRole('alert').innerText(), '', 'it is said once');
  pass('remember me opens a new window signed in; signing out there ends it everywhere, and the first window says so');

  assert.deepEqual(problems, []);
  for (const url of requests) {
    assert.doesNotMatch(url, /hc_(sess|ref)_/, 'no credential in a URL');
    const origin = new URL(url).origin;
    if (origin === serve) assert.match(new URL(url).pathname, /^\/api\//, 'Serve is asked only for its API: ' + url);
    else if (origin !== 'http://127.0.0.1:9') assert.equal(origin, clientOrigin, 'unexpected request: ' + url);
  }
  assert.ok(requests.some(url => url === clientOrigin + '/core/session.js'), 'the core came from the file server');
  pass('every file came from the file server and Serve was asked only for its API');
} finally {
  await browser.close();
  if (allowedBefore === undefined) delete process.env.HARNESS_ALLOWED_ORIGINS; else process.env.HARNESS_ALLOWED_ORIGINS = allowedBefore;
  await web?.close();
  files.close();
  h.db.raw.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
