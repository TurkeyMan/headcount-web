// The settings page that brings the server to another version, in a real browser. The company is read from Serve; what
// is said of updates, and the restarts, are played here, as only a server installed as a service has them.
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
const files = await startFileServer(webDir), shots = process.env.SCAFFOLD_SHOTS;
const root = mkdtempSync(join(tmpdir(), 'headcount-server-update-')), authDb = join(root, 'auth.db');
const h = new Harness(new DB(new CompanyContext(join(root, 'company'), 'fixture')));
h.definePosition({ slug: 'manager', title: 'Manager', can_manage: true });
const operator = h.hire({ handle: 'operator', name: 'Olive Operator', kind: 'human', position: 'manager' });
registerCompany(h.db, { name: 'Fixture Company', owner: operator.handle });
const allowedBefore = process.env.HARNESS_ALLOWED_ORIGINS;
process.env.HARNESS_ALLOWED_ORIGINS = files.origin;
let web: ReturnType<typeof startWeb> | undefined;
const browser = await chromium.launch({ executablePath: process.env.WEB_BOOT_CHROMIUM });
try {
  await new Promise<void>(onListening => { web = startWeb(h, { me: operator.handle, companies: openWebCompanies(h, operator.handle, undefined), authDb, port: 0, publicOrigin: '', onListening }); });
  const login = await seedFixtureLogin(authDb, [{ company_id: 'fixture', staff_id: operator.id }]);
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } }), problems: string[] = [];
  page.on('pageerror', error => problems.push(String(error)));

  // The server, as this page sees it: what it says, what was asked of it, and whether it is there at all.
  const idle = { service: true, version: '0.1.0', trying: false, staged: null, previous: null, rejected: null, doing: null, error: null, checked_at: null, latest: null };
  let said: Record<string, unknown> = { ...idle }, up = true, working = 2, refusal: string | null = null;
  const silent = new Set<string>();   // what is taken in and never answered
  const asked: { path: string; body: unknown; type: string | undefined }[] = [], headers = { 'access-control-allow-origin': files.origin };
  await page.route(/\/api\/serve\/(update|restart)/, async route => {
    const request = route.request(), path = new URL(request.url()).pathname.replace('/api/serve/', ''), type = request.headers()['content-type'];
    if (!up) return route.abort('connectionrefused');
    // The page a server hosts itself is refused a plain read.
    if (request.method() !== 'POST') return route.fulfill({ status: 403, headers, json: { error: 'Cross-origin request refused' } });
    if (path === 'update' && silent.has(path)) return;
    if (path !== 'update') {
      asked.push({ path, type, body: type === 'application/octet-stream' ? request.postDataBuffer() : request.postDataJSON() });
      if (refusal) return route.fulfill({ status: 400, headers, json: { error: refusal } });
      if (silent.has(path)) return;
      if (path === 'restart') return route.fulfill({ headers, json: { interrupted: Array(working).fill({}), queued: [] } });
      if (path === 'update/check') said = { ...said, doing: 'Looking for a new version' };
      if (path === 'update/install') said = { ...said, doing: 'Fetching version 0.2.0' };
      if (path === 'update/upload') said = { ...said, doing: 'Unpacking the archive' };
      if (path === 'update/automatic') { const { mode } = request.postDataJSON(); said = { ...said, automatic: mode, restart: mode === 'install' && said.staged ? { version: said.staged, at_latest: new Date(Date.now() + 3_600_000).toISOString() } : null }; }
      if (path === 'update/back') said = { ...said, staged: said.previous, previous: null };
    }
    return route.fulfill({ headers, json: said });
  });
  const settings = page.locator('.settings'), row = (key: string) => settings.locator(`.setting[data-key="${key}"]`), entry = settings.locator('nav').getByRole('button', { name: 'Updates', exact: true });
  const open = async () => { await page.getByRole('button', { name: 'Settings', exact: true }).click(); await settings.waitFor(); };
  /** Presses a button twice, as an impatient hand does. */
  const twice = (key: string, name: string) => row(key).getByRole('button', { name }).evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
  const times = (path: string) => asked.filter(one => one.path === path && !(one.body as any)?.dry_run).length;
  const shot = async (name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };

  await page.goto(files.origin + '/app/');
  await page.getByLabel('Serve address').fill(web!.url);
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByLabel('Name').fill(login.login);
  await page.getByLabel('Password').fill(login.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.locator('.company-mark').waitFor();
  const gear = page.locator('.rail').getByRole('button', { name: 'Settings', exact: true }), dot = gear.locator('.news');

  // Opened, it looks for a new version by itself, once.
  await open();
  await entry.click();
  await row('doing').getByText('Looking for a new version').waitFor();
  said = { ...idle, checked_at: new Date().toISOString(), latest: { version: '0.2.0', newer: true, published_at: '2026-12-20T10:00:00Z', page: 'https://github.example/release' } };
  await row('install').getByText('Version 0.2.0 is out').waitFor();
  await row('version').getByText('Version 0.1.0 is running').waitFor();
  assert.deepEqual(asked.map(one => one.path), ['update/check']);
  assert.equal(await row('automatic').count(), 0, 'a server that does not know of it');
  assert.equal(await row('install').getByRole('link', { name: 'What is new' }).getAttribute('href'), 'https://github.example/release');
  await shot('u1-found');
  pass('the page says what runs and what there is');

  // Installing puts it in place and stops nothing. Restarting is asked for apart, and says what it interrupts.
  await row('install').getByRole('button', { name: 'Install' }).click();
  await row('doing').getByText('Fetching version 0.2.0').waitFor();
  assert.deepEqual(asked.at(-1)!.body, { version: '0.2.0' });
  assert.equal(await row('file').count(), 0, 'one thing at a time');
  said = { ...said, doing: null, staged: '0.2.0' };
  await settings.getByText('Version 0.2.0 is ready').waitFor();
  assert.equal(await row('install').count(), 0);
  assert.ok(!asked.some(one => one.path === 'restart'));
  await row('restart').getByRole('button', { name: 'Restart' }).click();
  await row('restart').getByRole('button', { name: 'Not now' }).click();
  await row('restart').getByRole('button', { name: 'Restart' }).click();
  await row('restart').getByText('Restart now? 2 agents are working, and will be stopped and started again.').waitFor();
  await shot('u2-ready');
  assert.deepEqual(asked.at(-1)!.body, { dry_run: true });
  await row('restart').getByRole('button', { name: 'Restart' }).click();
  await row('doing').getByText('Restarting into version 0.2.0').waitFor();
  assert.deepEqual(asked.at(-1)!.body, { dry_run: false });
  // The server is away for a moment, which is not a failure. Then the version is on trial, and kept.
  up = false;
  await page.waitForTimeout(2500);
  assert.equal(await row('doing').isVisible(), true);
  assert.equal(await settings.getByText('Could not read this').count(), 0);
  assert.equal(await settings.getByRole('button', { name: 'Look again' }).count(), 0);
  await shot('u3-restarting');
  said = { ...said, version: '0.2.0', staged: null, trying: true, previous: '0.1.0', latest: null };
  up = true;
  await row('version').getByText('It is on trial').waitFor();
  await row('version').getByText('If it fails, version 0.1.0 comes back.').waitFor();
  said = { ...said, trying: false };
  await row('version').getByText('It has passed its trial and is kept').waitFor();
  await shot('u4-kept');
  pass('a version is installed, restarted into when the person says, and kept after its trial');

  // One that is given up says so, and the version before runs.
  await row('back').getByRole('button', { name: 'Go back' }).click();
  await settings.getByText('Version 0.1.0 is ready').waitFor();
  working = 0;
  await row('restart').getByRole('button', { name: 'Restart' }).click();
  await row('restart').getByText('Restart now? No agent is working.').waitFor();
  await row('restart').getByRole('button', { name: 'Restart' }).click();
  await row('doing').getByText('Restarting into version 0.1.0').waitFor();
  said = { ...said, staged: null, previous: null, rejected: '0.1.0' };
  await row('rejected').getByText('Version 0.1.0 was given up').waitFor();
  await row('rejected').getByText('version 0.2.0 came back').waitFor();
  pass('going back is an update like any other, and one that fails is said');

  // An archive is sent as it is. What goes wrong is said, and can be tried again.
  const bytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
  const choose = async () => { const picking = page.waitForEvent('filechooser'); await row('file').getByRole('button', { name: 'Choose a file…' }).click(); await (await picking).setFiles({ name: 'headcount-0.3.0.tar.gz', mimeType: 'application/gzip', buffer: bytes }); };
  await choose();
  await row('doing').getByText('Unpacking the archive').waitFor();
  assert.equal(asked.at(-1)!.type, 'application/octet-stream');
  assert.deepEqual(asked.at(-1)!.body, bytes);
  said = { ...said, doing: null, error: 'The archive holds no server for this system.' };
  await row('error').getByText('The archive holds no server for this system.').waitFor();
  refusal = 'Version 0.3.0 is still being tried.';
  await choose();
  await settings.getByRole('alert').getByText(refusal).waitFor();
  refusal = null;
  assert.equal(await row('file').getByRole('button', { name: 'Choose a file…' }).isEnabled(), true);
  pass('an archive from this computer is installed; a refusal is said');

  const checks = times('update/check'), installs = times('update/install');
  // What is under way is shown before it is answered, and nothing else can be asked for until then.
  said = { ...said, error: null, rejected: null, previous: '0.1.0', latest: { version: '0.3.0', newer: true } };
  await twice('version', 'Look again');
  await row('doing').getByText('Looking for a new version').waitFor();
  assert.equal(times('update/check'), checks + 1);
  said = { ...said, doing: null };
  await row('install').getByText('Version 0.3.0 is out').waitFor();
  silent.add('update/install');
  await twice('install', 'Install');
  const others = settings.locator('.settings-section .act button');
  assert.deepEqual(await others.evaluateAll(all => all.map(one => [one.textContent, (one as HTMLButtonElement).disabled])), [['Look again', true], ['Install', true], ['Choose a file…', true], ['Go back', true]]);
  await page.waitForTimeout(1500);
  assert.equal(await others.evaluateAll(all => all.every(one => (one as HTMLButtonElement).disabled)), true, 'nor once it has been read again');
  assert.equal(times('update/install'), installs + 1);
  said = { ...said, staged: '0.3.0' };   // it was heard all the same
  await settings.getByText('Version 0.3.0 is ready').waitFor();
  await settings.getByRole('alert').getByText('No answer came in time.').waitFor({ timeout: 20_000 });
  pass('one change is sent, however often it is pressed, and one left unanswered is said');

  // A server going down may leave its answers hanging: to the restart, and to being read.
  const restarts = times('restart');
  await row('restart').getByRole('button', { name: 'Restart' }).click();
  await row('restart').getByText('Restart now?').waitFor();
  silent.add('restart').add('update');
  await twice('restart', 'Restart');
  await row('doing').getByText('Restarting into version 0.3.0').waitFor({ timeout: 1000 });
  await page.waitForTimeout(3000);   // a reading is hanging by now
  silent.clear();
  said = { ...said, version: '0.3.0', staged: null, trying: true, previous: '0.2.0', latest: null };
  await row('version').getByText('It is on trial').waitFor({ timeout: 15_000 });
  assert.equal(times('restart'), restarts + 1);
  said = { ...said, trying: false };
  await row('version').getByText('It has passed its trial and is kept').waitFor();
  pass('a restart is shown and followed though neither it nor the first reading is answered');

  // One that is refused leaves the server as it was.
  await row('back').getByRole('button', { name: 'Go back' }).click();
  await row('restart').getByRole('button', { name: 'Restart' }).click();
  await row('restart').getByText('Restart now?').waitFor();
  refusal = 'Only an administrator may restart the server.';
  await row('restart').getByRole('button', { name: 'Restart' }).click();
  await settings.getByRole('alert').getByText(refusal).waitFor();
  assert.equal(await row('restart').getByRole('button', { name: 'Restart' }).isEnabled(), true);
  refusal = null;
  pass('a refused restart is said, and can be asked for again');

  // The server may do it by itself. Whoever runs it sees a new version without opening the page.
  said = { ...idle, version: '0.3.0', checked_at: new Date().toISOString(), latest: { version: '0.4.0', newer: true }, automatic: 'tell', restart: null };
  await page.reload();
  await dot.waitFor();
  assert.equal(await gear.getAttribute('title'), 'Settings. Version 0.4.0 of the server is out');
  await open();
  const listed = settings.locator('nav button[title="Version 0.4.0 of the server is out"]');
  await listed.locator('.news').waitFor();
  await shot('u5-news');
  await listed.click();
  await row('install').getByRole('button', { name: 'Install' }).click();
  await row('doing').waitFor();
  said = { ...said, doing: null, staged: '0.4.0' };
  await settings.getByText('It runs once the server is restarted.').waitFor();
  const mode = row('automatic').getByRole('combobox'), marked = (news: string | null) => page.waitForFunction(([news, title]) => document.querySelector('.rail-button[aria-label="Settings"]')!.getAttribute('title') === title
    && [...document.querySelectorAll<HTMLElement>('.settings nav .row')].some(one => one.textContent === 'Updates' && one.title === news && Boolean(one.querySelector('.news')) === Boolean(news)), [news ?? '', ['Settings', ...(news ? [news] : [])].join('. ')], { timeout: 4000 });
  await marked('Version 0.4.0 of the server is ready');
  assert.equal(await mode.inputValue(), 'tell');
  await mode.selectOption('install');
  await settings.getByRole('button', { name: 'Save' }).click();
  await settings.getByText(/The server restarts into it by itself as soon as no agent is working, and .+ at the latest\./).waitFor();
  assert.deepEqual(asked.at(-1), { path: 'update/automatic', type: 'application/json', body: { mode: 'install' } });
  await shot('u6-planned');
  await marked('The server will restart into version 0.4.0');
  // A question stays while the page is read again.
  await row('restart').getByRole('button', { name: 'Restart' }).click();
  await row('restart').getByText('Restart now?').waitFor();
  await page.waitForTimeout(5500);
  assert.equal(await row('restart').getByText('Restart now?').isVisible(), true);
  await row('restart').getByRole('button', { name: 'Not now' }).click();
  await row('hold').getByRole('button', { name: 'Do not restart by itself' }).click();
  await settings.getByText('It runs once the server is restarted.').waitFor();
  assert.deepEqual(asked.at(-1)!.body, { mode: 'tell' });
  assert.equal(await mode.inputValue(), 'tell');
  await marked('Version 0.4.0 of the server is ready');
  refusal = 'Only an administrator may change this.';
  await mode.selectOption('off');
  await settings.getByRole('button', { name: 'Save' }).click();
  await settings.getByText('Not saved: ' + refusal).waitFor();
  refusal = null;
  // What was refused is still there after a reload, until it is given up.
  await page.reload();
  await settings.getByText('Your changes are still here, not saved yet').waitFor();
  assert.equal(await mode.inputValue(), 'off');
  await settings.getByRole('button', { name: 'Discard' }).click();
  assert.equal(await mode.inputValue(), 'tell');
  pass('the server updates by itself if asked to, says when, and can be held back; a new version is marked on the way there');

  // It restarts when it had planned to, and nobody here asked. While it is away that is said, and nothing old can be pressed.
  for (const works of [true, false]) {
    const planned = said = { ...idle, version: '0.4.0', checked_at: new Date().toISOString(), staged: '0.5.0', automatic: 'install', restart: { version: '0.5.0', at_latest: new Date(Date.now() + 3_600_000).toISOString() } };
    await page.reload();
    await dot.waitFor();
    await open();
    await settings.locator('nav button', { hasText: 'Updates' }).click();
    await row('hold').waitFor();
    up = false;
    await row('away').getByText('The server does not answer').waitFor({ timeout: 10_000 });
    await row('away').getByText('It was to restart into version 0.5.0').waitFor();
    await row('version').getByText('Version 0.4.0 was running').waitFor();
    assert.equal(await settings.locator('.settings-section .act button').count(), 0);
    await marked(null);
    if (works) await shot('u7-away');
    said = works ? { ...planned, version: '0.5.0', staged: null, restart: null, trying: true, previous: '0.4.0' } : { ...planned, staged: null, restart: null, rejected: '0.5.0' };
    up = true;
    if (works) {
      await row('version').getByText('It is on trial').waitFor();
      said = { ...said, trying: false };
      await row('version').getByText('It has passed its trial and is kept').waitFor();
    } else await row('rejected').getByText('Version 0.5.0 was given up').waitFor();
    assert.equal(await row('away').count(), 0);
    assert.equal(await row('file').getByRole('button').isEnabled(), true);
  }
  pass('while a planned restart is under way the server is said to be away, and what it runs is said once it is back');

  // With no agent at work it restarts as soon as it plans to, so the page never hears of a plan, and may not miss the server either.
  said = { ...idle, version: '0.5.0', checked_at: new Date().toISOString(), staged: '0.6.0', automatic: 'install', restart: null };
  await page.reload();
  await dot.waitFor();
  await open();
  await settings.locator('nav button', { hasText: 'Updates' }).click();
  await marked('The server will restart into version 0.6.0');
  await settings.getByText('The server restarts into it by itself as soon as no agent is working. It is on trial').waitFor();
  assert.equal(await row('hold').getByRole('button').isEnabled(), true);
  said = { ...said, version: '0.6.0', staged: null, trying: true, previous: '0.5.0' };
  await row('version').getByText('It is on trial').waitFor({ timeout: 10_000 });
  said = { ...said, trying: false };
  await row('version').getByText('It has passed its trial and is kept').waitFor();
  pass('a restart nobody announced is noticed too');

  // One that is not run by its service has no such page, nor one that does not know the question.
  said = { version: '0.1.0', service: false };
  for (const _ of [1, 2]) {
    const answered = page.waitForResponse(/\/api\/serve\/update$/);
    await page.reload();
    await page.locator('.company-mark').waitFor();
    await answered;
    await open();
    await settings.locator('nav').getByRole('button', { name: 'Users', exact: true }).waitFor();
    assert.equal(await entry.isVisible(), false);
    assert.equal(await dot.count(), 0);
    await settings.getByLabel('Find a setting').fill('version of the server');
    await settings.getByText('Nothing is called that.').waitFor();
    await page.unroute(/\/api\/serve\/(update|restart)/);
  }
  pass('a server that cannot update itself does not show the page');
  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  if (allowedBefore === undefined) delete process.env.HARNESS_ALLOWED_ORIGINS; else process.env.HARNESS_ALLOWED_ORIGINS = allowedBefore;
  await web?.close();
  files.close();
  h.db.raw.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
