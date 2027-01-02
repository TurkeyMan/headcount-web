// What someone typed and did not send is there again after a reload, a new start or a new sign-in, and only there: what was
// sent does not come back, and two windows never touch each other's.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright';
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

const files = await startFileServer(webDir);
const root = mkdtempSync(join(tmpdir(), 'headcount-unsent-text-')), authDb = join(root, 'auth.db');
const h = new Harness(new DB(new CompanyContext(join(root, 'company'), 'fixture')));
h.definePosition({ slug: 'manager', title: 'Manager', can_manage: true });
h.definePosition({ slug: 'builder', title: 'Builder', reports_to: 'manager' });
const operator = h.hire({ handle: 'operator', name: 'Olive Operator', kind: 'human', position: 'manager' });
const ada = h.hire({ handle: 'ada', name: 'Ada', kind: 'agent', position: 'builder' });
registerCompany(h.db, { name: 'Fixture Company', owner: operator.handle });
h.askDecision({ by: ada.id, to: 'operator', working_on: 'The sign-in form.', why_yours: 'You own the page.', situation: 'There are two places an error can show.',
  question: 'Where should errors show?', options: ['Under the field', 'In a banner'] });

const allowedBefore = process.env.HARNESS_ALLOWED_ORIGINS;
process.env.HARNESS_ALLOWED_ORIGINS = files.origin;
let web: ReturnType<typeof startWeb> | undefined;
const browser = await chromium.launch({ executablePath: process.env.WEB_BOOT_CHROMIUM });
try {
  const companies = openWebCompanies(h, operator.handle, undefined);
  await new Promise<void>(onListening => { web = startWeb(h, { me: operator.handle, companies, authDb, port: 0, publicOrigin: '', onListening }); });
  const login = await seedFixtureLogin(authDb, [{ company_id: 'fixture', staff_id: operator.id }]);
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } }), problems: string[] = [];
  // The server these tests run is from before servers had IDs. One that has an ID is what a sign-in is remembered for.
  await givesId(context, web!.url, () => ({ id: 'S1', name: '' }));
  /** Waits until just `count` windows are open: the browser lets go of one a moment after it was closed. Says which are open if that never comes. */
  const onlyOpen = async (count: number, seenFrom = one.page) => {
    const open = () => seenFrom.evaluate(async () => (await navigator.locks.query()).held!.map(lock => lock.name!).filter(name => /^headcount:window:(?!early:)/.test(name)));
    for (const end = Date.now() + 15_000; (await open()).length !== count; await seenFrom.waitForTimeout(50))
      if (Date.now() > end) throw new Error(`${count} windows should be open, and these are: ${(await open()).join(', ') || 'none'}`);
  };
  const SENT = "SELECT COUNT(*) n FROM messages WHERE body=?", sentTimes = (words: string) => h.db.get<{ n: number }>(SENT, words)!.n;
  /** A window of the client, with what a person does in it. */
  const inWindow = async (opener?: Page) => {
    // One opened from another starts with a copy of what that one remembers for its session.
    const page = !opener ? await context.newPage() : (await Promise.all([context.waitForEvent('page'), opener.evaluate(() => { open(location.href); })]))[0];
    page.on('pageerror', error => problems.push(String(error)));
    const row = (name: string) => page.locator('.navigator .row', { hasText: name }).first();
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const message = page.locator('.stack.focused').getByLabel('Message', { exact: true });
    return { page, row, button, message, decision: page.locator('.view.decision'),
      ready: () => page.locator('.company-mark[title="Fixture Company"]').waitFor({ timeout: 15_000 }),
      holds: async (words: string, field = message) => { await assert.doesNotReject(async () => { for (const end = Date.now() + 8000; await field.inputValue() !== words;) { if (Date.now() > end) throw new Error(`"${await field.inputValue()}" is not "${words}"`); await page.waitForTimeout(50); } }); },
      signIn: async () => {
        await page.getByLabel('Name').fill(login.login);
        await page.getByLabel('Password').fill(login.password);
        await page.getByLabel('Remember me on this device').check();
        await button('Sign in').click();
      } };
  };
  let one = await inWindow();
  await one.page.goto(files.origin + '/app/');
  await one.page.getByLabel('Serve address').fill(web!.url);
  await one.button('Connect').click();
  await one.signIn();
  await one.ready();

  // One text for the chat and one for the session, an answer half made, and all of it there after a reload.
  await one.button('Team').click();
  await one.row('Ada').click();
  await one.message.fill('For the chat');
  await one.button('Session').click();
  await one.message.fill('For the session');
  await one.button('Attention').click();
  await one.row('Where should errors show?').click();
  await one.decision.getByRole('radio', { name: /In a banner/ }).click();
  await one.decision.getByLabel('Note').fill('Seen sooner.');
  await one.decision.getByLabel('Question', { exact: true }).fill('And on a phone?');
  await one.page.reload();
  await one.ready();
  await one.holds('And on a phone?', one.decision.getByLabel('Question', { exact: true }));
  assert.equal(await one.decision.getByLabel('Note').inputValue(), 'Seen sooner.');
  assert.equal(await one.decision.getByRole('radio', { name: /In a banner/ }).getAttribute('aria-checked'), 'true');
  await one.button('Team').click();
  await one.row('Ada').click();
  await one.holds('For the session');
  await one.button('Chat').click();
  await one.holds('For the chat');
  pass('what was typed for a chat, a session and a decision is there after a reload');

  // Closed, its text waits for the next time it is opened, also across a new start of the window.
  await one.button('Close Ada').click();
  await one.page.close();
  one = await inWindow();
  await one.page.goto(files.origin + '/app/server.json');   // a page of the same origin that opens no window of the client
  await onlyOpen(0);
  await one.page.goto(files.origin + '/app/');
  await one.ready();
  await one.button('Team').click();
  await one.row('Ada').click();
  await one.holds('For the chat');
  pass('text of a closed tab is there when it is opened after a new start');

  // What is sent, or cleared, is gone for good.
  await one.message.press('Enter');
  await one.page.locator('.message:not(.sending)', { hasText: 'For the chat' }).waitFor({ timeout: 15_000 });
  await one.button('Session').click();
  await one.message.fill('');
  await one.page.reload();
  await one.ready();
  await one.message.waitFor();
  await one.page.waitForTimeout(500);
  assert.equal(await one.message.inputValue(), '');
  await one.button('Session').click();
  assert.equal(await one.message.inputValue(), '');
  assert.equal(sentTimes('For the chat'), 1);
  pass('what was sent or cleared does not come back');

  // A second window on the same chat has its own text. When it goes, what it held is left to whoever opens the chat next.
  await one.button('Chat').click();
  await one.message.fill('Written here');
  const two = await inWindow();
  await two.page.goto(files.origin + '/app/');
  await two.ready();
  await two.button('Team').click();
  await two.row('Ada').click();
  await two.page.waitForTimeout(500);
  assert.equal(await two.message.inputValue(), '', 'what is being written elsewhere is not shown twice');
  await two.message.fill('Written there');
  await two.page.reload();
  await two.ready();
  await two.holds('Written there');
  await two.page.waitForTimeout(500);
  await one.page.reload();
  await one.ready();
  await one.holds('Written here');
  await two.page.close();
  await onlyOpen(1);
  await one.page.reload();
  await one.ready();
  await one.holds('Written here\n\nWritten there');
  pass('two windows keep their own text, and what one leaves goes to the other');

  // So does one opened from the first, which would otherwise take itself for it.
  await one.message.fill('Written here');
  const copy = await inWindow(one.page);
  await copy.ready();
  await copy.message.waitFor();
  await copy.page.waitForTimeout(1500);
  assert.equal(await copy.message.inputValue(), '');
  await copy.message.fill('Written in the copy');
  await one.message.press('End');
  await one.message.pressSequentially(' too');
  for (const window of [copy, one, copy]) { await window.page.waitForTimeout(600); await window.page.reload(); await window.ready(); await window.message.waitFor(); }
  await copy.holds('Written in the copy');
  await one.holds('Written here too');
  await copy.message.fill('');
  await copy.page.waitForTimeout(600);
  await copy.page.close();
  pass('a window opened from another keeps its own text too');

  // A reload can cut off a message on its way. It comes back with a word of warning, also when the chat has the same words:
  // they may have been sent from another window, as here, and nothing tells the two apart.
  const other = await inWindow();
  await other.page.goto(files.origin + '/app/');
  await other.ready();
  await other.button('Team').click();
  await other.row('Ada').click();
  for (const [words, arrives, elsewhere] of [['Never arrived', 0, 0], ['Arrived unheard', 1, 0], ['Sent from both', 0, 1]] as const) {
    let seen = () => {};
    const asked = new Promise<void>(done => { seen = done; });
    await one.page.route('**/tool/conv_post', async route => { if (arrives) await route.fetch(); seen(); });   // no answer either way
    await one.message.fill(words);
    await one.message.press('Enter');
    await asked;
    if (elsewhere) { await other.message.fill(words); await other.message.press('Enter'); await other.page.locator('.message:not(.sending)', { hasText: words }).waitFor({ timeout: 15_000 }); }
    await one.page.reload();
    await one.page.unroute('**/tool/conv_post');
    await one.ready();
    if (arrives + elsewhere) await one.page.locator('.message:not(.sending)', { hasText: words }).waitFor({ timeout: 15_000 });
    for (const again of [false, true]) {
      if (again) { await one.page.reload(); await one.ready(); }
      await one.holds(words);
      await one.page.getByText('This may not have been sent. Check the chat before sending it again.').waitFor();
    }
    assert.equal(sentTimes(words), arrives + elsewhere);
  }
  await other.page.close();
  pass('a message cut off by a reload comes back with a warning');

  // An answer to a decision comes back only if it did not arrive, which the decision itself tells.
  await one.button('Attention').click();
  await one.row('Where should errors show?').click();
  await one.holds('Seen sooner.', one.decision.getByLabel('Note'));
  for (const arrives of [false, true]) {
    let seen = () => {};
    const asked = new Promise<void>(done => { seen = done; });
    await one.page.route('**/tool/decision_answer', async route => { if (arrives) await route.fetch(); seen(); });
    await one.decision.getByLabel('Note').fill('Under it, please.');
    await one.decision.getByRole('button', { name: 'Answer', exact: true }).click();
    await asked;
    await one.page.reload();
    await one.page.unroute('**/tool/decision_answer');
    await one.ready();
    if (arrives) await one.decision.getByText(/This (has been answered or withdrawn|does not wait on you)/).first().waitFor({ timeout: 15_000 });
    else {
      await one.holds('Under it, please.', one.decision.getByLabel('Note'));
      await one.decision.getByText('This may not have been answered. Check before answering again.').waitFor();
    }
  }
  pass('an answer cut off by a reload comes back only if it did not arrive');
  await one.button('Team').click();
  await one.row('Ada').click();
  await one.holds('Sent from both');   // what was left for the chat is read after the view shows; written sooner, the new text would stand beside it
  await one.message.fill('Written here\n\nWritten there');

  // Signed out and in again, it is still there; a picture too.
  await one.message.evaluate(field => {
    const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), one => one.charCodeAt(0)), carried = new DataTransfer();
    carried.items.add(new File([bytes], 'dot.png', { type: 'image/png' }));
    field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: carried, bubbles: true, cancelable: true }));
  });
  await one.page.locator('.waiting-picture').waitFor();
  await one.button('Company').click();
  await one.page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
  await one.page.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
  await one.signIn();
  await one.ready();
  await one.holds('Written here\n\nWritten there');
  assert.equal(await one.page.locator('.waiting-picture').count(), 1);
  pass('signed out and in again, the text and its picture are still there');

  // What is typed before the text left there has been read is kept beside it. Here the first page never gets to read it.
  await one.page.addInitScript(() => { if (!sessionStorage.getItem('stuck')) { sessionStorage.setItem('stuck', 'once'); navigator.locks.query = () => new Promise(() => {}); } });
  await one.page.reload();
  await one.ready();
  await one.message.fill('Typed at once');
  await one.page.reload();
  await one.ready();
  await one.holds('Written here\n\nWritten there\n\nTyped at once');
  pass('what is typed before the rest has been read is kept with it');

  // Meanwhile it belongs to its own window: another that opens the same chat does not take it for something left behind.
  await one.message.fill('');
  await one.page.waitForTimeout(600);
  await one.page.evaluate(() => sessionStorage.removeItem('stuck'));
  await one.page.reload();
  await one.ready();
  await one.message.fill('Still being written');
  await one.page.waitForTimeout(600);
  const late = await inWindow();
  await late.page.goto(files.origin + '/app/');
  await late.ready();
  await late.button('Team').click();
  await late.row('Ada').click();
  await late.page.waitForTimeout(1500);
  assert.equal(await late.message.inputValue(), '');
  await late.page.close();
  await one.page.reload();
  await one.ready();
  await one.holds('Still being written');
  pass('and is left alone by other windows');
  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  if (allowedBefore === undefined) delete process.env.HARNESS_ALLOWED_ORIGINS; else process.env.HARNESS_ALLOWED_ORIGINS = allowedBefore;
  await web?.close();
  files.close();
  h.db.raw.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
