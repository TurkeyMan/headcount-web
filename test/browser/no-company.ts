// Someone who signs in and has no company on the server is told so, in a real browser on a real Serve; and gets in once they have one.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright';
import { CompanyContext } from '#headcount/company.ts';
import { registerCompany } from '#headcount/company-registration.ts';
import { DB } from '#headcount/db.ts';
import { Harness } from '#headcount/harness.ts';
import { ServeAuth } from '#headcount/serve-auth.ts';
import { openWebCompanies } from '#headcount/web-companies.ts';
import { startWeb } from '#headcount/web.ts';
import { seedFixtureLogin } from '../fixtures/auth-client.ts';
import { startFileServer } from '../fixtures/file-server.ts';
import { webDir } from '../../tools/server-checkout.ts';

const pass = (name: string) => console.log('PASS ' + name);
const files = await startFileServer(webDir), shots = process.env.SCAFFOLD_SHOTS;
const root = mkdtempSync(join(tmpdir(), 'headcount-no-company-')), authDb = join(root, 'auth.db');
// The sign-ins of whoever runs this are left alone.
for (const [name, folder] of [['CLAUDE_CONFIG_DIR', 'claude'], ['CODEX_HOME', 'codex']]) mkdirSync(process.env[name] = join(root, folder));
const h = new Harness(new DB(new CompanyContext(join(root, 'company'), 'fixture')));
h.definePosition({ slug: 'manager', title: 'Manager', can_manage: true });
const operator = h.hire({ handle: 'operator', name: 'Olive Operator', kind: 'human', position: 'manager' });
const nell = h.hire({ handle: 'nell', name: 'Nell Newcomer', kind: 'human', position: 'manager' });
registerCompany(h.db, { name: 'Fixture Company', owner: operator.handle });

