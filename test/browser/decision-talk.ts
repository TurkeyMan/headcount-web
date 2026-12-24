// What an agent waits on the reader for: it stands at the top of the agent's tab, and a question can be asked inside the
// decision before it is answered. What is typed there is neither lost nor interrupted.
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
const root = mkdtempSync(join(tmpdir(), 'headcount-decision-talk-')), authDb = join(root, 'auth.db');
const h = new Harness(new DB(new CompanyContext(join(root, 'company'), 'fixture')));
h.definePosition({ slug: 'manager', title: 'Manager', can_manage: true });
h.definePosition({ slug: 'builder', title: 'Builder', reports_to: 'manager' });
const operator = h.hire({ handle: 'operator', name: 'Olive Operator', kind: 'human', position: 'manager' });
const ada = h.hire({ handle: 'ada', name: 'Ada', kind: 'agent', position: 'builder' });
registerCompany(h.db, { name: 'Fixture Company', owner: operator.handle });
const asked = h.askDecision({ by: ada.id, to: 'operator', working_on: 'The sign-in form.', why_yours: 'You own the page.', situation: 'There are two places an error can show.',
  question: 'Where should errors show?', options: ['Under the field', 'In a banner'] });
const talkId = Number(asked.side_chat.slice(2));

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
  const shot = async (name: string) => { if (shots) { await page.waitForTimeout(250); await page.screenshot({ path: `${shots}/${name}.png` }); } };
  const mode = (name: string) => page.getByRole('button', { name, exact: true }).click();
  const row = (name: string) => page.locator('.navigator .row', { hasText: name }).first();
  const said = (words: string) => h.db.get<{ n: number }>('SELECT COUNT(*) n FROM messages WHERE conversation_id=? AND body=?', talkId, words)!.n;

  await page.goto(files.origin + '/app/');
  await page.getByLabel('Serve address').fill(web!.url);
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByLabel('Name').fill(login.login);
  await page.getByLabel('Password').fill(login.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.locator('.company-mark[title="Fixture Company"]').waitFor();

  // The agent's tab says what it waits for, and that opens it.
  await mode('Team');
  await row('Ada').click();
  const ask = page.locator('.asks .ask');
  await ask.waitFor();
  assert.match((await ask.innerText()).replace(/\s+/g, ' '), /Waiting for your decision Where should errors show\?/);
  await shot('w1-asked-in-tab');
  await ask.click();
  const decision = page.locator('.view.decision'), question = decision.getByLabel('Question', { exact: true }), note = decision.getByLabel('Note');
  await question.waitFor();
  pass('what an agent waits for stands at the top of its tab');

  // The talk leaves out the request itself, which stands above it.
  await decision.getByText('No questions yet.').waitFor();
  assert.equal(await decision.getByText('There are two places an error can show.').count(), 1);
  assert.equal(await question.getAttribute('placeholder'), 'Ask Ada a question before you answer');
  await question.click();
  await page.keyboard.type('Which is ');
  h.db.run("UPDATE requests SET working_on='The sign-in form, second try.'");
  h.createTicket({ by: operator.id, owner: 'operator', assignee: 'ada', title: 'Something new' });
  await decision.getByText('The sign-in form, second try.').waitFor({ timeout: 15_000 });
  await page.keyboard.type('seen sooner?');
  assert.equal(await question.inputValue(), 'Which is seen sooner?', 'the decision changing does not interrupt a question');
  await page.keyboard.press('Enter');
  await decision.locator('.message:not(.sending)', { hasText: 'Which is seen sooner?' }).waitFor({ timeout: 15_000 });
  assert.equal(said('Which is seen sooner?'), 1);
  h.post(talkId, ada.id, 'The banner, by far.');
  await decision.locator('.message', { hasText: 'The banner, by far.' }).waitFor({ timeout: 15_000 });
  assert.equal(await decision.getByText('No questions yet.').count(), 0);
  pass('a question is asked and answered inside the decision');
  await shot('w2-decision-talk');

  // What was typed and not sent, and the choice made, are there when the decision is opened again.
  await decision.getByRole('radio', { name: /In a banner/ }).click();
  await note.fill('Seen sooner.');
  await question.fill('And on a phone?');
  await page.getByRole('button', { name: 'Close D-1' }).click();
  await decision.waitFor({ state: 'detached' });
  await mode('Attention');
  await row('Where should errors show?').click();
  await question.waitFor();
  assert.deepEqual([await question.inputValue(), await note.inputValue(), await decision.getByRole('radio', { name: /In a banner/ }).getAttribute('aria-checked')],
    ['And on a phone?', 'Seen sooner.', 'true']);
  // A question that cannot be sent comes back to its box.
  await page.route(url => url.pathname.endsWith('/tool/conv_post'), route => route.fulfill({ status: 400, json: { ok: false, error: 'Not now' } }));
  await question.press('Enter');
  await decision.getByText('Not sent: Not now').waitFor();
  assert.equal(await question.inputValue(), 'And on a phone?');
  assert.equal(await note.inputValue(), 'Seen sooner.', 'the note is not written twice');
  pass('what was typed in a decision is kept');

  // Answered, the talk about it stays, and the agent's tab no longer says it waits.
  const answer = decision.getByRole('button', { name: 'Answer', exact: true });
  await answer.click();
  await decision.getByText('This has been answered or withdrawn.').waitFor({ timeout: 15_000 });
  assert.equal(await decision.locator('.message', { hasText: 'The banner, by far.' }).isVisible(), true);
  assert.equal(await question.inputValue(), 'And on a phone?');
  await mode('Team');
  await row('Ada').click();
  await page.getByLabel('Message', { exact: true }).waitFor();
  assert.equal(await ask.count(), 0);
  pass('an answered decision keeps its talk and leaves the tab');

  // The reader's own words are an answer without any of the choices, and a choice can be taken back.
  const put = (question: string) => { h.askDecision({ by: ada.id, to: 'operator', working_on: 'The sign-in form.', why_yours: 'You own the page.', situation: 'It is not settled.', question, options: ['Yes', 'No'] });
    return ask.filter({ hasText: question }).click({ timeout: 15_000 }); };
  const stored = (question: string) => h.db.get<{ status: string; answer: string }>('SELECT status, answer FROM requests WHERE question=?', question)!;
  await put('Is it blue?');
  await note.waitFor();
  assert.equal(await answer.isDisabled(), true, 'there is nothing to answer with');
  await decision.getByRole('radio', { name: /Yes/ }).click();
  await decision.getByRole('radio', { name: /Yes/ }).click();
  assert.equal(await decision.getByRole('radio', { checked: true }).count(), 0);
  assert.equal(await answer.isDisabled(), true);
  assert.equal(await note.getAttribute('placeholder'), 'Or answer in your own words');
  await note.fill('Green, please.');
  await answer.click();
  await decision.getByText('This has been answered or withdrawn.').waitFor({ timeout: 15_000 });
  assert.deepEqual({ ...stored('Is it blue?') }, { status: 'answered', answer: 'Green, please.' });
  pass('a decision is answered in the reader\'s own words');

  // While an answer is on its way it cannot be changed. If the view goes meanwhile, a refused answer waits for the next
  // view of the decision, and one that was taken leaves nothing behind.
  let held = Promise.withResolvers<boolean>(), sent = Promise.withResolvers<void>();
  const answers = (url: URL) => url.pathname.endsWith('/tool/decision_answer');
  await page.route(answers, async route => {
    sent.resolve();
    if (await held.promise) await route.continue(); else await route.fulfill({ status: 400, json: { ok: false, error: 'Not now' } });
  });
  const again = () => { held = Promise.withResolvers(); sent = Promise.withResolvers(); };
  const state = async () => [await note.inputValue(), await decision.getByRole('radio', { checked: true }).count()];
  await mode('Team'); await row('Ada').click();
  await put('Is it round?');
  const close = page.locator('.tab.active').getByRole('button', { name: /^Close D-/ });
  await decision.getByRole('radio', { name: /No/ }).click();
  await note.fill('Square.');
  await answer.click();
  await sent.promise;
  assert.deepEqual([await answer.isDisabled(), await note.evaluate((box: HTMLTextAreaElement) => box.readOnly), await decision.getByRole('radio', { name: /Yes/ }).isDisabled()], [true, true, true]);
  held.resolve(false);
  await decision.getByText('Not answered: Not now').waitFor();
  assert.deepEqual(await state(), ['Square.', 1], 'refused in the same view');
  assert.equal(await answer.isDisabled(), false);
  again();
  await answer.click();
  await sent.promise;
  await close.click();
  await decision.waitFor({ state: 'detached' });
  await mode('Attention');
  await row('Is it round?').click();
  await note.waitFor();
  assert.deepEqual(await state(), ['', 0], 'what is on its way is not offered again');
  held.resolve(false);
  await decision.getByText('Not answered: Not now').waitFor();
  assert.deepEqual(await state(), ['Square.', 1], 'refused, it comes to the view that is open');
  again();
  await answer.click();
  await sent.promise;
  await close.click();
  await decision.waitFor({ state: 'detached' });
  held.resolve(false);
  await page.waitForTimeout(300);
  await row('Is it round?').click();
  await decision.getByText('Not answered: Not now').waitFor();
  assert.deepEqual(await state(), ['Square.', 1], 'refused with no view open, it waits for the next');
  again();
  await answer.click();
  await sent.promise;
  await close.click();
  await decision.waitFor({ state: 'detached' });
  await row('Is it round?').click();
  await note.waitFor();
  held.resolve(true);
  await decision.getByText('This has been answered or withdrawn.').waitFor({ timeout: 15_000 });
  assert.equal(await decision.getByText('Not answered').count(), 0);
  assert.deepEqual({ ...stored('Is it round?') }, { status: 'answered', answer: 'b) No. Square.' });
  pass('an answer on its way is neither lost nor kept twice');
  // Whether an answer arrived may stay unknown. The word to check first is there each time the decision is opened, until it is answered again.
  await page.unroute(answers);
  await page.route(answers, route => route.abort());
  await mode('Team'); await row('Ada').click();
  await put('Is it heavy?');
  await note.fill('Very.');
  await answer.click();
  const unsure = decision.locator('.problem');
  await unsure.filter({ hasText: /\S/ }).waitFor();
  const warning = await unsure.innerText();
  assert.match(warning, /may not have been answered/);
  for (let n = 0; n < 2; n++) {
    await close.click();
    await decision.waitFor({ state: 'detached' });
    await mode('Attention');
    await row('Is it heavy?').click();
    await note.waitFor();
    assert.deepEqual([await note.inputValue(), await unsure.innerText()], ['Very.', warning]);
  }
  await page.unroute(answers);
  await answer.click();
  await decision.getByText('This has been answered or withdrawn.').waitFor({ timeout: 15_000 });
  pass('the reason an answer came back stays with it');

  // Of a long talk only the latest is read, so its first message is not the request and is shown.
  await mode('Team'); await row('Ada').click();
  h.askDecision({ by: ada.id, to: 'operator', working_on: 'The sign-in form.', why_yours: 'You own the page.', situation: 'It is not settled.', question: 'Is it long?', options: ['Yes', 'No'] });
  const long = h.db.get<{ conversation_id: number }>("SELECT conversation_id FROM requests WHERE question='Is it long?'")!.conversation_id;
  for (let n = 1; n <= 260; n++) h.post(long, operator.id, `Remark ${n}.`);
  const talkRead = page.waitForResponse(one => new URL(one.url()).pathname.endsWith('/conversation/C-' + long));
  await ask.filter({ hasText: 'Is it long?' }).click({ timeout: 15_000 });
  const read = (await (await talkRead).json()).messages;
  assert.ok(read.length < 260, 'only the latest is read');
  await decision.locator('.message', { hasText: 'Remark 260.' }).waitFor();
  assert.match(await decision.locator('.message').first().innerText(), new RegExp(read[0].body.replace('.', '\\.')));
  assert.equal(await decision.locator('.message').count(), read.length);
  pass('a long talk leaves out nothing that was read');
  // Opened again with the page, a decision is there once the company has been read.
  await page.reload();
  await decision.locator('.message', { hasText: 'Remark 260.' }).waitFor({ timeout: 15_000 });
  assert.equal(await decision.getByRole('heading', { name: 'Is it long?' }).isVisible(), true);
  pass('a decision left open is there after a reload');
  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  if (allowedBefore === undefined) delete process.env.HARNESS_ALLOWED_ORIGINS; else process.env.HARNESS_ALLOWED_ORIGINS = allowedBefore;
  await web?.close();
  files.close();
  h.db.raw.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
