// The new interface on a company read from Serve, in a real browser: the team, a ticket and a chat show what Serve
// holds, follow it as it changes, and a message can be sent.
import assert from 'node:assert/strict';
import { byStrength } from '../../src/web/app/live/company.js';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { CompanyContext } from '#headcount/company.ts';
import { registerCompany } from '#headcount/company-registration.ts';
import { DB } from '#headcount/db.ts';
import { SessionImports } from '#headcount/external-session-import.ts';
import { Harness } from '#headcount/harness.ts';
import { openWebCompanies } from '#headcount/web-companies.ts';
import { recordsFor } from '#headcount/records.ts';
import { startWeb } from '#headcount/web.ts';
import { seedFixtureLogin } from '../fixtures/auth-client.ts';
import { startFileServer } from '../fixtures/file-server.ts';
import { webDir } from '../../tools/server-checkout.ts';

const pass = (name: string) => console.log('PASS ' + name);
const files = await startFileServer(webDir);
const shots = process.env.SCAFFOLD_SHOTS;

const root = mkdtempSync(join(tmpdir(), 'headcount-live-company-'));
const authDb = join(root, 'auth.db');
// A session held by another program, in a folder of its own, for the import.
process.env.CODEX_HOME = join(root, 'codex-profile');
process.env.HARNESS_CODEX_BIN = fileURLToPath(new URL('../fixtures/local-codex-fork.cjs', import.meta.url));
mkdirSync(process.env.CODEX_HOME);
mkdirSync(join(root, 'checkout'));
const heldFolder = realpathSync.native(join(root, 'checkout'));
const h = new Harness(new DB(new CompanyContext(join(root, 'company'), 'fixture')));
h.definePosition({ slug: 'manager', title: 'Manager', can_manage: true });
h.definePosition({ slug: 'builder', title: 'Builder', reports_to: 'manager' });
h.definePosition({ slug: 'hands', title: 'Hands', kind: 'worker', reports_to: 'manager' });
const operator = h.hire({ handle: 'operator', name: 'Olive Operator', kind: 'human', position: 'manager' });
const ada = h.hire({ handle: 'ada', name: 'Ada', kind: 'agent', position: 'builder' });
registerCompany(h.db, { name: 'Fixture Company', owner: operator.handle });
const ticket = h.createTicket({ by: operator.id, owner: 'operator', assignee: 'ada', title: 'Wire the sign-in page', priority: 'high',
  brief: '## Problem\nThe page has no sign-in.\n\n## Done\nA person can sign in. See C-1 for the talk.',
  items: [{ kind: 'scope', text: 'The form' }, { kind: 'scope', text: 'The errors' }, { kind: 'check', text: 'A browser test signs in' }] });
h.updateTicket(ticket, operator.id, { status: 'in_progress', now: 'Building the form' });
h.hire({ handle: 'bo', name: 'Bo', kind: 'human', position: 'builder' });
// Two accounts with what they offer, so there is something to choose between.
const checkedAt = new Date().toISOString();
const claudeAccount = h.defineAccount({ name: 'anthropic', provider: 'claude' });
h.setAccountUsage(claudeAccount.id, { ok: true, checked_at: checkedAt, windows: [], models: [{ id: 'claude-opus-fixture', effort_levels: ['low', 'high'] }, { id: 'claude-sonnet-fixture' }] });
const codexAccount = h.defineAccount({ name: 'openai', provider: 'codex' });
h.setAccountUsage(codexAccount.id, { ok: true, checked_at: checkedAt, windows: [], models: [{ id: 'gpt-fixture' }] });
h.definePosition({ slug: 'checker', title: 'Checker', reports_to: 'manager' });
h.hire({ handle: 'cy', name: 'Cy', kind: 'human', position: 'checker' });
// Three people, so it is a group and not the chat between two of them.
h.kbWrite({ by: operator.id, title: 'How we sign in', tags: ['auth'], body: `# How we sign in\n\nOne page, **two** steps, via \`auth/status\`.\n\n## Steps\n\n- where is Serve\n- who are you, see T-${ticket}\n\n| Step | Asks |\n|---|---|\n| one | the address |\n` });
const talk = h.openConversation({ by: ada.id, title: 'Planning', members: ['operator', 'bo'], message: `The plan is on T-${ticket}.` });

