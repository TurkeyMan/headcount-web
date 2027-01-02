// One person in two companies on the same Serve, in a real browser. Both have a first chat and a first ticket, so the
// same names stand for other things in each: what is open, typed and sent in one must never turn up in the other.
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
import { ServeCompanies } from '#headcount/serve-companies.ts';
import { callTool } from '#headcount/tools.ts';
import { openWebCompanies } from '#headcount/web-companies.ts';
import { startWeb } from '#headcount/web.ts';
import { seedFixtureLogin } from '../fixtures/auth-client.ts';
import { startFileServer } from '../fixtures/file-server.ts';
import { givesId } from '../fixtures/server-id.ts';
import { webDir } from '../../tools/server-checkout.ts';

const pass = (name: string) => console.log('PASS ' + name);
const files = await startFileServer(webDir), root = mkdtempSync(join(tmpdir(), 'headcount-two-companies-')), authDb = join(root, 'auth.db');
const tool = (h: Harness, handle: string, name: string, args: object) => callTool({ h, staffId: h.staff(handle).id }, name, args);

function company(id: string, name: string) {
  const h = new Harness(new DB(new CompanyContext(join(root, id), id)));
  h.definePosition({ slug: 'manager', title: 'Manager', can_manage: true });
  h.definePosition({ slug: 'worker', title: 'Worker', kind: 'worker', reports_to: 'manager' });
  h.hire({ kind: 'human', handle: 'pat', name: 'Pat', position: 'manager' });
  h.hire({ kind: 'agent', handle: 'alex', name: 'Alex', position: 'worker' });
  registerCompany(h.db, { name, owner: 'pat' });
  h.createTicket({ by: h.staff('pat').id, title: `First ticket of ${name}` });
  tool(h, 'alex', 'conv_open', { members: ['pat'], message: `Hello from ${name}`, title: 'Plans' });
  return h;
}
const home = [company('alpha', 'Alpha'), company('beta', 'Beta')];
const companies = openWebCompanies(home[0], 'pat', { version: 2, revision: 'test', companies: home.map(h => ({ id: h.context.id, home: h.context.home, operator: 'pat' })) });
const group = new ServeCompanies({ maxConcurrent: 0, stopping: () => false });
group.primary(home[0], shared => new Host(home[0], { ...shared, accountProbes: false, maxConcurrent: 0 }));
group.company(companies.list[1], (h, shared) => new Host(h, { ...shared, accountProbes: false, debounceMs: 0 }));
const alpha = home[0], beta = group.harnessOf('beta')!;
const said = (h: Harness) => (JSON.parse(tool(h, 'alex', 'conv_read', { conversation: 1, limit: 30 })).messages as { body: string }[]).map(one => one.body);

