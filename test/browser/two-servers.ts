// One page, hosted apart, used with two servers that each have a user 1 and a company "fixture": what the device keeps for
// one is never shown for the other. A server that comes to give an ID, and one that has taken its place, start with nothing.
// With two servers each is named, and the company menu leads from one to the other. With no server in reach, what is sent
// from a tab on each arrives nowhere, and later only where it was written.
import assert from 'node:assert/strict';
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
import { openWebCompanies } from '#headcount/web-companies.ts';
import { startWeb } from '#headcount/web.ts';
import { seedFixtureLogin } from '../fixtures/auth-client.ts';
import { startFileServer } from '../fixtures/file-server.ts';
import { givesId } from '../fixtures/server-id.ts';
import { webDir } from '../../tools/server-checkout.ts';

const pass = (name: string) => console.log('PASS ' + name);
const files = await startFileServer(webDir), app = files.origin + '/app/';
/**
 * A host that gives the page's files and, under /api, what the server at `behind.url` answers: to a page loaded from it,
 * it is the Serve that hosts the page.
 */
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

/**
 * A server with one company, "fixture", its first user, an agent whose name tells which server this is, and a chat
 * "Plans" of so many posts, the first chat of its company.
 */
async function serverOf(which: string, posts: number) {
  const root = mkdtempSync(join(tmpdir(), 'headcount-two-servers-')), authDb = join(root, 'auth.db');
  const h = new Harness(new DB(new CompanyContext(join(root, 'company'), 'fixture')));
  h.definePosition({ slug: 'manager', title: 'Manager', can_manage: true });
  h.definePosition({ slug: 'builder', title: 'Builder', reports_to: 'manager' });
  const operator = h.hire({ handle: 'operator', name: 'Olive Operator', kind: 'human', position: 'manager' });
  const ada = h.hire({ handle: 'ada', name: 'Ada of ' + which, kind: 'agent', position: 'builder' });
  h.hire({ handle: 'bo', name: 'Bo of ' + which, kind: 'agent', position: 'builder' });
  registerCompany(h.db, { name: 'Fixture Company', owner: operator.handle });
  const talk = h.openConversation({ by: ada.id, title: 'Plans', members: ['operator', 'bo'], message: 'Post 1 of ' + which });
  for (let post = 2; post <= posts; post++) h.post(talk, ada.id, `Post ${post} of ${which}`);
  let web: ReturnType<typeof startWeb> | undefined;
  await new Promise<void>(onListening => { web = startWeb(h, { me: operator.handle, companies: openWebCompanies(h, operator.handle, undefined), authDb, port: 0, publicOrigin: '', onListening }); });
  const login = await seedFixtureLogin(authDb, [{ company_id: 'fixture', staff_id: operator.id }]);
  return { which, url: web!.url, login, ada: 'Ada of ' + which, talk, more: () => { h.post(talk, ada.id, 'One more of ' + which); },
    /** How many messages of just these words this server has. */
    heard: (words: string) => h.db.get<{ n: number }>('SELECT COUNT(*) n FROM messages WHERE body=?', words)!.n,
    async close() { await web!.close(); h.db.raw.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3 }); } };
}
type Server = Awaited<ReturnType<typeof serverOf>>;
const a = await serverOf('A', 2), b = await serverOf('B', 5);
behind.url = a.url;
assert.equal(a.talk, b.talk, 'the chat has the same number on both');
// Both are the same to look at: user 1, company "fixture", and the same chat. What a server says of itself is given here, as
// the server these tests run is from before servers had IDs: none for A at first, and B1 for B.
const says = new Map<string, { id: string; name: string } | null>([[a.url, null], [b.url, { id: 'B1', name: 'Linux' }]]);
const browser = await chromium.launch({ executablePath: process.env.WEB_BOOT_CHROMIUM });
const problems: string[] = [];
try {
  /** A browser of its own. `many`: each server has a second company for the person, so that neither opens unasked. */
  const contextOf = async ({ many = false } = {}) => {
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    for (const server of [a, b, { url: hosted.origin }]) {
      await givesId(context, server.url, () => says.get(server.url) ?? null);
      // The other servers are asked for their companies as one opens. A page that has gone meanwhile has nobody to answer.
      if (many) await context.route(server.url + '/api/company-registry', route => (async () => {
        const response = await route.fetch();
        if (!response.ok()) return route.fulfill({ response });
        const said = await response.json();
        return route.fulfill({ response, json: { ...said, companies: [...said.companies, { id: 'other', name: 'Other Company' }] } });
      })().catch(() => {}));
    }
    return context;
  };
  /** The address of the page for a server, with the company named or not. */
  const at = (server: Server, company = 'fixture') => app + '#/' + company + '?serve=' + encodeURIComponent(server.url);
  /** A tab of the page, with what a person does in it. */
  const tabOf = async (context: BrowserContext) => {
    const page = await context.newPage();
    page.on('pageerror', error => problems.push(String(error)));
    const message = page.locator('.stack.focused').getByLabel('Message', { exact: true }), mark = page.locator('.company-mark[title^="Fixture Company"]'), password = page.getByLabel('Password');
    /** The server the page is at, by what its address names. */
    const serverAt = () => [a, b].find(one => one.url === new URLSearchParams(new URL(page.url()).hash.split('?')[1] ?? '').get('serve')) ?? a;
    // A sign-in is remembered only for a server that has an ID, so that is what is asked for; one with none lasts for the window.
    const signIn = async (server: Server) => {
      await page.getByLabel('Name').fill(server.login.login);
      await password.fill(server.login.password);
      if (says.get(server.url) && await page.getByLabel('Remember me on this device').count()) await page.getByLabel('Remember me on this device').check();
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    };
    /**
     * Waits for the company to show. Where the page asks for a sign-in first, as a window new to a server with no ID does,
     * it is given: a form whose button can be pressed asks, and one that is signing in does not.
     */
    const asks = page.locator('button[type="submit"]:not([disabled])', { hasText: 'Sign in' });
    const ready = async () => {
      await mark.or(asks).first().waitFor({ timeout: 15_000 });
      if (!await mark.count() && await asks.count()) { await signIn(serverAt()); await mark.waitFor({ timeout: 15_000 }); }
    };
    const button = (name: string) => page.getByRole('button', { name, exact: true }), settled = () => page.waitForTimeout(700);
    const tabs = () => page.locator('.tab').evaluateAll(tabs => tabs.map(tab => (tab as HTMLElement).title));
    const settings = page.locator('.settings'), plans = page.locator('.navigator .row', { hasText: 'Plans' }).first();
    return { page, message, ready, tabs, settled, signIn,
      /** Is asked which company, and takes the one there is. Where the page asks for a sign-in first, as for a server that gives another ID than the sign-in was made with, it is given. */
      choose: async () => {
        const which = page.getByRole('heading', { name: 'Choose a company' });
        await which.or(asks).first().waitFor();
        if (!await which.count()) { await signIn(serverAt()); await which.waitFor(); }
        await button('Fixture Company').click();
        await ready();
      },
      /** Loads the page anew at an address. */
      go: async (address: string) => { await page.goto('about:blank'); await page.goto(address); },
      /** Loads the page anew at the address of the company on a server the person is signed in to. */
      load: async (server: Server) => { await page.goto('about:blank'); await page.goto(at(server)); await ready(); },
      /** Waits until just these tabs are open. */
      shows: async (titles: string[]) => { for (const end = Date.now() + 8000; String(await tabs()) !== String(titles); await page.waitForTimeout(50)) if (Date.now() > end) throw new Error(`"${await tabs()}" is open, not "${titles}"`); },
      chat: async (server: Server) => { await button('Team').click(); await page.locator('.navigator .row', { hasText: server.ada }).first().click(); await message.waitFor(); },
      holds: async (words: string) => { for (const end = Date.now() + 8000; await message.inputValue() !== words; await page.waitForTimeout(50)) if (Date.now() > end) throw new Error(`"${await message.inputValue()}" is not "${words}"`); },
      /** Opens the company menu, and gives its item of a name. */
      /** Opens the company menu, which waits a moment for servers that were not asked of late, and gives its item of that name. */
      menu: async (name: string) => { await button('Company').click(); await page.getByRole('menuitem').first().waitFor(); return page.getByRole('menuitem', { name }); },
      /**
       * Opens the company menu, and gives its item for the company on another server, which says what that server is
       * called. The other servers are asked as a company opens, so the menu is opened again until it has the item.
       */
      elsewhere: async (called: string) => {
        const item = page.getByRole('menuitem').filter({ hasText: 'Switch to Fixture Company' }).filter({ hasText: called });
        for (const end = Date.now() + 10_000; ; await page.waitForTimeout(200)) {
          await button('Company').click();
          await page.getByRole('menuitem').first().waitFor();
          if (await item.count()) return item;
          if (Date.now() > end) throw new Error(`The menu has no company of ${called}: ${await page.getByRole('menuitem').allInnerTexts()}`);
          await page.keyboard.press('Escape');
        }
      },
      titled: (title: string) => page.waitForFunction(title => document.title === title, title, { timeout: 8000 }),
      hash: () => new URL(page.url()).hash,
      /** Which list shows. */
      mode: () => page.locator('.rail-button[aria-pressed="true"]').getAttribute('aria-label'),
      theme: () => page.evaluate(() => document.documentElement.dataset.theme),
      setTheme: async (theme: string) => {
        await button('Settings').first().click();
        await settings.locator('nav .row', { hasText: 'Appearance' }).click();
        await page.getByLabel('Theme').selectOption(theme);
        await settings.getByRole('button', { name: 'Close settings' }).first().click();
      },
      /** Waits until the chat "Plans" shows so many posts as not read: "2", or null for none, which is given the time to show otherwise. */
      unread: async (count: string | null) => {
        await button('Chats').click();
        await plans.waitFor();
        const shown = async () => await plans.locator('.count').count() ? plans.locator('.count').innerText() : null;
        if (count === null) await settled();
        for (const end = Date.now() + 15_000; await shown() !== count; await page.waitForTimeout(100)) if (count === null || Date.now() > end) throw new Error(`"Plans" shows ${await shown()} as not read, not ${count}`);
      },
      /** What the device keeps for the workspace, as [key, value] in the order of the keys. */
      kept: (): Promise<string[][]> => page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.includes('harness:workspace:')).sort(([one], [other]) => one < other ? -1 : 1)),
    };
  };
  const LEGACY = 'serve-user:1:harness:workspace:', ofA = `at:${a.url}:${LEGACY}`, ofB = 'server:B1:' + LEGACY;
  const hostA = new URL(a.url).host, hostB = new URL(b.url).host, named = (server: Server) => '?serve=' + encodeURIComponent(server.url);

  // 1. Signed in to both from one page, each keeps its own: what is open, what was typed and not sent, what the person
  // chose, and how far each chat was read.
  const context = await contextOf(), one = await tabOf(context);
  await one.page.goto(app);
  await one.page.getByLabel('Serve address').fill(a.url);
  await one.page.getByRole('button', { name: 'Connect' }).click();
  await one.signIn(a);
  await one.ready();
  await one.titled('Fixture Company – Headcount');   // with one server, as it was
  assert.equal(await (await one.menu('Go to')).count(), 0);
  await one.page.keyboard.press('Escape');
  await one.unread(null);
  a.more();
  await one.unread('1');
  await one.setTheme('phosphor');
  await one.chat(a);
  await one.message.fill('For A');
  await one.go(at(b));
  await one.page.getByText('This address leads to a server you have not used here.').waitFor();
  await one.page.getByRole('button', { name: 'Connect' }).click();
  await one.signIn(b);
  await one.ready();
  await one.settled();
  assert.deepEqual(await one.tabs(), [], 'nothing of the other server is open here');
  assert.deepEqual([await one.theme(), await one.mode()], ['slate', 'Attention'], 'nor is anything chosen as there');
  await one.unread(null);   // the same chat has more posts here than were read there
  await one.chat(b);
  await one.settled();
  assert.equal(await one.message.inputValue(), '', 'and nothing typed for the other is in the box of the same person here');
  await one.message.fill('For B');
  b.more(); b.more();
  await one.unread('2');
  await one.setTheme('paper');
  await one.load(a);
  await one.shows([a.ada]);
  assert.deepEqual([await one.theme(), await one.mode()], ['phosphor', 'Team']);
  await one.chat(a);
  await one.holds('For A');
  await one.unread('1');
  await one.load(b);
  await one.shows([b.ada]);
  assert.deepEqual([await one.theme(), await one.mode()], ['paper', 'Chats']);
  await one.unread('2');
  await one.chat(b);
  await one.holds('For B');
  const kept = await one.kept();
  for (const [place, typed, theme] of [[ofA, 'For A', 'phosphor'], [ofB, 'For B', 'paper']]) for (const [name, holds] of [['unsent:fixture', typed], ['layout:fixture', 'chat/@ada'], ['choices', theme], ['read:fixture', `"C-${a.talk}"`], ['company', 'fixture']])
    assert.ok(kept.some(([key, value]) => key === place + name && value.includes(holds)), `${place}${name} holds ${holds}: ` + kept.map(([key]) => key).join(', '));
  assert.deepEqual(kept.filter(([key]) => !key.startsWith(ofA) && !key.startsWith(ofB)).map(([key]) => key), [], 'the one that gives no ID by its address, the other by its ID, and nothing without a server');
  pass('two servers with the same user and company each keep their own');

  // 2. Two tabs, one on each, at the same time.
  const two = await tabOf(context);
  await two.load(a);
  await two.chat(a);
  await two.message.fill('Second tab, for A');
  await one.page.reload();
  await one.ready();
  await one.chat(b);
  await one.holds('For B');
  await two.page.reload();
  await two.ready();
  await two.chat(a);
  await two.holds('Second tab, for A');
  await two.message.fill('');   // left there, it would go to whoever opens the chat next
  await two.settled();
  await two.page.close();
  pass('tabs on different servers do not touch each other');

  // With two servers each thing says which it is of: by the name the server gives itself, else by its host. The company
  // menu leads to the other, where the company opened last there opens, and to the form for one more, which has a way back.
  await one.titled('Fixture Company · Linux – Headcount');
  assert.equal(await one.page.locator('.company-mark').getAttribute('title'), 'Fixture Company · Linux');
  const toA = await one.elsewhere(hostA);
  assert.equal(await toA.getAttribute('href'), '#/fixture' + named(a));
  assert.equal(await one.page.getByRole('menuitem', { name: 'Go to' }).count(), 0, 'a server whose companies are listed is not listed itself');
  await toA.click();
  await one.shows([a.ada]);
  await one.titled(`Fixture Company · ${hostA} – Headcount`);
  assert.equal(one.hash().replace(/^#\/fixture\/[^?]*/, '#/fixture'), '#/fixture' + named(a));
  assert.equal(await (await one.elsewhere('Linux')).getAttribute('href'), '#/fixture' + named(b));
  await one.page.getByRole('menuitem', { name: 'Another server…' }).click();
  await one.page.getByRole('heading', { name: 'Connect to Headcount' }).waitFor();
  assert.equal(await one.page.getByLabel('Serve address').inputValue(), '');
  await one.page.getByRole('button', { name: 'Back' }).click();
  await one.shows([a.ada]);
  // The way back is there still after a server that was asked for could not be reached.
  await one.page.getByRole('button', { name: 'Company', exact: true }).click();
  await one.page.getByRole('menuitem', { name: 'Another server…' }).click();
  await one.page.getByLabel('Serve address').fill('http://127.0.0.1:9');
  await one.page.getByRole('button', { name: 'Connect' }).click();
  await one.page.getByText('Could not reach a Headcount Serve at http://127.0.0.1:9.').waitFor();
  await one.page.getByRole('button', { name: 'Back' }).click();
  await one.shows([a.ada]);
  await one.titled(`Fixture Company · ${hostA} – Headcount`);
  await (await one.elsewhere('Linux')).click();
  await one.shows([b.ada]);
  await one.titled('Fixture Company · Linux – Headcount');
  await one.chat(b);
  await one.holds('For B');
  pass('with two servers each is named, and the company menu leads from one to the other');

  // 3. A's server is updated and gives an ID for the first time. From here that looks the same as another server that has
  // taken its address, so it starts with nothing, and what was kept for the address stays whole, shown to nobody.
  // The second is also what another person finds who has the same number and company on a server put at the address of
  // the first: nothing says that something was left there, and nothing brings it over.
  const stillKept = async () => JSON.stringify((await one.kept()).filter(([key]) => key.startsWith(ofA)));
  const ofAddress = await stillKept();
  assert.match(ofAddress, /For A/);
  for (const [id, typed, theme] of [['A1', 'For the updated', 'midnight'], ['A2', 'For the one in its place', 'ice']]) {
    says.set(a.url, { id, name: '' });
    // The sign-in was made with a server that gave no ID, or another: it is forgotten, and the person is told before they give a password.
    // The server is slow to say who is signed in. Nothing of a company is asked of it meanwhile, nor once it has said.
    let companies = 0;
    const counted = (request: { url(): string }) => { if (request.url().startsWith(a.url + '/api/compan')) companies++; };
    await one.page.goto('about:blank');   // what the page before still asked is not counted
    one.page.on('request', counted);
    await one.page.route(a.url + '/api/auth/me', async route => { await new Promise(done => setTimeout(done, 500)); await route.fallback(); });
    await one.page.goto(at(a));
    await one.page.getByText('The server at this address is not the one you were signed in to, so that sign-in was forgotten.', { exact: false }).waitFor();
    await one.settled();
    assert.equal(companies, 0, id + ': no company was asked for');
    one.page.off('request', counted);
    await one.page.unroute(a.url + '/api/auth/me');
    await one.signIn(a);
    await one.ready();
    await one.settled();
    assert.deepEqual(await one.tabs(), [], id + ': nothing is open');
    assert.deepEqual([await one.theme(), await one.mode()], ['slate', 'Attention'], id + ': nothing is chosen');
    await one.unread(null);   // one post of the chat was not read at the address
    await one.chat(a);
    await one.settled();
    assert.equal(await one.message.inputValue(), '', id + ': nothing typed before is in the box');
    await one.message.fill(typed);
    await one.setTheme(theme);
    await one.settled();
    assert.equal(await stillKept(), ofAddress, id + ': what was kept for the address is as it was');
    const own = `server:${id}:${LEGACY}`, now = await one.kept();
    for (const [name, holds] of [['unsent:fixture', typed], ['choices', theme], ['read:fixture', `"C-${a.talk}"`], ['company', 'fixture']])
      assert.ok(now.some(([key, value]) => key === own + name && value.includes(holds)), `${id}: ${name} is kept for this server`);
  }
  // Each of them finds its own again, and a program from before IDs, started again there, what the address had.
  says.set(a.url, { id: 'A1', name: '' });
  await one.load(a);
  assert.equal(await one.theme(), 'midnight');
  await one.chat(a);
  await one.holds('For the updated');
  says.set(a.url, null);
  await one.load(a);
  await one.shows([a.ada]);
  assert.equal(await one.theme(), 'phosphor');
  await one.chat(a);
  await one.holds('For A');
  await one.unread('1');
  pass('a server that gives an ID for the first time, or has taken an address, starts with nothing and loses nothing');

  // 4. The company opened last is kept in the same way: it is not taken for that of another server, nor of one that
  // gives an ID for the first time at the same address. Here each server has two companies, so none opens unasked.
  await one.load(b);   // so that nothing of A is held by a window
  const before = (await one.kept()).filter(([key]) => key.startsWith(ofA) && !/:(read:fixture|company)$/.test(key)).map(([key, value]) => [LEGACY + key.slice(ofA.length), value]);
  await context.close();
  const many = await contextOf({ many: true }), lone = await tabOf(many);
  await lone.page.goto(files.origin + '/nothing');   // of the same origin, and not the page itself
  await lone.page.evaluate(() => localStorage.setItem('headcount:company', 'fixture'));   // as a page before this noted it, with nothing else to say whose it is
  await lone.page.goto(app);
  await lone.page.getByLabel('Serve address').fill(a.url);
  await lone.page.getByRole('button', { name: 'Connect' }).click();
  await lone.signIn(a);
  await lone.choose();
  await lone.go(at(a, ''));
  await lone.ready();
  says.set(a.url, { id: 'A1', name: '' });
  await lone.go(at(a, ''));
  await lone.choose();
  await lone.go(at(a, ''));
  await lone.ready();
  says.set(a.url, null);
  await lone.go(at(b, ''));
  await lone.page.getByRole('button', { name: 'Connect' }).click();
  await lone.signIn(b);
  await lone.choose();
  await lone.go(at(a, ''));
  await lone.ready();
  await lone.go(at(a, 'nowhere'));   // an address that names a company is never answered with another
  await lone.page.getByText('There is no company “nowhere” here that you may open.').waitFor();
  await many.close();
  pass('the company opened last is kept for each server, and an address that names one is followed');

  // 5. What a page kept before it told servers apart has no server on it. It is the server's that hosts the page, where
  // the person never chose another there: the page can have used no other then. Everywhere else it is nobody's. The
  // servers have two companies here too, so that the company noted then shows whether it is taken up.
  const READ = 'headcount:readUpTo:Fixture Company', read = JSON.stringify({ 'C-0': 0, 'C-999': 5 });
  const readFor = (kept: string[][], place: string) => JSON.parse(kept.find(([key]) => key === place + 'read:fixture')?.[1] ?? '{}')['C-999'];
  /**
   * A browser as the page before this left it at `origin`: what it kept under no server, and the servers the person chose
   * there. `own`: the server that the file beside a page hosted apart names.
   */
  const earlier = async (origin: string, chosen: Server[], own: Server | null = null) => {
    const context = await contextOf({ many: true }), tab = await tabOf(context);
    if (own) await context.route(app + 'server.json', route => route.fulfill({ json: { address: own.url } }));
    await tab.page.goto(origin + '/nothing');   // of the same origin, and not the page itself
    await tab.page.evaluate(([entries, chosen, read]) => {
      for (const [key, value] of [...entries as string[][], read as string[], ['headcount:company', 'fixture']]) localStorage.setItem(key, value);
      if (!(chosen as string[]).length) return;
      localStorage.setItem('headcount:serve', (chosen as string[]).at(-1)!);
      localStorage.setItem('headcount:serves', JSON.stringify(chosen));
    }, [before, chosen.map(server => server.url), [READ, read]] as const);
    return { context, tab, settled: () => tab.page.evaluate(() => localStorage.getItem('headcount:before')) };
  };
  /** Nothing of then shows, and all of it is where it was. */
  const untouched = async (tab: Awaited<ReturnType<typeof tabOf>>, server: Server, place: string) => {
    await tab.settled();
    assert.deepEqual(await tab.tabs(), []);
    assert.equal(await tab.theme(), 'slate');
    await tab.chat(server);
    await tab.settled();
    assert.equal(await tab.message.inputValue(), '');
    const kept = await tab.kept();
    assert.deepEqual(kept.filter(([key]) => key.startsWith('serve-user:')), before, 'untouched');
    assert.equal(readFor(kept, place), undefined);
    assert.equal(await tab.page.evaluate(key => localStorage.getItem(key), READ), read);
  };
  const ofHost = `at:${hosted.origin}:${LEGACY}`, ofOther = `at:${b.url}:${LEGACY}`, hostPage = hosted.origin + '/app/', nobodys = JSON.stringify({ of: null });
  // The Serve that hosts the page, and no other chosen: all of it is there, and is kept for that server from now on.
  const alone = await earlier(hosted.origin, []);
  await alone.tab.go(hostPage);
  await alone.tab.signIn(a);
  await alone.tab.ready();   // the company noted then is opened, unasked
  await alone.tab.shows([a.ada]);
  assert.equal(await alone.tab.theme(), 'phosphor');
  await alone.tab.chat(a);
  await alone.tab.holds('For A');
  assert.deepEqual((await alone.tab.kept()).filter(([key]) => !key.startsWith(ofHost)).map(([key]) => key), [], 'it is kept for that server now');
  assert.equal(readFor(await alone.tab.kept(), ofHost), 5, 'with what had been read');
  assert.equal(await alone.settled(), JSON.stringify({ of: '' }));
  await alone.context.close();
  // Where the person chose another server on that page, it can be either's: it shows for neither, and stays as it is.
  // Here neither server gives an ID, and what was kept fits both.
  says.set(b.url, null);
  const chose = await earlier(hosted.origin, [b]);
  await chose.tab.go(hostPage);   // which leads to the one chosen
  await chose.tab.signIn(b);
  await chose.tab.choose();
  await untouched(chose.tab, b, ofOther);
  assert.equal(await chose.settled(), nobodys);
  await chose.tab.go(hostPage + '#/?serve=' + encodeURIComponent(hosted.origin));   // the page's own, which is not asked about
  await chose.tab.signIn(a);
  await chose.tab.choose();
  await untouched(chose.tab, a, ofHost);
  await chose.context.close();
  // A page hosted apart has used the server the person chose, or the one a file beside it named, and no more is known.
  const apart = await earlier(files.origin, [a]);
  await apart.tab.go(at(a, ''));
  await apart.tab.signIn(a);
  await apart.tab.choose();
  await untouched(apart.tab, a, ofA);
  assert.equal(await apart.settled(), nobodys);
  await apart.context.close();
  const beside = await earlier(files.origin, [], a);
  await beside.tab.go(app);
  await beside.tab.signIn(a);
  await beside.tab.choose();
  await untouched(beside.tab, a, ofA);
  assert.equal(await beside.settled(), nobodys);
  await beside.context.close();
  // A start that cannot learn whether a Serve hosts the page settles nothing, and shows nothing of then: here the person
  // is asked for a server, and names the other. The next start can tell that one was chosen.
  const unsure = await earlier(hosted.origin, []);
  let fails = 1;
  await unsure.context.route(hosted.origin + '/api/auth/status', route => fails-- > 0 ? route.abort() : route.continue());
  await unsure.tab.go(hostPage);
  await unsure.tab.page.getByLabel('Serve address').fill(b.url);
  await unsure.tab.page.getByRole('button', { name: 'Connect' }).click();
  await unsure.tab.signIn(b);
  await unsure.tab.choose();
  await untouched(unsure.tab, b, ofOther);
  assert.equal(await unsure.settled(), null, 'it is not settled by a start that could not tell');
  await unsure.tab.go(hostPage);
  await unsure.tab.ready();
  await unsure.tab.shows([b.ada]);   // what was opened here since, and no more
  await unsure.tab.settled();
  assert.equal(await unsure.tab.message.inputValue(), '');
  assert.deepEqual((await unsure.tab.kept()).filter(([key]) => key.startsWith('serve-user:')), before, 'untouched');
  assert.equal(await unsure.settled(), nobodys);
  await unsure.context.close();
  says.set(b.url, { id: 'B1', name: 'Linux' });
  pass('what was kept before goes to the server that hosts the page where no other was chosen, and to none elsewhere');

  // 6. A page may have a server of its own, here by the server.json beside it. Once the person chose another, an address
  // that names no server is for that one, so the page's own is named in its addresses, and is not asked about. Gone back
  // to from the menu, it is the one chosen last again.
  const own = await contextOf(), home = await tabOf(own);
  await own.route(app + 'server.json', route => route.fulfill({ json: { address: a.url } }));
  await home.page.goto(app);
  await home.signIn(a);
  await home.ready();
  assert.equal(home.hash(), '#/fixture');
  // The way back from another server is there until the person is signed in to it, and leads to the server they were on,
  // though the other answered and is the one chosen last by then.
  await (await home.menu('Another server…')).click();
  await home.page.getByLabel('Serve address').fill(b.url);
  await home.page.getByRole('button', { name: 'Connect' }).click();
  await home.page.getByLabel('Password').waitFor();
  await home.page.getByRole('button', { name: 'Use a different Serve' }).click();
  await home.page.getByRole('button', { name: 'Back' }).click();
  await home.titled(`Fixture Company · ${hostA} – Headcount`);
  assert.equal(home.hash(), '#/fixture');
  await home.page.reload();
  await home.titled(`Fixture Company · ${hostA} – Headcount`);
  assert.equal(home.hash(), '#/fixture');
  await (await home.menu('Another server…')).click();
  await home.page.getByLabel('Serve address').fill(b.url);
  await home.page.getByRole('button', { name: 'Connect' }).click();
  await home.signIn(b);
  await home.ready();
  await home.titled('Fixture Company · Linux – Headcount');
  assert.equal(home.hash(), '#/fixture' + named(b));
  assert.equal(await (await home.elsewhere(hostA)).getAttribute('href'), '#/fixture' + named(a));
  await home.page.keyboard.press('Escape');
  await home.go(app);
  await home.ready();
  await home.titled('Fixture Company · Linux – Headcount');
  await home.go(app + '#/' + named(a));   // as the menu's link opens it in a new tab
  await home.ready();
  await home.titled(`Fixture Company · ${hostA} – Headcount`);
  assert.equal(home.hash(), '#/fixture' + named(a));
  await home.page.reload();
  await home.ready();
  await home.titled(`Fixture Company · ${hostA} – Headcount`);
  await (await home.elsewhere('Linux')).click();
  await home.titled('Fixture Company · Linux – Headcount');
  assert.equal(home.hash(), '#/fixture' + named(b));
  await (await home.elsewhere(hostA)).click();
  await home.titled(`Fixture Company · ${hostA} – Headcount`);
  assert.equal(home.hash(), '#/fixture');
  await home.go(app);
  await home.ready();
  await home.titled(`Fixture Company · ${hostA} – Headcount`);
  pass('the page\'s own server can be gone back to after another was chosen');

  // 7. A server the person chose can be left: they are signed out of it, and it is no longer among theirs. The page goes to
  // its own server, which has no such way out. An address that names the server that was left asks before it leads there.
  assert.equal(await (await home.menu('Leave this server')).count(), 0, 'the page\'s own server can be left');
  await home.page.keyboard.press('Escape');
  await (await home.elsewhere('Linux')).click();
  await home.titled('Fixture Company · Linux – Headcount');
  await (await home.menu('Leave this server')).click();
  await home.ready();
  assert.equal(home.hash(), '#/fixture');
  await home.settled();
  await home.menu('Sign out');
  const after = await home.page.getByRole('menuitem').allInnerTexts();
  assert.ok(after.length > 0 && !after.some(item => /Linux|Go to|Leave this server/.test(item)), `the server that was left is still in the menu: ${after}`);
  await home.page.keyboard.press('Escape');
  await home.go(app + '#/fixture' + named(b));
  await home.page.getByRole('heading', { name: 'Connect to Headcount' }).waitFor();
  await home.page.getByRole('button', { name: 'Connect' }).click();
  await home.page.getByLabel('Password').waitFor();
  await own.close();
  pass('a server that was chosen can be left, and is then asked for like one never used');

  // 8. A tab on each server, and then no server can be reached. What is sent meanwhile arrives nowhere: it comes back to
  // the box it was written in, and the page says that it may not have been sent. It is kept for its own server. Once the
  // servers answer again nothing sends it unasked, and sent again by the person it goes to the server of its tab alone.
  // Each chat has a message already: the first one to a person asks the server who they are, and is not sent where that fails.
  const cut = await contextOf(), onA = await tabOf(cut), onB = await tabOf(cut);
  await onA.page.goto(app);
  await onA.page.getByLabel('Serve address').fill(a.url);
  await onA.page.getByRole('button', { name: 'Connect' }).click();
  await onA.signIn(a);
  await onA.ready();
  await onB.go(at(b));
  await onB.page.getByText('This address leads to a server you have not used here.').waitFor();
  await onB.page.getByRole('button', { name: 'Connect' }).click();
  await onB.signIn(b);
  await onB.ready();
  await onA.chat(a);
  await onB.chat(b);
  const written = [[onA, 'Offline, for A', 'Before, for A'], [onB, 'Offline, for B', 'Before, for B']] as const;
  const heard = () => [a, b].map(server => written.map(([, words]) => server.heard(words)));
  for (const [tab, , before] of written) {
    await tab.message.fill(before);
    await tab.message.press('Enter');
    await tab.page.locator('.message:not(.sending)', { hasText: before }).waitFor({ timeout: 15_000 });
  }
  await cut.setOffline(true);
  for (const [tab, words] of written) {
    await tab.message.fill(words);
    await tab.message.press('Enter');
    await tab.page.getByText('This may not have been sent. Check the chat before sending it again.').waitFor({ timeout: 15_000 });
    await tab.holds(words);
  }
  await onA.settled();
  const offline = await onA.kept();
  for (const [place, own, others] of [[ofA, 'Offline, for A', 'Offline, for B'], [ofB, 'Offline, for B', 'Offline, for A']]) {
    assert.ok(offline.some(([key, value]) => key === place + 'unsent:fixture' && value.includes(own)), `${place} keeps "${own}": ` + offline.map(([key]) => key).join(', '));
    assert.ok(!offline.some(([key, value]) => key.startsWith(place) && value.includes(others)), `${place} keeps nothing of "${others}"`);
  }
  assert.deepEqual(heard(), [[0, 0], [0, 0]], 'nothing arrives while no server can be reached');
  await cut.setOffline(false);
  await onA.page.waitForTimeout(3000);   // time enough for a page that sends again by itself to have done so
  assert.deepEqual(heard(), [[0, 0], [0, 0]], 'nothing is sent again without the person');
  for (const [tab, words] of written) {
    await tab.holds(words);
    await tab.message.press('Enter');
    await tab.page.locator('.message:not(.sending)', { hasText: words }).waitFor({ timeout: 15_000 });
  }
  assert.deepEqual(heard(), [[1, 0], [0, 1]], 'each message went to the server of its tab, and not to the other');
  await cut.close();
  pass('sent with no server in reach, a message arrives nowhere, and later only at the server it was written for');

  assert.deepEqual(problems, [], 'no page error');
} finally {
  await browser.close();
  hosted.close();
  await a.close(); await b.close();
  await files.close();
  if (allowedBefore === undefined) delete process.env.HARNESS_ALLOWED_ORIGINS; else process.env.HARNESS_ALLOWED_ORIGINS = allowedBefore;
}
