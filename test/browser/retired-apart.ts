// Those who have retired, from a server that leaves them out of the state and gives them apart: they are read once they are
// looked for, again when anyone has come or gone, and not again and again when reading them fails.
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
const files = await startFileServer(webDir);
const root = mkdtempSync(join(tmpdir(), 'headcount-retired-apart-')), authDb = join(root, 'auth.db');
const h = new Harness(new DB(new CompanyContext(join(root, 'company'), 'fixture')));
h.definePosition({ slug: 'manager', title: 'Manager', can_manage: true });
h.definePosition({ slug: 'builder', title: 'Builder', reports_to: 'manager' });
h.definePosition({ slug: 'hands', title: 'Hands', kind: 'worker', reports_to: 'manager' });
const operator = h.hire({ handle: 'operator', name: 'Olive Operator', kind: 'human', position: 'manager' });
for (const [handle, name] of [['ada', 'Ada'], ['hal-nine', 'Hal Nine'], ['ivy', 'Ivy']]) h.hire({ handle, name, kind: 'agent', position: handle === 'ada' ? 'builder' : 'hands' });
registerCompany(h.db, { name: 'Fixture Company', owner: operator.handle });
const retire = (handle: string) => h.db.run("UPDATE staff SET status='retired' WHERE handle=?", handle);
retire('hal-nine');