const allowedBefore = process.env.HARNESS_ALLOWED_ORIGINS;
process.env.HARNESS_ALLOWED_ORIGINS = files.origin;
let web: ReturnType<typeof startWeb> | undefined, auth: ServeAuth | undefined;
const browser = await chromium.launch({ executablePath: process.env.WEB_BOOT_CHROMIUM });
try {
  const companies = openWebCompanies(h, operator.handle, undefined);
  await new Promise<void>(onListening => { web = startWeb(h, { me: operator.handle, companies, authDb, port: 0, publicOrigin: '', onListening }); });
  // The administrator of the server works in no company either: they were given none when they were made.
  const admin = await seedFixtureLogin(authDb, []), grants = auth = new ServeAuth(authDb), password = 'long enough for this';
  const newcomer = await grants.createUser({ username: 'nell', display_name: 'Nell Newcomer', password });
  const problems: string[] = [], asked: string[] = [];
  const inside = (page: Page) => page.locator('.company-mark[title="Fixture Company"]').waitFor();
  const told = (page: Page) => page.getByRole('heading', { name: 'No company yet' });
  const signIn = async (page: Page, name: string, word: string) => {
    await page.getByLabel('Name').fill(name);
    await page.getByLabel('Password').fill(word);
    await page.getByRole('button', { name: 'Sign in' }).click();
  };
  const opened = async (name: string, word: string, address = '/app/') => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => problems.push(String(error)));
    page.on('request', request => { if (/\/api\/(company\/|state|tickets|conversations)/.test(request.url())) asked.push(new URL(request.url()).pathname); });
    await page.goto(files.origin + address);
    await page.getByLabel('Serve address').fill(web!.url);
    await page.getByRole('button', { name: 'Connect' }).click();
    await signIn(page, name, word);
    return page;
  };

  // 1. Signed in with no company: said in words, with the ways on from there, and nothing of a company is asked or shown.
  const page = await opened('nell', password);
  await told(page).waitFor();
  await page.getByText('have not been given a company there. Ask an administrator of the server for one.').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Try again' }).evaluate(button => button === document.activeElement), true, 'trying again is what Enter does');
  assert.deepEqual([await page.getByRole('button', { name: 'Add a company' }).count(), await page.getByRole('button', { name: 'Users and access' }).count(), await page.getByRole('button', { name: 'Sign out' }).count(), await page.getByRole('button', { name: 'Use a different Serve' }).count()], [0, 0, 1, 1],
    'one who is no administrator is offered neither a company to add nor who may open which; signing out and another server are');
  assert.deepEqual([await page.locator('.company-mark').count(), await page.getByText('Not up to date').count(), await page.getByText('Unknown company').count()], [0, 0, 0], 'no workspace, and nothing that reads as a fault');
  assert.deepEqual(asked, [], 'nothing of a company was asked of the server');
  if (shots) await page.screenshot({ path: `${shots}/no-company.png` });
  // Asked again with nothing changed, it says the same.
  await page.getByRole('button', { name: 'Try again' }).click();
  await told(page).waitFor();
  // A reload keeps the sign-in and says it again.
  await page.reload();
  await told(page).waitFor();
  pass('someone signed in without a company is told so, and no workspace opens');

  // 2. A list the server did not give is not taken for having none.
  await page.route('**/api/company-registry', route => route.fulfill({ status: 503 }), { times: 1 });
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByText('The server did not say which companies you may open.').waitFor();
  assert.equal(await told(page).count(), 0, 'a list that could not be read is not said to be empty');
  await page.getByRole('button', { name: 'Try again' }).click();
  await told(page).waitFor();
  pass('a list of companies that could not be read is said as that, not as having none');

  // 3. Given a company, trying again gets in. Taken out of it, they are told at the next start.
  grants.setGrant(newcomer, 'fixture', nell.id);
  await page.getByRole('button', { name: 'Try again' }).click();
  await inside(page);
  assert.ok(asked.length > 0, 'the company is read now');
  grants.setGrant(newcomer, 'fixture', null);
  await page.reload();
  await told(page).waitFor();
  // Signing out from there asks for a sign-in, and the next person is not told what the last one was.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: 'Sign in' }).waitFor();
  assert.equal(await told(page).count(), 0);
  await page.close();
  pass('given a company they get in by trying again; without it again they are told, and can sign out');

  // 4. The address keeps the company it names while the person has none, and leads there once they do.
  const named = await opened('nell', password, '/app/#/fixture');
  await told(named).waitFor();
  assert.equal(new URL(named.url()).hash, '#/fixture', 'the address still names the company');
  grants.setGrant(newcomer, 'fixture', nell.id);
  await named.getByRole('button', { name: 'Try again' }).click();
  await inside(named);
  await named.close();
  pass('an address that names a company keeps it until the person has been given it');

  // 5. An administrator with no company may add one where the server can take one in, and is its first person.
  // The server of these tests cannot add a company: it says it can, and adding lets the administrator into the one there is.
  const made: unknown[] = [], headers = { 'access-control-allow-origin': files.origin };
  let adds = true, lost = false;
  const boss = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  boss.setDefaultTimeout(8000);
  boss.on('pageerror', error => problems.push(String(error)));
  await boss.route('**/api/serve/admin', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const response = await route.fetch();
    return response.ok() ? route.fulfill({ response, json: { ...await response.json(), adds_companies: adds } }) : route.fulfill({ response });
  });
  await boss.route('**/api/serve/admin/companies', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    made.push(route.request().postDataJSON());
    grants.setGrant(1, 'fixture', operator.id);
    return lost ? route.abort('connectionreset') : route.fulfill({ headers, json: { id: 'fixture', name: 'Fixture Company', staff_handle: 'operator' } });
  });
  await boss.goto(files.origin + '/app/');
  await boss.getByLabel('Serve address').fill(web!.url);
  await boss.getByRole('button', { name: 'Connect' }).click();
  // Where the server has no room for another, it is not offered.
  adds = false;
  await signIn(boss, admin.login, admin.password);
  await told(boss).waitFor();
  assert.equal(await boss.getByRole('button', { name: 'Add a company' }).count(), 0, 'a server with no room does not offer it');
  adds = true;
  await boss.getByRole('button', { name: 'Try again' }).click();
  await boss.getByText('work in none of its companies. Add one of your own, or give yourself access to one that is there.').waitFor();
  const add = boss.getByRole('button', { name: 'Add a company' });
  assert.equal(await add.evaluate(button => button === document.activeElement), true, 'adding one is what Enter does');
  await add.click();
  await boss.getByRole('heading', { name: 'New company' }).waitFor();
  assert.equal(await boss.getByLabel('Your handle').inputValue(), admin.login, 'the handle starts as what they sign in with');
  // Back leaves nothing made.
  await boss.getByRole('button', { name: 'Back' }).click();
  await told(boss).waitFor();
  assert.deepEqual(made, []);
  // An answer that is lost is not asked for twice: they look whether it was made, and it was.
  lost = true;
  await boss.getByRole('button', { name: 'Add a company' }).click();
  await boss.getByLabel('Name').fill('Second Company');
  await boss.getByLabel('Your handle').fill('@olive');
  if (shots) await boss.screenshot({ path: `${shots}/no-company-add.png` });
  await boss.getByRole('button', { name: 'Add and open' }).click();
  await boss.getByRole('alert').getByText('It may have been added.').waitFor();
  assert.equal(await boss.getByRole('button', { name: 'Add and open' }).isDisabled(), true, 'it cannot be sent again from here');
  assert.deepEqual(made, [{ name: 'Second Company', handle: 'olive' }]);
  await boss.getByRole('button', { name: 'See whether it was' }).click();
  await inside(boss);
  // With an answer, the company that was made opens.
  lost = false;
  grants.setGrant(1, 'fixture', null);
  await boss.reload();
  await told(boss).waitFor();
  await boss.getByRole('button', { name: 'Add a company' }).click();
  await boss.getByLabel('Name').fill('Third Company');
  await boss.getByRole('button', { name: 'Add and open' }).click();
  await inside(boss);
  assert.equal(made.length, 2);
  await boss.unrouteAll({ behavior: 'ignoreErrors' });
  await boss.close();
  pass('an administrator without a company adds one where the server can take it, once, and it opens');

  // 6. An administrator with no company, on a server that takes no other, gives themselves the one that is there and gets in.
  grants.setGrant(1, 'fixture', null);
  asked.length = 0;   // every other page is closed by now
  const chief = await opened(admin.login, admin.password);
  await told(chief).waitFor();
  await chief.getByText('work in none of its companies. As an administrator of the server, you can give yourself access to one.').waitFor();
  const access = chief.getByRole('button', { name: 'Users and access' });
  assert.deepEqual([await chief.getByRole('button', { name: 'Add a company' }).count(), await access.evaluate(button => button === document.activeElement)], [0, true], 'who may open what is what Enter leads to');
  await access.click();
  const settings = chief.locator('.settings'), pages = () => settings.locator('nav button.row').allInnerTexts();
  await settings.getByRole('heading', { name: 'Company access' }).waitFor();
  assert.deepEqual(await pages(), ['Users', 'Company access'], 'the pages of the server alone, and none of a company or of the person');
  // Closed with nothing given, it says the same as before.
  await chief.keyboard.press('Escape');
  await told(chief).waitFor();
  assert.equal(await settings.count(), 0);
  await access.click();
  const theirs = () => chief.evaluate(() => [...document.querySelectorAll<HTMLTableRowElement>('.settings .things tbody tr')].filter(row => row.cells[0].textContent === 'fixture').map(row => row.cells[1].textContent));
  await settings.getByRole('button', { name: 'Give access' }).waitFor();
  assert.deepEqual(await theirs(), [], 'the list shows that they may open nothing');
  await settings.getByRole('button', { name: 'Give access' }).click();
  const form = settings.locator('.add-form');
  await form.getByLabel('User', { exact: true }).selectOption({ label: admin.login });
  await form.getByLabel('Company', { exact: true }).selectOption({ label: 'Fixture Company' });
  await form.getByLabel('As which person of it (their handle)').fill('@operator');
  await form.getByRole('button', { name: 'Give access' }).click();
  await chief.waitForFunction(() => [...document.querySelectorAll<HTMLTableRowElement>('.settings .things tbody tr')].some(row => row.cells[0].textContent === 'fixture'));
  assert.deepEqual(await theirs(), ['Fixture Company'], 'the access given is listed');
  if (shots) await chief.screenshot({ path: `${shots}/no-company-access.png` });
  assert.deepEqual(asked, [], 'nothing of a company is asked of the server while they have none');
  await chief.keyboard.press('Escape');
  await inside(chief);
  // Left by the address while they are open, they close.
  grants.setGrant(1, 'fixture', null);
  await chief.reload();
  await told(chief).waitFor();
  await access.click();
  await settings.getByRole('heading', { name: 'Company access' }).waitFor();
  await chief.evaluate(() => { location.hash = '#/fixture?serve=' + encodeURIComponent('https://serve.example'); });
  await chief.getByText('This address leads to a server you have not used here.').waitFor();
  assert.equal(await settings.count(), 0, 'the pages of one server are not left over the form that asks for another');
  await chief.close();
  pass('an administrator without a company gives themselves one that is there, and gets in');

  assert.deepEqual(problems, [], 'no page error');
} finally {
  await browser.close();
  auth?.close();
  await web?.close();
  h.db.raw.close();
  await files.close();
  if (allowedBefore === undefined) delete process.env.HARNESS_ALLOWED_ORIGINS; else process.env.HARNESS_ALLOWED_ORIGINS = allowedBefore;
  await rm(root, { recursive: true, force: true, maxRetries: 5 });
}
