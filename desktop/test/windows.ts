// The windows of the app: a tab torn off, carried onto another window, and what comes back on the next start.
// The pointer is the test's own: the app is told where it is, since moving the real one would take it from whoever is here.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { driveApp, serve, signIn, team } from './driver.ts';

const pass = (name: string) => console.log('PASS ' + name);
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'headcount-windows-')));
const shots = process.env.SCAFFOLD_SHOTS;
const server = await serve(root, 'north', 'Ada', 'Bo', 'Cy');
const driven = driveApp(join(root, 'profile'));

/** The workspace of a window as a picture: columns " | ", rows " / ", the shown tab in [brackets]. */
const picture = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.workspace > .column')].map(column => [...column.querySelectorAll('.stack')].map(stack =>
  [...stack.querySelectorAll('.tab')].map(tab => { const name = tab.querySelector('.title')!.textContent; return tab.classList.contains('active') ? `[${name}]` : name; }).join(' ')).join(' / ')).join(' | '));
const becomes = async (page: Page, wanted: string) => { for (let tries = 0; await picture(page) !== wanted; tries++) { if (tries > 80) assert.equal(await picture(page), wanted); await page.waitForTimeout(50); } };
/** Whole pages of the app, without the label that follows the pointer. */
const pages = () => driven.app.windows().filter(page => page.url().startsWith('app://'));
const count = async (wanted: number) => { for (let tries = 0; pages().length !== wanted; tries++) { assert.ok(tries < 120, `${pages().length} windows, not ${wanted}`); await new Promise(done => setTimeout(done, 50)); } };
/** Where the window showing `page` stands, or puts it somewhere. */
const stand = (page: Page, bounds?: object) => driven.app.browserWindow(page).then(window => window.evaluate((one, to) => { if (to) one.setBounds(to as any); return one.getContentBounds(); }, bounds));
const pointAt = (x: number, y: number) => driven.app.evaluate(({ screen }, point) => { screen.getCursorScreenPoint = () => point; }, { x, y });
const tab = (page: Page, name: string) => page.locator('.tab', { hasText: name });
/** Takes hold of a tab and carries it out of its window, to a point of the screen. */
async function carryOut(page: Page, name: string, x: number, y: number) {
  await pointAt(x, y);
  const box = (await tab(page, name).boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 30);
  await page.mouse.move(-40, 200);
}

