// The app as a program among others: its menu under the right mouse button, its keys, and what it tells the person while
// they look elsewhere. Nothing reaches the screen of whoever runs this: menus and notifications are caught as they show.
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { driveApp, serve, signIn, team } from './driver.ts';

const pass = (name: string) => console.log('PASS ' + name);
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'headcount-manners-')));
const server = await serve(root, 'north', 'Ada', 'Bo'), { h } = server;
const driven = driveApp(join(root, 'profile'));
const until = async (wanted: () => Promise<unknown>, what: string) => { for (let tries = 0; !await wanted(); tries++) { assert.ok(tries < 200, what); await new Promise(done => setTimeout(done, 100)); } };

try {
  let page = await driven.open();
  await driven.app.evaluate(({ Menu, Notification, BrowserWindow }) => {
    const caught = (globalThis as any).caught = { menus: [] as string[][], told: [] as any[], badge: '', front: true };
    Menu.prototype.popup = function () { caught.menus.push(this.items.map(one => one.type === 'separator' ? '-' : one.role ?? one.label)); };
    Notification.isSupported = () => true;   // a machine for tests may have nothing that shows them
    Notification.prototype.show = function () { caught.told.push(this); };
    BrowserWindow.prototype.setOverlayIcon = function (picture, words) { caught.badge = (picture && !picture.isEmpty() ? 'shown ' : '') + words; };
    BrowserWindow.getFocusedWindow = () => caught.front ? BrowserWindow.getAllWindows()[0] : null;
  });
  const caught = () => driven.app.evaluate(() => { const { menus, told, badge } = (globalThis as any).caught; return { menus, badge, told: told.map((one: any) => [one.title, one.body]) }; });
  const ask = (question: string) => h.askDecision({ by: h.staff('ada').id, to: 'operator', working_on: 'I am setting up the first server for the north company, as you asked.', why_yours: 'It decides what every person has to type, so it is yours to say.', situation: 'There are two ways to go and both of them work. The first is what most servers use, the second is free on this machine.', question, options: ['this', 'that'] });
  // This waits before the app has read anything, while nobody looks: it is counted and not told.
  ask('Which port?');
  await driven.app.evaluate(() => { (globalThis as any).caught.front = false; });
  await page.getByLabel('Serve address').fill(server.url);
  await page.getByRole('button', { name: 'Connect' }).click();
  await signIn(page, server.account, true);
  await team(page, 'Ada');
  await page.locator('.navigator .row', { hasText: 'Ada' }).first().click();
  const field = page.getByLabel('Message');
  await field.fill('some words');
  await field.click({ button: 'right' });
  await until(async () => (await caught()).menus.length === 1, 'no menu came');
  assert.deepEqual((await caught()).menus[0].slice(-4), ['cut', 'copy', 'paste', 'selectall']);
  // Where the page has a menu of its own, that one shows and not the other as well.
  await page.locator('.tab', { hasText: 'Ada' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to a window of its own' }).waitFor();
  await page.keyboard.press('Escape');
  assert.equal((await caught()).menus.length, 1);
  pass('the right mouse button has a menu that fits what is under it');

  const press = (key: string) => driven.app.evaluate(({ BrowserWindow }, keyCode) => { for (const type of ['keyDown', 'keyUp'] as const) BrowserWindow.getAllWindows()[0].webContents.sendInputEvent({ type, keyCode, modifiers: ['control'] }); }, key);
  const zoom = () => driven.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomLevel());
  await press('='); await press('=');
  await until(async () => await zoom() === 1, 'Ctrl and plus do not zoom');
  await press('0');
  await until(async () => await zoom() === 0, 'Ctrl and nought do not go back');
  await press('-');
  await until(async () => await zoom() === -0.5, 'Ctrl and minus do not zoom');
  await page.keyboard.press('Control+w');
  await page.getByRole('heading', { name: 'Nothing open' }).waitFor();
  await page.keyboard.press('Control+w');
  assert.equal(await page.locator('.shell').count(), 1, 'with nothing open it closes nothing');
  pass('Ctrl+W closes the tab in use, and Ctrl with plus, minus and nought zooms');

  await page.locator('.rail .count', { hasText: '1' }).waitFor();
  if (process.platform === 'win32') await until(async () => (await caught()).badge === 'shown 1 waiting on you', 'the count is not on the taskbar');
  assert.deepEqual((await caught()).told, [], 'what was there already was told as news');
  // What comes while the app is in front is only counted; while it is not, it is told as well.
  await driven.app.evaluate(() => { (globalThis as any).caught.front = true; });
  ask('Which name?');
  await page.locator('.rail .count', { hasText: '2' }).waitFor();
  assert.deepEqual((await caught()).told, []);
  await driven.app.evaluate(({ BrowserWindow }) => { (globalThis as any).caught.front = false; BrowserWindow.getAllWindows()[0].minimize(); });
  ask('Which host?');
  await until(async () => (await caught()).told.length === 1, 'nothing was told while the window was out of sight');
  assert.deepEqual((await caught()).told, [['Ada needs a decision', 'Which host?']]);
  await driven.app.evaluate(() => { (globalThis as any).caught.told[0].emit('click'); });
  await page.locator('.stack.focused').getByText('Which host?').first().waitFor();
  assert.equal(await driven.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized()), false);
  pass('what comes to wait while the person looks elsewhere is told once, and opens when clicked');

  // The zoom is the person's, also when the app ends the moment after they change it.
  await press('-');
  await until(async () => await zoom() === -1, 'Ctrl and minus do not zoom');
  await driven.close();
  page = await driven.open();
  await page.locator('.shell').waitFor();
  assert.equal(await zoom(), -1);
  pass('the zoom is kept, also when the app ends right after it changed');
  assert.deepEqual(driven.problems, []);
} catch (error) { console.error(error); process.exitCode = 1; } finally {
  await driven.close();
  await server.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
