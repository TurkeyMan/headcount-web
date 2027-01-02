// The app running a server of its own: started from its first page, set up, stopped with the app and there again after.
// Needs the real program of the server, whose path is given in HEADCOUNT_OWN_SERVER.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { closing, companyList, driveApp, serve, signIn, team, written } from './driver.ts';

const program = process.env.HEADCOUNT_OWN_SERVER, shots = process.env.SCAFFOLD_SHOTS;
assert.ok(program && existsSync(program), 'HEADCOUNT_OWN_SERVER must lead to the program of the server');
const pass = (name: string) => console.log('PASS ' + name);
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'headcount-own-app-')));
// No one is signed in to a model for the server it starts, whoever is on this machine.
for (const maker of ['claude', 'codex']) mkdirSync(join(root, maker));
const driven = driveApp(join(root, 'profile'), { HEADCOUNT_OWN_SERVER: program, CLAUDE_CONFIG_DIR: join(root, 'claude'), CODEX_HOME: join(root, 'codex') });
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
const folder = join(root, 'my companies', 'Headcount'), log = () => readFileSync(join(folder, 'server.log'), 'utf8');
const address = () => /^Headcount is answering at (\S+)/m.exec(log())![1];
const answers = (url: string) => fetch(url + '/api/auth/status').then(() => true, () => false);
const until = async (wanted: () => unknown, what: string) => { for (let tries = 0; !await wanted(); tries++) { assert.ok(tries < 200, what); await new Promise(done => setTimeout(done, 50)); } };
const opened = async (act: () => Promise<unknown>): Promise<Page> => { const [page] = await Promise.all([driven.app.waitForEvent('window'), act()]); page.setDefaultTimeout(9000); return page; };
const list = companyList(() => driven.app);
// With another server in use beside the app's own, the list may be the app's own menu.
const account = async (page: Page, item: string) => { if (await list.open(page)) { await list.pick(item); await list.close(); } else await page.getByRole('menuitem', { name: item, exact: true }).click(); };
/** How often the server said that it answers: once for each time it was started. */
const starts = () => log().match(/^Headcount is answering at /gm)?.length ?? 0;
const remote = await serve(join(root, 'remote'), 'south', 'Bo');
const pickFolder = (path: string | null) => driven.app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: !path, filePaths: path ? [path] : [] }); }, path);