try {
  let main = await driven.open();
  await main.getByLabel('Serve address').fill(server.url);
  await main.getByRole('button', { name: 'Connect' }).click();
  // Narrow enough to start with one column, whatever the size of the screen.
  await stand(main, { x: 60, y: 40, width: 1000, height: 640 });
  await signIn(main, server.account, true);
  await team(main, 'Ada');
  const row = (name: string) => main.locator('.navigator .row', { hasText: name }).first();
  await row('Cy').click();
  await row('Ada').click();
  await row('Bo').click({ button: 'middle' });
  await becomes(main, 'Ada [Bo]');
  const held = (await tab(main, 'Bo').boundingBox())!, whole = (await main.locator('.stack').boundingBox())!;
  await main.mouse.move(held.x + 30, held.y + 10);
  await main.mouse.down();
  await main.mouse.move(held.x + 60, held.y + 40);
  await main.mouse.move(whole.x + whole.width - 20, whole.y + whole.height / 2);
  await main.mouse.up();
  await becomes(main, '[Ada] | [Bo]');

  // Torn off, a tab becomes a window where it was let go, with what was typed in it and where it has been.
  await tab(main, 'Ada').click();
  await main.locator('.stack.focused').getByLabel('Message').fill('half a thought');
  await carryOut(main, 'Ada', 400, 300);
  // Back over its own window it is only a tab again, and Escape lets it go without moving it.
  await main.mouse.move(300, 200);
  await main.mouse.move(-40, 200);
  await main.keyboard.press('Escape');
  await main.mouse.up();
  await becomes(main, '[Ada] | [Bo]');
  assert.equal(pages().length, 1);
  await carryOut(main, 'Ada', 400, 300);
  await main.mouse.up();
  await count(2);
  let torn = pages().find(page => page !== main)!;
  await becomes(torn, '[Ada]');
  await becomes(main, '[Bo]');
  assert.equal(await torn.getByLabel('Message').inputValue(), 'half a thought');
  assert.equal(await torn.locator('.navigator').isVisible(), false);
  const at = await stand(torn);
  assert.ok(Math.abs(at.x - 310) < 40 && Math.abs(at.y - 286) < 60, 'it stands where it was let go: ' + JSON.stringify(at));
  assert.match(await torn.title(), /Ada/);
  if (shots) await torn.screenshot({ path: `${shots}/d4-torn-off.png` });
  await torn.getByRole('button', { name: 'Back', exact: true }).click();
  await becomes(torn, '[Cy]');
  await torn.getByRole('button', { name: 'Forward', exact: true }).click();
  await becomes(torn, '[Ada]');
  pass('a tab let go outside becomes a window there, with what was typed and where it has been');

  // Carried over another window, that one marks where it would land; let go, it lands there, and an emptied window closes.
  await torn.getByLabel('Message').fill('the other half');
  await stand(torn, { x: 1100, y: 40, width: 600, height: 640 });
  const into = await stand(main), stack = (await main.locator('.stack').boundingBox())!;
  await carryOut(torn, 'Ada', Math.round(into.x + stack.x + stack.width - 20), Math.round(into.y + stack.y + stack.height / 2));
  await main.locator('.drop-mark:not([hidden])').waitFor();
  if (shots) await main.screenshot({ path: `${shots}/d5-carried-over.png` });
  await torn.mouse.up();
  await count(1);
  await becomes(main, '[Bo] | [Ada]');
  assert.equal(await main.locator('.drop-mark').count(), 0);
  assert.equal(await main.locator('.stack.focused').getByLabel('Message').inputValue(), 'the other half');
  pass('carried over another window a tab shows where it lands, and lands there');

  // The same from the menu of a tab, without a pointer to carry it.
  const fromMenu = async (page: Page, name: string, item: string) => { await tab(page, name).click({ button: 'right' }); await page.getByRole('menuitem', { name: item }).click(); };
  await main.locator('.stack.focused').getByLabel('Message').fill('goes along');
  await fromMenu(main, 'Ada', 'Move to a window of its own');
  await count(2);
  torn = pages().find(page => page !== main)!;
  await becomes(torn, '[Ada]');
  // The bars of all windows go with the main one's colours, whatever a window torn off before thinks, or when it comes and goes.
  const tone = () => driven.app.evaluate(({ nativeTheme }) => nativeTheme.themeSource);
  const choose = async (theme: string) => {
    await main.getByRole('button', { name: 'Settings', exact: true }).click();
    await main.getByLabel('Theme').selectOption(theme);
    await main.keyboard.press('Escape');
  };
  // The main window is the one the person has before them, whatever the desktop of the machine makes of it.
  await driven.app.browserWindow(main).then(window => window.evaluate(one => { (globalThis as any).front = one; }));
  await driven.app.evaluate(({ BrowserWindow }) => { const real = BrowserWindow.getFocusedWindow; (globalThis as any).realFront = () => { BrowserWindow.getFocusedWindow = real; }; BrowserWindow.getFocusedWindow = () => (globalThis as any).front; });
  await choose('amber');
  assert.equal(await tone(), 'dark');
  await torn.evaluate(() => (globalThis as any).headcountDesktop.tone('light'));
  assert.equal(await tone(), 'dark');
  assert.equal(await torn.getByLabel('Message').inputValue(), 'goes along');
  await torn.reload();
  await becomes(torn, '[Ada]');
  assert.equal(await tone(), 'dark');
  await torn.getByLabel('Message').fill('goes along');
  // What was typed went along, and none of it is left for the next view here.
  await row('Ada').click({ button: 'right' });
  await main.getByRole('menuitem', { name: 'Open in a new tab' }).click();
  await becomes(main, 'Bo [Ada]');
  assert.equal(await main.locator('.stack.focused').getByLabel('Message').inputValue(), '');
  await fromMenu(torn, 'Ada', 'Move to the main window');
  await count(1);
  await becomes(main, 'Bo [Ada]');
  assert.equal(await main.locator('.stack.focused').getByLabel('Message').inputValue(), 'goes along');
  assert.equal(await tone(), 'dark', 'the window that went took no colours along');
  await choose('system');
  assert.equal(await tone(), 'system');
  await driven.app.evaluate(() => (globalThis as any).realFront());
  pass('the menu of a tab does both, and the bars of the windows stay with the main one\'s colours');

  // A tab whose message is still being sent goes once that is settled, so a message that fails goes along with the reason.
  const ada = () => main.locator('.stack.focused');
  await driven.app.evaluate(({ net }) => {
    const held = (globalThis as any).held = { sent: [] as (() => void)[], reading: null as Promise<void> | null, read: () => {}, over: () => { net.fetch = before; } }, before = net.fetch;
    net.fetch = async (url: any, init: any) => {
      if (new URL(url).pathname.endsWith('/state')) await held.reading;
      if (!/\/tool\/(conv_(open|post)|decision_answer)$/.test(new URL(url).pathname)) return before.call(net, url, init);
      await new Promise<void>(done => held.sent.push(done));
      return Response.json({ ok: false, error: 'Not now' }, { status: 400 });
    };
  });
  const sent = () => driven.app.evaluate(() => (globalThis as any).held.sent.length as number);
  const refuse = async () => {   // the one sent first
    for (let tries = 0; !await sent(); tries++) { assert.ok(tries < 100, 'there is none to refuse'); await main.waitForTimeout(50); }
    await driven.app.evaluate(() => (globalThis as any).held.sent.shift()());
  };
  const failing = async (words = 'on its way') => {
    await ada().getByLabel('Message').fill(words);
    await ada().getByLabel('Message').press('Enter');
    for (let tries = 0; await sent() !== 1; tries++) { assert.ok(tries < 100, 'nothing was sent'); await main.waitForTimeout(50); }
  };
  await failing();
  await fromMenu(main, 'Ada', 'Move to a window of its own');
  await main.waitForTimeout(300);
  assert.equal(pages().length, 1, 'it waits');
  await refuse();
  await count(2);
  torn = pages().find(page => page !== main)!;
  await becomes(torn, '[Ada]');
  await torn.getByText('Not sent: Not now').waitFor();
  assert.equal(await torn.getByLabel('Message').inputValue(), 'on its way');
  await fromMenu(torn, 'Ada', 'Move to the main window');
  await count(1);
  await becomes(main, 'Bo [Ada]');
  await ada().getByText('Not sent: Not now').waitFor();
  // One that takes too long keeps the tab where it is, also when the view it was sent from has been left and come back to.
  await failing();
  await tab(main, 'Bo').click();
  await main.getByRole('button', { name: 'Close Ada' }).click();
  await becomes(main, '[Bo]');
  await row('Ada').click({ button: 'right' });
  await main.getByRole('menuitem', { name: 'Open in a new tab' }).click();
  await becomes(main, 'Bo [Ada]');
  await fromMenu(main, 'Ada', 'Move to a window of its own');
  await main.getByRole('alert').getByText('still being sent').waitFor();
  await main.getByRole('button', { name: 'Close', exact: true }).last().click();
  assert.equal(pages().length, 1);
  await refuse();
  await ada().getByText('Not sent: Not now').waitFor();
  assert.equal(await ada().getByLabel('Message').inputValue(), 'on its way');
  // The same, refused in time: it goes along.
  await failing();
  await main.getByRole('button', { name: 'Close Ada' }).click();
  await becomes(main, '[Bo]');
  await row('Ada').click({ button: 'right' });
  await main.getByRole('menuitem', { name: 'Open in a new tab' }).click();
  await becomes(main, 'Bo [Ada]');
  await fromMenu(main, 'Ada', 'Move to a window of its own');
  await main.waitForTimeout(300);
  await refuse();
  await count(2);
  torn = pages().find(page => page !== main)!;
  await becomes(torn, '[Ada]');
  await torn.getByText('Not sent: Not now').waitFor();
  assert.equal(await torn.getByLabel('Message').inputValue(), 'on its way');
  await row('Ada').click({ button: 'right' });
  await main.getByRole('menuitem', { name: 'Open in a new tab' }).click();
  await becomes(main, 'Bo [Ada]');
  assert.equal(await ada().getByLabel('Message').inputValue(), '', 'none of it is left here');
  await fromMenu(torn, 'Ada', 'Move to the main window');
  await count(1);
  // Closed while it waits to go, and opened again: that is another view, which stays, with all that is written and sent in it.
  await failing('the first');
  await fromMenu(main, 'Ada', 'Move to a window of its own');
  await main.getByRole('button', { name: 'Close Ada' }).click();
  await becomes(main, '[Bo]');
  await row('Ada').click({ button: 'right' });
  await main.getByRole('menuitem', { name: 'Open in a new tab' }).click();
  await becomes(main, 'Bo [Ada]');
  await failing('the second');   // which waits for the first, as they have no chat yet
  await ada().getByLabel('Message').fill('the third');
  await refuse();
  await main.waitForTimeout(400);
  assert.equal(pages().length, 1, 'the view it was asked of has gone, so nothing goes');
  assert.equal(await ada().getByLabel('Message').inputValue(), 'the third\n\nthe first');
  await refuse();
  await main.waitForTimeout(400);
  assert.equal(await ada().getByLabel('Message').inputValue(), 'the third\n\nthe first\n\nthe second');
  assert.equal(await picture(main), 'Bo [Ada]');
  // The same once it has gone, before the other window has said whether it holds it: what went is there or here, never both.
  const answer = (got: boolean | null) => driven.app.evaluate(({ ipcMain }, got) => {
    const all = (ipcMain as any)._invokeHandlers, at = globalThis as any;
    if (got !== null) return at.answer(got);
    const was = all.get('received'), wait = new Promise(done => { at.answer = done; });
    all.set('received', async (event: unknown, given: any) => { at.asked = true; const got = await wait; at.asked = false; all.set('received', was); return was(event, { ...given, got }); });
  }, got);
  for (const got of [true, false]) {
    await ada().getByLabel('Message').fill('what went');
    await answer(null);
    await fromMenu(main, 'Ada', 'Move to a window of its own');
    for (let tries = 0; !await driven.app.evaluate(() => (globalThis as any).asked); tries++) { assert.ok(tries < 100, 'it did not go'); await main.waitForTimeout(50); }
    await main.getByRole('button', { name: 'Close Ada' }).click();
    await becomes(main, '[Bo]');
    await row('Ada').click({ button: 'right' });
    await main.getByRole('menuitem', { name: 'Open in a new tab' }).click();
    await becomes(main, 'Bo [Ada]');
    assert.equal(await ada().getByLabel('Message').inputValue(), '', 'what went is on its way');
    await ada().getByLabel('Message').fill('what is new');
    await answer(got);
    if (got) {
      await main.waitForTimeout(400);
      assert.equal(await ada().getByLabel('Message').inputValue(), 'what is new');
      torn = pages().find(page => page !== main)!;
      assert.equal(await torn.getByLabel('Message').inputValue(), 'what went');
      await fromMenu(torn, 'Ada', 'Move to the main window');
    } else {
      await main.getByRole('alert').getByText('did not take it in').waitFor();
      await main.getByRole('button', { name: 'Close', exact: true }).last().click();
      assert.equal(await ada().getByLabel('Message').inputValue(), 'what is new\n\nwhat went');
    }
    await count(1);
  }
  pass('a tab waits for its message to be sent before it goes to another window');

  // So does a decision for its answer and for a question asked in it. Refused, both go along with the reason, there and back.
  server.h.askDecision({ by: server.h.staff('ada').id, to: 'operator', working_on: 'Painting the front door of the house.', why_yours: 'It is your house and your door.', situation: 'The door has its first coat and waits for a colour.', question: 'Which colour?', options: ['Red', 'Blue'] });
  await ada().locator('.ask').click({ timeout: 15_000 });
  await becomes(main, 'Bo [D-1]');
  const sentIs = async (wanted: number) => { for (let tries = 0; await sent() !== wanted; tries++) { assert.ok(tries < 100, 'it was not sent'); await main.waitForTimeout(50); } };
  await ada().getByLabel('Question', { exact: true }).fill('Matt or gloss?');
  await ada().getByLabel('Question', { exact: true }).press('Enter');
  await sentIs(1);
  await ada().getByRole('radio', { name: /Blue/ }).click();
  await ada().getByLabel('Note').fill('A dark one.');
  await ada().getByRole('button', { name: 'Answer', exact: true }).click();
  await sentIs(2);
  await fromMenu(main, 'D-1', 'Move to a window of its own');
  await refuse();
  await main.waitForTimeout(300);
  assert.equal(pages().length, 1, 'it waits for both');
  await refuse();
  await count(2);
  torn = pages().find(page => page !== main)!;
  const stands = async (page: Page) => {
    await page.getByText('Not answered: Not now').waitFor();
    await page.getByText('Not sent: Not now').waitFor();
    assert.deepEqual([await page.getByLabel('Note').inputValue(), await page.getByRole('radio', { name: /Blue/ }).getAttribute('aria-checked'), await page.getByLabel('Question', { exact: true }).inputValue()], ['A dark one.', 'true', 'Matt or gloss?']);
  };
  await stands(torn);
  await fromMenu(torn, 'D-1', 'Move to the main window');
  await count(1);
  await becomes(main, 'Bo [D-1]');
  await stands(main);
  // A window still reading the company holds what came with the decision, also when it is left before that is done.
  await driven.app.evaluate(() => { const { held } = globalThis as any; held.reading = new Promise<void>(done => { held.read = () => { held.reading = null; done(); }; }); });
  await fromMenu(main, 'D-1', 'Move to a window of its own');
  await count(2);
  torn = pages().find(page => page !== main)!;
  await becomes(torn, '[D-1]');
  assert.equal(await torn.getByLabel('Question', { exact: true }).count(), 0, 'it has not read whose decision this is');
  await torn.getByRole('button', { name: 'Back', exact: true }).click();
  await becomes(torn, '[ada]');
  await driven.app.evaluate(() => (globalThis as any).held.read());
  await becomes(torn, '[Ada]');
  await torn.getByRole('button', { name: 'Forward', exact: true }).click();
  await becomes(torn, '[D-1]');
  await stands(torn);
  await fromMenu(torn, 'D-1', 'Move to the main window');
  await count(1);
  await becomes(main, 'Bo [D-1]');
  await stands(main);
  await ada().getByRole('button', { name: 'Back', exact: true }).click();
  await becomes(main, 'Bo [Ada]');
  await driven.app.evaluate(() => (globalThis as any).held.over());
  pass('a decision waits for its answer and its question before it goes to another window');

  // The same chat open in both windows, with something unsent in each: moved together, neither is lost.
  await main.locator('.stack.focused').getByLabel('Message').fill('written here');
  await row('Ada').click({ button: 'right' });
  await main.getByRole('menuitem', { name: 'Open in a new window' }).click();
  await count(2);
  torn = pages().find(page => page !== main)!;
  await becomes(torn, '[Ada]');
  await torn.getByLabel('Message').fill('written there');
  // A window that does not take the tab in leaves it where it is, as it was, and that is said.
  const deaf = (yes: boolean) => driven.app.browserWindow(main).then(window => window.evaluate((one, yes) => {
    const contents = one.webContents as any;
    if (yes) { contents.sendAsBefore = contents.send; contents.unheard = []; contents.send = (...said: unknown[]) => { contents.unheard.push(said); }; }
    else { contents.send = contents.sendAsBefore; for (const said of contents.unheard) contents.send(...said); }
  }, yes));
  await deaf(true);
  await fromMenu(torn, 'Ada', 'Move to the main window');
  await torn.getByRole('alert').getByText('It is still here as it was.').waitFor();
  await torn.getByRole('button', { name: 'Close', exact: true }).last().click();
  await becomes(torn, '[Ada]');
  assert.equal(await torn.getByLabel('Message').inputValue(), 'written there');
  await torn.getByLabel('Message').fill('written there after all');
  assert.equal(await main.locator('.stack.focused').getByLabel('Message').inputValue(), 'written here');
  // It hears of the tab after all, too late: the other window kept it, so nothing changes here either.
  await deaf(false);
  await main.waitForTimeout(400);
  assert.equal(await main.locator('.stack.focused').getByLabel('Message').inputValue(), 'written here');
  assert.equal(await picture(torn), '[Ada]');
  assert.equal(pages().length, 2);
  pass('a tab not taken in stays where it is, with what was typed, and is not taken later');

  await fromMenu(torn, 'Ada', 'Move to the main window');
  await count(1);
  await becomes(main, 'Bo [Ada]');
  assert.equal(await main.locator('.stack.focused').getByLabel('Message').inputValue(), 'written here\n\nwritten there after all');
  pass('a chat open in both windows keeps what was typed in each');

  // What was typed for the session is for the session wherever the tab goes, and what was typed for the chat for the chat.
  const messageIn = (page: Page) => page.locator('.stack.focused').getByLabel('Message');
  const face = (page: Page, name: string) => page.locator('.stack.focused .view-head').getByRole('button', { name, exact: true });
  await messageIn(main).fill('');
  await face(main, 'Session').click();
  await messageIn(main).fill('for the session');
  await row('Ada').click({ button: 'right' });
  await main.getByRole('menuitem', { name: 'Open in a new window' }).click();
  await count(2);
  torn = pages().find(page => page !== main)!;
  await becomes(torn, '[Ada]');
  await messageIn(torn).fill('for the chat');
  await fromMenu(torn, 'Ada', 'Move to the main window');
  await count(1);
  assert.equal(await messageIn(main).inputValue(), 'for the session');
  await face(main, 'Chat').click();
  assert.equal(await messageIn(main).inputValue(), 'for the chat');
  await fromMenu(main, 'Ada', 'Move to a window of its own');
  await count(2);
  torn = pages().find(page => page !== main)!;
  await becomes(torn, '[Ada]');
  assert.equal(await messageIn(torn).inputValue(), 'for the chat');
  await face(torn, 'Session').click();
  assert.equal(await messageIn(torn).inputValue(), 'for the session');
  await messageIn(torn).fill('');
  await fromMenu(torn, 'Ada', 'Move to the main window');
  await count(1);
  await becomes(main, 'Bo [Ada]');
  pass('what was typed for the session and for the chat stay apart');

  // Windows come back where they stood, with what they held, once the main one is signed in.
  await fromMenu(main, 'Ada', 'Move to a window of its own');
  await count(2);
  torn = pages().find(page => page !== main)!;
  await becomes(torn, '[Ada]');
  await stand(torn, { x: 700, y: 120, width: 640, height: 500 });
  const stood = await stand(torn);
  await messageIn(torn).fill('begun in its own window');
  await messageIn(main).fill('begun in the main one');
  await torn.waitForTimeout(600);
  await driven.close();
  main = await driven.open();
  await count(2);
  torn = pages().find(page => page !== main)!;
  // Whichever was seen first, the main window is the one with the lists.
  if (!await main.locator('.navigator').isVisible().catch(() => false)) await main.locator('.shell').waitFor();
  if (await main.locator('.shell.alone').count()) [main, torn] = [torn, main];
  await becomes(torn, '[Ada]');
  await becomes(main, '[Bo]');
  assert.deepEqual(await stand(torn), stood);
  await torn.waitForTimeout(500);
  assert.deepEqual([await messageIn(torn).inputValue(), await messageIn(main).inputValue()], ['begun in its own window', 'begun in the main one']);
  pass('a torn-off window comes back where it stood, with what it held and what was typed');

  // Closing the main window ends the app and keeps the other; signing out closes the other for good.
  await main.getByRole('button', { name: 'Company', exact: true }).click();
  await main.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
  await main.getByRole('heading', { name: 'Sign in to Headcount' }).waitFor();
  await count(1);
  await main.waitForTimeout(600);
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'profile', 'windows.json'), 'utf8')).others, []);
  pass('signing out closes the torn-off windows');
  assert.deepEqual(driven.problems, []);
} catch (error) { console.error(error); process.exitCode = 1; } finally {
  await driven.close();
  await server.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