const allowedBefore = process.env.HARNESS_ALLOWED_ORIGINS;
process.env.HARNESS_ALLOWED_ORIGINS = files.origin;
let web: ReturnType<typeof startWeb> | undefined;
const browser = await chromium.launch({ executablePath: process.env.WEB_BOOT_CHROMIUM });
try {
  await new Promise<void>(onListening => { web = startWeb(alpha, { me: 'pat', companies, scheduled: (id: string) => group.harnessOf(id), authDb, port: 0, publicOrigin: '', onListening }); });
  const login = await seedFixtureLogin(authDb, [alpha, beta].map(h => ({ company_id: h.context.id, staff_id: h.staff('pat').id })));
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } }), problems: string[] = [];
  page.setDefaultTimeout(8000);
  // The server these tests run is from before servers had IDs. One that has an ID is what a sign-in is remembered for.
  await givesId(page, web!.url, () => ({ id: 'S1', name: '' }));
  page.on('pageerror', error => problems.push(String(error)));
  const inside = (name: string) => page.locator(`.company-mark[title="${name}"]`).waitFor();
  const change = async (to: string) => { await page.getByRole('button', { name: 'Company', exact: true }).click(); await page.getByRole('menuitem', { name: 'Switch to ' + to }).click(); await inside(to); };
  const view = page.locator('.view:visible', { has: page.locator('.composer') }), message = view.getByLabel('Message');
  // What was typed and not sent is put back a moment after the box is drawn, so the box is given time to hold it.
  const holds = async (words: string) => { for (const end = Date.now() + 8000; await message.inputValue() !== words; await page.waitForTimeout(50)) if (Date.now() > end) assert.fail(`the box holds "${await message.inputValue()}", not "${words}"`); };
  // Where nothing is to come back, the box is read only once the page has looked up what was left for it. The page asks
  // the browser which windows are open as the last step of that; the test counts those asks, holds the one it waits for
  // until it has seen it begin, and reads the box when it has ended.
  await page.addInitScript(() => {
    const query = navigator.locks.query.bind(navigator.locks), one = (name: string) => sessionStorage.setItem(name, String(Number(sessionStorage.getItem(name) ?? 0) + 1));
    navigator.locks.query = async () => {
      one('test:asked');
      while (sessionStorage.getItem('test:held')) await new Promise(done => setTimeout(done, 20));
      try { return await query(); } finally { one('test:ended'); }
    };
  });
  /** Carries out `opening`, which shows a chat, and returns once what was left for that chat has been looked up and put in its box. */
  const lookedUp = async (opening: () => Promise<void>, held = 0) => {
    const before = await page.evaluate(() => { sessionStorage.setItem('test:held', '1'); return Number(sessionStorage.getItem('test:asked') ?? 0); });
    await opening();
    await page.waitForFunction(before => Number(sessionStorage.getItem('test:asked') ?? 0) > before, before);
    await page.waitForTimeout(held);
    await page.evaluate(() => sessionStorage.removeItem('test:held'));
    await page.waitForFunction(() => sessionStorage.getItem('test:asked') === sessionStorage.getItem('test:ended'));
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => setTimeout(done))));
  };
  const openChat = async () => { await page.getByRole('button', { name: 'Chats', exact: true }).click(); await page.locator('.navigator .row', { hasText: 'Alex' }).first().click(); await message.waitFor(); };

  await page.goto(files.origin + '/app/');
  await page.getByLabel('Serve address').fill(web!.url);
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByLabel('Name').fill(login.login);
  await page.getByLabel('Password').fill(login.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'Alpha', exact: true }).click();
  await inside('Alpha');
  await openChat();
  await view.getByText('Hello from Alpha').waitFor();
  await message.fill('Only for Alpha');

  await change('Beta');
  assert.equal(await page.locator('.tab').count(), 0, 'nothing of the first company is open in the second');
  await lookedUp(openChat);
  await view.getByText('Hello from Beta').waitFor();
  assert.equal(await message.inputValue(), '');
  assert.equal(await page.getByText('of Alpha').count() + await page.getByText('from Alpha').count(), 0);
  await message.fill('Only for Beta');
  pass('the same chat number in another company is another chat, with nothing typed in it');

  await change('Alpha');
  await view.getByText('Hello from Alpha').waitFor();   // what was open is open again
  await holds('Only for Alpha');
  await page.reload();
  await inside('Alpha');
  await holds('Only for Alpha');
  await message.press('Enter');
  await view.locator('.message', { hasText: 'Only for Alpha' }).waitFor();
  await change('Beta');
  await holds('Only for Beta');
  pass('each company keeps what was open and typed in it, through a change and a reload');

  // A message whose answer is still out when the company is changed goes where it was written for, and nowhere else.
  let go = () => {};
  await page.route('**/tool/conv_post', async route => { await new Promise<void>(done => { go = done; }); await route.continue().catch(() => {}); }, { times: 1 });
  await message.press('Enter');
  await lookedUp(() => change('Alpha'));
  go();
  await view.getByText('Hello from Alpha').waitFor();
  assert.equal(await message.inputValue(), '');
  assert.equal(await view.getByText('Only for Beta').count(), 0);
  await change('Beta');
  await view.getByText('Hello from Beta').waitFor();
  assert.deepEqual(said(alpha), ['Hello from Alpha', 'Only for Alpha']);
  assert.ok(!said(beta).includes('Only for Alpha'));
  // Whether it left before the change is not known, so it was either sent, once, or is still in the box.
  const sent = said(beta).filter(one => one === 'Only for Beta').length;
  if (sent !== 1) { assert.equal(sent, 0, `sent ${sent} times`); await holds('Only for Beta'); }
  pass('a message on its way while the company is changed is neither lost nor sent to the other one');

  // Two tabs of one browser, each in its own company. Where the server is somewhere else, a new tab is signed in when the person chose to be remembered.
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } }), at = (tab: Page) => new URL(tab.url()).hash;
  const origin = new URL(web!.url).origin, named = (company: string, thing = '') => `#/${company}${thing}?serve=${encodeURIComponent(origin)}`;
  context.setDefaultTimeout(8000);
  await givesId(context, web!.url, () => ({ id: 'S1', name: '' }));
  context.on('page', tab => tab.on('pageerror', error => problems.push(String(error))));
  let beside = '';   // once the browser knows of more than one server, each company is named with its server
  /** Waits for the company to show in the tab, and says what shows instead where it does not. */
  const within = (tab: Page, name: string) => tab.locator(`.company-mark[title="${name}${beside}"]`).waitFor()
    .catch(async error => { throw new Error(`${name} does not show. The page says: ${(await tab.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300)}`, { cause: error }); });
  const account = (tab: Page) => tab.getByRole('button', { name: 'Company', exact: true }).click();
  const signIn = async (tab: Page) => {
    await tab.getByLabel('Name').fill(login.login);
    await tab.getByLabel('Password').fill(login.password);
    await tab.getByLabel('Remember me on this device').check();
    await tab.getByRole('button', { name: 'Sign in' }).click();
  };
  const first = await context.newPage();
  await first.goto(files.origin + '/app/');
  await first.getByLabel('Serve address').fill(web!.url);
  await first.getByRole('button', { name: 'Connect' }).click();
  await signIn(first);
  await first.getByRole('button', { name: 'Alpha', exact: true }).click();
  await within(first, 'Alpha');
  assert.equal(at(first), named('alpha'));
  assert.match(await first.title(), /^Alpha\b/);
  const opened = async (press: () => Promise<void>) => { const [tab] = await Promise.all([context.waitForEvent('page'), account(first).then(press)]); await within(tab, 'Beta'); return tab; };
  const byKey = await opened(() => first.getByRole('menuitem', { name: 'Switch to Beta' }).click({ modifiers: ['ControlOrMeta'] }));
  assert.equal(at(byKey), named('beta'));
  await byKey.close();
  const second = await opened(() => first.getByRole('menuitem', { name: 'Open Beta in a new tab' }).click());
  assert.equal(await first.getByRole('menu').count(), 0);
  assert.equal(at(second), named('beta'));
  assert.match(await second.title(), /^Beta\b/);
  await within(first, 'Alpha');
  pass('the menu opens another company in a tab of its own, and the tab it was in stays');

  await first.reload();
  await within(first, 'Alpha');
  await second.reload();
  await within(second, 'Beta');
  // Another tab may have gone to another server, which is what a new tab starts with.
  await second.evaluate(() => localStorage.setItem('headcount:serve', 'http://127.0.0.1:9'));
  beside = ' · ' + new URL(origin).host;
  await first.reload();
  await within(first, 'Alpha');
  await (await opened(() => first.getByRole('menuitem', { name: 'Open Beta in a new tab' }).click())).close();
  await second.evaluate(origin => localStorage.setItem('headcount:serve', origin), origin);
  beside = '';
  pass('a reload keeps each tab in its own company, and on its own server, which a new tab opened from it is on too');

  await second.goto(files.origin + '/app/#/alpha');
  await within(second, 'Alpha');
  await first.getByRole('button', { name: 'Chats', exact: true }).click();
  await second.getByRole('button', { name: 'Chats', exact: true }).click();
  await second.locator('.navigator .row', { hasText: 'Alex' }).first().click();
  await second.locator('.tab').waitFor();
  await second.getByRole('button', { name: 'Tickets', exact: true }).click();
  await first.reload();
  await within(first, 'Alpha');
  await first.locator('.rail-button[aria-label="Chats"][aria-pressed="true"]').waitFor();
  assert.equal(await first.locator('.tab').count(), 0);
  await second.reload();
  await second.locator('.tab').waitFor();
  await second.locator('.rail-button[aria-label="Tickets"][aria-pressed="true"]').waitFor();
  pass('two tabs in one company each keep what they have open, and their list, through a reload');

  await second.goBack();
  await within(second, 'Beta');
  await second.goForward();
  await within(second, 'Alpha');
  await account(second);
  await second.getByRole('menuitem', { name: 'Switch to Beta' }).click();
  await within(second, 'Beta');
  assert.equal(at(second), named('beta'));
  await second.goBack();
  await within(second, 'Alpha');
  // Back twice at once ends where the address does.
  await second.evaluate(() => { history.forward(); setTimeout(() => history.back(), 30); });
  await second.waitForTimeout(1500);
  await within(second, 'Alpha');
  assert.equal(at(second), named('alpha', '/chat/@alex'), 'the company, and what is in use in it');
  pass('Back returns to the company before, and Forward to the one after');

  // Back also leads out of a company that is slow to open, or cannot be.
  // The server fails while `failing`, and otherwise answers as it does: what it was asked before still waits for its refusal.
  let refuse = () => {}, failing = false, slow = true;
  await second.route('**/api/auth/me', async route => {
    if (!failing) return route.fallback();
    await new Promise<void>(done => { refuse = done; if (!slow) done(); });
    await route.fulfill({ status: 500, json: { error: 'Not now' } }).catch(() => {});
  });
  for (slow of [true, false]) {
    failing = true;
    await account(second);
    await second.getByRole('menuitem', { name: 'Switch to Beta' }).click();
    if (slow) await second.waitForTimeout(300); else await second.getByRole('button', { name: 'Try again' }).waitFor();
    assert.equal(at(second), named('beta'));
    failing = false;
    await second.evaluate(() => { (globalThis as any).same = true; });
    await second.goBack();
    await within(second, 'Alpha');
    refuse();
    await second.waitForTimeout(300);
    await within(second, 'Alpha');
    assert.equal(at(second), named('alpha', '/chat/@alex'));
    assert.equal(await second.evaluate(() => (globalThis as any).same), true, 'the page did not have to start again');
  }
  await second.unroute('**/api/auth/me');
  pass('Back leads out of a company that is slow to open or cannot be opened');

  // The same where the company comes to open just as Back is pressed: the browser has the address of the company before by then,
  // and has yet to tell the page. What Serve said is held whole in the page and let go at that moment.
  await second.addInitScript(() => {
    const plain = window.fetch.bind(window), my = globalThis as any;
    window.fetch = async (input: any, init?: any) => {
      const answer = await plain(input, init);
      if (!my.held || !String(input).endsWith('/api/auth/me')) return answer;
      const said = await answer.json();
      await my.held;
      return { ok: answer.ok, status: answer.status, headers: answer.headers, json: async () => said } as any;
    };
  });
  await second.reload();
  await within(second, 'Alpha');
  await second.evaluate(() => { const my = globalThis as any; my.held = new Promise<void>(go => { my.letGo = go; }); });
  const answered = second.waitForResponse('**/api/auth/me');
  await account(second);
  await second.getByRole('menuitem', { name: 'Switch to Beta' }).click();
  await answered;
  await second.waitForTimeout(300);
  assert.equal(at(second), named('beta'));
  await second.evaluate(() => { const my = globalThis as any; addEventListener('popstate', () => { my.held = null; my.letGo(); }, { once: true }); history.back(); });
  await within(second, 'Alpha');
  assert.equal(at(second), named('alpha', '/chat/@alex'), 'the address Back led to is as it was');
  await second.goForward();
  await within(second, 'Beta');
  await second.goBack();
  await within(second, 'Alpha');
  pass('Back leads out of a company that comes to open just as it is pressed');

  await second.goto(files.origin + '/app/#/gamma');
  await second.getByRole('heading', { name: 'Choose a company' }).waitFor();
  await second.getByText('There is no company “gamma” here that you may open.').waitFor();
  await second.goBack();
  await within(second, 'Alpha');
  await second.goto(files.origin + '/app/#/gamma');
  await second.getByRole('button', { name: 'Beta', exact: true }).click();
  await within(second, 'Beta');
  assert.equal(at(second), named('beta'));
  // With one company there is nothing to choose: it opens, and that it is another than was asked for is said.
  await second.route('**/api/company-registry', async route => { const response = await route.fetch(), body = await response.json(); await route.fulfill({ response, json: { ...body, companies: body.companies.filter((one: { id: string }) => one.id === 'beta') } }); });
  await second.goto(files.origin + '/app/#/gamma');
  await second.getByText('There is no company “gamma” here that you may open.').waitFor();
  await within(second, 'Beta');
  assert.equal(at(second), named('beta'));
  await second.unroute('**/api/company-registry');
  // A list that could not be read says nothing of the company, so the tab keeps it for another try.
  await second.route('**/api/company-registry', route => route.fulfill({ status: 503 }), { times: 1 });
  await second.reload();
  await second.getByText('The server did not say which companies you may open.').waitFor();
  await second.getByRole('button', { name: 'Try again' }).click();
  await within(second, 'Beta');
  pass('an address naming a company the person may not open says so and offers theirs');

  // An address, which anyone may have written, leads to no server the person has not chosen here, unless they say so.
  const stranger = await context.newPage();
  await stranger.goto(files.origin + '/app/#/alpha?serve=' + encodeURIComponent('https://serve.example'));
  await stranger.getByText('This address leads to a server you have not used here.').waitFor();
  assert.equal(await stranger.getByLabel('Serve address').inputValue(), 'https://serve.example');
  // Back leads to the first server from there, and also while one that was chosen is being connected to, does not answer, or asks for a sign-in.
  const back = async () => { await stranger.goBack(); await within(stranger, 'Alpha'); assert.equal(at(stranger), named('alpha', '/chat/@alex')); };
  const other = `#/beta?serve=${encodeURIComponent('https://other.example')}`, forward = (hash: string) => stranger.evaluate(hash => { location.hash = hash; }, hash);
  await stranger.goto(files.origin + '/app/' + named('alpha'));
  await within(stranger, 'Alpha');
  await forward('#/alpha?serve=' + encodeURIComponent('https://serve.example'));
  await stranger.getByText('This address leads to a server you have not used here.').waitFor();
  await back();
  await stranger.evaluate(() => localStorage.setItem('headcount:serves', '["https://other.example","http://127.0.0.1:9"]'));
  beside = ' · ' + new URL(origin).host;
  const headers = { 'access-control-allow-origin': '*' }, status = { headers, json: { bootstrapped: true, remember_allowed: true } };
  let answer = () => {}, asked = Promise.resolve();
  await stranger.route('https://other.example/**', async route => { await new Promise<void>(done => { answer = done; }); await route.fulfill(status).catch(() => {}); });
  asked = stranger.waitForRequest('https://other.example/**').then(() => {});
  await forward(other);
  await asked;
  await back();
  answer();
  await stranger.waitForTimeout(400);
  await within(stranger, 'Alpha');
  assert.equal(at(stranger), named('alpha', '/chat/@alex'));
  await stranger.unroute('https://other.example/**');
  await forward('#/beta?serve=' + encodeURIComponent('http://127.0.0.1:9'));
  await stranger.getByText('Could not reach a Headcount Serve at http://127.0.0.1:9.').waitFor();
  await back();
  await stranger.route('https://other.example/**', route => new URL(route.request().url()).pathname === '/api/auth/status' ? route.fulfill(status) : route.fulfill({ status: 401, headers, json: { error: 'Sign in' } }));
  await forward(other);
  await stranger.getByText('https://other.example', { exact: true }).waitFor();
  await stranger.getByLabel('Password').waitFor();
  await back();
  await stranger.close();
  // The same where nobody has chosen a server yet, while the one the page finds by itself is being connected to.
  for (const hosted of [false, true]) {
    const fresh = await browser.newContext(), tab = await fresh.newPage(), own = hosted ? files.origin : origin;
    tab.setDefaultTimeout(8000);
    let answer = () => {}, heard = () => {}, seen = 0;
    const asked = new Promise<void>(done => { heard = done; }), held = hosted ? 2 : 1;   // where the page is hosted, it first asks whether that is a Serve
    await fresh.route(files.origin + '/app/server.json', route => route.fulfill({ json: { address: origin } }));
    await fresh.route(own + '/api/auth/status', async route => {
      if (++seen === held) { heard(); await new Promise<void>(done => { answer = done; }); }
      await route.fulfill({ headers, json: { bootstrapped: true, remember_allowed: true } }).catch(() => {});
    });
    await fresh.route(own + '/api/auth/me', route => route.fulfill({ status: 401, headers, json: { error: 'Sign in' } }));
    await tab.goto(files.origin + '/app/');
    await asked;
    await tab.evaluate(() => { location.hash = '#/alpha?serve=' + encodeURIComponent('https://serve.example'); });
    await tab.getByText('This address leads to a server you have not used here.').waitFor();
    await tab.goBack();
    await tab.getByText(own, { exact: true }).waitFor();
    await tab.getByLabel('Password').waitFor();
    answer();
    await tab.waitForTimeout(300);
    await tab.getByText(own, { exact: true }).waitFor();
    assert.equal(at(tab), '');
    await fresh.close();
  }
  pass('an address leads to no other server unasked, and Back leads out of one at any time');

  // Signing out in one tab ends the sign-in of both; each comes back to its own company.
  await account(first);
  await first.getByRole('menuitem', { name: 'Sign out' }).click();
  await second.getByLabel('Password').waitFor();
  await signIn(second);
  await within(second, 'Beta');
  await first.reload();
  await within(first, 'Alpha');
  // A tab opened without an address goes to the company opened last.
  const plain = await context.newPage();
  await plain.goto(files.origin + '/app/');
  await within(plain, 'Alpha');
  assert.equal(at(plain), named('alpha', '/chat/@alex'), 'with what was in use there');
  pass('a new sign-in opens the company of the tab');
  await context.close();
  if (problems.length) throw new Error('The page threw: ' + problems.join('\n'));
} finally {
  await browser.close();
  if (allowedBefore === undefined) delete process.env.HARNESS_ALLOWED_ORIGINS; else process.env.HARNESS_ALLOWED_ORIGINS = allowedBefore;
  await web?.close();
  files.close();
  group.close();
  for (const h of [...home, beta]) try { h.db.raw.close(); } catch { /* closed with its company */ }
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
