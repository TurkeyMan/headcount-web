// The desktop app: a window on the client, and the only part that speaks to a server.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, nativeTheme, net, Notification, protocol, safeStorage, screen, session, shell } from 'electron';
import { CHOOSER, hostOf, isHere, OWN, pageHost, pageOf, SCHEME, serverNamedAt, serverOrigin } from './addresses.js';
import { createFiles } from './files.js';
import { startedByInstaller } from './installer.js';
import { giveManners } from './manners.js';
import { createNotices } from './notices.js';
import { createOwnServer, folderIn, isOwn, ownProgram } from './own-server.js';
import { createRelay } from './relay.js';
import { foldersOf, onlyHere, reveal } from './reveal.js';
import { createVault, readJson, writeWhole } from './vault.js';
import { createWindows } from './windows.js';

const here = dirname(fileURLToPath(import.meta.url));
// The client is packed into the app beside this code; run from a checkout, it is the checkout's own.
const web = app.isPackaged ? join(here, '..', 'web') : join(here, '..', '..', 'src', 'web');

// One app at a time: it alone renews the sign-ins it keeps. A second start brings the first to the front.
if (!startedByInstaller(process, () => app.quit())) { if (app.requestSingleInstanceLock()) start(); else app.quit(); }

function start() {
  // The name Windows knows the installed app by; it shows notifications only of a program that says its name.
  app.setAppUserModelId('com.squirrel.Headcount.Headcount');
  protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
  app.on('window-all-closed', () => app.quit());
  // A page may start itself again and go nowhere else: the app alone moves a window between pages. Nothing opens a page
  // inside another. A web link opens in the browser.
  app.on('web-contents-created', (event, contents) => {
    giveManners(contents, { Menu, clipboard });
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
  const program = ownProgram({ packaged: app.isPackaged, resources: process.resourcesPath, given: process.env.HEADCOUNT_OWN_SERVER });
  const own = program ? createOwnServer({ program }) : null;
  /**
   * current: the server in use, or null until one is chosen. last: the one used before, offered when asking again.
   * folder: where the app's own server is kept, once the person picked one or used it.
   */
  let choices = { current: null, last: null, folder: null };
  /** A server's address as kept, or null where it can no longer be used, so that it is asked for again. */
  const usable = address => { try { return !address ? null : address === OWN ? own && OWN : serverOrigin(address); } catch { return null; } };
  const kept = readJson(choicesFile);
  if (kept) choices = { current: usable(kept.current), last: usable(kept.last), folder: typeof kept.folder === 'string' ? kept.folder : null };
  const choose = next => { choices = { ...choices, ...next }; writeWhole(choicesFile, JSON.stringify(choices)); };

  const windows = createWindows({ BrowserWindow, screen, file: join(app.getPath('userData'), 'windows.json'), pageFor: host => `${SCHEME}://${host}/app/`,
    make(options, { secondary }) {
      const window = new BrowserWindow({ ...options, show: false, title: 'Headcount', backgroundColor: '#17181a',
        webPreferences: { preload: join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true, backgroundThrottling: secondary } });
      window.once('ready-to-show', () => window.show());
      return window;
    } });
  const vault = createVault({ file: join(app.getPath('userData'), 'sign-ins.json'), safeStorage });
  // What Chromium says of an address with no server behind it, or none that can be trusted.
  const NOWHERE = /ERR_(NAME_|CONNECTION_REFUSED|INTERNET_DISCONNECTED|ADDRESS_|CERT_|SSL_)/;
  const relayTo = origin => {
    const host = hostOf(origin);
    return { host, origin, relay: createRelay({ core, origin, vault, newId: randomUUID, mayBeSilent: error => !NOWHERE.test(error.message), ended: ({ byPerson }) => windows.signedOut(host, byPerson),
      fetch: origin === OWN ? async (url, init) => net.fetch(await own.address() + url.slice(OWN.length), init) : (url, init) => net.fetch(url, init) }) };
  };
  /** The one server pages are served for, { host, origin, relay }, or null while one is being chosen. No other has a way to it. */
  let serving = choices.current ? relayTo(choices.current) : null;
  /** The folder of the app's own server: the one it has, else one in the person's own folder that nothing else is in. */
  function ownFolder() {
    for (const name of choices.folder ? [] : ['Headcount', 'Headcount server']) try { return folderIn(join(app.getPath('home'), name)); } catch { /* something else is there */ }
    return choices.folder;
  }
  // Its page is opened at once, and what it asks waits for the server. Why one did not start is asked for by the page.
  if (serving?.origin === OWN) own.start(choices.folder, true).catch(() => {});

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

  // What waits on the person, told by the window of each company. It goes on reading while it is out of sight, or it could not tell.
  const telling = new Map();   // web contents -> { notices, count }
  app.on('browser-window-focus', () => { for (const [contents, { notices }] of telling) if (windows.inFront(contents)) notices.seen(); });
  const showCount = () => { if (process.platform !== 'win32') app.setBadgeCount([...telling.values()].reduce((sum, one) => sum + one.count, 0)); };
  function waiting(contents, given) {
    if (!windows.isMain(contents)) return;
    const { items = null, count = 0, badge = null, company = null } = given ?? {};
    if (!telling.has(contents)) {
      telling.set(contents, { count: 0, notices: createNotices({ Notification, inFront: () => windows.inFront(contents), open: address => windows.openIn(contents, address) }) });
      contents.once('destroyed', () => { telling.get(contents).notices.report(null); telling.delete(contents); showCount(); });
    }
    const one = telling.get(contents);
    one.notices.report(items, windows.several() ? company : null);
    one.count = Number.isInteger(count) ? count : 0;
    if (process.platform !== 'win32') return showCount();
    const picture = typeof badge === 'string' && badge.length < 20_000 && badge.startsWith('data:image/png;base64,') ? nativeImage.createFromDataURL(badge) : null;
    BrowserWindow.fromWebContents(contents).setOverlayIcon(count > 0 && picture && !picture.isEmpty() ? picture : null, count > 0 ? `${Number(count)} waiting on you` : '');
  }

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
  const onThisComputer = () => serving !== null && (serving.origin === OWN || isHere(serving.origin));
  handle('server', { chooser: true, server: true }, event => ({ address: serving?.origin === OWN ? 'this computer' : serving?.origin ?? null, last: choices.last === OWN ? null : choices.last, window: windows.about(event.sender), here: onThisComputer(),
    own: own && { folder: ownFolder(), used: serving?.origin === OWN, before: isOwn(ownFolder()), trouble: own.trouble } }));
  handle('use-own-server', { chooser: true, server: true }, async () => {
    const again = serving, folder = ownFolder();
    if (!own || again && again.origin !== OWN) throw new Error('Not asked by a page that may');
    if (!folder) return { error: 'Choose a folder to keep it in.' };
    try { await own.start(folder, again !== null); } catch (error) { return { error: error.message }; }
    if (serving !== again) { if (serving?.origin !== OWN) await own.stop(); return {}; }   // another was asked for meanwhile, and answered first
    if (again) return {};
    serving = relayTo(OWN);
    choose({ current: OWN, last: OWN, folder });
    windows.show(pageOf(OWN));
    return {};
  });
  handle('choose-folder', { chooser: true }, async event => {
    const { canceled, filePaths: [picked] } = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), { title: 'Where to keep your company', defaultPath: ownFolder() ?? app.getPath('home'), buttonLabel: 'Keep it here', properties: ['openDirectory', 'createDirectory'] });
    if (canceled || !picked) return { folder: ownFolder(), before: isOwn(ownFolder()) };
    try { choose({ folder: folderIn(picked) }); return { folder: choices.folder, before: isOwn(choices.folder) }; } catch (error) { return { error: error.message }; }
  });
  handle('use-server', { chooser: true }, async (event, address, exact) => {
    let origin;
    try { origin = serverOrigin(address); } catch (error) { return { error: error.message }; }
    const ask = async origin => {
      const next = relayTo(origin);
      return { next, status: await next.relay.answer(new Request(origin + '/api/auth/status')).then(answer => answer.json(), () => null) };
    };
    let { next, status } = await ask(origin);
    // The web client may be there, which knows where its server is. What says nothing may be either, so an exact address is kept.
    const named = status?.bootstrapped === undefined || status.silent && !exact ? await serverNamedAt(origin, (url, init) => net.fetch(url, init)) : null;
    if (named && named !== origin) ({ next, status } = await ask(named));
    if (serving) return {};   // another was asked for meanwhile, and answered first
    if (typeof status?.bootstrapped !== 'boolean') return { error: `Could not reach a Headcount server at ${next.origin}${next.origin === origin ? '' : `, where ${origin} says it is`}. Check the address, and that the server is running.` };
    serving = next;
    choose({ current: next.origin, last: next.origin });
    windows.show(pageOf(next.origin));
    return {};
  });
  /** The folders an agent's session works in, asked of the server itself, so that a page cannot name others. */
  const workFolders = of => {
    const { origin, relay } = serving;
    return foldersOf(path => relay.answer(new Request(origin + path)).then(answer => answer.ok ? answer.json() : null).catch(() => null), of);
  };
  handle('work-folders', { server: true }, async (event, of) => onThisComputer() ? onlyHere(await workFolders(of)) : []);
  handle('reveal', { server: true }, async (event, of, path) => onThisComputer() && reveal(path, { folders: await workFolders(of), shell }));
  handle('tone', { server: true }, (event, tone) => { if (windows.isMain(event.sender) && ['light', 'dark', 'system'].includes(tone)) nativeTheme.themeSource = tone; });
  // Leaving a server signs out of it, whether or not the page did. The way to it is closed first.
  handle('leave-server', { server: true }, async () => {
    const left = serving;
    serving = null;
    nativeTheme.themeSource = 'system';
    await left.relay.close();
    choose({ current: null, last: left.origin });
    windows.show(pageOf(null));
    if (left.origin === OWN) await own.stop();
  });

  for (const [name, act] of Object.entries({ waiting, 'signed-in': windows.signedIn, 'keep-layout': windows.keep, 'company-window': windows.companyWindow, carry: windows.carry, 'carry-back': windows.carryBack,
    drop: windows.drop, taking: windows.taking, received: windows.received, 'open-window': windows.openBeside, 'to-main': windows.toMain, 'close-window': windows.close })) handle(name, { server: true }, (event, given) => act(event.sender, given));
  // The app ends once its own server has stopped, which waits for what its agents have in hand. Started again meanwhile,
  // it opens again after that.
  let ending = null, again = false;
  app.on('second-instance', () => { if (ending) again = true; else windows.front(); });
  app.on('before-quit', () => windows.end());
  app.on('will-quit', event => {
    if (!own?.running) return;
    event.preventDefault();
    if (ending) return;
    const telling = setTimeout(sayStopping, 600);
    ending = own.stop().then(() => { clearTimeout(telling); if (again) app.relaunch(); app.quit(); });
  });
  windows.start(pageOf(choices.current));
}

/** Says why the app is not gone yet. */
function sayStopping() {
  const window = new BrowserWindow({ width: 380, height: 150, resizable: false, minimizable: false, maximizable: false, title: 'Headcount', show: false, webPreferences: { sandbox: true, javascript: false } });
  window.once('ready-to-show', () => window.show());
  window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<title>Headcount</title><meta name="color-scheme" content="light dark"><body style="margin:24px;font:14px/1.5 system-ui,sans-serif;user-select:none"><b>Stopping your server…</b><br>Agents at work are brought to a stop, so they can carry on where they were next time.'));
}