const allowedBefore = process.env.HARNESS_ALLOWED_ORIGINS;
process.env.HARNESS_ALLOWED_ORIGINS = files.origin;
let web: ReturnType<typeof startWeb> | undefined;
const browser = await chromium.launch({ executablePath: process.env.WEB_BOOT_CHROMIUM });
try {
  const companies = openWebCompanies(h, operator.handle, undefined);
  await new Promise<void>(onListening => { web = startWeb(h, { me: operator.handle, companies, authDb, port: 0, publicOrigin: '', onListening,
    sessionImports: new SessionImports(companies.list.map(one => one.h), async () => [
      { id: 'held-one', title: 'Held session', cwd: heldFolder, model: 'gpt-5.1' }, { id: 'held-two', title: 'Another held session', cwd: heldFolder }], heldFolder) }); });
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
  // Those who share a role stand together under its name; a role held by one has no heading.
  assert.deepEqual(await page.locator('.navigator .role-row').allInnerTexts().then(all => all.map(one => one.replace(/\s+/g, ' ').trim())), ['Builder 2', 'Hands 0']);
  await page.locator('.navigator .role-row').first().click();
  assert.equal(await row('Ada').count(), 0);
  await row('Cy').waitFor();
  await page.locator('.navigator .role-row').first().click();
  await row('Ada').waitFor();
  // A ticket given to someone whose session is on no ticket still shows as in their hand.
  const given = h.createTicket({ by: operator.id, owner: 'operator', assignee: 'bo', title: 'Review the sign-in page' });
  h.updateTicket(given, operator.id, { status: 'in_progress' });
  await row('Bo').getByText('T-' + given, { exact: true }).waitFor({ timeout: 15_000 });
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

  // A chat that is new to the reader shows what they have not read from its first message on; those that were there do not.
  h.openConversation({ by: ada.id, title: 'News for you', members: ['operator', 'bo'], message: 'It is up.' });
  await mode('Chats');
  await row('News for you').locator('.count').waitFor({ timeout: 15_000 });
  assert.equal(await row('News for you').locator('.count').innerText(), '1');
  assert.equal(await row('Planning').locator('.count').count(), 0);
  await page.reload();
  await row('News for you').locator('.count').waitFor({ timeout: 15_000 });
  await row('News for you').click();
  await row('News for you').locator('.count').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Close News for you' }).click();
  pass('the first message of a new chat counts as unread until it is opened');

  // A chat with one person opens with their first message.
  await mode('Team');
  await row('Ada').click();
  const direct = page.locator('.view', { has: page.locator('.composer') });
  await direct.getByText('Nothing has been said here yet.').waitFor();
  // Others sent before Serve has opened the chat go into the same one, in order, and one that is refused holds up none.
  const opens = (url: URL) => url.pathname.endsWith('/tool/conv_open'), opened = Promise.withResolvers<void>();
  let openings = 0;
  await page.route(opens, async route => { openings++; await opened.promise; await (openings === 1 ? route.fulfill({ status: 400, json: { ok: false, error: 'Not now' } }) : route.continue()); });
  for (const words of ['Refused at first', 'How is it going?', 'And the tests?']) {
    await direct.getByLabel('Message').fill(words);
    await direct.getByLabel('Message').press('Enter');
    await direct.locator('.message', { hasText: words }).waitFor({ timeout: 15_000 });
  }
  await page.waitForTimeout(500);
  opened.resolve();
  const saved = () => h.db.all<{ conversation_id: number; body: string }>("SELECT conversation_id, body FROM messages WHERE body IN ('Refused at first', 'How is it going?', 'And the tests?') ORDER BY id");
  for (const end = Date.now() + 15_000; saved().length < 2 && Date.now() < end;) await page.waitForTimeout(100);
  assert.deepEqual(saved().map(one => one.body), ['How is it going?', 'And the tests?']);
  assert.equal(new Set(saved().map(one => one.conversation_id)).size, 1, 'both are in one chat');
  assert.equal(openings, 2, 'the one refused and the one that opened it');
  await page.unroute(opens);
  await direct.locator('.message.sending').waitFor({ state: 'detached' });
  assert.equal(await direct.getByLabel('Message').inputValue(), 'Refused at first');
  await direct.getByLabel('Message').fill('');
  pass('a first message to a person opens their chat, sent with Enter, and those right after join it');

  // A message that could not be sent comes back to the field, under what has been typed since, or when the chat is opened again.
  const written = direct.getByLabel('Message'), sends = (url: URL) => url.pathname.endsWith('/tool/conv_post');
  let stopped = Promise.withResolvers<() => void>(), reached = true;
  await page.route(sends, async route => { await new Promise<void>(done => stopped.resolve(done)); await (reached ? route.fulfill({ status: 400, json: { ok: false, error: 'Not now' } }) : route.abort()); });
  const failing = async (words: string) => { stopped = Promise.withResolvers(); await written.fill(words); await written.press('Enter'); return stopped.promise; };
  let refuse = await failing('This one fails');
  await written.fill('The next one');
  await written.press('Home');
  refuse();
  await direct.getByText('Not sent: Not now').waitFor();
  assert.equal(await written.inputValue(), 'The next one\n\nThis one fails');
  assert.equal(await written.evaluate((field: HTMLTextAreaElement) => field.selectionStart), 0, 'the writer goes on where they were');
  // With no answer it may have arrived all the same, and that is what is said.
  reached = false;
  refuse = await failing('This one fails later');
  await row('Bo').click();
  await direct.getByRole('heading', { name: 'Bo' }).waitFor();
  refuse();
  await row('Ada').click();
  await direct.getByText('This may not have been sent').waitFor();
  await page.unroute(sends);
  // Why it is there stays with it for as long as it is not sent.
  await row('Bo').click();
  await direct.getByRole('heading', { name: 'Bo' }).waitFor();
  await row('Ada').click();
  await direct.getByText('This may not have been sent').waitFor();
  assert.equal(await written.inputValue(), 'This one fails later');
  await written.fill('');
  pass('a message that could not be sent is not lost');

  // A pasted picture waits in the tray, goes with the message and shows in it.
  await direct.getByLabel('Message').evaluate(field => {
    const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'dot.png', { type: 'image/png' }));
    field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await direct.locator('.tray img').waitFor();
  await direct.getByLabel('Message').fill('Line one');
  await direct.getByLabel('Message').press('Shift+Enter');
  await direct.getByLabel('Message').pressSequentially('line two');
  await direct.getByLabel('Message').press('Enter');
  const shown = direct.locator('.message .picture');
  await shown.waitFor({ timeout: 15_000 });
  await page.waitForFunction(() => (document.querySelector('.message .picture') as HTMLImageElement)?.naturalWidth === 1);
  assert.match(await direct.locator('.message', { hasText: 'Line one' }).innerText(), /Line one\nline two/);
  assert.equal(await direct.locator('.tray img').count(), 0);
  // A picture opens on its own over the workspace, and Escape returns.
  await shown.click();
  await page.getByRole('dialog', { name: 'dot.png' }).getByText('1 × 1 · 100%').waitFor();
  assert.equal(await page.getByRole('button', { name: '1:1' }).isDisabled(), true, 'a picture that fits is already at its true size');
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: 'dot.png' }).waitFor({ state: 'detached' });
  // One larger than the window is fitted, and goes to its true size and back.
  await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 3000, height: 2000 });
    const dot = Object.assign(document.createElement('canvas'), { width: 2, height: 2 });
    (await import(new URL('ui/picture-viewer.js', location.href).href)).showPicture([{ src: dot.toDataURL(), name: 'dot.png' }, { src: canvas.toDataURL(), name: 'wide.png' }], 1);
  });
  const viewer = page.getByRole('dialog', { name: 'wide.png' }), width = () => viewer.locator('img').evaluate(image => image.getBoundingClientRect().width);
  await viewer.getByText(/3000 × 2000 · \d\d%/).waitFor();
  assert.ok(await width() < 1400);
  await viewer.getByRole('button', { name: '1:1' }).click();
  await viewer.getByText('3000 × 2000 · 100%').waitFor();
  assert.equal(await width(), 3000);
  // At its true size the middle of the picture stays in the middle of the window.
  const middle = await viewer.locator('.picture-stage').evaluate(stage => [stage.scrollLeft + stage.clientWidth / 2, stage.scrollTop + stage.clientHeight / 2]);
  assert.ok(Math.abs(middle[0] - 1512) < 30 && Math.abs(middle[1] - 1012) < 30, String(middle));
  await viewer.getByRole('button', { name: 'Fit' }).click();
  assert.ok(await width() < 1400);
  // The others of the same place are a step away, by button or arrow key.
  await page.getByText('2 of 2').waitFor();
  await page.keyboard.press('ArrowLeft');
  await page.getByRole('dialog', { name: 'dot.png' }).getByText('2 × 2 · 100%').waitFor();
  assert.equal(await page.getByRole('button', { name: 'The picture before' }).isVisible(), false);
  await page.getByRole('button', { name: 'The picture after' }).click();
  await viewer.getByText(/3000 × 2000/).waitFor();
  await viewer.getByRole('button', { name: 'Close' }).click();
  await viewer.waitFor({ state: 'detached' });
  pass('a picture is looked at on its own, fitted or at its true size');
  pass('a pasted picture is sent and shown; Shift+Enter breaks the line');
  await shot('l2-live-chat');

  // What an agent without a session runs on is chosen from its view and saved for its next session.
  await direct.getByRole('button', { name: 'Change model and effort' }).click();
  const picker = page.locator('.model-picker');
  await picker.getByText('anthropic').click();
  await picker.getByRole('radio', { name: /claude-opus-fixture/ }).click();
  await picker.getByRole('group', { name: 'Effort' }).getByRole('button', { name: 'high' }).click();
  await picker.getByText('Saved. It applies from its next session.').waitFor();
  await picker.getByRole('button', { name: 'Apply' }).click();
  await picker.waitFor({ state: 'detached' });
  assert.deepEqual({ ...h.db.get('SELECT model, effort, account_id FROM staff WHERE id=?', ada.id) }, { model: 'claude-opus-fixture', effort: 'high', account_id: claudeAccount.id });
  pass('a model, account and effort are chosen for an agent');

  // A message in a chat that is not open counts on its row until the chat is opened.
  await mode('Chats');
  h.post(Number(String(talk).replace(/\D/g, '')), ada.id, 'One more thing.');
  const planning = row('Planning');
  await page.waitForFunction(() => [...document.querySelectorAll('.navigator .row')].find(one => one.textContent!.includes('Planning'))?.querySelector('.count')?.textContent === '1', null, { timeout: 15_000 });
  await planning.click();
  await page.waitForFunction(() => ![...document.querySelectorAll('.navigator .row')].find(one => one.textContent!.includes('Planning'))?.querySelector('.count'), null, { timeout: 15_000 });
  pass('a chat counts what has not been read');

  // Someone at the end of a chat stays at the end as more is said; someone further up keeps their place.
  const talkId = Number(String(talk).replace(/\D/g, '')), group = page.locator('.view:visible', { has: page.locator('.composer') });
  const scroller = group.locator('.view-body'), fromEnd = () => scroller.evaluate(node => Math.round(node.scrollHeight - node.scrollTop - node.clientHeight));
  for (let n = 1; n <= 40; n++) h.post(talkId, operator.id, `Line ${n} of many.`);
  await group.locator('.message', { hasText: 'Line 40 of many.' }).waitFor({ timeout: 15_000 });
  await page.waitForFunction(() => { const node = document.querySelector('.view:not([hidden]) .view-body')!; return node.scrollHeight - node.scrollTop - node.clientHeight < 2; });
  await scroller.evaluate(node => { node.scrollTop = 120; });
  await page.waitForTimeout(100);
  h.post(talkId, operator.id, 'Said while reading further up.');
  await group.locator('.message', { hasText: 'Said while reading further up.' }).waitFor({ timeout: 15_000 });
  assert.equal(await scroller.evaluate(node => Math.round(node.scrollTop)), 120);
  await scroller.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await page.waitForTimeout(100);
  h.post(talkId, operator.id, 'Said while reading the end.');
  await group.locator('.message', { hasText: 'Said while reading the end.' }).waitFor({ timeout: 15_000 });
  assert.ok(await fromEnd() < 2, 'the end stays in sight');
  pass('a chat keeps the reader where they are, or at the end');

  // A link to a post from before those the chat shows reads the posts around it, marks it and brings it into sight.
  const old = h.db.get<{ id: number }>("SELECT id FROM messages WHERE body='Line 1 of many.'")!.id;
  for (let n = 1; n <= 210; n++) h.post(talkId, operator.id, `Filler ${n}.`);
  h.post(talkId, operator.id, `It began at C-${talkId}:${old}, long ago.`);
  await group.locator(`.ref[data-post="${old}"]`).click({ timeout: 15_000 });
  const pointed = group.locator('.message.pointed', { hasText: 'Line 1 of many.' });
  await pointed.waitFor({ timeout: 15_000 });
  await group.locator('.messages .between').waitFor();
  await page.waitForTimeout(300);
  assert.equal(await pointed.evaluate(node => { const box = node.getBoundingClientRect(), port = node.closest('.view-body')!.getBoundingClientRect(); return box.top >= port.top && box.bottom <= port.bottom; }), true);
  pass('a link to an old post reads the posts around it and marks it');

  // An article reads as a page, with its lists and references.
  await mode('Knowledge');
  await row('How we sign in').click();
  const article = page.locator('.article');
  await article.locator('li', { hasText: 'where is Serve' }).waitFor();
  assert.equal(await article.locator('.ref', { hasText: 'T-' + ticket }).count(), 1);
  assert.equal(await article.locator('strong').innerText(), 'two');
  assert.equal(await article.locator('p code').innerText(), 'auth/status');
  assert.equal(await article.locator('td').first().innerText(), 'one');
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
  // What it says may change while a note is typed: the box keeps the words, the focus and the place in them.
  await decision.getByLabel('Note').click();
  await page.keyboard.type('Banners less.');
  for (let n = 0; n < 5; n++) await page.keyboard.press('ArrowLeft');
  h.db.run("UPDATE requests SET working_on='The sign-in form, second try.'");
  h.updateTicket(ticket, operator.id, { now: 'Trying again' });
  await decision.getByText('The sign-in form, second try.').waitFor({ timeout: 15_000 });
  await page.keyboard.type('get missed ');
  assert.equal(await decision.getByLabel('Note').inputValue(), 'Banners get missed less.');
  await decision.getByRole('button', { name: 'Answer' }).click();
  await decision.getByText('This has been answered or withdrawn.').waitFor({ timeout: 15_000 });
  assert.equal(await row('Where should errors show?').count(), 0, 'Serve no longer lists it as waiting');
  assert.match(JSON.stringify(h.db.all('SELECT * FROM requests')), /Banners get missed less\./, 'Serve has the answer');
  pass('a decision is answered from its view');
  await shot('l3-live-decision');

  // An agent's session reads as what it was told and said, with the steps between folded.
  const at = new Date().toISOString();
  h.db.run(`INSERT INTO sessions (staff_id,status,runtime,sdk_session_id,created_at,updated_at) VALUES (?,?,?,?,?,?)`, ada.id, 'idle', 'gemini', 'fixture-record', at, at);
  const sid = h.db.get<{ id: number }>('SELECT max(id) AS id FROM sessions')!.id;
  recordsFor(h.context).appendGemini(sid, 'fixture-record', [
    { role: 'user', kind: 'text', text: 'Build the form.' },
    { role: 'assistant', kind: 'call', id: 'c1', name: 'read_file', input: 'src/form.js' }, { role: 'tool', kind: 'result', id: 'c1', name: 'read_file', output: 'the form source' },
    { role: 'assistant', kind: 'call', id: 'c2', name: 'read_file', input: 'src/errors.js' }, { role: 'tool', kind: 'result', id: 'c2', name: 'read_file', output: 'the errors source' },
    { role: 'assistant', kind: 'text', text: 'The form is built.\n\n- one field\n- one button' }]);
  await mode('Team');
  await row('Ada').click();
  const agent = page.locator('.view', { has: page.locator('.composer') });
  await agent.getByRole('button', { name: 'Session', exact: true }).click();
  const session = agent.locator('.session');
  await session.locator('.said li', { hasText: 'one button' }).waitFor({ timeout: 15_000 });
  await session.locator('.asked', { hasText: 'Build the form.' }).waitFor();
  const steps = session.locator('details.steps');
  assert.match(await steps.locator('> summary').innerText(), /Actions\s*2\s*Read ×2/);
  assert.equal(await session.getByText('the errors source').count(), 0, 'steps stay folded until asked for');
  await steps.locator('> summary').click();
  await steps.locator('details.step > summary', { hasText: 'src/errors.js' }).click();
  await session.getByText('the errors source').waitFor();
  // Another session of the agent is read by choosing it, and the first by choosing it back.
  h.db.run(`INSERT INTO sessions (staff_id,status,runtime,sdk_session_id,created_at,updated_at) VALUES (?,?,?,?,?,?)`, ada.id, 'ended', 'gemini', 'fixture-other', at, at);
  const other = h.db.get<{ id: number }>('SELECT max(id) AS id FROM sessions')!.id;
  recordsFor(h.context).appendGemini(other, 'fixture-other', [{ role: 'user', kind: 'text', text: 'Tidy the errors.' }, { role: 'assistant', kind: 'text', text: 'The errors are tidied.' }]);
  const pick = session.getByLabel('Session');
  await pick.waitFor({ timeout: 15_000 });
  await pick.selectOption('S-' + other);
  await session.locator('.said', { hasText: 'The errors are tidied.' }).waitFor({ timeout: 15_000 });
  assert.equal(await session.getByText('The form is built.').count(), 0);
  await session.getByLabel('Session').selectOption('S-' + sid);
  await session.locator('.said li', { hasText: 'one button' }).waitFor({ timeout: 15_000 });
  // A turn still running follows what is saved, marked as under way, and gives way once Serve has saved it. No turn
  // runs here, so what Serve would say of one is put into its answer.
  const running = (url: URL) => url.pathname.endsWith(`/session/S-${sid}/record`);
  await page.route(running, async route => {
    const answer = await route.fetch(), record = await answer.json();
    await route.fulfill({ response: answer, json: { ...record, live: { session: 'S-' + sid, turn: 2, thread: 't', omitted: 3, entries: [
      { key: 't:7', kind: 'text', role: 'assistant', name: null, text: 'Looking at the button now.' },
      { key: 't:8', kind: 'call', role: 'assistant', name: 'shell', text: JSON.stringify({ command: ['bash', '-lc', 'npm test'] }) },
      { key: 't:9', kind: 'result', role: 'tool', name: 'shell', text: 'all passed', truncated: true }] } } });
  });
  await session.locator('.under-way', { hasText: 'This turn is under way.' }).waitFor({ timeout: 15_000 });
  assert.match(await session.locator('.under-way').innerText(), /3 earlier entries of it not shown/);
  await session.locator('.said', { hasText: 'Looking at the button now.' }).waitFor();
  const live = session.locator('details.steps').last();
  assert.match(await live.locator('> summary').innerText(), /Actions\s*1\s*shell/);
  await live.locator('> summary').click();
  await live.locator('details.step.ran > summary', { hasText: 'npm test' }).waitFor();
  assert.deepEqual(await session.locator(':scope > *').evaluateAll(nodes => nodes.map(node => node.className.split(' ')[0]).filter(name => name !== 'arriving').slice(-3)), ['under-way', 'said', 'steps']);
  await page.unroute(running);
  await session.locator('.under-way').waitFor({ state: 'detached', timeout: 15_000 });
  assert.equal(await session.getByText('Looking at the button now.').count(), 0);
  // What waits for the agent stands faint after the record, and one it has taken that the record lacks stands in full;
  // once the record holds a notice it is left to the record. Serve's list of them is stood in for here.
  const listed = (url: URL) => url.pathname.endsWith(`/session/S-${sid}/notices`);
  let landed = false;
  await page.route(listed, route => route.fulfill({ json: { session: sid, version: landed ? 'b' : 'a', more: false, notices: [
    { id: 1, at: '2026-01-01T00:00:00Z', urgent: false, kind: 'notice', from: null, text: 'T-9 "Old" — @morgan: assigned', state: 'received', received_at: '2026-01-01T00:00:01Z', entry: 1, live_key: null },
    { id: 2, at: '2026-01-01T00:00:02Z', urgent: false, kind: 'notice', from: null, text: '@morgan in C-5:77 "Forms": Is it ready?', state: 'received', received_at: new Date().toISOString(), entry: landed ? 4 : null, live_key: null },
    { id: 3, at: '2026-01-01T00:00:04Z', urgent: false, kind: 'typed', from: '@operator', text: 'Stop and look at the label.', state: 'waiting', received_at: null, entry: null, live_key: null },
    { id: 4, at: '2026-01-01T00:00:05Z', urgent: true, kind: 'notice', from: null, text: 'T-7 "Form" — review requested\nBy @morgan.', state: 'waiting', received_at: null, entry: null, live_key: null }] } }));
  const arriving = session.locator('.arriving');
  await arriving.locator('.heard.taken', { hasText: 'Is it ready?' }).waitFor({ timeout: 15_000 });
  assert.deepEqual(await arriving.locator(':scope > *').evaluateAll(nodes => nodes.map(node => [node.className.split(' ')[0], node.classList.contains('waiting')])),
    [['heard', false], ['arriving-line', false], ['asked', true], ['notice', true]]);
  assert.ok(Number(await arriving.locator('.asked').evaluate(node => getComputedStyle(node).opacity)) < 0.6, 'what waits is faint');
  assert.equal(await arriving.getByText('T-9').count(), 0, 'what the record holds is not said twice');
  assert.equal(await arriving.locator('.notice .urgent').innerText(), 'URGENT');
  await shot('l4b-arriving');
  landed = true;
  await arriving.locator('.heard').waitFor({ state: 'detached', timeout: 15_000 });
  await page.unroute(listed);
  await arriving.getByText('Stop and look at the label.').waitFor({ state: 'detached', timeout: 15_000 });
  // A Serve that lists them gives the real ones: nothing has run here, so what was sent to the agent still waits.
  const answer = await page.waitForResponse(response => listed(new URL(response.url())), { timeout: 15_000 }), real = answer.ok() ? (await answer.json()).notices : null;
  if (real?.length) {
    await arriving.locator('.waiting').first().waitFor({ timeout: 15_000 });
    // The first few stand; the rest are counted behind a fold, so a long wait is not a wall.
    const waits = real.filter((one: { state: string }) => one.state === 'waiting').length;
    assert.equal(await arriving.locator(':scope > .waiting').count(), Math.min(5, waits));
    assert.match(await arriving.locator('.arriving-line').innerText(), new RegExp('^' + (waits === 1 ? 'One waits' : waits + '( or more)? wait')));
    if (waits > 5) assert.equal(await arriving.locator('details.told-fold > summary').innerText(), `${waits - 5} more waiting`);
    await shot('l4c-arriving-real');
    console.log(`NOTE Serve listed ${real.length} notices for the session; those waiting are shown`);
  } else {
    await arriving.waitFor({ state: 'detached', timeout: 15_000 });
    console.log('NOTE this Serve does not list notices; none are shown');
  }
  pass('a session reads as words, with its steps folded; a turn under way follows what is saved; what waits for the agent is faint');
  await shot('l4-live-session');
  // The session before the one read is fetched from Serve and put above it, each under a line that names it.
  await session.getByLabel('Session').selectOption('S-' + other);
  await session.locator('.said', { hasText: 'The errors are tidied.' }).waitFor({ timeout: 15_000 });
  await session.getByRole('button', { name: new RegExp('Show the session before this: S-' + sid) }).click();
  await session.locator('.said li', { hasText: 'one button' }).waitFor({ timeout: 15_000 });
  assert.deepEqual(await session.locator('.session-start').evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.session)), ['S-' + sid, 'S-' + other]);
  assert.ok(await session.locator('.said li', { hasText: 'one button' }).evaluate(node => node.compareDocumentPosition([...document.querySelectorAll('.session-start')].at(-1)!) & Node.DOCUMENT_POSITION_FOLLOWING), 'the earlier one stands above');
  await shot('l4d-sessions-stacked');
  pass('an earlier session is read from Serve and stands above the one read');

  // The context names the parts of the prompt and reads a memory in full when it is opened.
  h.ctxSet(ada, 'me', 'form-notes', 'The form has **one** field.\n\n- keep it that way', 'What was decided about the form');
  await agent.getByRole('button', { name: 'Context', exact: true }).click();
  const memory = agent.locator('details.memory', { hasText: 'form-notes' });
  await memory.locator('summary').click();
  await memory.locator('.memory-text strong', { hasText: 'one' }).waitFor({ timeout: 15_000 });
  // It stays open as the context is read again.
  h.ctxSet(ada, 'me', 'later-note', 'Added later.', 'A second memory');
  await agent.locator('details.memory', { hasText: 'later-note' }).waitFor({ timeout: 15_000 });
  assert.equal(await memory.locator('.memory-text strong', { hasText: 'one' }).isVisible(), true);
  // The memories of one kind fold away under its heading, and stay folded when the list is read again.
  const kind = agent.locator('details.memory-scope', { hasText: 'form-notes' });
  await kind.locator('> summary').click();
  await memory.waitFor({ state: 'hidden' });
  await kind.locator('> summary').click();
  await memory.locator('.memory-text strong', { hasText: 'one' }).waitFor();
  assert.ok(await agent.locator('details.prompt-part').count() >= 1, 'the prompt is shown by its parts');
  pass('the context shows the prompt by its parts and reads a memory in full');
  await agent.getByRole('button', { name: 'Session', exact: true }).click();

  // With a session in progress a change of model is queued for its next turn, and can be withdrawn.
  h.db.run(`UPDATE sessions SET runtime='claude', account_id=?, model='claude-opus-fixture' WHERE id=?`, claudeAccount.id, sid);
  const pending = () => h.switchState(h.session(sid)).pending;
  await agent.getByRole('button', { name: 'Change model and effort' }).click();
  await picker.getByText('openai').click();
  await picker.getByRole('radio', { name: /gpt-fixture/ }).click();
  assert.equal(await picker.getByRole('group', { name: 'How to change' }).getByRole('button', { name: 'Direct swap' }).getAttribute('aria-pressed'), 'true');
  await picker.getByRole('button', { name: 'Apply' }).click();
  await picker.waitFor({ state: 'detached' });
  assert.equal(pending()?.model, 'gpt-fixture');
  // The choice gives way to what is waiting, with a way to withdraw it; then the choice comes back.
  await agent.locator('.queued-swap', { hasText: 'Changes to gpt-fixture on openai at its next turn' }).waitFor({ timeout: 15_000 });
  assert.equal(await agent.getByRole('button', { name: 'Change model and effort' }).count(), 0);
  await agent.locator('.queued-swap').getByRole('button', { name: 'Cancel' }).click();
  await agent.getByRole('button', { name: 'Change model and effort' }).waitFor({ timeout: 15_000 });
  assert.equal(pending(), undefined);
  pass('a change of model is queued for a running session and can be withdrawn');

  // Settings read from Serve and save to it; what Serve refuses is said.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.locator('.settings'), nav = (name: string) => settings.locator('nav').getByRole('button', { name, exact: true });
  await nav('Guidance').click();
  await settings.getByText('Nothing is saved yet.').waitFor();
  await settings.getByLabel('Heading').fill('Fixture standards');
  const level = (at: number) => settings.locator('.settings-section.level').nth(at);
  await level(0).getByLabel('Text').fill('Say what changed and why.');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await settings.getByText('Nothing is saved yet.').waitFor({ state: 'detached' });
  await nav('Review criteria').click();
  await level(0).getByRole('button', { name: 'Add a criterion' }).click();
  await level(0).getByLabel('Short name 1').fill('Not A Slug');
  await level(0).getByLabel('What the reviewer checks 1').fill('The change is tested.');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await settings.locator('.save-bar').getByText(/^Not saved: /).waitFor();
  await level(0).getByLabel('Short name 1').fill('tested');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await settings.locator('.save-bar').waitFor({ state: 'hidden' });
  assert.equal(await level(0).getByLabel('Short name 1').inputValue(), 'tested');
  // The levels of guidance stand under one another: the company's, then a role's, chosen from a list and saved with it.
  await nav('Guidance').click();
  assert.equal(await level(0).getByLabel('Text').inputValue(), 'Say what changed and why.');
  await level(2).getByLabel('Role', { exact: true }).selectOption({ label: 'Builder' });
  await level(2).getByLabel('Text').fill('Build what the ticket asks for.');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await settings.locator('.save-bar').waitFor({ state: 'hidden' });
  assert.equal(h.db.get<{ role_prompt: string }>(`SELECT role_prompt FROM positions WHERE slug='builder'`)!.role_prompt, 'Build what the ticket asks for.');
  await nav('Roles').click();
  await settings.locator('.item-list .row', { hasText: 'Builder' }).click();
  await settings.getByLabel('Answerable for').fill('Builds what the tickets ask for.');
  // What its holders run on: a model and its account are chosen as one, strongest first.
  await settings.getByRole('button', { name: 'Add a model' }).click();
  assert.equal(await settings.getByLabel('Model, and the account it runs on 1').locator('option').first().innerText(), 'claude-opus-fixture on anthropic');
  await settings.getByLabel('Model, and the account it runs on 1').selectOption({ label: 'gpt-fixture on openai' });
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await settings.locator('.save-bar').waitFor({ state: 'hidden' });
  assert.equal(h.db.get<{ description: string }>(`SELECT description FROM positions WHERE slug='builder'`)!.description, 'Builds what the tickets ask for.');
  assert.deepEqual(JSON.parse(h.db.get<{ worker_model_pairs: string }>(`SELECT worker_model_pairs FROM positions WHERE slug='builder'`)!.worker_model_pairs).map((pair: { model: string }) => pair.model), ['gpt-fixture']);
  assert.equal(await settings.getByLabel('Model, and the account it runs on 1').inputValue(), codexAccount.id + '|gpt-fixture');
  // What its holders may reach follows the server until it is set, and does so again once that is taken back.
  const reach = () => { const { codex_sandbox, network } = h.position('builder'); return [codex_sandbox, network]; }, shellAccess = settings.getByLabel('Shell access'), internet = settings.getByRole('switch', { name: 'Internet access' });
  const keep = async () => { await settings.getByRole('button', { name: 'Save', exact: true }).click(); await settings.locator('.save-bar').waitFor({ state: 'hidden' }); };
  assert.deepEqual([reach(), await shellAccess.inputValue(), await internet.getAttribute('aria-checked')], [[null, null], '', 'true']);
  await shellAccess.selectOption({ label: 'Full access' });
  await internet.click();
  await keep();
  assert.deepEqual([reach(), await shellAccess.inputValue(), await internet.getAttribute('aria-checked')], [['full', 0], 'full', 'false']);
  await shellAccess.scrollIntoViewIfNeeded();
  await shot('l5-role-reach');
  await shellAccess.selectOption({ index: 0 });
  await internet.click();
  await keep();
  assert.deepEqual(reach(), [null, null]);
  // Who may not change them, or on a server that cannot hold agents to them, reads what is set; saving something else leaves them alone.
  const rolesRead = (url: URL) => url.pathname.endsWith('/positions'), defined: Record<string, unknown>[] = [], define = (url: URL) => url.pathname.endsWith('/tool/position_define');
  const fixed = <T extends { slug: string }>(role: T) => role.slug === 'builder' ? { ...role, codex_sandbox: 'full', codex_sandbox_editable: false, network: 0, network_applies: false } : role;
  await page.route(rolesRead, async route => { const answer = await route.fetch(), given = await answer.json(); await route.fulfill({ response: answer, json: Array.isArray(given) ? given.map(fixed) : { ...given, positions: given.positions.map(fixed) } }); });
  await page.route(define, async route => { defined.push(route.request().postDataJSON()); await route.continue(); });
  await nav('Roles').click();
  await settings.locator('.item-list .row', { hasText: 'Builder' }).click();
  await settings.getByText('This server cannot hold agents to it').waitFor();
  assert.deepEqual([await shellAccess.count(), await internet.count(), await settings.locator('.setting[data-key="shell"] .control').innerText(), await settings.locator('.setting[data-key="network"] .control').innerText()],
    [0, 0, 'Full access\nChanged by a person who manages', 'Off\nThis server cannot hold agents to it']);
  await settings.getByLabel('Answerable for').fill('Builds what the tickets ask for, and no more.');
  await keep();
  assert.deepEqual(defined, [{ slug: 'builder', description: 'Builds what the tickets ask for, and no more.' }]);
  await page.unrouteAll({ behavior: 'wait' });
  // A role, a person and a project are added from their lists, and what is added is opened.
  await nav('Roles').click();
  await settings.getByRole('button', { name: 'New role' }).click();
  await settings.locator('.add-form').getByLabel('Title').fill('Night Watch');
  await settings.locator('.add-form').getByLabel('Answers to').selectOption({ label: 'Manager' });
  await settings.locator('.add-form').getByRole('button', { name: 'New role' }).click();
  assert.equal(await settings.getByLabel('Title', { exact: true }).inputValue(), 'Night Watch');
  assert.equal(h.position('night-watch').title, 'Night Watch');
  assert.equal(await nav('People').count(), 0, 'people are set up from the lists, not from a page of settings');
  await settings.getByRole('button', { name: 'Add a person' }).click();
  await settings.locator('.add-form').getByLabel('Name').fill('Nel Owl');
  await settings.locator('.add-form').getByRole('button', { name: 'Add a person' }).click();
  await settings.locator('.setting[data-key="held"] tbody tr', { hasText: 'nel-owl' }).waitFor();
  assert.equal(h.staff('nel-owl').kind, 'agent');
  await nav('Projects').click();
  await settings.getByRole('button', { name: 'New project' }).click();
  await settings.locator('.add-form').getByLabel('Name').fill('Field Kit');
  await settings.locator('.add-form').getByRole('button', { name: 'New project' }).click();
  assert.equal(await settings.getByLabel('Name', { exact: true }).inputValue(), 'Field Kit');
  assert.equal(h.project('field-kit').name, 'Field Kit');
  await nav('Model accounts').click();
  await settings.locator('.item-list .row', { hasText: 'anthropic' }).click();
  await settings.getByText('Signs in with').waitFor();
  // What the person follows besides their own work: a watch is added and stopped.
  await nav('Following').click();
  await settings.getByRole('button', { name: 'Follow something' }).click();
  await settings.locator('.add-form').getByLabel('Kind').selectOption('kb_article');
  await settings.locator('.add-form').getByLabel('What').fill('kb:how-we-sign-in');
  await settings.locator('.add-form').getByRole('button', { name: 'Follow something' }).click();
  await settings.locator('.things tbody tr', { hasText: 'kb:how-we-sign-in' }).waitFor();
  assert.deepEqual(h.subscriptions(operator.id).map(one => [one.target_type, one.target]), [['kb_article', 'kb:how-we-sign-in']]);
  await settings.locator('.things tbody tr', { hasText: 'kb:how-we-sign-in' }).getByRole('button', { name: 'Stop' }).click();
  await settings.locator('.things tbody tr', { hasText: 'kb:how-we-sign-in' }).waitFor({ state: 'detached' });
  assert.deepEqual(h.subscriptions(operator.id), []);

  // What belongs to the person and to the server: a token is shown once when made and revoked after; the browser in use is listed.
  await nav('Access tokens').click();
  await settings.getByRole('button', { name: 'New token' }).click();
  await settings.locator('.add-form').getByLabel('Name').fill('Fixture script');
  await settings.locator('.add-form').getByRole('button', { name: 'New token' }).click();
  assert.match(await settings.locator('.setting[data-key="made"] .value').innerText(), /^hc_pat_/);
  await settings.getByRole('button', { name: 'I have copied it' }).click();
  await settings.locator('.setting[data-key="made"]').waitFor({ state: 'detached' });
  assert.match(await settings.locator('.things tbody tr').innerText(), /Fixture script[\s\S]*read[\s\S]*hc_pat_/);
  await settings.getByRole('button', { name: 'Revoke' }).click();
  await settings.getByRole('button', { name: 'Revoke' }).click();
  await settings.locator('.things').getByText('None.').waitFor();
  await nav('Signed-in browsers').click();
  await settings.locator('.things tbody tr', { hasText: '(this one)' }).waitFor();
  await nav('Users').click();
  await settings.locator('.things tbody tr', { hasText: account.login }).waitFor();
  await nav('Company access').click();
  await settings.locator('.things tbody tr', { hasText: 'Fixture Company' }).waitFor();
  await nav('How it was started').click();
  await settings.locator('.setting').first().waitFor();
  await shot('l5-live-settings');
  await page.keyboard.press('Escape');
  pass('settings are read from Serve and saved to it');

  // A person's own settings open from their row, as a window about them alone.
  await mode('Team');
  await row('Ada').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Settings for Ada…' }).click();
  const about = page.locator('.settings.alone');
  assert.equal(await about.locator('nav').count(), 0);
  await about.getByLabel('Knows about').fill('forms, sign-in');
  await about.getByRole('button', { name: 'Save', exact: true }).click();
  await about.locator('.save-bar').waitFor({ state: 'hidden' });
  assert.deepEqual(h.tagsOf('staff', ada.id).sort(), ['forms', 'sign-in']);
  await page.keyboard.press('Escape');
  pass('a person is set up from their row');

  // An agent's own shell and internet access come before its role's. The server these tests run keeps them for roles
  // alone, and nothing is said of them; what one that keeps them would say is put into its answers.
  const openAda = async () => { await row('Ada').click({ button: 'right' }); await page.getByRole('menuitem', { name: 'Settings for Ada…' }).click(); await about.getByLabel('Knows about').waitFor(); };
  await openAda();
  assert.equal(await about.getByLabel('Shell access').count(), 0);
  await page.keyboard.press('Escape');
  const own: Record<string, unknown> = { codex_sandbox: null, network_own: null }, sent: object[] = [];
  let everyone = true, may = true, refusing = false;
  const adaRead = (url: URL) => url.pathname.endsWith('/staff/ada'), adaSet = (url: URL) => url.pathname.endsWith('/tool/staff_set');
  await page.route(adaRead, async route => { const answer = await route.fetch(); await route.fulfill({ response: answer, json: { ...await answer.json(), runtime: { model: '', account: '', provider: 'codex' }, ...own, codex_sandbox_default: 'confined', network_default: false,
    codex_sandbox_effective: own.codex_sandbox ?? 'confined', network_effective: everyone && (own.codex_sandbox === 'full' || (own.network_own ?? false)), network: 'as the server says it', codex_sandbox_editable: may } }); });
  await page.route(adaSet, async route => { const { handle, ...change } = route.request().postDataJSON(); sent.push(change);
    if (!('codex_sandbox' in change || 'network' in change)) return route.continue();
    if (refusing) return route.fulfill({ status: 400, json: { ok: false, error: 'Not now.' } });
    for (const [name, value] of Object.entries(change)) own[name === 'network' ? 'network_own' : name] = value; await route.fulfill({ json: { ok: true, result: { handle } } }); });
  await openAda();
  const itsShell = about.getByLabel('Shell access'), itsNetwork = about.getByLabel('Internet access'), keepIts = async () => { await about.getByRole('button', { name: 'Save', exact: true }).click(); await about.locator('.save-bar').waitFor({ state: 'hidden' }); };
  assert.deepEqual([await itsShell.locator('option:checked').innerText(), await itsNetwork.locator('option:checked').innerText()], ['As its role: confined', 'As its role: off']);
  assert.equal(await about.getByText('A Claude agent').count(), 0, 'only what counts for the kind of agent it is');
  await itsShell.selectOption({ label: 'Full access' });
  await keepIts();
  await about.getByText('On all the same: with full shell access it cannot be held back').waitFor();
  await itsNetwork.selectOption({ label: 'On' });
  await shot('l6-agent-reach');
  await keepIts();
  assert.deepEqual(sent.splice(0), [{ codex_sandbox: 'full' }, { network: true }]);
  everyone = false;
  await itsShell.selectOption({ index: 0 });
  await keepIts();
  await about.getByText('Off all the same: whoever runs the server turned it off for everyone').waitFor();
  await itsNetwork.selectOption({ index: 0 });
  await keepIts();
  assert.deepEqual(sent.splice(0), [{ codex_sandbox: null }, { network: null }]);
  // Saved while the folders are refused, it says at once what holds now; the folders stay as typed, and only they are sent again.
  everyone = true;
  const place = realpathSync.native(mkdtempSync(join(tmpdir(), 'headcount-place-'))), barOf = (text: string) => about.locator('.save-bar', { hasText: text }).waitFor(), saveIts = () => about.getByRole('button', { name: 'Save', exact: true }).click();
  await itsShell.selectOption({ label: 'Full access' });
  await about.getByRole('button', { name: 'Add a folder' }).click();
  await about.getByLabel('Folder 1').fill(join(place, 'nowhere'));
  await saveIts();
  await barOf('The list of folders was not saved: Configured worker directory is unavailable');
  await about.getByText('On all the same: with full shell access it cannot be held back').waitFor();
  assert.deepEqual([await itsShell.inputValue(), await about.getByLabel('Folder 1').inputValue()], ['full', join(place, 'nowhere')]);
  await about.getByLabel('Folder 1').fill(place);
  await keepIts();
  assert.deepEqual([sent.splice(0), h.additionalWorkdirs(operator.id, 'worker', 'ada').configured], [[{ codex_sandbox: 'full' }], [place]]);
  // Refused while the rest is saved, it stays as chosen, and only it is sent again.
  refusing = true;
  await itsShell.selectOption({ index: 0 });
  await about.getByLabel('Knows about').fill('forms, reach');
  await about.getByRole('button', { name: 'Remove 1' }).click();
  await saveIts();
  await barOf('What it may reach was not saved: Not now. The rest was saved.');
  assert.deepEqual([h.tagsOf('staff', ada.id).sort(), h.additionalWorkdirs(operator.id, 'worker', 'ada').configured, await itsShell.inputValue()], [['forms', 'reach'], [], '']);
  assert.deepEqual(sent.splice(0), [{ expertise: ['forms', 'reach'] }, { codex_sandbox: null }]);
  await about.getByText('On all the same: with full shell access it cannot be held back').waitFor();
  refusing = false;
  await keepIts();
  assert.deepEqual(sent.splice(0), [{ codex_sandbox: null }]);
  rmSync(place, { recursive: true });
  // Who may not change it reads what is set, and saving something else leaves it alone.
  Object.assign(own, { codex_sandbox: 'full', network_own: true });
  may = false;
  await page.keyboard.press('Escape');
  await openAda();
  const said = (where: typeof about, key: string) => where.locator(`.setting[data-key="${key}"] .control`).innerText();
  assert.deepEqual([await itsShell.count(), await itsNetwork.count(), await said(about, 'shell'), await said(about, 'network')], [0, 0, 'Full access\nChanged by a person who manages', 'On\nChanged by a person who manages']);
  await about.getByLabel('Knows about').fill('forms');
  await keepIts();
  assert.deepEqual(sent, [{ expertise: ['forms'] }]);
  await page.unrouteAll({ behavior: 'wait' });   // the agent is read again now and then
  await page.keyboard.press('Escape');
  pass("an agent's own shell and internet access come before its role's, and go back to them");

  // An agent's settings open from the top of its tab too, and hold the folders it may use. What Serve refuses is said.
  await row('Ada').click();
  await page.locator('.view:visible').getByRole('button', { name: 'Settings for Ada' }).click();
  await about.getByRole('heading', { level: 3, name: 'Ada', exact: true }).waitFor();
  const shared = realpathSync.native(mkdtempSync(join(tmpdir(), 'headcount-shared-')));
  try {
    const save = about.getByRole('button', { name: 'Save', exact: true }), given = () => h.additionalWorkdirs(operator.id, 'worker', 'ada').configured;
    await about.getByRole('button', { name: 'Add a folder' }).click();
    await about.getByLabel('Folder 1').fill(join(shared, 'nowhere'));
    await save.click();
    await about.locator('.save-bar', { hasText: 'Not saved: Configured worker directory is unavailable' }).waitFor();
    await about.getByLabel('Folder 1').fill(shared);
    await shot('l6-agent-settings');
    await save.click();
    await about.locator('.save-bar').waitFor({ state: 'hidden' });
    assert.deepEqual(given(), [shared]);
    // Changed elsewhere meanwhile, the list is refused, and what was changed with it is saved and said to be.
    const other = realpathSync.native(mkdtempSync(join(shared, 'other-')));
    await about.getByLabel('Knows about').fill('forms, folders');
    await about.getByRole('button', { name: 'Remove 1' }).click();
    h.saveAdditionalWorkdirs(operator.id, 'worker', 'ada', [shared, other], h.additionalWorkdirs(operator.id, 'worker', 'ada').version);
    // Until the answer is in nothing more can be typed, so nothing typed can be taken for saved; a press closes nothing.
    let answer = () => {};
    const held = new Promise<void>(done => { answer = done; });
    const folders = (url: URL) => url.pathname.endsWith('/staff/ada/workdirs');
    await page.route(folders, async route => { if (route.request().method() !== 'GET') await held; await route.continue(); });
    await save.click();
    await about.locator('.save-bar', { hasText: 'Saving…' }).waitFor();
    const knows = about.getByLabel('Knows about'), place = (await knows.boundingBox())!;
    await page.mouse.click(place.x + 20, place.y + place.height / 2);
    await page.keyboard.type('late');
    assert.equal(await knows.inputValue(), 'forms, folders');
    answer();
    await about.locator('.save-bar', { hasText: 'The list of folders was not saved: The folder list changed. Reload before saving. The rest was saved.' }).waitFor();
    assert.deepEqual(h.tagsOf('staff', ada.id).sort(), ['folders', 'forms']);
    assert.deepEqual(given(), [shared, other], 'the newer list stands');
    await page.unroute(folders);
    // What is typed after it is a change like any other, and goes with the list when both are discarded.
    await knows.fill('forms, folders, late');
    // Discarding shows the newer list, beside what was saved.
    await about.getByRole('button', { name: 'Discard' }).click();
    await about.getByLabel('Folder 2').waitFor();
    assert.equal(await about.getByLabel('Folder 2').inputValue(), other);
    assert.equal(await about.getByLabel('Knows about').inputValue(), 'folders, forms');
    await about.getByRole('button', { name: 'Remove 2' }).click();
    assert.match(await about.locator('.save-bar').innerText(), /^Changes not saved/);
    await save.click();
    await about.locator('.save-bar').waitFor({ state: 'hidden' });
    assert.deepEqual(given(), [shared]);
    // One that has gone stays listed, and is said to be gone.
    rmSync(shared, { recursive: true });
    await page.keyboard.press('Escape');
    await page.locator('.view:visible').getByRole('button', { name: 'Settings for Ada' }).click();
    await about.getByText('Not found now, and so not given: ' + shared).waitFor();
    await about.getByRole('button', { name: 'Remove 1' }).click();
    await save.click();
    await about.locator('.save-bar').waitFor({ state: 'hidden' });
    assert.deepEqual(given(), []);
  } finally { rmSync(shared, { recursive: true, force: true }); }
  await page.keyboard.press('Escape');
  pass('an agent is given folders from the settings at the top of its tab');

  // A pool keeps its heading while empty, and an agent is added to it by name; what Serve refuses is said.
  await mode('Team');
  const pool = page.locator('.navigator .pool-row', { hasText: 'Hands' });
  await pool.waitFor({ timeout: 15_000 });
  await pool.getByRole('button', { name: 'Add an agent to Hands' }).click();
  // What is typed stays while the team is read again.
  await page.getByLabel('What to call the new agent').pressSequentially('Ad');
  h.updateTicket(ticket, operator.id, { now: 'Still building the form' });
  await row('Ada').getByText('Still building the form').waitFor({ timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(3000);
  await page.keyboard.type('a');
  assert.equal(await page.getByLabel('What to call the new agent').inputValue(), 'Ada');
  await page.locator('.pool-form').getByRole('button', { name: 'Add' }).click();
  await page.locator('.pool-form [role=alert]', { hasText: /taken/ }).waitFor();
  await page.getByLabel('What to call the new agent').fill('Hal Nine');
  await page.locator('.pool-form').getByRole('button', { name: 'Add' }).click();
  await row('Hal Nine').waitFor({ timeout: 15_000 });
  assert.equal(h.staff('hal-nine').kind, 'agent');
  pass('an agent is added to a pool by name');

  // An agent is paused and resumed from the menu of its row. One whose turn is still ending can be stopped at once.
  const choose = async (name: string, item: string) => { await row(name).click({ button: 'right' }); await page.getByRole('menuitem', { name: item, exact: true }).click(); };
  await choose('Hal Nine', 'Pause Hal Nine');
  await row('Hal Nine').getByText('Paused', { exact: false }).first().waitFor({ timeout: 15_000 });
  assert.equal(h.staff('hal-nine').status, 'paused');
  await choose('Hal Nine', 'Resume Hal Nine');
  await page.waitForFunction(() => !/paused/i.test(document.querySelector('.navigator .row.person[data-address="chat/@hal-nine"]')!.textContent!), null, { timeout: 15_000 });
  assert.equal(h.staff('hal-nine').status, 'active');
  const turning = h.activeSession(ada.id)!, was = turning.status;
  h.db.run("UPDATE sessions SET status='running' WHERE id=?", turning.id);
  await choose('Ada', 'Pause Ada');
  await row('Ada').getByText('Pausing', { exact: false }).first().waitFor({ timeout: 15_000 });
  await choose('Ada', 'Stop Ada now');
  await page.waitForFunction(() => !document.querySelector('.menu'));
  for (let n = 0; n < 50 && !h.db.get<{ pause_now: number }>('SELECT pause_now FROM sessions WHERE id=?', turning.id)!.pause_now; n++) await page.waitForTimeout(100);
  assert.equal(h.db.get<{ pause_now: number }>('SELECT pause_now FROM sessions WHERE id=?', turning.id)!.pause_now, 1);
  await choose('Ada', 'Resume Ada');
  h.db.run('UPDATE sessions SET status=? WHERE id=?', was, turning.id);
  // What Serve refuses is said.
  await row('Hal Nine').click({ button: 'right' });
  h.db.run("UPDATE staff SET status='retired' WHERE handle='hal-nine'");
  await page.getByRole('menuitem', { name: 'Pause Hal Nine', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'there is nothing to pause' }).waitFor({ timeout: 15_000 });
  h.db.run("UPDATE staff SET status='active' WHERE handle='hal-nine'");
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await row('Hal Nine').waitFor({ timeout: 15_000 });
  pass('an agent is paused, stopped at once and resumed from its menu');

  // An agent is retired from the menu of its row after asking, then deleted with its records.
  await row('Hal Nine').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Retire Hal Nine…' }).click();
  await page.locator('.leave').getByRole('button', { name: 'Retire', exact: true }).click();
  await page.locator('.leave').waitFor({ state: 'detached', timeout: 15_000 });
  await row('Hal Nine').waitFor({ state: 'detached', timeout: 15_000 });
  assert.equal(h.staff('hal-nine').status, 'retired');
  await page.locator('.navigator .retired-row').click();
  await page.locator('.navigator .row.person[data-address="chat/@hal-nine"]').click({ button: 'right' });
  assert.equal(await page.getByRole('menuitem', { name: 'Retire Hal Nine…' }).count(), 0);
  // One who has retired is brought back to the team from the same menu, and can be retired again.
  await page.getByRole('menuitem', { name: 'Restore Hal Nine…' }).click();
  await page.locator('.leave').getByRole('button', { name: 'Restore', exact: true }).click();
  await page.locator('.leave').waitFor({ state: 'detached', timeout: 15_000 });
  await page.waitForFunction(() => document.querySelector('.navigator .row.person[data-address="chat/@hal-nine"]')?.closest('.navigator') && !document.querySelector('.navigator .retired-row'), null, { timeout: 15_000 });
  assert.equal(h.staff('hal-nine').status, 'active');
  await row('Hal Nine').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Retire Hal Nine…' }).click();
  await page.locator('.leave').getByRole('button', { name: 'Retire', exact: true }).click();
  await page.locator('.leave').waitFor({ state: 'detached', timeout: 15_000 });
  await page.locator('.navigator .retired-row').waitFor({ timeout: 15_000 });
  if (await page.locator('.navigator .retired-row').getAttribute('aria-expanded') !== 'true') await page.locator('.navigator .retired-row').click();
  await page.locator('.navigator .row.person[data-address="chat/@hal-nine"]').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete Hal Nine…' }).click();
  await page.locator('.leave').getByRole('button', { name: 'Delete for good' }).click();
  await page.locator('.leave').waitFor({ state: 'detached', timeout: 15_000 });
  await page.locator('.navigator .row.person[data-address="chat/@hal-nine"]').waitFor({ state: 'detached', timeout: 15_000 });
  assert.equal(h.db.get('SELECT 1 AS n FROM staff WHERE handle=?', 'hal-nine'), undefined);
  pass('an agent is retired, restored and deleted from its row');

  // A session another program holds is brought into the pool as a new agent.
  await pool.getByRole('button', { name: 'Add an agent to Hands' }).click();
  await page.locator('.pool-form').getByRole('button', { name: 'Import a session…' }).click();
  const bring = page.getByRole('dialog', { name: 'Import a session into Hands' });
  await bring.getByLabel('Account').selectOption('openai');
  await bring.locator('.import-row', { hasText: 'Another held session' }).waitFor();
  await bring.getByRole('img', { name: 'Loading newer sessions' }).waitFor({ state: 'hidden' });
  await bring.getByLabel('Search sessions').fill('held-one');
  await bring.locator('.import-row', { hasText: 'Another held session' }).waitFor({ state: 'detached' });
  await bring.locator('.import-row', { hasText: 'Held session' }).click();
  await bring.locator('.import-about code', { hasText: heldFolder }).waitFor();
  await bring.getByLabel('What to call the new agent').fill('Carried Over');
  await bring.getByRole('checkbox').check();
  await shot('l7-import');
  await bring.getByRole('button', { name: 'Import', exact: true }).click();
  await bring.waitFor({ state: 'detached', timeout: 30_000 });
  await row('Carried Over').waitFor({ timeout: 15_000 });
  assert.equal(h.activeSession(h.staff('carried-over').id)!.import_source, 'held-one');
  pass('a session held elsewhere is brought into a pool');

  // A chat of two opened by itself is with that person all the same, and offers what their own tab does.
  const held = h.staff('carried-over'), pair = h.openConversation({ by: held.id, title: 'Forms ↔ errors', members: ['operator'], message: 'They read badly.' });
  await mode('Chats');
  await row('Forms ↔ errors').click();
  const two = page.locator('.view:visible');
  await two.getByText('They read badly.').waitFor();
  await two.getByRole('heading', { name: 'Forms ↔ errors' }).waitFor();
  await two.getByRole('button', { name: `Settings for ${held.name}` }).waitFor();
  await two.getByRole('button', { name: 'Session', exact: true }).click();
  await two.getByRole('button', { name: 'Chat', exact: true }).click();
  h.post(Number(String(pair).replace(/\D/g, '')), operator.id, 'I will look.');
  await two.locator('.message', { hasText: 'I will look.' }).waitFor({ timeout: 15_000 });
  // Opened again before the company's chats are read, the tab learns from the chat itself what it is called and whom it is
  // with. It stays with the chat it was opened on though a later one with the same agent is there.
  h.openConversation({ by: held.id, members: ['operator'], message: 'Something else.' });
  let letRead = () => {};
  const chatsRead = new Promise<void>(done => { letRead = done; }), chatList = (url: URL) => url.pathname.endsWith('/conversation-page');
  await page.route(chatList, async route => { await chatsRead; await route.continue(); });
  await page.reload();
  await two.getByText('They read badly.').waitFor({ timeout: 15_000 });
  await two.getByRole('heading', { name: 'Forms ↔ errors' }).waitFor();
  await two.getByRole('button', { name: `Settings for ${held.name}` }).waitFor();
  // Somebody else comes in, and it is no longer that agent's alone, though its name stays and the list is still not read.
  await two.getByRole('button', { name: 'Context', exact: true }).click();
  h.invite(Number(String(pair).replace(/\D/g, '')), held.id, ['ada']);
  await two.locator('.view-head .facts .ref', { hasText: '@ada' }).waitFor({ timeout: 15_000 });
  await two.getByText('They read badly.').waitFor();
  assert.equal(await two.getByRole('button', { name: `Settings for ${held.name}` }).isVisible(), false);
  assert.equal(await two.getByRole('button', { name: 'Session', exact: true }).isVisible(), false);
  h.db.run('DELETE FROM conversation_members WHERE conversation_id=? AND staff_id=?', Number(String(pair).replace(/\D/g, '')), h.staff('ada').id);
  await two.getByRole('button', { name: `Settings for ${held.name}` }).waitFor({ timeout: 15_000 });
  const chatsListed = page.waitForResponse(answer => chatList(new URL(answer.url())));
  letRead();
  await chatsListed;
  await two.getByRole('heading', { name: 'Forms ↔ errors' }).waitFor({ timeout: 15_000 });
  await two.getByRole('button', { name: `Settings for ${held.name}` }).waitFor();
  await two.getByRole('button', { name: 'Context', exact: true }).click();
  await two.getByRole('button', { name: 'Chat', exact: true }).click();
  await two.getByText('They read badly.').waitFor();
  assert.equal(await two.getByText('Something else.').count(), 0);
  await page.unroute(chatList);
  // The chat nobody named goes by the one it is with.
  await mode('Chats');
  await row('↔ @' + held.handle).or(row(`@${held.handle} ↔`)).first().click();
  await two.getByRole('heading', { name: held.name, exact: true }).waitFor();
  await row('Planning').click();
  await page.locator('.view:visible').getByRole('heading', { name: 'Planning' }).waitFor();
  assert.equal(await page.locator('.view:visible').getByRole('button', { name: /^Settings for/ }).count(), 0, 'a group is with no one person');
  pass('a chat of two offers what the tab of its person does');

  // Models are ordered strongest first: by kind, then version, then the variant that thinks harder.
  assert.deepEqual(['gemini-3-flash-lite', 'gemini-3-pro-low', 'gemini-2.5-pro', 'gemini-3-flash', 'gemini-3-pro-high', 'claude-haiku-4-5', 'claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5', 'gpt-5-mini']
    .map(id => ({ id })).sort(byStrength).map(model => model.id),
    ['claude-fable-5-2', 'claude-opus-5-5', 'gemini-3-pro-high', 'gemini-3-pro-low', 'gemini-2.5-pro', 'claude-sonnet-5-5', 'gpt-5-mini', 'claude-haiku-4-5', 'gemini-3-flash', 'gemini-3-flash-lite']);
  pass('models are ordered by strength');

  // Someone joins and shows without a reload; signing out returns to the plain sign-in page.
  await mode('Team');
  h.hire({ handle: 'newcomer', name: 'Nia Newcomer', kind: 'human', position: 'manager' });
  await row('Nia Newcomer').waitFor({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('menuitem', { name: /Signed in as @operator/ }).waitFor();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await page.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
  assert.doesNotMatch(await page.locator('#app').innerText(), /null/);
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
