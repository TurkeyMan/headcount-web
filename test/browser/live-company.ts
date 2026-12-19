// The new interface on a company read from Serve, in a real browser: the team, a ticket and a chat show what Serve
// holds, follow it as it changes, and a message can be sent.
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
const shots = process.env.SCAFFOLD_SHOTS;

const root = mkdtempSync(join(tmpdir(), 'headcount-live-company-'));
const authDb = join(root, 'auth.db');
const h = new Harness(new DB(new CompanyContext(join(root, 'company'), 'fixture')));
h.definePosition({ slug: 'manager', title: 'Manager', can_manage: true });
h.definePosition({ slug: 'builder', title: 'Builder', reports_to: 'manager' });
const operator = h.hire({ handle: 'operator', name: 'Olive Operator', kind: 'human', position: 'manager' });
const ada = h.hire({ handle: 'ada', name: 'Ada', kind: 'agent', position: 'builder' });
registerCompany(h.db, { name: 'Fixture Company', owner: operator.handle });
const ticket = h.createTicket({ by: operator.id, owner: 'operator', assignee: 'ada', title: 'Wire the sign-in page', priority: 'high',
  brief: '## Problem\nThe page has no sign-in.\n\n## Done\nA person can sign in. See C-1 for the talk.',
  items: [{ kind: 'scope', text: 'The form' }, { kind: 'scope', text: 'The errors' }, { kind: 'check', text: 'A browser test signs in' }] });
h.updateTicket(ticket, operator.id, { status: 'in_progress', now: 'Building the form' });
h.hire({ handle: 'bo', name: 'Bo', kind: 'human', position: 'builder' });
// Three people, so it is a group and not the chat between two of them.
h.kbWrite({ by: operator.id, title: 'How we sign in', tags: ['auth'], body: `# How we sign in\n\nOne page, two steps.\n\n## Steps\n\n- where is Serve\n- who are you, see T-${ticket}\n` });
const talk = h.openConversation({ by: ada.id, title: 'Planning', members: ['operator', 'bo'], message: `The plan is on T-${ticket}.` });

