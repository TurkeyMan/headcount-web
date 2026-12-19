// The client served by a plain file server at one address, working with a Serve at another:
// connect, sign in, live data, a kept session, remember me and sign-out, in a real browser.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { chromium } from 'playwright';
import { CompanyContext } from '#headcount/company.ts';
import { registerCompany } from '#headcount/company-registration.ts';
import { DB } from '#headcount/db.ts';
import { Harness } from '#headcount/harness.ts';
import { openWebCompanies } from '#headcount/web-companies.ts';
import { startWeb } from '#headcount/web.ts';
import { seedFixtureLogin } from '../fixtures/auth-client.ts';
import { webDir } from '../../tools/server-checkout.ts';

const pass = (name: string) => console.log('PASS ' + name);

// A file server that knows nothing about Headcount: it maps a path to a file and that is all.
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
const files = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url!, 'http://files').pathname)).replace(/[\\/]$/, sep + 'index.html');
  const file = join(webDir, path);
  try {
    if (!file.startsWith(webDir + sep)) throw new Error('outside');
    const body = readFileSync(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch { res.writeHead(404).end('Not found'); }
});
await new Promise<void>(resolve => files.listen(0, '127.0.0.1', resolve));
const clientOrigin = `http://127.0.0.1:${(files.address() as { port: number }).port}`;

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
  const requests: string[] = [], problems: string[] = [];
  const watch = (page: import('playwright').Page) => {
    page.on('request', request => requests.push(request.url()));
    page.on('pageerror', error => problems.push(String(error)));
  };
  const page = await context.newPage();
  watch(page);
  const stored = (target: import('playwright').Page) => target.evaluate(() => ({
    window: Object.entries(sessionStorage).map(([key, value]) => key + '=' + value).join('\n'),
    device: Object.entries(localStorage).map(([key, value]) => key + '=' + value).join('\n') }));

  await page.goto(clientOrigin + '/app/');
  await page.getByRole('heading', { name: 'Connect to Headcount' }).waitFor();
  await page.getByLabel('Serve address').fill('http://127.0.0.1:9');
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByText('Could not reach a Headcount Serve at http://127.0.0.1:9').waitFor();
  await page.getByLabel('Serve address').fill(serve);
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
  pass('a wrong address is explained; the right one reaches sign-in');

  await page.getByLabel('Name').fill(account.login);
  await page.getByLabel('Password').fill('not the password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText('That name and password do not match.').waitFor();
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('heading', { name: 'Fixture Company' }).waitFor();
  await page.getByText('Signed in as @operator').waitFor();
  await page.getByText('Olive Operator').waitFor();
  let kept = await stored(page);
  assert.match(kept.window, /hc_sess_/, 'an ordinary sign-in is kept for the window');
  assert.doesNotMatch(kept.device, /hc_(sess|ref)_/, 'and not on the device');
  pass('sign-in shows the company from a page hosted elsewhere');

  // Live data: someone joins and the page shows them without being asked.
  h.hire({ handle: 'newcomer', name: 'Nia Newcomer', kind: 'human', position: 'manager' });
  await page.getByText('Nia Newcomer').waitFor({ timeout: 10_000 });
  pass('a change on Serve appears without a reload');

  await page.reload();
  await page.getByText('Signed in as @operator').waitFor();
  pass('the session survives a reload of the window');

  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
  kept = await stored(page);
  assert.doesNotMatch(kept.window + kept.device, /hc_(sess|ref)_/, 'sign-out leaves no credential');

  await page.getByLabel('Name').fill(account.login);
  await page.getByLabel('Password').fill(account.password);
  await page.getByLabel('Remember me on this device').check();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText('Signed in as @operator').waitFor();
  kept = await stored(page);
  assert.match(kept.device, /hc_ref_/, 'a remembered sign-in is kept on the device');
  const second = await context.newPage();
  watch(second);
  await second.goto(clientOrigin + '/app/');
  await second.getByText('Signed in as @operator').waitFor();
  await second.getByRole('button', { name: 'Sign out' }).click();
  await second.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
  assert.doesNotMatch((await stored(second)).device, /hc_(sess|ref)_/);
  // The first window finds out on its next read: Serve ended the device.
  await page.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor({ timeout: 10_000 });
  pass('remember me opens a new window signed in; signing out there ends it everywhere');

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
  await new Promise(resolve => files.close(resolve));
  h.db.raw.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
