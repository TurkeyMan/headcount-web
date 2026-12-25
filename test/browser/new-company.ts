// Adding a company to the server from the menu of the signed-in person, in a real browser. The companies are read from Serve;
// the adding is played here.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright';
import { CompanyContext } from '#headcount/company.ts';
import { registerCompany } from '#headcount/company-registration.ts';
import { DB } from '#headcount/db.ts';
import { Harness } from '#headcount/harness.ts';
import { Host } from '#headcount/host.ts';
import { ServeAuth } from '#headcount/serve-auth.ts';
import { ServeCompanies } from '#headcount/serve-companies.ts';
import { openWebCompanies } from '#headcount/web-companies.ts';
import { startWeb } from '#headcount/web.ts';
import { seedFixtureLogin } from '../fixtures/auth-client.ts';
import { startFileServer } from '../fixtures/file-server.ts';
import { webDir } from '../../tools/server-checkout.ts';

const pass = (name: string) => console.log('PASS ' + name);
const files = await startFileServer(webDir), root = mkdtempSync(join(tmpdir(), 'headcount-new-company-')), authDb = join(root, 'auth.db');

function company(id: string, name: string) {
  const h = new Harness(new DB(new CompanyContext(join(root, id), id)));
  h.definePosition({ slug: 'manager', title: 'Manager', can_manage: true });
  h.definePosition({ slug: 'worker', title: 'Worker', kind: 'worker', reports_to: 'manager' });
  h.hire({ kind: 'human', handle: 'pat', name: 'Pat', position: 'manager' });
  h.hire({ kind: 'agent', handle: 'alex', name: 'Alex', position: 'worker' });
  registerCompany(h.db, { name, owner: 'pat' });
  return h;
}
const home = [company('alpha', 'Alpha'), company('beta', 'Beta'), company('beta-2', 'Beta')];
const companies = openWebCompanies(home[0], 'pat', { version: 2, revision: 'test', companies: home.map(h => ({ id: h.context.id, home: h.context.home, operator: 'pat' })) });
const group = new ServeCompanies({ maxConcurrent: 0, stopping: () => false });
group.primary(home[0], shared => new Host(home[0], { ...shared, accountProbes: false, maxConcurrent: 0 }));
for (const one of companies.list.slice(1)) group.company(one, (h, shared) => new Host(h, { ...shared, accountProbes: false, debounceMs: 0 }));
const [alpha, beta, beta2] = home;