const allowedBefore = process.env.HARNESS_ALLOWED_ORIGINS;
process.env.HARNESS_ALLOWED_ORIGINS = files.origin;
let web: ReturnType<typeof startWeb> | undefined;
const browser = await chromium.launch({ executablePath: process.env.WEB_BOOT_CHROMIUM });
try {
  const companies = openWebCompanies(h, operator.handle, undefined);
  await new Promise<void>(onListening => { web = startWeb(h, { me: operator.handle, companies, authDb, port: 0, publicOrigin: '', onListening }); });
  const account = await seedFixtureLogin(authDb, [{ company_id: 'fixture', staff_id: operator.id }]);

  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const problems: string[] = [];
  page.on('pageerror', error => problems.push(String(error)));
  const shot = async (name: string) => { if (shots) { await page.waitForTimeout(250); await page.screenshot({ path: `${shots}/${name}.png` }); } };
  const mode = (name: string) => page.getByRole('button', { name, exact: true }).click();
  const row = (name: string) => page.locator('.navigator .row', { hasText: name }).first();

  await page.goto(files.origin + '/app/');
  await page.getByLabel('Serve address').fill(web!.url);
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByLabel('Name').fill(account.login);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.locator('.company-mark[title="Fixture Company"]').waitFor();
  pass('sign-in opens the workspace on the company');

  // The team is who Serve says, under whoever holds the role theirs reports to.
  await mode('Team');
  await row('Ada').waitFor();
  assert.match(await row('Ada').innerText(), /asleep/);
  pass('the team shows the people of the company and what they are doing');

  // A ticket shows what Serve holds, and follows it.
  await mode('Tickets');
  await row('Wire the sign-in page').click();
  const view = page.locator('.ticket');
  await view.locator('.now-line', { hasText: 'Building the form' }).waitFor();
  const tiles = async () => (await view.locator('.tile').allInnerTexts()).map(text => text.replace(/\s+/g, ' ').trim());
  assert.deepEqual(await tiles(), ['SCOPE 0/2', 'CHECKS 0/1']);
  assert.equal(await view.getByText('The errors').isVisible(), true);
  await view.locator('.fold[data-section="brief"] summary').first().click();
  assert.equal(await view.locator('p', { hasText: 'The page has no sign-in.' }).isVisible(), true);
  const first = h.db.all<{ id: number }>("SELECT id FROM items WHERE owner_type='ticket' AND owner_id=? ORDER BY id", ticket)[0].id;
  h.setItem(first, ada.id, { state: 'done', outcome: 'Built and tested.' });
  await view.locator('.tile', { hasText: '1/2' }).waitFor({ timeout: 15_000 });
  assert.equal(await view.locator('p', { hasText: 'The page has no sign-in.' }).isVisible(), true, 'what was unfolded stays unfolded when the ticket changes');
  pass('a ticket shows its brief and items, and follows a change on Serve');
  await shot('l1-live-ticket');

  // A reference in the text goes where it points; a chat shows its messages and takes a new one.
  await view.locator('.ref', { hasText: 'C-' + talk }).first().click();
  const chat = page.locator('.view', { has: page.locator('.composer') });
  await chat.getByText('The plan is on').waitFor();
  await chat.getByLabel('Message').fill('Agreed. Go ahead.');
  await chat.getByRole('button', { name: 'Send' }).click();
  await chat.locator('.message', { hasText: 'Agreed. Go ahead.' }).waitFor({ timeout: 15_000 });
  assert.equal(await chat.getByLabel('Message').inputValue(), '');
  assert.equal(h.db.get<{ n: number }>('SELECT COUNT(*) n FROM messages WHERE conversation_id=? AND body=?', talk, 'Agreed. Go ahead.')!.n, 1, 'Serve has the message once');
  pass('a chat shows its messages and sends a new one');

  // A chat with one person opens with their first message.
  await mode('Team');
  await row('Ada').click();
  const direct = page.locator('.view', { has: page.locator('.composer') });
  await direct.getByText('Nothing has been said here yet.').waitFor();
  await direct.getByLabel('Message').fill('How is it going?');
  await direct.getByRole('button', { name: 'Send' }).click();
  await direct.locator('.message', { hasText: 'How is it going?' }).waitFor({ timeout: 15_000 });
  pass('a first message to a person opens their chat');
  await shot('l2-live-chat');

  // An article reads as a page, with its lists and references.
  await mode('Knowledge');
  await row('How we sign in').click();
  const article = page.locator('.article');
  await article.locator('li', { hasText: 'where is Serve' }).waitFor();
  assert.equal(await article.locator('.ref', { hasText: 'T-' + ticket }).count(), 1);
  pass('an article reads as a page');

  // A decision asked of the reader shows in Attention with its choices, and answering it reaches Serve.
  h.askDecision({ by: ada.id, to: 'operator', working_on: 'The sign-in form.', why_yours: 'You own the page.', situation: 'There are two places an error can show.',
    question: 'Where should errors show?', options: ['Under the field', 'In a banner'] });
  await mode('Attention');
  await row('Where should errors show?').click({ timeout: 15_000 });
  const decision = page.locator('.view', { hasText: 'Where should errors show?' });
  assert.equal(await decision.getByText('There are two places an error can show.').isVisible(), true);
  assert.equal(await decision.getByRole('button', { name: 'Answer' }).isDisabled(), true, 'nothing to send before a choice is made');
  await decision.getByRole('radio', { name: /In a banner/ }).click();
  await decision.getByLabel('Note').fill('Banners get missed less.');
  await decision.getByRole('button', { name: 'Answer' }).click();
  await decision.getByText('This has been answered or withdrawn.').waitFor({ timeout: 15_000 });
  assert.equal(await row('Where should errors show?').count(), 0, 'Serve no longer lists it as waiting');
  assert.match(JSON.stringify(h.db.all('SELECT * FROM requests')), /Banners get missed less\./, 'Serve has the answer');
  pass('a decision is answered from its view');
  await shot('l3-live-decision');

  // Someone joins and shows without a reload; signing out returns to the plain sign-in page.
  await mode('Team');
  h.hire({ handle: 'newcomer', name: 'Nia Newcomer', kind: 'human', position: 'manager' });
  await row('Nia Newcomer').waitFor({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('menuitem', { name: /Signed in as @operator/ }).waitFor();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await page.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
  assert.equal(await page.locator('.shell').count(), 0);
  pass('a change on Serve appears without a reload; signing out leaves the workspace');

  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  if (allowedBefore === undefined) delete process.env.HARNESS_ALLOWED_ORIGINS; else process.env.HARNESS_ALLOWED_ORIGINS = allowedBefore;
  await web?.close();
  files.close();
  h.db.raw.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
