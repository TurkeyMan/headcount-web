// The new interface on a server that has neither a company nor a person: it asks for both and opens the workspace.
// The server under test is told of here as a new one; that a real one makes them is for the server's own tests.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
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

const root = mkdtempSync(join(tmpdir(), 'headcount-first-run-'));
const h = new Harness(new DB(new CompanyContext(join(root, 'company'), 'fixture')));
h.definePosition({ slug: 'manager', title: 'Manager', can_manage: true });
const operator = h.hire({ handle: 'operator', name: 'Olive Operator', kind: 'human', position: 'manager' });
registerCompany(h.db, { name: 'Fixture Company', owner: operator.handle });
const authDb = join(root, 'auth.db');
const files = await startFileServer(webDir), allowedBefore = process.env.HARNESS_ALLOWED_ORIGINS;
process.env.HARNESS_ALLOWED_ORIGINS = files.origin;
let web: ReturnType<typeof startWeb> | undefined;
const browser = await chromium.launch({ executablePath: process.env.WEB_BOOT_CHROMIUM });
try {
  await new Promise<void>(onListening => { web = startWeb(h, { me: operator.handle, companies: openWebCompanies(h, operator.handle, undefined), authDb, port: 0, publicOrigin: '', onListening }); });
  const account = await seedFixtureLogin(authDb, [{ company_id: 'fixture', staff_id: operator.id }]);
  const problems: string[] = [], headers = { 'access-control-allow-origin': files.origin };
  /** A page on what says it is a new server. */
  async function open(status: { setup?: boolean; bootstrapped?: boolean } = { setup: true }, address = web!.url) {
    const page = await (await browser.newContext({ viewport: { width: 1000, height: 800 } })).newPage();
    page.on('pageerror', error => problems.push(String(error)));
    await page.addInitScript(address => localStorage.setItem('headcount:serve', address), address);
    // A new server has an ID, which the one these tests run has not.
    await givesId(page, web!.url, () => ({ id: 'N1', name: '' }));
    await page.route('**/api/auth/status', route => route.fulfill({ headers, json: { bootstrapped: false, remember_allowed: true, ...status } }));
    return page;
  }
  const fill = async (page: Awaited<ReturnType<typeof open>>, password: string) => {
    await page.getByRole('heading', { name: 'Set up Headcount' }).waitFor();
    await page.getByLabel('Company').fill(' North Works ');
    await page.getByLabel('Your name').fill('Zoë Quill');
    await page.getByLabel('Password', { exact: false }).first().fill(password);
  };

  const fresh: { setup: boolean; bootstrapped?: boolean } = { setup: true }, page = await open(fresh);
  let asked: any = null, times = 0;
  // What the setup of a real server ends with is a sign-in, so it is answered with one.
  await page.route('**/api/auth/setup', route => { asked = route.request().postDataJSON(); times++; Object.assign(fresh, { setup: false, bootstrapped: true }); return route.fetch({ url: web!.url + '/api/auth/login', postData: JSON.stringify({ login: account.login, password: account.password, remember: true, mode: 'token' }) }).then(async response => route.fulfill({ response, json: { ...await response.json(), server_id: 'N1' } })); });
  await page.goto(files.origin + '/app/');
  await fill(page, 'too short');
  assert.equal(await page.getByLabel('Username').inputValue(), 'zoe', 'the username follows the name');
  await page.getByLabel('Username').fill('zq');
  await page.getByLabel('Your name').fill('Zoë B. Quill');
  assert.equal(await page.getByLabel('Username').inputValue(), 'zq', 'until the person writes one');
  await page.getByLabel('Show the password').check();
  await page.getByRole('button', { name: 'Set up' }).click();
  assert.equal(asked, null, 'a short password is not sent');
  await page.locator('input[name=password]').fill('long enough for this');
  // What is read after it can fail, and is tried again without setting up twice.
  await page.route('**/api/auth/me', route => route.fulfill({ status: 503, headers, json: { error: 'Not just now' } }), { times: 1 });
  await page.getByRole('button', { name: 'Set up' }).click();
  await page.getByText('Could not load the signed-in account.').waitFor();
  assert.equal(await page.locator('input[name=password]').count(), 0);
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.locator('.shell').waitFor();
  assert.equal(times, 1);
  assert.deepEqual(asked, { company: 'North Works', name: 'Zoë B. Quill', username: 'zq', password: 'long enough for this', remember: true, mode: 'token' });
  console.log('PASS a new server is set up, and the workspace opens');

  const second = await open();
  let status = 500;
  await second.route('**/api/auth/setup', route => route.fulfill({ status, headers, json: { error: 'The disk is full' } }));
  await second.goto(files.origin + '/app/');
  await fill(second, 'long enough for this');
  await second.getByRole('button', { name: 'Set up' }).click();
  await second.getByRole('alert').getByText('The disk is full').waitFor();
  assert.equal(await second.getByLabel('Company').inputValue(), ' North Works ', 'what was typed stays');
  status = 409;
  await second.getByRole('button', { name: 'Set up' }).click();
  await second.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
  await second.getByRole('alert').getByText('This server has been set up already. Sign in to it.').waitFor();
  console.log('PASS a refusal is said, and one set up meanwhile asks for a sign-in');

  // A server with no users that offers no setup here: what to do depends on why, and is never to look for another page of it.
  const said = async (status: { setup?: boolean }, address?: string) => {
    const page = await open(status, address);
    await page.goto(files.origin + '/app/');
    await page.getByRole('heading', { name: 'This server has no users yet' }).waitFor();
    assert.equal(await page.getByLabel('Company').count(), 0, 'no form is offered');
    return (await page.locator('#app p.quiet').first().innerText()).replace(/\s+/g, ' ').trim();
  };
  assert.equal(await said({ setup: false }, 'https://serve.example:8443'), 'Its first user is made on the computer it runs on. Open http://127.0.0.1:8443/app/ there.', 'asked from another computer');
  assert.equal(await said({ setup: false }, 'https://serve.example'), 'Its first user is made on the computer it runs on. Open its page there, at http://127.0.0.1 and the port it runs on.', 'reached by an address that names no port');
  assert.equal(await said({ setup: false }), 'It has a company already, so its first user is made from a terminal on its computer. Stop the server, then run: headcount auth-bootstrap', 'asked on its own computer');
  assert.equal(await said({}), 'It is too old to make its first one here. Update the server.', 'a server from before any could be set up');
  console.log('PASS a server that cannot be set up from here says what to do instead');
  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  if (allowedBefore === undefined) delete process.env.HARNESS_ALLOWED_ORIGINS; else process.env.HARNESS_ALLOWED_ORIGINS = allowedBefore;
  await web?.close();
  files.close();
  h.db.raw.close();
  await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
}
