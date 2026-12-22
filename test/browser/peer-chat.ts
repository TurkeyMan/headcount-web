// A chat with someone of another company on the same Serve, in a real browser: the person signed in to one company
// reads what an agent of the other wrote, sees it left as written, and answers.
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
const files = await startFileServer(webDir);
const shots = process.env.SCAFFOLD_SHOTS;
const root = mkdtempSync(join(tmpdir(), 'headcount-peer-chat-'));
const authDb = join(root, 'auth.db');

function company(id: string, name: string) {
  const h = new Harness(new DB(new CompanyContext(join(root, id), id)));
  h.definePosition({ slug: 'manager', title: 'Manager', can_manage: true });
  h.definePosition({ slug: 'worker', title: 'Worker', kind: 'worker', reports_to: 'manager' });
  h.hire({ kind: 'human', handle: 'boss', name: 'Bo Boss', position: 'manager' });
  h.hire({ kind: 'agent', handle: 'alex', name: 'Alex', position: 'worker' });
  h.hire({ kind: 'human', handle: 'pat', name: 'Pat', position: 'manager' });
  registerCompany(h.db, { name, owner: 'boss' });
  return h;
}
const alpha = company('alpha', 'Alpha'), betaHome = company('beta', 'Beta');
const companies = openWebCompanies(alpha, 'boss', { version: 2, revision: 'test',
  companies: [alpha, betaHome].map(h => ({ id: h.context.id, home: h.context.home, operator: 'boss' })) });
const group = new ServeCompanies({ maxConcurrent: 0, stopping: () => false });
group.primary(alpha, shared => new Host(alpha, { ...shared, accountProbes: false, maxConcurrent: 0 }));
group.company(companies.list[1], (h, shared) => new Host(h, { ...shared, accountProbes: false, debounceMs: 0 }));
const beta = group.harnessOf('beta')!;
const tool = (h: Harness, handle: string, name: string, args: object) => callTool({ h, staffId: h.staff(handle).id }, name, args);
const said = (h: Harness, conversation: number) => JSON.parse(tool(h, 'alex', 'conv_read', { conversation, limit: 30 })).messages as { author: string; body: string }[];

const allowedBefore = process.env.HARNESS_ALLOWED_ORIGINS;
process.env.HARNESS_ALLOWED_ORIGINS = files.origin;
let web: ReturnType<typeof startWeb> | undefined;
const browser = await chromium.launch({ executablePath: process.env.WEB_BOOT_CHROMIUM });
try {
  // An agent of Alpha, whose role may write to other companies, opens a chat with Pat of Beta. Beta has a ticket and a
  // person the words could be taken to name.
  beta.createTicket({ by: beta.staff('boss').id, title: 'A ticket of Beta' });
  tool(alpha, 'boss', 'position_define', { slug: 'worker', cross_company_send: true });
  const remoteText = 'Could you check the copy? @boss has T-1 [image A-1: example.png]';
  tool(alpha, 'alex', 'conv_open', { members: ['@beta:pat'], message: remoteText });
  alpha.peerChats.drain();

  await new Promise<void>(onListening => { web = startWeb(alpha, { me: 'boss', companies, scheduled: (id: string) => group.harnessOf(id), authDb, port: 0, publicOrigin: '', onListening }); });
  const account = await seedFixtureLogin(authDb, [{ company_id: 'beta', staff_id: beta.staff('pat').id }]);

  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const problems: string[] = [];
  page.on('pageerror', error => problems.push(String(error)));
  const shot = async (name: string) => { if (shots) { await page.waitForTimeout(250); await page.screenshot({ path: `${shots}/${name}.png` }); } };

  await page.goto(files.origin + '/app/');
  await page.getByLabel('Serve address').fill(web!.url);
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByLabel('Name').fill(account.login);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.locator('.company-mark[title="Beta"]').waitFor();

  // The chat is listed as one with another company, with what has not been read counted.
  await page.getByRole('button', { name: 'Chats', exact: true }).click();
  const listed = page.locator('.navigator .row', { hasText: '@alpha:alex' }).first();
  await listed.waitFor();
  assert.match(await listed.innerText(), /Another company/);
  await listed.click();
  const view = page.locator('.view', { has: page.locator('.composer') }).first();
  const first = view.locator('.message').first();
  await first.waitFor();
  // Who wrote is named whole, company first, and what they wrote is left as written: the person, the ticket and the
  // picture it names are their company's, so none of them is made a link or read from this company.
  assert.equal(await first.locator('.who b').innerText(), '@alpha:alex');
  assert.equal((await first.locator('.prose').innerText()).trim(), remoteText);
  assert.equal(await first.locator('.prose .ref').count(), 0);
  assert.equal(await first.locator('.prose img').count(), 0);
  await shot('p1-peer-chat');
  pass('a chat with another company names its author whole and leaves their words as written');

  // The answer goes by the same way as any other, and reaches the other company as from this one.
  await view.getByLabel('Message').fill('It reads well. Ask @alpha:alex or @pat.');
  await view.getByRole('button', { name: 'Send' }).click();
  await view.locator('.message', { hasText: 'It reads well.' }).waitFor({ timeout: 15_000 });
  beta.peerChats.drain();
  const reached = said(alpha, 1).at(-1)!;
  assert.deepEqual([reached.author, reached.body], ['@beta:pat', 'It reads well. Ask @alpha:alex or @pat.']);
  // In what this company's own person wrote, a name of the other company is one name and no link; a local one links.
  const mine = view.locator('.message', { hasText: 'It reads well.' }).locator('.prose');
  assert.deepEqual(await mine.locator('.ref').evaluateAll(nodes => nodes.map(node => [node.textContent, node.classList.contains('afar'), (node as HTMLElement).dataset.address ?? null])),
    [['@alpha:alex', true, null], ['@pat', false, 'chat/@pat']]);
  await shot('p2-peer-reply');
  pass('an answer is sent the usual way and arrives; a name of another company reads as one name');

  // The role's page has the leave to write to other companies, off until given.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.locator('.overlay');
  await settings.getByText('Roles', { exact: true }).first().click();
  await settings.getByText('Worker', { exact: true }).first().click();
  const leave = settings.getByLabel('May write to other companies');
  await leave.waitFor();
  assert.equal(await leave.isChecked(), false);
  await leave.check();
  await settings.getByRole('button', { name: 'Save' }).click();
  for (let tries = 0; tries < 100 && beta.position('worker').cross_company_send !== 1; tries++) await page.waitForTimeout(100);
  assert.equal(beta.position('worker').cross_company_send, 1);
  pass('a role is given leave to write to other companies from its page');

  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  if (allowedBefore === undefined) delete process.env.HARNESS_ALLOWED_ORIGINS; else process.env.HARNESS_ALLOWED_ORIGINS = allowedBefore;
  await web?.close();
  files.close();
  group.close();
  for (const h of [alpha, betaHome, beta]) try { h.db.raw.close(); } catch { /* closed with its company */ }
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
