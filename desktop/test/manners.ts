// The app as a program among others: its menu under the right mouse button, and its keys.
// No menu reaches the screen of whoever runs this: each is caught as it shows.
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { driveApp, serve, signIn, team } from './driver.ts';

const pass = (name: string) => console.log('PASS ' + name);
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'headcount-manners-')));
const server = await serve(root, 'north', 'Ada', 'Bo');
const driven = driveApp(join(root, 'profile'));
const until = async (wanted: () => Promise<unknown>, what: string) => { for (let tries = 0; !await wanted(); tries++) { assert.ok(tries < 200, what); await new Promise(done => setTimeout(done, 100)); } };

try {
  let page = await driven.open();
  await driven.app.evaluate(({ Menu }) => {
    const caught = (globalThis as any).caught = { menus: [] as string[][] };
    Menu.prototype.popup = function () { caught.menus.push(this.items.map(one => one.type === 'separator' ? '-' : one.role ?? one.label)); };
  });
  const caught = () => driven.app.evaluate(() => (globalThis as any).caught as { menus: string[][] });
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

  await driven.close();
  page = await driven.open();
  await page.locator('.shell').waitFor();
  assert.equal(await zoom(), -0.5);
  pass('the zoom is kept');
  assert.deepEqual(driven.problems, []);
} catch (error) { console.error(error); process.exitCode = 1; } finally {
  await driven.close();
  await server.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
