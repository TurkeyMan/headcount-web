// The desktop app: a window on the client, and the only part that speaks to a server.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app, BrowserWindow, ipcMain, Menu, net, protocol, safeStorage, screen, session, shell } from 'electron';
import { CHOOSER, hostOf, pageHost, pageOf, SCHEME, serverOrigin } from './addresses.js';
import { createFiles } from './files.js';
import { startedByInstaller } from './installer.js';
import { createRelay } from './relay.js';
import { createVault, readJson, writeWhole } from './vault.js';
import { createWindows } from './windows.js';

const here = dirname(fileURLToPath(import.meta.url));
// The client is packed into the app beside this code; run from a checkout, it is the checkout's own.
const web = app.isPackaged ? join(here, '..', 'web') : join(here, '..', '..', 'src', 'web');

// One app at a time: it alone renews the sign-ins it keeps. A second start brings the first to the front.
if (!startedByInstaller(process, () => app.quit())) { if (app.requestSingleInstanceLock()) start(); else app.quit(); }

function start() {
  protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
  app.on('window-all-closed', () => app.quit());
  // A page may start itself again and go nowhere else: the app alone moves a window between pages. Nothing opens a page
  // inside another. A web link opens in the browser.
  app.on('web-contents-created', (event, contents) => {
    contents.on('will-attach-webview', attaching => attaching.preventDefault());
    contents.on('will-navigate', leaving => { if (!pageHost(leaving.url) || pageHost(leaving.url) !== pageHost(contents.getURL())) leaving.preventDefault(); });
    contents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  });
  app.whenReady().then(run);
}

async function run() {
  const core = await import(pathToFileURL(join(web, 'core', 'session.js')).href);
  // On Windows and Linux the menu bar would offer a browser's commands, such as reloading the page.
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  const choicesFile = join(app.getPath('userData'), 'servers.json');
  /** current: the server in use, or null until one is chosen. last: the one used before, offered when asking again. */
  let choices = { current: null, last: null };
  const kept = readJson(choicesFile);
  try { if (kept?.current) choices.current = serverOrigin(kept.current); if (kept?.last) choices.last = serverOrigin(kept.last); } catch { /* an address that can no longer be used is asked for again */ }
  const choose = next => { choices = next; writeWhole(choicesFile, JSON.stringify(choices)); };

  const windows = createWindows({ BrowserWindow, screen, file: join(app.getPath('userData'), 'windows.json'), pageFor: host => `${SCHEME}://${host}/app/`,
    make(options) {
      const window = new BrowserWindow({ ...options, show: false, title: 'Headcount', backgroundColor: '#17181a',
        webPreferences: { preload: join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true } });
      window.once('ready-to-show', () => window.show());
      return window;
    } });
  const vault = createVault({ file: join(app.getPath('userData'), 'sign-ins.json'), safeStorage });
  const relayTo = origin => {
    const host = hostOf(origin);
    return { host, origin, relay: createRelay({ core, origin, vault, newId: randomUUID, ended: ({ byPerson }) => windows.signedOut(host, byPerson), fetch: (url, init) => net.fetch(url, init) }) };
  };
  /** The one server pages are served for, { host, origin, relay }, or null while one is being chosen. No other has a way to it. */
  let serving = choices.current ? relayTo(choices.current) : null;

  const files = createFiles(web);
  protocol.handle(SCHEME, async request => {
    const url = new URL(request.url);
    const known = url.hostname === serving?.host ? serving : null;
    if (url.hostname !== CHOOSER && !known) return new Response('Not found', { status: 404 });
    if (!url.pathname.startsWith('/api/')) return files(url.pathname);
    if (!known) return new Response('{"error":"No server is chosen"}', { status: 404, headers: { 'content-type': 'application/json' } });
    // A server that cannot be reached is a request that failed, as in a browser, and not an answer.
    try { return await known.relay.answer(request); } catch { return Response.error(); }
  });

  // The page may put text on the clipboard. Everything else a web page can ask leave for is refused.
  const allowed = new Set(['clipboard-sanitized-write']);
  session.defaultSession.setPermissionRequestHandler((contents, permission, answer) => answer(allowed.has(permission)));
  session.defaultSession.setPermissionCheckHandler((contents, permission) => allowed.has(permission));

  /** Answers `name` for the page that asks for a server, for the page of the server in use, or for both. */
  const handle = (name, { chooser = false, server = false }, act) => ipcMain.handle(name, (event, ...given) => {
    const host = event.senderFrame === event.sender.mainFrame ? pageHost(event.senderFrame?.url) : null;
    if (!(chooser && host === CHOOSER && !serving) && !(server && serving && host === serving.host)) throw new Error('Not asked by a page that may');
    return act(event, ...given);
  });
  handle('server', { chooser: true, server: true }, event => ({ address: serving?.origin ?? null, last: choices.last, window: windows.about(event.sender) }));
  handle('use-server', { chooser: true }, async (event, address) => {
    let origin;
    try { origin = serverOrigin(address); } catch (error) { return { error: error.message }; }
    const next = relayTo(origin);
    const status = await next.relay.answer(new Request(origin + '/api/auth/status')).then(answer => answer.json(), () => null);
    if (serving) return {};   // another was asked for meanwhile, and answered first
    if (typeof status?.bootstrapped !== 'boolean') return { error: `Could not reach a Headcount server at ${origin}. Check the address, and that the server is running.` };
    serving = next;
    choose({ current: origin, last: origin });
    windows.show(pageOf(origin));
    return {};
  });
  // Leaving a server signs out of it, whether or not the page did. The way to it is closed first.
  handle('leave-server', { server: true }, async () => {
    const left = serving;
    serving = null;
    await left.relay.close();
    choose({ current: null, last: left.origin });
    windows.show(pageOf(null));
  });

  for (const [name, act] of Object.entries({ 'signed-in': windows.signedIn, 'keep-layout': windows.keep, carry: windows.carry, 'carry-back': windows.carryBack,
    drop: windows.drop, taking: windows.taking, received: windows.received, 'open-window': windows.openBeside, 'to-main': windows.toMain, 'close-window': windows.close })) handle(name, { server: true }, (event, given) => act(event.sender, given));
  app.on('second-instance', () => windows.front());
  app.on('before-quit', () => windows.end());
  windows.openMain(pageOf(choices.current));
}
