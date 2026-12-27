// A window for each company: opened, brought to the front, closed, told of and brought back, on a server with three.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { driveApp, serveAll, signIn, team } from './driver.ts';

const pass = (name: string) => console.log('PASS ' + name);
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'headcount-company-windows-')));
const server = await serveAll(root, { north: ['Ada'], south: ['Bo'], east: ['Cy'] });
const driven = driveApp(join(root, 'profile'));

const until = async (what: string, holds: () => Promise<boolean> | boolean) => { for (let tries = 0; !await holds(); tries++) { assert.ok(tries < 160, what); await new Promise(done => setTimeout(done, 50)); } };
const pages = () => driven.app.windows().filter(page => page.url().startsWith('app://'));
/** The windows by what their titles say, sorted. */
const titles = async () => (await Promise.all(pages().map(page => page.title().catch(() => '')))).map(title => title.replace(' company – Headcount', '')).sort().join(', ');
const stand = async (...wanted: string[]) => { let now = ''; await until(`the windows are not ${wanted}`, async () => (now = await titles()) === wanted.sort().join(', ')).catch(error => { throw new Error(`${error.message} but ${now}`); }); };
const windowOf = async (name: string): Promise<Page> => { for (const page of pages()) if ((await page.title()).startsWith(name)) return page; throw new Error('No window of ' + name); };
/** Has the app take a window for the one in front, as the real focus is not the test's to have, and tells which it brought there. */
const lookAt = (page: Page | null) => page ? driven.app.browserWindow(page).then(window => window.evaluate(one => { (globalThis as any).front = one; }))
  : driven.app.evaluate(() => { (globalThis as any).front = null; });
const watchFront = () => driven.app.evaluate(({ BrowserWindow }) => {
  BrowserWindow.getFocusedWindow = () => { const { front } = globalThis as any; return front && !front.isDestroyed() ? front : null; };
  BrowserWindow.prototype.focus = function () { (globalThis as any).front = this; };
});
const front = () => driven.app.evaluate(() => (globalThis as any).front?.getTitle() ?? null);
const account = async (page: Page, item: string) => { await page.getByRole('button', { name: 'Company', exact: true }).click(); await page.getByRole('menuitem', { name: item, exact: true }).click(); };
/** Closes a window as its own button does. */
const shut = (page: Page) => driven.app.browserWindow(page).then(window => window.evaluate(one => one.close()));
const own = async (page: Page, name: string) => { await team(page, name); await page.locator('.navigator .row', { hasText: name }).first().click({ button: 'right' }); await page.getByRole('menuitem', { name: 'Open in a new window' }).click(); };

