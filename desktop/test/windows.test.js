// Whose the windows are: which company a window shows, and what a torn-off one holds, is kept for the person who had it
// open on that server, and is told, brought back and written down again for that person alone. The windows here are
// stand-ins that open nothing; the file they are kept in is a real one.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createWindows } from '../src/windows.js';

const ADA = '["one",7]', BOB = '["one",8]', HOST = 'a', LAYOUT = { tabs: [{ address: 'chat/ada-and-carol', title: 'Carol' }] };
let ids = 0;
/** A window that shows nothing: it notes the page it was sent to, and tells who listens that it closed. */
function windowOf() {
  const heard = new Map(), one = { url: null, gone: false,
    webContents: { id: ++ids, on() {}, send() {}, getZoomFactor: () => 1 },
    on(name, act) { heard.set(name, [...(heard.get(name) ?? []), act]); }, once() {},
    say(name) { for (const act of heard.get(name) ?? []) act(); },
    getNormalBounds: () => ({ x: 10, y: 10, width: 900, height: 700 }), getContentBounds: () => ({ x: 10, y: 10, width: 900, height: 700 }),
    isMaximized: () => false, isMinimized: () => false, isVisible: () => true, maximize() {}, restore() {}, focus() {},
    loadURL(url) { one.url = url; }, isDestroyed: () => one.gone,
    destroy() { if (!one.gone) { one.gone = true; one.say('closed'); } }, close() { one.say('close'); one.destroy(); } };
  return one;
}
/** The app started on what `file` holds. `all` are its windows as they were opened, each with what it is: { window, secondary, host }. */
function appOn(file) {
  const all = [], BrowserWindow = { getFocusedWindow: () => null };
  const windows = createWindows({ BrowserWindow, file, screen: { getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 3000, height: 2000 } }], getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
    pageFor: host => `app://${host}/app/`, make: (options, { secondary, host }) => { const window = windowOf(); all.push({ window, secondary, host }); return window; } });
  const shown = () => all.filter(one => !one.window.gone), about = one => windows.about(one.window.webContents);
  return { windows, all, shown, about };
}
/** Ada has the company North open on the first server, and a tab torn off into a window of its own. Then the app is closed. */
async function adaLeft(file) {
  const app = appOn(file), { windows } = app;
  windows.start(`app://${HOST}/app/`);
  windows.owned(HOST, ADA);
  const [first] = app.all;
  windows.signedIn(first.window.webContents, 'north');
  const tearing = windows.openBeside(first.window.webContents, { address: 'chat/ada-and-carol', title: 'Carol' }), torn = app.all[1];
  assert.equal(windows.taking(torn.window.webContents, app.about(torn).landing), true);
  windows.received(torn.window.webContents, { landing: app.about(torn).landing, got: true });
  assert.equal(await tearing, true);
  windows.keep(torn.window.webContents, LAYOUT);
  assert.deepEqual([app.about(first).company, app.about(torn).company, app.about(torn).layout], ['north', 'north', LAYOUT]);
  return app;
}
const scratch = () => { const folder = mkdtempSync(join(tmpdir(), 'windows-')); return { file: join(folder, 'windows.json'), clear: () => rmSync(folder, { recursive: true, force: true }) }; };
const keptIn = file => JSON.parse(readFileSync(file, 'utf8'));

test('what a window was for comes back for the person who had it open, once the app says they are signed in', async () => {
  const { file, clear } = scratch();
  (await adaLeft(file)).windows.end();
  assert.deepEqual([keptIn(file).companies.map(one => [one.owner, one.company]), keptIn(file).others.map(one => [one.owner, one.company])], [[[ADA, 'north']], [[ADA, 'north']]]);
  const app = appOn(file), { windows } = app;
  windows.start(`app://${HOST}/app/`);
  const [first] = app.all;
  // Before anyone is known to be signed in, the page is told nothing of what the window was for, and nothing comes back.
  assert.deepEqual([app.about(first).company, app.shown().length], [null, 1]);
  windows.signedIn(first.window.webContents, null);
  assert.equal(app.shown().length, 1, 'a window came back before the app said who is signed in');
  windows.owned(HOST, ADA);
  assert.equal(app.about(first).company, 'north');
  windows.signedIn(first.window.webContents, 'north');
  assert.deepEqual([app.shown().length, app.about(app.all[1]).layout], [2, LAYOUT]);
  windows.end();
  clear();
});

