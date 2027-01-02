// A workspace kept through the update that gives a server its ID. Before it, signed in to the old server, the person
// keeps a copy and is shown its code once. After it the server has an ID, everyone was signed out, and the page starts
// with nothing; the copy comes back only for who says that the server is the same one and gives the code, on the page
// it was made on, for the same address and account, and only for companies that sign-in may open. On a page hosted
// apart and on one its server hosts.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type BrowserContext } from 'playwright';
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
const files = await startFileServer(webDir), app = files.origin + '/app/';
/** A host that gives the page's files and, under /api, what the server at `behind.url` answers: the Serve that hosts the page. */
async function hostBefore(behind: { url?: string }) {
  const host = createServer((asked, answer) => {
    const api = asked.url!.startsWith('/api/'), to = new URL(api ? behind.url! : files.origin);
    const passed = request({ host: to.hostname, port: to.port, path: asked.url, method: asked.method,
      headers: { ...asked.headers, host: to.host, ...(api && asked.headers.origin ? { origin: to.origin } : {}) } }, got => { answer.writeHead(got.statusCode ?? 502, got.headers); got.pipe(answer); });
    passed.on('error', () => answer.destroy());
    asked.pipe(passed);
  });
  await new Promise<void>(resolve => host.listen(0, '127.0.0.1', resolve));
  return { origin: `http://127.0.0.1:${(host.address() as AddressInfo).port}`, close: () => { host.close(); host.closeAllConnections(); } };
}
const behind: { url?: string } = {}, hosted = await hostBefore(behind);
const allowedBefore = process.env.HARNESS_ALLOWED_ORIGINS;
process.env.HARNESS_ALLOWED_ORIGINS = files.origin + ',' + hosted.origin;