const allowedBefore = process.env.HARNESS_ALLOWED_ORIGINS;
process.env.HARNESS_ALLOWED_ORIGINS = files.origin;
let web: ReturnType<typeof startWeb> | undefined;
const browser = await chromium.launch({ executablePath: process.env.WEB_BOOT_CHROMIUM });
try {
  const companies = openWebCompanies(h, operator.handle, undefined);
  await new Promise<void>(onListening => { web = startWeb(h, { me: operator.handle, companies, authDb, port: 0, publicOrigin: '', onListening }); });
  const login = await seedFixtureLogin(authDb, [{ company_id: 'fixture', staff_id: operator.id }]);
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const problems: string[] = [];
  page.on('pageerror', error => problems.push(String(error)));
  // The answers of such a server are made here from those of this one.
  let reads = 0, failing = false, held: Promise<void> | null = null;
  await page.route(url => /\/api\/(.*\/)?(state|retired)$/.test(url.pathname), async route => {
    const url = new URL(route.request().url()), only = url.pathname.endsWith('/retired');
    if (only) reads++;
    if (only && held) await held;
    if (only && failing) return route.fulfill({ status: 500, json: { ok: false, error: 'Out of order' } });
    const answer = await route.fetch({ url: url.origin + url.pathname.replace(/retired$/, 'state') }), state = await answer.json();
    if (!only) assert.equal(url.search, '?retired=0');
    const [gone, here] = [true, false].map(retired => state.staff.filter((one: any) => (one.status === 'retired') === retired));
    await route.fulfill({ response: answer, json: only ? gone : { ...state, retired: gone.length, staff: here } });
  });
  const stateRead = () => page.waitForResponse(answer => new URL(answer.url()).pathname.endsWith('/state'));
  const heading = page.locator('.navigator .retired-row'), person = (handle: string) => page.locator(`.navigator .row.person[data-address="chat/@${handle}"]`);
  const failed = page.getByText('These could not be read.');
  const counts = (n: string) => page.waitForFunction(text => document.querySelector('.navigator .retired-row .count')?.textContent === text, n, { timeout: 15_000 });

  await page.goto(files.origin + '/app/');
  await page.getByLabel('Serve address').fill(web!.url);
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByLabel('Name').fill(login.login);
  await page.getByLabel('Password').fill(login.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.locator('.company-mark[title="Fixture Company"]').waitFor();
  await page.getByRole('button', { name: 'Team', exact: true }).click();
  await counts('1');
  await stateRead();
  assert.equal(reads, 0, 'their number is known without reading them');
  await heading.click();
  await person('hal-nine').click();
  assert.equal(reads, 1);
  await stateRead(); await stateRead();
  assert.equal(reads, 1, 'they are not read again while no one comes or goes');
  retire('ivy');
  await person('ivy').and(page.locator('.retired-row ~ *')).waitFor({ timeout: 15_000 });
  assert.equal(reads, 2);
  pass('those who have retired are read when looked for, and when anyone has come or gone');

  // Opened again, the client asks for them only as someone of theirs is in a tab, who is named as before.
  await page.reload();
  await page.locator('.tab', { hasText: 'Hal Nine' }).waitFor({ timeout: 15_000 });
  assert.equal(reads, 3);
  pass('one who has retired is named in a tab that was left open');

  // A failure is drawn, and drawing asks for them: that must not ask Serve again while the team is the same.
  failing = true; reads = 0;
  await page.reload();
  await heading.waitFor({ timeout: 15_000 });
  await page.waitForFunction(() => document.querySelector('.tab'));
  await stateRead(); await stateRead();
  assert.equal(reads, 1, 'someone unknown in a tab is looked for once');
  await heading.click();
  await failed.waitFor();
  assert.equal(reads, 2, 'opening the heading tries again');
  // Drawn again and again, by what else changes as well as by the failure itself.
  for (const now of ['One', 'Two', 'Three']) {
    h.createTicket({ by: operator.id, owner: 'operator', assignee: 'ada', title: now });
    await stateRead();
  }
  await page.waitForTimeout(1500);
  assert.equal(reads, 2, 'a failure is not tried again by drawing');
  await heading.click();
  await heading.click();
  await page.waitForTimeout(300);
  assert.equal(reads, 3, 'closing and opening it tries again');
  failing = false;
  h.hire({ handle: 'jo', name: 'Jo', kind: 'human', position: 'builder' });
  await person('hal-nine').waitFor({ timeout: 15_000 });
  assert.equal(reads, 4, 'someone coming or going tries again');
  assert.equal(await failed.count(), 0);
  pass('a failed reading is tried again on asking or when the team changes, and not by drawing');

  // Someone who comes while a reading that will fail is under way is not missed, though nobody has the heading open.
  failing = true; reads = 0;
  const hold = Promise.withResolvers<void>();
  held = hold.promise;
  h.hire({ handle: 'kai', name: 'Kai', kind: 'human', position: 'builder' });
  await person('kai').waitFor({ timeout: 15_000 });
  assert.equal(reads, 1);
  await heading.click();
  h.hire({ handle: 'lou', name: 'Lou', kind: 'human', position: 'builder' });
  await person('lou').waitFor({ timeout: 15_000 });
  await stateRead();
  assert.equal(reads, 1, 'one reading at a time');
  const second = page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/retired'));
  held = null; hold.resolve();
  await second;
  await stateRead(); await stateRead();
  assert.equal(reads, 2, 'the newer team is asked about once');
  failing = false;
  await heading.click();
  await person('hal-nine').waitFor();
  assert.equal(reads, 3);
  pass('a change that comes during a failing reading is not missed');

  // One deleted is gone at once.
  await person('hal-nine').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete Hal Nine…' }).click();
  await page.locator('.leave').getByRole('button', { name: 'Delete for good' }).click();
  await page.locator('.leave').waitFor({ state: 'detached', timeout: 15_000 });
  await person('hal-nine').waitFor({ state: 'detached', timeout: 15_000 });
  assert.equal(h.db.get('SELECT 1 AS n FROM staff WHERE handle=?', 'hal-nine'), undefined);
  pass('one who has retired is deleted from their row');
  await page.unrouteAll({ behavior: 'ignoreErrors' });   // the company is read again now and then
  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  if (allowedBefore === undefined) delete process.env.HARNESS_ALLOWED_ORIGINS; else process.env.HARNESS_ALLOWED_ORIGINS = allowedBefore;
  await web?.close();
  files.close();
  h.db.raw.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