test('somebody else who signs in there is told nothing of it, nothing comes back, and it is kept no longer', async () => {
  const { file, clear } = scratch();
  (await adaLeft(file)).windows.end();
  const app = appOn(file), { windows } = app;
  windows.start(`app://${HOST}/app/`);
  const [first] = app.all;
  windows.owned(HOST, BOB);
  assert.equal(app.about(first).company, null, 'the company the window showed for the one before was told');
  // Bob may open the same company: what Ada tore off there is still not his.
  windows.signedIn(first.window.webContents, 'north');
  assert.deepEqual([app.shown().length, app.about(first).company], [1, 'north']);
  windows.end();
  assert.deepEqual([keptIn(file).companies.map(one => [one.owner, one.company]), keptIn(file).others], [[[BOB, 'north']], []]);
  assert.ok(!readFileSync(file, 'utf8').includes('ada-and-carol'));
  // Nor is it there for Ada after that: it was dropped, not put aside.
  const later = appOn(file);
  later.windows.start(`app://${HOST}/app/`);
  later.windows.owned(HOST, ADA);
  later.windows.signedIn(later.all[0].window.webContents, 'north');
  assert.equal(later.shown().length, 1);
  later.windows.end();
  clear();
});

test('a sign-in that ends while the app runs puts the windows away for the same person, and for nobody else', async () => {
  for (const [next, back] of [[ADA, 2], [BOB, 1]]) {
    const { file, clear } = scratch(), app = await adaLeft(file), { windows } = app, [first] = app.all;
    windows.signedOut(HOST, false);   // the server ended it
    assert.deepEqual([app.shown().length, app.about(first).company], [1, null], 'with nobody signed in the page is told what the window was for');
    windows.owned(HOST, next);
    assert.equal(app.about(first).company, next === ADA ? 'north' : null);
    windows.signedIn(first.window.webContents, 'north');
    assert.equal(app.shown().length, back);
    windows.end();
    assert.equal(readFileSync(file, 'utf8').includes('ada-and-carol'), next === ADA);
    clear();
  }
});

test('what was kept before it was known whose it is comes back for nobody', () => {
  const { file, clear } = scratch();
  writeFileSync(file, JSON.stringify({ main: { bounds: { x: 0, y: 0, width: 900, height: 700 }, maximized: false },
    companies: [{ host: HOST, company: 'north', bounds: { x: 0, y: 0, width: 900, height: 700 }, maximized: false }],
    others: [{ id: 'w1', host: HOST, company: 'north', layout: LAYOUT, bounds: { x: 0, y: 0, width: 760, height: 700 } }] }));
  const app = appOn(file), { windows } = app;
  windows.start(`app://${HOST}/app/`);
  windows.owned(HOST, ADA);
  assert.equal(app.about(app.all[0]).company, null);
  windows.signedIn(app.all[0].window.webContents, 'north');
  assert.equal(app.shown().length, 1);
  windows.end();
  assert.deepEqual(keptIn(file).others, []);
  clear();
});

test('the windows of one server are not those of the same person on another', async () => {
  const { file, clear } = scratch();
  (await adaLeft(file)).windows.end();
  const app = appOn(file), { windows } = app;
  windows.start(`app://${HOST}/app/`);
  windows.owned('b', ADA);   // signed in to another server, by the same word
  assert.equal(app.about(app.all[0]).company, null);
  windows.owned(HOST, '["two",7]');   // another server at this address, the same number for the person
  assert.equal(app.about(app.all[0]).company, null);
  windows.signedIn(app.all[0].window.webContents, 'north');
  assert.equal(app.shown().length, 1);
  windows.end();
  clear();
});