/** A server with one company, "fixture", its first user and a second one, and an agent whose name tells which server this is. */
async function serverOf(which: string) {
  const root = mkdtempSync(join(tmpdir(), 'headcount-kept-')), authDb = join(root, 'auth.db');
  const h = new Harness(new DB(new CompanyContext(join(root, 'company'), 'fixture')));
  h.definePosition({ slug: 'manager', title: 'Manager', can_manage: true });
  h.definePosition({ slug: 'builder', title: 'Builder', reports_to: 'manager' });
  const operator = h.hire({ handle: 'operator', name: 'Olive Operator', kind: 'human', position: 'manager' });
  const second = h.hire({ handle: 'second', name: 'Sam Second', kind: 'human', position: 'manager' });
  h.hire({ handle: 'ada', name: 'Ada of ' + which, kind: 'agent', position: 'builder' });
  h.hire({ handle: 'bo', name: 'Bo of ' + which, kind: 'agent', position: 'builder' });
  registerCompany(h.db, { name: 'Fixture Company', owner: operator.handle });
  let web: ReturnType<typeof startWeb> | undefined;
  await new Promise<void>(onListening => { web = startWeb(h, { me: operator.handle, companies: openWebCompanies(h, operator.handle, undefined), authDb, port: 0, publicOrigin: '', onListening }); });
  const login = await seedFixtureLogin(authDb, [{ company_id: 'fixture', staff_id: operator.id }]);
  const auth = new ServeAuth(authDb), other = { login: 'second', password: randomBytes(20).toString('hex') };
  try { auth.setGrant(await auth.createUser({ username: other.login, display_name: 'Second', password: other.password }), 'fixture', second.id); } finally { auth.close(); }
  return { which, url: web!.url, login, other, ada: 'Ada of ' + which, bo: 'Bo of ' + which,
    async close() { await web!.close(); h.db.raw.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3 }); } };
}
type Server = Awaited<ReturnType<typeof serverOf>>;
const a = await serverOf('A'), b = await serverOf('B');
behind.url = a.url;
// What each address says of its server is given here, as the server these tests run is from before servers had IDs. One
// that has an ID gives each company a lasting ID as well. `named`: the name the account goes by, where it is to differ.
// `numbered`: the number of the account that is signed in, where another has signed in since the page was started.
// `shut`: the addresses whose sign-in may open no company that was kept. `ended`: those that take the sign-in no longer.
const says = new Map<string, { id: string; name: string } | null>([[a.url, null], [hosted.origin, null], [b.url, { id: 'B1', name: 'Linux' }]]);
const named = new Map<string, string>(), numbered = new Map<string, number>(), shut = new Set<string>(), ended = new Set<string>();
const browser = await chromium.launch({ executablePath: process.env.WEB_BOOT_CHROMIUM });
const problems: string[] = [];
try {
  const contextOf = async () => {
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    for (const url of [a.url, b.url, hosted.origin]) {
      // A server that has an ID gives it with a sign-in too, and a page hosted apart holds the sign-in to that.
      await context.route(url + '/api/auth/login', async route => {
        const response = await route.fetch(), said = says.get(url), given = response.ok() && said ? await response.json() : null;
        return route.fulfill(typeof given?.token === 'string' ? { response, json: { ...given, server_id: said!.id } } : { response });
      });
      await context.route(url + '/api/auth/me', async route => {
        const response = await route.fetch(), said = says.get(url);
        if (ended.has(url)) return route.fulfill({ response, status: 401, json: { error: 'Sign in to go on.' } });
        if (!response.ok()) return route.fulfill({ response });
        return route.fulfill({ response, json: { ...await response.json(), ...(said ? { server: said } : {}), ...(named.has(url) ? { username: named.get(url) } : {}), ...(numbered.has(url) ? { id: numbered.get(url) } : {}) } });
      });
      await context.route(url + '/api/company-registry', async route => {
        const response = await route.fetch();
        if (!response.ok()) return route.fulfill({ response });
        const given = await response.json();
        const companies = given.companies.map((one: { id: string }) => says.get(url) ? { ...one, uid: 'uid-' + one.id } : one);
        return route.fulfill({ response, json: { ...given, companies: shut.has(url) ? [{ id: 'other', name: 'Other Company', uid: 'uid-other' }] : companies } });
      });
    }
    return context;
  };
  /** A tab of the page at `page`, used with the server at `server`, and what a person does in it. */
  const tabOf = async (context: BrowserContext, home: string, server: Server, address: string) => {
    const page = await context.newPage();
    page.on('pageerror', error => problems.push(String(error)));
    const message = page.locator('.stack.focused').getByLabel('Message', { exact: true }), ready = () => page.locator('.company-mark[title^="Fixture Company"]').waitFor({ timeout: 15_000 });
    const button = (name: string) => page.getByRole('button', { name, exact: true }), settled = () => page.waitForTimeout(700);
    const tabs = () => page.locator('.tab').evaluateAll(tabs => tabs.map(tab => (tab as HTMLElement).title));
    const settings = page.locator('.settings'), form = (key: string) => settings.locator(`.setting[data-key="${key}"] .add-form`);
    const SAME = 'This is the same server, updated, with the same accounts and companies';
    const signIn = async (as = server.login) => {
      await page.getByLabel('Name').fill(as.login);
      await page.getByLabel('Password').fill(as.password);
      await button('Sign in').click();
      await ready();
    };
    const toSettings = async () => {
      if (!await settings.count()) await button('Settings').first().click();
      await settings.locator('nav .row', { hasText: 'Kept workspace' }).click();
    };
    return { page, message, ready, tabs, settled, signIn, settings, toSettings, form,
      /** Loads the page anew at the company. */
      load: async () => { await page.goto('about:blank'); await page.goto(home + '#/fixture' + address); await ready(); },
      shows: async (titles: string[]) => { for (const end = Date.now() + 8000; String(await tabs()) !== String(titles); await page.waitForTimeout(50)) if (Date.now() > end) throw new Error(`"${await tabs()}" is open, not "${titles}"`); },
      chat: async (name: string) => { await button('Team').click(); await page.locator('.navigator .row', { hasText: name }).first().click(); await message.waitFor(); },
      holds: async (words: string) => { for (const end = Date.now() + 8000; await message.inputValue() !== words; await page.waitForTimeout(50)) if (Date.now() > end) throw new Error(`"${await message.inputValue()}" is not "${words}"`); },
      theme: () => page.evaluate(() => document.documentElement.dataset.theme),
      setTheme: async (theme: string) => {
        await button('Settings').first().click();
        await settings.locator('nav .row', { hasText: 'Appearance' }).click();
        await page.getByLabel('Theme').selectOption(theme);
        await settings.getByRole('button', { name: 'Close settings' }).first().click();
      },
      /**
       * The server signs the person out, as the update does to everyone, and they sign in again: at the address of the
       * company alone, as an address that names a chat opens it whatever was kept.
       */
      again: async () => {
        await button('Company').click();
        await page.getByRole('menuitem', { name: 'Sign out' }).click();
        await page.getByLabel('Password').waitFor();
        await page.goto('about:blank');
        await page.goto(home + '#/fixture' + address);
        await signIn();
      },
      /** Keeps the workspace, and gives the code that is shown for it. */
      keep: async () => {
        await toSettings();
        assert.equal(await form('keep').getByRole('switch', { name: 'Fixture Company' }).getAttribute('aria-checked'), 'true');
        await form('keep').getByRole('button', { name: 'Keep my workspace' }).click();
        const code = await settings.locator('.setting[data-key="code"] code').innerText();
        await settings.getByRole('button', { name: 'I have it', exact: true }).click();
        await settings.locator('.setting[data-key="code"]').waitFor({ state: 'detached' });
        await settings.getByRole('button', { name: 'Close settings' }).first().click();
        return code;
      },
      /** Gives a code for a kept workspace, saying or not that the server is the same one. Gives what is refused, or null once the copy is open. */
      open: async (code: string, { same = true } = {}) => {
        await toSettings();
        const says = form('open').getByRole('switch', { name: SAME });
        if (await says.getAttribute('aria-checked') !== String(same)) await says.click();
        await form('open').getByLabel('Code').fill(code);
        await form('open').locator('.refused').evaluateAll(all => all.forEach(one => one.remove()));
        await form('open').getByRole('button', { name: 'Open it' }).click();
        const refused = form('open').locator('.refused'), opened = settings.locator('.setting[data-key="discard"]');
        await refused.or(opened).first().waitFor();
        return await refused.count() ? refused.innerText() : null;
      },
      /** Brings what the open copy has, with what was typed or without, and waits for the page to start again. */
      bring: async ({ text = false } = {}) => {
        if (text) await form('bring').getByRole('switch', { name: /^Also what you typed/ }).click();
        await Promise.all([page.waitForEvent('load'), form('bring').getByRole('button', { name: 'Bring them here' }).click()]);
        await ready();
      },
      /** What the device keeps, as [key, value] in the order of the keys. */
      kept: (): Promise<string[][]> => page.evaluate(() => Object.entries(localStorage).sort(([one], [other]) => one < other ? -1 : 1)),
    };
  };
  const NOTHING = 'That code opens nothing kept here for this server and account.';
  const update = (url: string, id: string) => says.set(url, { id, name: '' });

  // 1. The page hosted apart. The person has a chat open with something typed and a theme chosen, and keeps it.
  const context = await contextOf(), one = await tabOf(context, app, a, '?serve=' + encodeURIComponent(a.url));
  await one.page.goto(app);
  await one.page.getByLabel('Serve address').fill(a.url);
  await one.page.getByRole('button', { name: 'Connect' }).click();
  await one.signIn();
  await one.chat(a.ada);
  await one.message.fill('Half a thought');
  await one.setTheme('phosphor');
  await one.settled();
  // A page left open while another account signed in, as in another tab, holds the first account's things. It keeps none of them for the second.
  const CHANGED = 'The sign-in has changed. Load the page again.';
  numbered.set(a.url, 2);
  await one.toSettings();
  await one.form('keep').getByRole('button', { name: 'Keep my workspace' }).click();
  await one.form('keep').locator('.refused').waitFor();
  assert.equal(await one.form('keep').locator('.refused').innerText(), CHANGED);
  assert.deepEqual((await one.kept()).filter(([key]) => key.startsWith('headcount:kept:')), []);
  numbered.delete(a.url);
  const code = await one.keep();
  assert.match(code, /^[2-9A-HJKMNP-TV-Z]{4}(-[2-9A-HJKMNP-TV-Z]{4}){2}$/);
  const copies = (await one.kept()).filter(([key]) => key.startsWith('headcount:kept:'));
  assert.equal(copies.length, 1);
  for (const told of ['Ada', 'fixture', 'Half a thought', 'phosphor', new URL(a.url).port, code]) assert.ok(!copies[0].join('=').includes(told), `the sealed copy does not say "${told}"`);
  pass('a workspace is kept under a code that is shown once, and the copy says nothing by itself');

  // 2. The update: the server has an ID, its company a lasting one, and everyone was signed out. The page starts with nothing.
  update(a.url, 'A1');
  await one.again();
  await one.settled();
  assert.deepEqual([await one.tabs(), await one.theme()], [[], 'slate']);
  // The settings page is there for anyone, and says nothing of a copy. A wrong code, and a right one from somebody who
  // does not say that the server is the same, open nothing.
  await one.toSettings();
  assert.doesNotMatch(await one.settings.innerText(), /Throw|Bring them here|\d tabs?\b/);
  assert.equal(await one.open('AAAA-BBBB-CCCC'), NOTHING);
  assert.match(await one.open(code, { same: false }) ?? '', /^Say first that this is the same server/);
  // Another account under the same number finds nothing with the code, and a sign-in that may open none of the kept
  // companies is told so without their names.
  named.set(a.url, 'somebody');
  assert.equal(await one.open(code), NOTHING);
  named.delete(a.url);
  shut.add(a.url);
  assert.equal(await one.open(code), null);
  assert.match(await one.settings.innerText(), /Nothing in it is for a company this sign-in can open\./);
  assert.doesNotMatch(await one.settings.innerText(), /Fixture Company:|Bring them here/);
  shut.delete(a.url);
  pass('without the word that it is the same server, the code, the account and a company to open, nothing of a copy is shown');

  // 3. With all of them the tabs, what was read and the theme come back. What was typed comes only when asked for.
  assert.equal(await one.open(code.toLowerCase()), null);
  assert.equal(await one.form('bring').getByRole('switch', { name: 'Fixture Company: 1 tab' }).getAttribute('aria-checked'), 'true');
  assert.equal(await one.form('bring').getByRole('switch', { name: /^Also what you typed/ }).getAttribute('aria-checked'), 'false');
  const atAddress = JSON.stringify((await one.kept()).filter(([key]) => key.startsWith('at:')));
  // Nor does such a page give the first account's copy to the second, with the copy open already.
  numbered.set(a.url, 2);
  await one.form('bring').getByRole('button', { name: 'Bring them here' }).click();
  await one.form('bring').locator('.refused').waitFor();
  assert.equal(await one.form('bring').locator('.refused').innerText(), CHANGED);
  assert.ok(!(await one.kept()).some(([key, value]) => key.startsWith('server:A1:') && value.includes('chat/@ada')), 'nothing was brought');
  numbered.delete(a.url);
  await one.bring();
  await one.shows([a.ada]);
  assert.equal(await one.theme(), 'phosphor');
  await one.settled();
  assert.equal(await one.message.inputValue(), '');
  // Again, with the text, after the person went on to another chat in that tab: a tab that was brought once does not
  // come a second time, and the text is in its box when its chat is opened. What was kept for the address is as it was.
  await one.chat(a.bo);
  assert.equal(await one.open(code), null);
  await one.bring({ text: true });
  await one.shows([a.bo]);
  await one.chat(a.ada);
  await one.holds('Half a thought');
  assert.equal(JSON.stringify((await one.kept()).filter(([key]) => key.startsWith('at:'))), atAddress);
  const brought = (await one.kept()).filter(([key]) => key.startsWith('server:A1:'));
  assert.ok(brought.some(([key, value]) => key.endsWith('workspace:layout:uid-fixture') && value.includes('chat/@ada')), brought.map(([key]) => key).join(', '));
  assert.ok(!(await one.kept()).some(([key]) => key.includes('headcount.writes') && key.startsWith('server:A1:')), 'no change with no answer came along');
  pass('the kept workspace comes back to the server as it is now, once, and the text apart');

  // 4. Another server with the same user and company, used from the same page: the code opens nothing there, and it has nothing of the first.
  const two = await tabOf(context, app, b, '?serve=' + encodeURIComponent(b.url));
  await two.page.goto(app + '#/fixture?serve=' + encodeURIComponent(b.url));
  await two.page.getByRole('button', { name: 'Connect' }).click();
  await two.signIn();
  assert.equal(await two.open(code), NOTHING);
  assert.deepEqual(await two.tabs(), []);
  assert.ok(!(await two.kept()).some(([key, value]) => key.startsWith('server:B1:') && value.includes('chat/@')), 'nothing is open for the other server');
  // The copy can be thrown away by who has opened it.
  assert.equal(await one.open(code), null);
  await one.settings.getByRole('button', { name: 'Throw away', exact: true }).click();
  await one.settings.getByRole('button', { name: 'Throw away', exact: true }).last().click();
  await one.settings.locator('.setting[data-key="discard"]').waitFor({ state: 'detached' });
  assert.equal(await one.open(code), NOTHING);
  assert.deepEqual((await one.kept()).filter(([key]) => key.startsWith('headcount:kept:')), []);
  pass('another server with the same numbers gets nothing, and a copy can be thrown away');

  // 5. The page its server hosts, in a browser of its own: kept before the update, brought back after it.
  const own = await contextOf(), home = await tabOf(own, hosted.origin + '/app/', a, '');
  await home.page.goto(hosted.origin + '/app/');
  await home.signIn();
  await home.chat(a.bo);
  await home.settled();
  const second = await home.keep();
  assert.notEqual(second, code);
  update(hosted.origin, 'A1');
  await home.again();
  await home.settled();
  assert.deepEqual(await home.tabs(), []);
  assert.equal(await home.open(code), NOTHING, 'the code of a copy made on another page opens nothing here');
  assert.equal(await home.open(second), null);
  await home.bring();
  await home.shows([a.bo]);
  pass('a page hosted by its server keeps and brings back its own');

  // 6. Before anything is written the company is asked what it still has for the person. In a browser of its own, two
  // chats with something typed in each are kept, one after the other in one tab.
  says.set(a.url, null);
  const later = await contextOf(), last = await tabOf(later, app, a, '?serve=' + encodeURIComponent(a.url));
  await last.page.goto(app);
  await last.page.getByLabel('Serve address').fill(a.url);
  await last.page.getByRole('button', { name: 'Connect' }).click();
  await last.signIn();
  await last.chat(a.ada);
  await last.message.fill('For a chat that went');
  await last.settled();
  await last.chat(a.bo);
  await last.message.fill('For a chat that stayed');
  await last.settled();
  const third = await last.keep();
  update(a.url, 'A1');
  await last.again();
  await last.settled();
  const of = (handle: string) => a.url + '/api/company/fixture/staff/' + handle, came = async () => (await last.kept()).filter(([key, value]) => key.startsWith('server:A1:') && /chat\/@|brought/.test(key + value));
  const answers = (handle: string, status: number, error: string) => later.route(of(handle), async route => route.fulfill({ response: await route.fetch(), status, json: { error } }));
  const press = last.form('bring').getByRole('button', { name: 'Bring them here' }), refused = last.form('bring').locator('.refused');
  const withText = async () => { const also = last.form('bring').getByRole('switch', { name: /^Also what you typed/ }); if (await also.getAttribute('aria-checked') !== 'true') await also.click(); };
  // Asking takes a while. Where the sign-in changed meanwhile, or the company is no longer theirs to open, nothing is
  // written and nothing is marked, though the server answered for the chat.
  assert.equal(await last.open(third), null);
  for (const change of [() => { numbered.set(a.url, 2); }, () => { shut.add(a.url); }]) {
    let go = () => {};
    const asked = new Promise<void>(reached => later.route(of('bo'), async route => { reached(); await new Promise<void>(done => { go = done; }); await route.fallback(); }));
    await withText();
    await refused.evaluateAll(all => all.forEach(one => one.remove()));
    await press.click();
    await asked;
    change();
    go();
    await refused.waitFor();
    assert.match(await refused.innerText(), /^The sign-in has changed\./);
    assert.deepEqual(await came(), []);
    numbered.delete(a.url);
    shut.delete(a.url);
    await later.unroute(of('bo'));
  }
  pass('a sign-in or a company that changed while the server was asked brings nothing');
  // The server says that one chat is not there for this sign-in, and fails for the other. The first is left out for
  // good, tab and text. The other is not known to be gone: it does not come, it is not marked, and the person is told.
  const TOLD = 'The server could not say whether 2 things of your kept workspace are still there';
  await answers('ada', 404, 'No such staff member: ada');
  await answers('bo', 503, 'Not now');
  await withText();
  await Promise.all([last.page.waitForEvent('load'), press.click()]);
  await last.ready();
  await last.page.locator('.opening-notice').getByText(TOLD, { exact: false }).waitFor();
  assert.deepEqual(await last.tabs(), []);
  assert.ok(!(await last.kept()).some(([key, value]) => key.startsWith('server:A1:') && /workspace:(layout|unsent):/.test(key) && value.includes('chat/@')), 'nothing of either chat was brought');
  // It is told to that person alone. Here the same happens again, and the server takes the sign-in no longer as the page
  // starts: another account signs in in the same tab, and is told nothing of it. Nor is the first, after that.
  assert.equal(await last.open(third), null);
  await withText();
  last.page.once('framenavigated', () => { ended.add(a.url); });
  await Promise.all([last.page.waitForEvent('load'), press.click()]);
  await last.page.getByLabel('Password').waitFor();
  ended.delete(a.url);
  assert.match(await last.page.evaluate(() => sessionStorage.getItem('headcount:say') ?? ''), /2 things/, 'it waits to be said');
  await last.signIn(a.other);
  await last.settled();
  assert.equal(await last.page.locator('.opening-notice').count(), 0);
  assert.doesNotMatch(await last.page.locator('body').innerText(), /kept workspace|could not say/i);
  assert.equal(await last.page.evaluate(() => sessionStorage.getItem('headcount:say')), null, 'it is not kept for later');
  await last.again();
  await last.settled();
  assert.equal(await last.page.locator('.opening-notice').count(), 0);
  await later.unroute(of('ada'));
  await later.unroute(of('bo'));
  // Once the server can say, what it could not say of comes, and what it said was gone does not.
  assert.equal(await last.open(third), null);
  await last.bring({ text: true });
  await last.shows([a.bo]);
  await last.chat(a.bo);
  await last.holds('For a chat that stayed');
  await last.chat(a.ada);
  await last.settled();
  assert.equal(await last.message.inputValue(), '');
  pass('what the company no longer has is left out, and what the server could not say of comes when it can');

  assert.deepEqual(problems, [], 'no page error');
} finally {
  await browser.close();
  hosted.close();
  await a.close(); await b.close();
  await files.close();
  if (allowedBefore === undefined) delete process.env.HARNESS_ALLOWED_ORIGINS; else process.env.HARNESS_ALLOWED_ORIGINS = allowedBefore;
}