try {
  let first = await driven.open();
  first.setDefaultTimeout(9000);
  await watchFront();
  await first.getByLabel('Serve address').fill(server.url);
  await first.getByRole('button', { name: 'Connect' }).click();
  await signIn(first, server.account, true);
  await first.getByRole('button', { name: 'north company', exact: true }).click();
  await stand('north');
  await account(first, 'Open south company in a new window');
  await stand('north', 'south');
  const south = await windowOf('south');
  await team(south, 'Bo');
  await team(first, 'Ada');
  assert.equal(await first.locator('.navigator .row', { hasText: 'Bo' }).count(), 0);
  if (process.env.SCAFFOLD_SHOTS) { await first.getByRole('button', { name: 'Company', exact: true }).click(); await first.screenshot({ path: process.env.SCAFFOLD_SHOTS + '/d6-company-menu.png' }); await first.keyboard.press('Escape'); }
  // One it has is brought to the front, by either way to go there, and no second is made.
  for (const item of ['Open south company in a new window', 'Switch to south company']) {
    await lookAt(first);
    await account(first, item);
    await until('the window of the company did not come to the front', async () => await front() === 'south company – Headcount');
    await stand('north', 'south');
  }
  // One without is gone to in the window itself, and that window stays there through a reload.
  await account(south, 'Switch to east company');
  await stand('east', 'north');
  await south.reload();
  await stand('east', 'north');
  await account(south, 'Switch to south company');
  await stand('north', 'south');
  // Asked of two windows at once, the company gets the one that asked first, also while it is still opening there.
  await driven.app.evaluate(({ net }) => {
    const before = net.fetch, at = globalThis as any;
    at.opening = new Promise<void>(done => { at.goOn = () => { net.fetch = before; done(); }; });
    net.fetch = async (url: any, init: any) => { if (new URL(url).pathname === '/api/auth/me') await at.opening; return before.call(net, url, init); };
  });
  await account(south, 'Switch to east company');
  await south.locator('.shell').waitFor({ state: 'detached' });
  await lookAt(first);
  await account(first, 'Switch to east company');
  await until('the window that is going there did not come to the front', async () => await front() === 'Headcount');
  await driven.app.evaluate(() => (globalThis as any).goOn());
  await stand('east', 'north');
  await first.waitForTimeout(400);
  await stand('east', 'north');
  await account(south, 'Switch to south company');
  await stand('north', 'south');
  // The windows of all companies wear the theme chosen in one.
  const theme = (page: Page) => page.evaluate(() => document.documentElement.dataset.theme);
  await first.getByRole('button', { name: 'Settings', exact: true }).click();
  await first.getByLabel('Theme').selectOption('amber');
  await first.keyboard.press('Escape');
  await until('the other window kept its theme', async () => await theme(first) === 'amber' && await theme(south) === 'amber');
  pass('a company opens in a window of its own, and one that has a window is brought to the front');

  // News of one company is told while the person looks at another, with its name, and leads to its own window.
  await driven.app.evaluate(({ Notification }) => {
    const told = (globalThis as any).told = [] as any[];
    Notification.isSupported = () => true;
    Notification.prototype.show = function () { told.push(this); };
  });
  const told = () => driven.app.evaluate(() => (globalThis as any).told.map((one: any) => one.title) as string[]);
  const ask = (name: string, by: string) => { const h = server.all.find(one => one.context.id === name)!; h.askDecision({ by: h.staff(by).id, to: 'operator', working_on: 'Painting the front door of the house.', why_yours: 'It is your house and your door.', situation: 'The door has its first coat and waits for a colour.', question: 'Which colour?', options: ['Red', 'Blue'] }); };
  await lookAt(first);
  ask('north', 'ada'); ask('south', 'bo');
  await until('nothing was told', async () => (await told()).length > 0);
  await first.locator('.rail .count').waitFor();
  assert.equal((await told()).length, 1);
  assert.match((await told())[0], /^Bo .*\(south company\)$/);
  await driven.app.evaluate(() => (globalThis as any).told[0].emit('click'));
  await until('its window did not come to the front', async () => await front() === 'south company – Headcount');
  await south.locator('.tab', { hasText: 'D-1' }).waitFor();
  assert.equal(await first.locator('.tab', { hasText: 'D-1' }).count(), 0);
  pass('news of a company is told while the person looks at another, and opens in its own window');

  // A torn-off window goes with the window of its company, and comes back with it.
  await own(south, 'Bo');
  await own(first, 'Ada');
  await stand('north', 'south', 'Ada', 'Bo');
  const bo = await windowOf('Bo');
  await bo.getByLabel('Message').fill('half a thought');
  await bo.waitForTimeout(600);
  await account(south, 'Switch to east company');
  await stand('north', 'east', 'Ada');
  await account(south, 'Switch to south company');
  await stand('north', 'south', 'Ada', 'Bo');
  await shut(south);
  await stand('north', 'Ada');
  await account(first, 'Open south company in a new window');
  await stand('north', 'south', 'Ada', 'Bo');
  assert.equal(await (await windowOf('Bo')).getByLabel('Message').inputValue(), 'half a thought');
  // A torn-off tab lands only in a window of its own company. Carried over another company's, that one shows no place for it and takes nothing.
  const bounds = (page: Page, to?: object) => driven.app.browserWindow(page).then(window => window.evaluate((one, to) => { if (to) one.setBounds(to as any); return one.getContentBounds(); }, to));
  const pointAt = (point: { x: number; y: number }) => driven.app.evaluate(({ screen }, point) => { screen.getCursorScreenPoint = () => point; }, point);
  const middle = async (page: Page) => { const at = await bounds(page), box = (await page.locator('.workspace').boundingBox())!; return { x: Math.round(at.x + box.x + box.width / 2), y: Math.round(at.y + box.y + box.height / 2) }; };
  const marks = (page: Page) => page.locator('.drop-mark:not([hidden])').count();
  const carried = await windowOf('Bo'), home = await windowOf('south');
  await bounds(first, { x: 40, y: 40, width: 800, height: 560 });
  await bounds(home, { x: 880, y: 40, width: 800, height: 560 });
  await bounds(carried, { x: 300, y: 640, width: 600, height: 400 });
  const held = (await carried.locator('.tab', { hasText: 'Bo' }).boundingBox())!;
  await pointAt(await middle(home));
  await carried.mouse.move(held.x + 30, held.y + 10);
  await carried.mouse.down();
  await carried.mouse.move(held.x + 60, held.y + 30);
  await carried.mouse.move(-40, 200);
  await until('its own company showed no place for it', async () => await marks(home) === 1);
  await pointAt(await middle(first));
  await until('the place for it stayed', async () => await marks(home) === 0);
  await first.waitForTimeout(300);
  assert.equal(await marks(first), 0);
  await carried.mouse.up();
  await first.waitForTimeout(600);
  await stand('north', 'south', 'Ada', 'Bo');
  assert.equal(await first.locator('.tab', { hasText: 'Bo' }).count() + await first.getByText('half a thought').count(), 0, 'the other company took nothing');
  assert.equal(await (await windowOf('Bo')).getByLabel('Message').inputValue(), 'half a thought');
  pass('the torn-off windows of a company go when its window closes or changes company, come back with it, and land in no other company');

  // Ended with both open, the app brings both back, with what each held.
  const place = async (name: string) => driven.app.browserWindow(await windowOf(name)).then(window => window.evaluate(one => one.getNormalBounds()));
  await driven.app.browserWindow(await windowOf('south')).then(window => window.evaluate(one => one.setBounds({ x: 120, y: 90, width: 900, height: 620 })));
  await first.waitForTimeout(600);
  const stood = await place('south');
  await driven.close();
  first = await driven.open();
  await watchFront();
  await stand('north', 'south', 'Ada', 'Bo');
  assert.deepEqual(await place('south'), stood);
  pass('the windows of all companies come back on the next start, where they stood');

  // Closed by hand, one stays closed; the last one ends the app.
  await shut(await windowOf('north'));
  await stand('south', 'Bo');
  await driven.app.evaluate(() => new Promise(done => setTimeout(done, 600)));
  await driven.close();
  first = await driven.open();
  await watchFront();
  await stand('south', 'Bo');
  await account(await windowOf('south'), 'Open north company in a new window');
  await stand('north', 'south', 'Ada', 'Bo');
  pass('a window closed by hand stays closed, and the last one left is where the next start opens');

  // A sign-in that the server ends leaves one window to sign in again, and all come back with it. Signing out ends that too.
  const alone = async () => { await until('one window asks for a sign-in', async () => pages().length === 1 && await pages()[0].getByLabel('Password').isVisible().catch(() => false)); return pages()[0]; };
  await driven.app.evaluate(({ net }) => { const before = net.fetch; (globalThis as any).listen = () => { net.fetch = before; }; net.fetch = async (url: any, init: any) => String(url).endsWith('/api/auth/status') ? before.call(net, url, init) : Response.json({ error: 'Sign in' }, { status: 401 }); });
  let left = await alone();
  await driven.app.evaluate(() => (globalThis as any).listen());
  await signIn(left, server.account, true);
  await stand('north', 'south', 'Ada', 'Bo');
  await account(await windowOf('north'), 'Sign out');
  left = await alone();
  await left.waitForTimeout(600);
  const kept = JSON.parse(readFileSync(join(root, 'profile', 'windows.json'), 'utf8'));
  assert.deepEqual([kept.others, kept.companies.length], [[], 1]);
  await signIn(left, server.account, true);
  await until('no company opened', async () => (await titles()) !== 'Headcount');
  await left.waitForTimeout(600);
  assert.equal(pages().length, 1);
  pass('an ended sign-in brings the windows back with the next, and signing out leaves one');
  assert.deepEqual(driven.problems, []);
} catch (error) { console.error(error); process.exitCode = 1; } finally {
  await driven.close();
  await server.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
