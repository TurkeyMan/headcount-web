// One person in two companies on the same Serve, in a real browser. Both have a first chat and a first ticket, so the
// same names stand for other things in each: what is open, typed and sent in one must never turn up in the other.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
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
  page.on('pageerror', error => problems.push(String(error)));
  const inside = (name: string) => page.locator(`.company-mark[title="${name}"]`).waitFor();
  const change = async (to: string) => { await page.getByRole('button', { name: 'Account', exact: true }).click(); await page.getByRole('menuitem', { name: 'Switch to ' + to }).click(); await inside(to); };
  const view = page.locator('.view:visible', { has: page.locator('.composer') }), message = view.getByLabel('Message');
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
  await openChat();
  await view.getByText('Hello from Beta').waitFor();
  assert.equal(await message.inputValue(), '');
  assert.equal(await page.getByText('of Alpha').count() + await page.getByText('from Alpha').count(), 0);
  await message.fill('Only for Beta');
  pass('the same chat number in another company is another chat, with nothing typed in it');

  await change('Alpha');
  await view.getByText('Hello from Alpha').waitFor();   // what was open is open again
  assert.equal(await message.inputValue(), 'Only for Alpha');
  await page.reload();
  await inside('Alpha');
  assert.equal(await message.inputValue(), 'Only for Alpha');
  await message.press('Enter');
  await view.locator('.message', { hasText: 'Only for Alpha' }).waitFor();
  await change('Beta');
  assert.equal(await message.inputValue(), 'Only for Beta');
  pass('each company keeps what was open and typed in it, through a change and a reload');

  // A message whose answer is still out when the company is changed goes where it was written for, and nowhere else.
  let go = () => {};
  await page.route('**/tool/conv_post', async route => { await new Promise<void>(done => { go = done; }); await route.continue().catch(() => {}); }, { times: 1 });
  await message.press('Enter');
  await change('Alpha');
  go();
  await view.getByText('Hello from Alpha').waitFor();
  assert.equal(await message.inputValue(), '');
  assert.equal(await view.getByText('Only for Beta').count(), 0);
  await change('Beta');
  await view.getByText('Hello from Beta').waitFor();
  assert.deepEqual(said(alpha), ['Hello from Alpha', 'Only for Alpha']);
  assert.ok(!said(beta).includes('Only for Alpha'));
  // Whether it left before the change is not known, so it was either sent, once, or is still in the box.
  const sent = said(beta).filter(one => one === 'Only for Beta').length, typed = await message.inputValue();
  assert.ok(sent === 1 || typed === 'Only for Beta', `sent ${sent} times, and in the box: "${typed}"`);
  pass('a message on its way while the company is changed is neither lost nor sent to the other one');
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