const allowedBefore = process.env.HARNESS_ALLOWED_ORIGINS;
process.env.HARNESS_ALLOWED_ORIGINS = files.origin;
let web: ReturnType<typeof startWeb> | undefined, auth: ServeAuth | undefined;
const browser = await chromium.launch({ executablePath: process.env.WEB_BOOT_CHROMIUM });
try {
  await new Promise<void>(onListening => { web = startWeb(alpha, { me: 'pat', companies, scheduled: (id: string) => group.harnessOf(id), authDb, port: 0, publicOrigin: '', onListening }); });
  const inAlpha = { company_id: 'alpha', staff_id: alpha.staff('pat').id }, login = await seedFixtureLogin(authDb, [inAlpha]), grants = auth = new ServeAuth(authDb), pat = 1;
  const other = await grants.createUser({ username: 'other', display_name: 'Other', password: 'long enough for this' });
  grants.setGrant(other, inAlpha.company_id, inAlpha.staff_id);
  const problems: string[] = [];
  // The server of these tests cannot add a company. The two Betas are there all along; adding one lets Pat in.
  let adds: boolean | undefined, lost = false, garbled = false, refuses: string | null = null;
  let letIn = () => grants.setGrant(pat, 'beta', beta.staff('pat').id);
  const asked: unknown[] = [], addressed: string[] = [], headers = { 'access-control-allow-origin': files.origin };
  /** Signs in, and waits until the page has been told whether a company can be added. */
  const opened = async (page: Page, open: () => Promise<unknown>) => {
    await Promise.all([page.waitForEvent('requestfinished', request => request.url().endsWith('/api/serve/admin') && request.method() === 'POST'), open()]);
    await page.locator('.company-mark[title="Alpha"]').waitFor();
    await page.waitForTimeout(200);
  };
  const signedIn = async (name: string, password: string) => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => problems.push(String(error)));
    page.on('request', request => addressed.push(request.url()));
    await page.route('**/api/serve/admin', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      const response = await route.fetch();
      return response.ok() ? route.fulfill({ response, json: { ...await response.json(), ...(adds === undefined ? {} : { adds_companies: adds }) } }) : route.fulfill({ response });
    });
    await page.route('**/api/serve/admin/companies', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      const given = route.request().postDataJSON();
      asked.push(given);
      if (refuses) return route.fulfill({ status: 400, headers, json: { ok: false, error: refuses } });
      if (!refuses) letIn();
      if (garbled) return route.fulfill({ headers, contentType: 'application/json', body: '{"id": "be' });
      return lost ? route.abort('connectionreset') : route.fulfill({ headers, json: { id: 'beta', name: 'Beta', staff_handle: 'pat' } });
    });
    await page.goto(files.origin + '/app/');
    await page.getByLabel('Serve address').fill(web!.url);
    await page.getByRole('button', { name: 'Connect' }).click();
    await page.getByLabel('Name').fill(name);
    await page.getByLabel('Password').fill(password);
    await opened(page, () => page.getByRole('button', { name: 'Sign in' }).click());
    return page;
  };
  /** Closes a page, whatever it is still asking. */
  const shut = async (page: Page) => { await page.unrouteAll({ behavior: 'ignoreErrors' }); await page.close(); };
  const account = (page: Page) => page.getByRole('button', { name: 'Account', exact: true }).click();
  const menu = async (page: Page) => { await account(page); const names = await page.getByRole('menuitem').allInnerTexts(); await page.keyboard.press('Escape'); return names.map(name => name.split('\n')[0]); };
  /** Opens the menu with "New company…" in it, which comes once the page has been told that one can be added. */
  const offered = async (page: Page) => {
    const entry = page.getByRole('menuitem', { name: 'New company…' });
    for (const end = Date.now() + 8000; ;) {
      await account(page);
      if (await entry.count()) return entry;
      assert.ok(Date.now() < end, 'it is offered');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(100);
    }
  };

  // It is offered to an administrator of a server that says it can, and to nobody else.
  for (const says of [undefined, false]) {
    adds = says;
    const page = await signedIn(login.login, login.password);
    assert.ok(!(await menu(page)).includes('New company…'));
    await shut(page);
  }
  adds = true;
  const theirs = await signedIn('other', 'long enough for this');
  assert.ok(!(await menu(theirs)).includes('New company…'));
  await shut(theirs);
  pass('a server that cannot take one in, or a person who does not run it, is not offered it');

  const page = await signedIn(login.login, login.password), form = page.getByRole('dialog', { name: 'New company' }), shots = process.env.SCAFFOLD_SHOTS;
  const inside = (name: string) => page.locator(`.company-mark[title="${name}"]`).waitFor();
  const begin = async (name: string) => { await (await offered(page)).click(); await form.getByLabel('Name', { exact: true }).fill(name); };
  const send = () => form.getByRole('button', { name: 'Add and open', exact: true }).click();
  /** Back in Alpha, and with no way into Beta again. */
  const back = async () => {
    if (!await page.locator('.company-mark[title="Alpha"]').isVisible()) { await account(page); await page.getByRole('menuitem', { name: 'Switch to Alpha' }).click(); await inside('Alpha'); }
    grants.setGrant(pat, 'beta', null);
    await page.reload();
    await inside('Alpha');
  };
  await begin(' Beta ');
  assert.equal(await form.getByLabel('Your handle').inputValue(), 'pat');
  await form.getByLabel('Your handle').fill('@pat');
  if (shots) await page.screenshot({ path: shots + '/new-company.png' });
  refuses = 'A company needs a name.';
  await send();
  await form.getByRole('alert').getByText(refuses).waitFor();
  refuses = null;
  await send();
  await inside('Beta');
  await form.waitFor({ state: 'detached' });
  assert.deepEqual(asked, [1, 2].map(() => ({ name: 'Beta', handle: 'pat' })));
  await offered(page);
  await page.keyboard.press('Escape');
  assert.deepEqual((await menu(page)).filter(one => /company|Switch/.test(one)), ['Switch to Alpha', 'New company…']);
  await page.reload();
  await inside('Beta');
  pass('a company is added and opened, and what the server refuses is said');

  // No answer comes, or none that can be read. Asking again would make a second, so what is there now is said, and nothing is
  // opened by itself: that this request made it cannot be known.
  const inDoubt = async (name: string, says: string) => {
    asked.length = 0;
    await begin(name);
    await send();
    await form.getByText('The answer was lost, so this may have been done. ' + says).waitFor();
    assert.equal(await form.getByRole('button', { name: 'Add and open', exact: true }).isDisabled(), true);
    assert.equal(await form.getByLabel('Name', { exact: true }).inputValue(), name);
    await inside('Alpha');
    assert.equal(asked.length, 1);
  };
  const ways = () => form.getByRole('alert').first().getByRole('button').allInnerTexts();
  for (const unreadable of [false, true]) {
    await back();
    [lost, garbled] = [!unreadable, unreadable];
    await inDoubt('Beta', 'There is a new company of that name now.');
    assert.deepEqual(await ways(), ['Open Beta', 'Add and open again']);
    if (shots && !unreadable) await page.screenshot({ path: shots + '/new-company-lost.png' });
    await form.getByRole('button', { name: 'Open Beta' }).click();
    await inside('Beta');
    await form.waitFor({ state: 'detached' });
    assert.equal(asked.length, 1);
  }
  assert.ok(!addressed.some(url => /company\/(undefined|null)\//.test(url)));
  pass('when the answer is lost or cannot be read, a company that is there now can be opened, and is not made twice');

  // The request never arrives. What another administrator adds at that moment is not in sight; what the same person adds in a
  // second tab is, and is said to be there and no more.
  [lost, garbled] = [true, false];
  const leave = async () => { await form.getByRole('button', { name: 'Cancel' }).click(); await form.waitFor({ state: 'detached' }); };
  await back();
  letIn = () => {};
  await inDoubt('Beta', 'Look before you do it again.');
  await leave();
  letIn = () => grants.setGrant(other, 'beta', beta.staff('pat').id);
  await inDoubt('Beta', 'Look before you do it again.');
  assert.deepEqual(await ways(), ['Add and open again']);
  await leave();
  const second = await signedIn(login.login, login.password);
  letIn = () => {};
  let arrives = () => {};
  await page.route('**/api/serve/admin/companies', async route => { await new Promise<void>(done => { arrives = done; }); await route.abort('connectionreset'); }, { times: 1 });
  await begin('Beta');
  await send();
  await form.getByRole('button', { name: 'Add and open', exact: true }).and(page.locator(':disabled')).waitFor();
  lost = false;
  letIn = () => grants.setGrant(pat, 'beta', beta.staff('pat').id);
  const theirForm = second.getByRole('dialog', { name: 'New company' });
  await (await offered(second)).click();
  await theirForm.getByLabel('Name', { exact: true }).fill('Beta');
  await theirForm.getByRole('button', { name: 'Add and open', exact: true }).click();
  await second.locator('.company-mark[title="Beta"]').waitFor();
  arrives();
  await form.getByText('There is a new company of that name now.').waitFor();
  await inside('Alpha');
  await leave();
  await shut(second);
  pass('what is added elsewhere under the same name is not taken for this one');

  await back();
  lost = true;
  letIn = () => { grants.setGrant(pat, 'beta', beta.staff('pat').id); grants.setGrant(pat, 'beta-2', beta2.staff('pat').id); };
  await inDoubt('Beta', 'There are 2 new companies of that name now.');
  assert.deepEqual(await ways(), ['Open Beta (beta)', 'Open Beta (beta-2)', 'Add and open again']);
  const opens = page.waitForRequest(/\/api\/company\/beta-2\//);
  await form.getByRole('button', { name: 'Open Beta (beta-2)' }).click();
  await opens;
  await inside('Beta');
  pass('two of the same name are told apart');
  await shut(page);
  if (problems.length) throw new Error('The page threw: ' + problems.join('\n'));
} finally {
  await browser.close();
  auth?.close();
  if (allowedBefore === undefined) delete process.env.HARNESS_ALLOWED_ORIGINS; else process.env.HARNESS_ALLOWED_ORIGINS = allowedBefore;
  await web?.close();
  files.close();
  group.close();
  for (const h of home) try { h.db.raw.close(); } catch { /* closed with its company */ }
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