try {
  let page = await driven.open();
  await page.getByRole('heading', { name: 'On this computer' }).waitFor();
  mkdirSync(join(root, 'theirs')); writeFileSync(join(root, 'theirs', 'auth.db'), '');
  await pickFolder(join(root, 'theirs'));
  await page.getByRole('button', { name: 'Change folder…' }).click();
  await page.getByRole('alert').getByText('holds the data of another server').waitFor();
  mkdirSync(join(root, 'my companies')); writeFileSync(join(root, 'my companies', 'letter.txt'), '');
  await pickFolder(join(root, 'my companies'));
  await page.getByRole('button', { name: 'Change folder…' }).click();
  await page.getByText(folder).waitFor();
  await shot(page, 'o1-choose');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('heading', { name: 'Set up Headcount' }).waitFor();
  await page.getByLabel('Company').fill('North Works');
  await page.getByLabel('Your name').fill('Zoë Quill');
  await page.locator('input[name=password]').fill('long enough for this');
  await page.getByRole('button', { name: 'Set up' }).click();
  await page.locator('.company-mark[title="North Works"]').waitFor();
  await shot(page, 'o2-workspace');
  const first = address();
  assert.ok(await answers(first));
  pass('a server started from the first page is set up, and the workspace opens');

  // Closing the window ends the app, and the server with it, in its own time.
  const ended = new Promise(done => driven.app.process().once('exit', done));
  await driven.app.evaluate(({ BrowserWindow }) => { for (const window of BrowserWindow.getAllWindows()) window.close(); }).catch(() => {});
  await ended;
  assert.equal(await answers(first), false, 'the server is gone when the app is');
  page = await driven.open();
  await page.locator('.company-mark[title="North Works"]').waitFor();
  assert.match(log(), /previous exit: clean/i);
  pass('closing the app stops the server; opened again, it is there and signed in');

  // A company with no agents offers to add the first, and says what is wrong with a sign-in it cannot use.
  await page.getByRole('heading', { name: 'Add your first agent' }).waitFor();
  await page.getByLabel('Name', { exact: true }).fill('Ada');
  await page.getByRole('radio', { name: /^Codex/ }).click();
  await page.locator('.sign-in-help').getByRole('button', { name: 'Check again' }).waitFor({ timeout: 60_000 });
  assert.equal(await page.getByRole('button', { name: 'Add Ada' }).isDisabled(), true);
  await shot(page, 'o3-first-agent');
  // Once there is an agent, here added past the form as no sign-in works, the form is gone.
  await page.evaluate(async () => { for (const [tool, given] of Object.entries({ position_define: { slug: 'assistant', title: 'Assistant', reports_to: 'director' }, staff_hire: { handle: 'ada', name: 'Ada', kind: 'agent', position: 'assistant' } }))
    await fetch('/api/company/north-works/tool/' + tool, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(given) }); });
  await page.getByRole('heading', { name: 'Nothing open' }).waitFor();
  pass('a new company offers to add its first agent');

  // The app ends at once, as in a crash: the server stops by itself, and the next start waits for it.
  const second = address(), crashed = new Promise(done => driven.app.process().once('exit', done));
  process.kill(await driven.app.evaluate(() => process.pid), 'SIGKILL');   // on Windows the process the driver knows is a shell around it
  await crashed;
  // What is left of it holds on to the profile for a moment.
  await new Promise(done => setTimeout(done, 1500));
  page = await driven.open();
  await page.locator('.company-mark[title="North Works"]').waitFor({ timeout: 60_000 });
  await until(async () => !await answers(second) || second === address(), 'the server of the app that is gone still runs');
  pass('after a crash there is still only one server');

  // One that cannot start says why on its page, and starts from there once it can.
  await driven.close();
  const settings = join(folder, 'headcount-app.conf'), good = readFileSync(settings, 'utf8');
  writeFileSync(settings, good + 'port = nothing\nmax_agents = none\n');
  page = await driven.open();
  await page.getByRole('heading', { name: 'Your server is not running' }).waitFor();
  await page.getByText('It keeps your company in').filter({ hasText: folder }).waitFor();
  await shot(page, 'o4-not-running');
  assert.notEqual((await page.getByRole('alert').innerText()).trim(), '');
  await page.getByRole('button', { name: 'Start it again' }).click();
  await page.getByRole('button', { name: 'Start it again', disabled: false }).waitFor();
  writeFileSync(settings, good);
  await page.getByRole('button', { name: 'Start it again' }).click();
  await page.locator('.company-mark[title="North Works"]').waitFor();
  pass('a server that does not start says why, and starts once it can');

  // Another server is used beside it, in a window of its own. Its page can neither start nor stop the app's own, and
  // leaving it leaves the app's own running. Asked for again there, the app's own is gone to as it runs.
  const running = address(), started = starts();
  await list.watch();
  let asks = await opened(() => account(page, 'Another server…'));
  await asks.getByRole('heading', { name: 'On this computer' }).waitFor();
  await asks.getByLabel('Serve address').fill(remote.url);
  const beside = await opened(() => closing(asks.getByRole('button', { name: 'Connect' }).click()));
  await signIn(beside, remote.account, false);
  await team(beside, 'Bo');
  assert.match(await beside.evaluate(() => (globalThis as any).headcountDesktop.useOwnServer().then(() => 'started', String)), /Not asked by a page that may/);
  asks = await opened(() => closing(account(beside, 'Sign out and change server…')));
  await asks.getByRole('heading', { name: 'On this computer' }).waitFor();
  await until(() => beside.isClosed(), 'the window of the server that was left is still there');
  assert.deepEqual([await answers(running), starts()], [true, started], 'leaving another server left the app\'s own as it was');
  await closing(asks.getByRole('button', { name: 'Open', exact: true }).click());
  await until(() => asks.isClosed(), 'the page that asked is still there');
  assert.deepEqual([await answers(running), starts()], [true, started], 'it was gone to, and not started again');
  await page.locator('.company-mark[title="North Works"]').waitFor();
  pass('a server used beside the app\'s own neither starts nor stops it');

  await page.getByRole('button', { name: 'Company', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Sign out and change server…' }).click();
  await page.getByRole('heading', { name: 'On this computer' }).waitFor();
  const last = address();
  await until(async () => !await answers(last), 'leaving the server did not stop it');
  assert.equal(existsSync(join(root, 'profile', 'sign-ins.json')), false);
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await page.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
  pass('leaving it stops it, and it can be opened again');
  for (const file of written(join(root, 'profile'))) { let text = ''; try { text = readFileSync(file, 'latin1'); } catch { continue; } assert.ok(!text.includes('long enough for this'), 'the password is in ' + file); }
  assert.deepEqual(driven.problems, []);
} catch (error) { console.error(error); if (existsSync(join(folder, 'server.log'))) console.error(log()); process.exitCode = 1; } finally {
  await driven.close();
  await remote.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
}
