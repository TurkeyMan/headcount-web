// The desktop app: a window on the client, and the only part that speaks to a server.
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, nativeTheme, net, Notification, protocol, safeStorage, screen, session, shell } from 'electron';
import { BESIDE, CHOOSER, hostOf, isHere, OWN, pageAt, pageHost, SCHEME, serverNamedAt, serverOrigin } from './addresses.js';
import { createAccess } from './access.js';
import { createCompanies, menuOf } from './companies.js';
import { createFiles } from './files.js';
import { startedByInstaller } from './installer.js';
import { giveManners, keptZooms } from './manners.js';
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
  const zooms = keptZooms(() => join(app.getPath('userData'), 'zoom.json'));
  app.on('web-contents-created', (event, contents) => {
    giveManners(contents, { Menu, clipboard, zooms });
    contents.on('will-attach-webview', attaching => attaching.preventDefault());
    contents.on('will-navigate', leaving => { if (!pageHost(leaving.url) || pageHost(leaving.url) !== pageHost(contents.getURL())) leaving.preventDefault(); });
    contents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  });
  app.whenReady().then(run);
}

async function run() {
  const [core, identity, registry, giving] = await Promise.all(['session.js', 'identity.js', 'company.js', 'giving.js'].map(name => import(pathToFileURL(join(web, 'core', name)).href)));
  // On Windows and Linux the menu bar would offer a browser's commands, such as reloading the page.
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  const choicesFile = join(app.getPath('userData'), 'servers.json');
  const program = ownProgram({ packaged: app.isPackaged, resources: process.resourcesPath, given: process.env.HEADCOUNT_OWN_SERVER });
  const own = program ? createOwnServer({ program }) : null;
  /**
   * current: the server the app was set up with, or null until one is chosen. last: the one used before, offered when
   * asking again. folder: where the app's own server is kept, once the person picked one or used it. beside: the servers
   * added beside the first, each by the address the person gave for it, until it is left. verify: the addresses whose
   * server turned out to be another than was signed in to, until the person has signed in there anew, or left it.
   */
  let choices = { current: null, last: null, folder: null, beside: [], verify: [] };
  /** A server's address as kept, or null where it can no longer be used, so that it is asked for again. */
  const usable = address => { try { return !address || typeof address !== 'string' ? null : address === OWN ? own && OWN : serverOrigin(address); } catch { return null; } };
  const usableAll = (kept, but = null) => [...new Set((Array.isArray(kept) ? kept.slice(0, 50) : []).map(usable))].filter(one => one && one !== but);
  const kept = readJson(choicesFile);
  if (kept) choices = { current: usable(kept.current), last: usable(kept.last), folder: typeof kept.folder === 'string' ? kept.folder : null, beside: usableAll(kept.beside, usable(kept.current)), verify: usableAll(kept.verify) };
  const choose = next => { choices = { ...choices, ...next }; writeWhole(choicesFile, JSON.stringify(choices)); };

  /**
   * The servers in use, by the host of their pages: { host, origin, relay, first }. No other has a way to it. `first`: the
   * one the app was set up with, whose pages are where they always were. Each one added beside it has pages that share
   * nothing with those of another. It is never first: not when the first is left, and not when the app starts again.
   * A sign-in to either may be remembered: to an added one only where the server says which one it is, and to the first
   * also where it does not, as it was before servers did. Each is kept under its server's address, and used for no other.
   */
  const serving = new Map();
  const isFirst = host => host === CHOOSER || serving.get(host)?.first === true;
  /** Where the pages of a host are kept and answered. What is kept for the first server, and asked by its pages, is never where another's pages are. */
  const partOf = host => isFirst(host) ? null : host === BESIDE ? 'another' : 'persist:' + host;
  const sessionOf = host => { const part = partOf(host); return part ? session.fromPartition(part) : session.defaultSession; };
  const windows = createWindows({ BrowserWindow, screen, file: join(app.getPath('userData'), 'windows.json'), pageFor: pageAt, mayGo: (contents, host) => contents.session === sessionOf(host), lasting: host => isFirst(host) || serving.has(host),
    make(options, { secondary, host }) {
      const window = new BrowserWindow({ ...options, show: false, title: 'Headcount', backgroundColor: '#17181a',
        webPreferences: { preload: join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true, backgroundThrottling: secondary, ...(partOf(host) ? { partition: partOf(host) } : {}) } });
      window.once('ready-to-show', () => window.show());
      return window;
    } });
  const vault = createVault({ file: join(app.getPath('userData'), 'sign-ins.json'), safeStorage });
  /** Whether the server at an address turned out to be another than was signed in to: kept, so that it is known still when the app starts again. */
  const verifyAt = origin => ({ due: () => choices.verify.includes(origin), set(is) { if (is !== choices.verify.includes(origin)) choose({ verify: is ? [...choices.verify, origin] : choices.verify.filter(one => one !== origin) }); } });
  // What Chromium says of an address with no server behind it, or none that can be trusted.
  const NOWHERE = /ERR_(NAME_|CONNECTION_REFUSED|INTERNET_DISCONNECTED|ADDRESS_|CERT_|SSL_)/;
  const relayTo = (origin, first) => {
    const host = hostOf(origin), one = { host, origin, first };
    one.relay = createRelay({ core: { ...core, ServerChanged: identity.ServerChanged, SignInRequired: identity.SignInRequired }, origin, vault, newId: randomUUID, mayBeSilent: error => !NOWHERE.test(error.message), sameServer: first ? 'orNone' : true, verify: verifyAt(origin),
      // Whose sign-in it is, is said to the windows first: what is kept of them is that person's on this server alone.
      began: () => { windows.owned(host, one.relay.owner()); lookAt(one); }, ended: ({ byPerson }) => { companies.forget(host); windows.signedOut(host, byPerson); },
      fetch: origin === OWN ? async (url, init) => net.fetch(await own.address() + url.slice(OWN.length), init) : (url, init) => net.fetch(url, init) });
    return one;
  };
  const files = createFiles(web);
  // The page may put text on the clipboard. Everything else a web page can ask leave for is refused.
  const allowed = new Set(['clipboard-sanitized-write']);
  /**
   * Answers what pages ask where they are kept: files of the app, and of a server what its relay gives. `mine(host)` says
   * which hosts are answered there. A page so reaches no server but its own, whatever address it asks.
   */
  const answerIn = (part, mine) => {
    part.setPermissionRequestHandler((contents, permission, answer) => answer(allowed.has(permission)));
    part.setPermissionCheckHandler((contents, permission) => allowed.has(permission));
    part.protocol.handle(SCHEME, async request => {
      const url = new URL(request.url);
      if (!mine(url.hostname)) return new Response('Not found', { status: 404 });
      if (!url.pathname.startsWith('/api/')) return files(url.pathname);
      const known = serving.get(url.hostname);
      if (!known) return new Response('{"error":"No server is chosen"}', { status: 404, headers: { 'content-type': 'application/json' } });
      // A server that cannot be reached is a request that failed, as in a browser, and not an answer.
      try { return await known.relay.answer(request); } catch { return Response.error(); }
    });
  };
  answerIn(session.defaultSession, isFirst);
  answerIn(session.fromPartition('another'), host => host === BESIDE);
  const answered = new Set();
  /** Takes a server into use. */
  const serve = one => {
    serving.set(one.host, one);
    if (!one.first && !answered.has(one.host)) { answered.add(one.host); answerIn(sessionOf(one.host), host => host === one.host && serving.get(host)?.first === false); }
    return one;
  };
  /**
   * The companies of every server in use, for the one list at the company button: read by the app, each server's with its
   * own sign-in, and told to no page. A server is asked when it comes to be used beside another, when it is signed in to,
   * and now and then while more than one is in use: in the app's own time, and never because a page asked.
   */
  const readCompanies = async ({ origin, relay }) => {
    const ask = (path, init = {}) => relay.answer(new Request(origin + path, { ...init, signal: AbortSignal.timeout(15_000) }));
    const account = await identity.loadServeAccount(ask), said = await registry.loadCompanyRegistry({ fetch: ask, headers: identity.userHeaders(account.user) });
    if (said.unauthorized || said.failed || !Array.isArray(said.companies)) throw new Error('The server did not say');
    return { person: account.user, server: account.server?.id ?? null, companies: said.companies };
  };
  const companies = createCompanies({ serving, read: readCompanies, called: of => ({ name: of.relay.name().slice(0, 80), address: of.origin === OWN ? nameOf(of) : new URL(of.origin).host }) });
  const lookAt = one => { if (serving.size > 1 && serving.get(one.host) === one) void companies.look(one); };
  const lookAround = () => { for (const one of serving.values()) lookAt(one); };
  setInterval(lookAround, 30_000).unref();
  if (choices.current) serve(relayTo(choices.current, true));
  // The servers that were added are in use again, as added. One with no sign-in kept is asked nothing until the person goes to it.
  for (const origin of choices.beside) if (!serving.has(hostOf(origin))) serve(relayTo(origin, false));
  /** The folder of the app's own server: the one it has, else one in the person's own folder that nothing else is in. */
  function ownFolder() {
    for (const name of choices.folder ? [] : ['Headcount', 'Headcount server']) try { return folderIn(join(app.getPath('home'), name)); } catch { /* something else is there */ }
    return choices.folder;
  }
  // Its page is opened at once, and what it asks waits for the server. Why one did not start is asked for by the page.
  if (serving.has(hostOf(OWN))) own.start(choices.folder, true).catch(() => {});

  // What waits on the person, told by the window of each company. It goes on reading while it is out of sight, or it could not tell.
  const telling = new Map();   // web contents -> { notices, count }
  app.on('browser-window-focus', () => { for (const [contents, { notices }] of telling) if (windows.inFront(contents)) notices.seen(); });
  const showCount = () => { if (process.platform !== 'win32') app.setBadgeCount([...telling.values()].reduce((sum, one) => sum + one.count, 0)); };
  /** What a server is called: as it told the app itself, else by its address. The titles of its windows say the same. */
  const calledOf = of => of.relay.name().slice(0, 80) || (of.origin === OWN ? nameOf(of) : new URL(of.origin).host);
  function waiting(contents, given, of) {
    if (!windows.isMain(contents)) return;
    const { items = null, count = 0, badge = null, company = null } = given ?? {};
    if (!telling.has(contents)) {
      telling.set(contents, { count: 0, notices: createNotices({ Notification, inFront: () => windows.inFront(contents), open: address => windows.openIn(contents, address) }) });
      contents.once('destroyed', () => { telling.get(contents).notices.report(null); telling.delete(contents); showCount(); });
    }
    const one = telling.get(contents);
    // Where it needs saying, the page says which company and the app which server: no page has its news told as another server's.
    const where = typeof company === 'string' ? company.slice(0, 100) : '';
    one.notices.report(items, serving.size > 1 ? (where && where + ' · ') + calledOf(of) : windows.several() ? where : null);
    one.count = Number.isInteger(count) ? count : 0;
    if (process.platform !== 'win32') return showCount();
    const picture = typeof badge === 'string' && badge.length < 20_000 && badge.startsWith('data:image/png;base64,') ? nativeImage.createFromDataURL(badge) : null;
    BrowserWindow.fromWebContents(contents).setOverlayIcon(count > 0 && picture && !picture.isEmpty() ? picture : null, count > 0 ? `${Number(count)} waiting on you` : '');
  }

  /** The page that asks for a server: the one that sets the app up with its first, or the one that adds another. Else null. */
  const asking = contents => { const host = windows.hostOf(contents); return host === BESIDE || host === CHOOSER && ![...serving.values()].some(one => one.first) ? host : null; };
  /**
   * Answers `name` for the page that asks for a server, for the page of a server in use, or for both, and gives `act` the
   * server whose page it is, or null. A page is known by the window the app put it in and by where its pages are kept, and
   * not by what it says: one that is no longer where the app has that window is told nothing.
   */
  const handle = (name, { chooser = false, server = false }, act) => ipcMain.handle(name, (event, ...given) => {
    const host = event.senderFrame && event.senderFrame === event.sender.mainFrame ? pageHost(event.senderFrame.url) : null;
    const bound = host !== null && host === windows.hostOf(event.sender) && event.sender.session === sessionOf(host);
    const of = bound ? serving.get(host) ?? null : null;
    if (!(chooser && bound && asking(event.sender)) && !(server && of)) throw new Error('Not asked by a page that may');
    return act(event, of, ...given);
  });
  const onThisComputer = of => of !== null && (of.origin === OWN || isHere(of.origin));
  const nameOf = of => of.origin === OWN ? 'this computer' : of.origin;
  /** Whether more than one server is in use. That much a page is told of the others, so that it asks the app for the list of companies: not which they are, nor how many. */
  const several = () => serving.size > 1;
  const tellOthers = () => windows.tell('servers', several);
  // A page is told of its own server, and of no other. The address used last is for the page that sets the app up, which
  // offers it again: to the page of a server added later it would name the first.
  handle('server', { chooser: true, server: true }, (event, of) => ({ address: of ? nameOf(of) : null, last: asking(event.sender) === CHOOSER && choices.last !== OWN ? choices.last : null, window: windows.about(event.sender), here: onThisComputer(of), several: several(),
    own: own && { folder: ownFolder(), used: of?.origin === OWN, before: isOwn(ownFolder()), trouble: own.trouble } }));
  /**
   * Takes into use the server that the page of `contents` asked for and found, and shows its page there. The first server
   * of the app is the one asked for on the page that sets the app up. One in use already is only gone to.
   */
  function arrive(contents, found, more = {}) {
    const from = asking(contents), held = serving.get(found.host);
    if (!from) return;   // the window went elsewhere meanwhile
    if (held) return windows.toHost(contents, held.host, true);
    if (found.first !== (from === CHOOSER)) return;
    serve(found);
    if (found.first) choose({ current: found.origin, last: found.origin, beside: choices.beside.filter(one => one !== found.origin), ...more });
    else choose({ beside: [...choices.beside.filter(one => one !== found.origin), found.origin], ...more });
    windows.go(contents, found.host);
    tellOthers();
    lookAround();
  }
  handle('use-own-server', { chooser: true, server: true }, async (event, again) => {
    const folder = ownFolder();
    if (!own || again && again.origin !== OWN) throw new Error('Not asked by a page that may');
    if (!folder) return { error: 'Choose a folder to keep it in.' };
    const first = asking(event.sender) === CHOOSER, held = serving.get(hostOf(OWN));
    if (held && !again) { arrive(event.sender, held); return {}; }   // it runs already, and is only gone to
    try { await own.start(folder, again !== null); } catch (error) { return { error: error.message }; }
    if (again) return {};
    if (!event.sender.isDestroyed() && asking(event.sender)) arrive(event.sender, serving.get(hostOf(OWN)) ?? relayTo(OWN, first), { folder });
    if (!serving.has(hostOf(OWN))) await own.stop();   // another was asked for there meanwhile, and answered first
    return {};
  });
  handle('choose-folder', { chooser: true }, async event => {
    const { canceled, filePaths: [picked] } = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), { title: 'Where to keep your company', defaultPath: ownFolder() ?? app.getPath('home'), buttonLabel: 'Keep it here', properties: ['openDirectory', 'createDirectory'] });
    if (canceled || !picked) return { folder: ownFolder(), before: isOwn(ownFolder()) };
    try { choose({ folder: folderIn(picked) }); return { folder: choices.folder, before: isOwn(choices.folder) }; } catch (error) { return { error: error.message }; }
  });
  handle('use-server', { chooser: true }, async (event, none, address, exact) => {
    let origin;
    try { origin = serverOrigin(address); } catch (error) { return { error: error.message }; }
    const first = asking(event.sender) === CHOOSER;
    // One in use is not asked again: it is gone to as it is.
    const ask = async origin => {
      const next = serving.get(hostOf(origin)) ?? relayTo(origin, first);
      return { next, status: serving.has(next.host) ? { bootstrapped: true } : await next.relay.answer(new Request(origin + '/api/auth/status')).then(answer => answer.json(), () => null) };
    };
    let { next, status } = await ask(origin);
    // The web client may be there, which knows where its server is. What says nothing may be either, so an exact address is kept.
    const named = status?.bootstrapped === undefined || status.silent && !exact ? await serverNamedAt(origin, (url, init) => net.fetch(url, init)) : null;
    if (named && named !== origin) ({ next, status } = await ask(named));
    if (event.sender.isDestroyed() || !asking(event.sender)) return {};   // another was asked for there meanwhile, and answered first
    if (typeof status?.bootstrapped !== 'boolean') return { error: `Could not reach a Headcount server at ${next.origin}${next.origin === origin ? '' : `, where ${origin} says it is`}. Check the address, and that the server is running.` };
    arrive(event.sender, next);
    return {};
  });
  // From the page of one server, a person asks for one more. To another that is in use they go by the app's own list of
  // companies: a page names no server to go to.
  handle('another-server', { server: true }, event => { if (windows.isMain(event.sender)) windows.toHost(event.sender, BESIDE); });
  /**
   * With more than one server in use the list of companies is the app's to show: the page of the window in front asks for
   * it at a place in that window, and says whether it offers to add a company; it names nothing to go to. It is told what
   * was chosen of its own server, which it sees to itself: { company }, or { act }: 'new', 'sign-out' or 'leave'. Of a
   * choice that leads to another server it is told nothing, nor whether it led anywhere. False: the app shows no list,
   * and the page shows its own.
   */
  handle('company-menu', { server: true }, async (event, of, given) => {
    const contents = event.sender, mine = of.relay.signedIn();
    // The window is the one the app has for this server, which is in use with the sign-in the list is asked under.
    const bound = () => !contents.isDestroyed() && serving.size > 1 && serving.get(of.host) === of && of.relay.signedIn() === mine && windows.hostOf(contents) === of.host && windows.isMain(contents);
    const may = () => bound() && windows.inFront(contents);
    if (mine === null || !may()) return false;
    // Its own server is asked for the page that asks, where that was not done of late; no other is.
    if (!companies.list(of)[0]?.companies) await Promise.race([companies.look(of), new Promise(done => setTimeout(done, 2000))]);
    if (!may()) return false;
    const zoom = contents.getZoomFactor(), at = Number.isFinite(given?.x) && Number.isFinite(given?.y) ? { x: Math.max(0, Math.round(given.x * zoom)), y: Math.max(0, Math.round(given.y * zoom)) } : {};
    return new Promise(tell => {
      let chosen = false;
      const choose = what => {
        chosen = true;
        if (!bound()) return tell(null);   // the window, its server or its sign-in is no longer what the list was shown for
        if (!what.of && what.company) return tell({ company: what.company });
        if (['new', 'sign-out', 'leave'].includes(what.act)) return tell({ act: what.act });
        tell(null);
        if (what.act === 'another') windows.toHost(contents, BESIDE);
        else if (what.go) { if (serving.get(what.go.host) === what.go && what.go !== of) windows.toHost(contents, what.go.host); }
        // The server the company is on is asked again before anything is opened: the list may have stood open a while.
        else if (what.of && what.of !== of) void companies.still(what).then(holds => { if (holds && bound()) windows.toCompany(contents, what.of.host, what.company); });
      };
      Menu.buildFromTemplate(menuOf(companies.list(of), { shown: windows.about(contents).company, adds: given?.adds === true, choose }))
        .popup({ window: BrowserWindow.fromWebContents(contents), ...at, callback: () => setTimeout(() => { if (!chosen) tell(null); }, 200) });
    });
  });
  /**
   * Asking a company of another server for access, and checking who asks: done by the app, as a page is told nothing of
   * another server. The window of a company that the person has before them starts it and names nothing, but for a
   * check the request of its own that is meant. The app shows the choice and each step to confirm in menus and boxes of
   * its own, and the page is told only whether something was done. Where the person manages both companies, one box
   * asks them for both: the app then asks as the one and grants as the other, as the pages do it between themselves.
   */
  const askServer = async ({ origin, relay }, person, path, body) => {
    const headers = identity.userHeaders(person), signal = AbortSignal.timeout(15_000);
    const answer = await relay.answer(new Request(origin + path, body === undefined ? { headers, signal } : { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body), signal }));
    const said = await answer.json().catch(() => null);
    if (!answer.ok) throw Object.assign(new Error(typeof said?.error === 'string' ? said.error : 'The server refused.'), typeof said?.code === 'string' ? { code: said.code } : {});
    return said;
  };
  const access = createAccess({ serving, seen: companies.has, still: companies.still, ask: askServer, giving, called: of => of.origin === OWN ? nameOf(of) : new URL(of.origin).host });
  const asksAccess = new Set();   // the windows with such a thing under way: one at a time
  const accessFlow = async (event, of, act) => {
    const contents = event.sender, mine = of.relay.signedIn(), company = windows.about(contents).company;
    const bound = () => !contents.isDestroyed() && serving.size > 1 && serving.get(of.host) === of && of.relay.signedIn() === mine && windows.hostOf(contents) === of.host && windows.isMain(contents) && windows.about(contents).company === company;
    if (mine === null || typeof company !== 'string' || asksAccess.has(contents) || !bound() || !windows.inFront(contents)) return false;
    const box = (given, buttons) => bound() ? dialog.showMessageBox(BrowserWindow.fromWebContents(contents), { type: buttons.length > 1 ? 'question' : 'info', noLink: true, buttons, defaultId: buttons.length - 1, cancelId: buttons.length - 1, ...given }) : { response: -1 };
    const flow = { from: of, company, bound,
      confirm: async ({ message, detail, button }) => (await box({ message, detail }, [button, 'Cancel'])).response === 0 && bound(),
      say: async ({ message, detail }) => { await box({ message, detail }, ['Close']); },
      // The companies to choose from, each server's under the address the person approved for it. Closed without a choice, none is made.
      pick: choices => new Promise(chose => {
        let chosen = false;
        const servers = [...new Set(choices.map(one => one.under))];
        Menu.buildFromTemplate(servers.flatMap(under => [{ label: under.replace(/&/g, '&&'), enabled: false },
          ...choices.filter(one => one.under === under).map(one => ({ label: one.label.replace(/&/g, '&&'), click: () => { chosen = true; chose(bound() ? one : null); } }))]))
          .popup({ window: BrowserWindow.fromWebContents(contents), callback: () => setTimeout(() => { if (!chosen) chose(null); }, 200) });
      }) };
    asksAccess.add(contents);
    try {
      // As for the list of companies: its own server is asked for the page that asks, where that was not done of late; no other is.
      if (!companies.has(of)) await Promise.race([companies.look(of), new Promise(done => setTimeout(done, 2000))]);
      return bound() && await act(flow) === true;
    } catch { return false; } finally { asksAccess.delete(contents); }
  };
  handle('access-ask', { server: true }, (event, of) => accessFlow(event, of, flow => access.ask(flow)));
  handle('access-check', { server: true }, (event, of, request) => accessFlow(event, of, flow => access.check(flow, request)));
  /** The folders an agent's session works in, asked of the server itself, so that a page cannot name others. */
  const workFolders = ({ origin, relay }, of) => foldersOf(path => relay.answer(new Request(origin + path)).then(answer => answer.ok ? answer.json() : null).catch(() => null), of);
  handle('work-folders', { server: true }, async (event, of, which) => onThisComputer(of) ? onlyHere(await workFolders(of, which)) : []);
  handle('reveal', { server: true }, async (event, of, which, path) => onThisComputer(of) && reveal(path, { folders: await workFolders(of, which), shell }));
  // The bars and menus of all windows go with the page the person has before them: light, dark, or as the device is. That
  // page alone is heard, and what another says is neither followed nor kept. A page is asked again when it comes to the front.
  app.on('browser-window-focus', () => windows.tellFront('in-front'));
  handle('tone', { server: true }, (event, of, tone) => { if (windows.isMain(event.sender) && windows.inFront(event.sender) && ['light', 'dark', 'system'].includes(tone)) nativeTheme.themeSource = tone; });
  // Leaving a server signs out of it, whether or not the page did. The way to it is closed first. Where it was the app's
  // first, the next one asked for there is; no other takes its place.
  handle('leave-server', { server: true }, async (event, left) => {
    serving.delete(left.host);
    companies.forget(left.host);
    nativeTheme.themeSource = 'system';
    await left.relay.close();
    choose({ beside: choices.beside.filter(one => one !== left.origin), verify: choices.verify.filter(one => one !== left.origin), ...(left.first ? { current: null, last: left.origin } : {}) });
    windows.left(event.sender, left.host, left.first || !serving.size ? CHOOSER : BESIDE);
    windows.tellFront('in-front');
    tellOthers();
    if (left.origin === OWN) await own.stop();
  });

  handle('waiting', { server: true }, (event, of, given) => waiting(event.sender, given, of));
  for (const [name, act] of Object.entries({ 'signed-in': windows.signedIn, 'keep-layout': windows.keep, 'company-window': windows.companyWindow, carry: windows.carry, 'carry-back': windows.carryBack,
    drop: windows.drop, taking: windows.taking, received: windows.received, 'open-window': windows.openBeside, 'to-main': windows.toMain, 'close-window': windows.close })) handle(name, { server: true }, (event, of, given) => act(event.sender, given));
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
  // The app opens on its first server, or asks for one. The windows of a server that was added come back once it has
  // answered for the sign-in kept for it: until then nothing of it is shown, and with no sign-in nothing is asked of it.
  windows.start(pageAt(choices.current ? hostOf(choices.current) : CHOOSER));
  for (const one of serving.values()) if (!one.first) void one.relay.proved().then(is => { if (is && serving.get(one.host) === one) windows.back(one.host); });
  lookAround();
}

/** Says why the app is not gone yet. */
function sayStopping() {
  const window = new BrowserWindow({ width: 380, height: 150, resizable: false, minimizable: false, maximizable: false, title: 'Headcount', show: false, webPreferences: { sandbox: true, javascript: false } });
  window.once('ready-to-show', () => window.show());
  window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<title>Headcount</title><meta name="color-scheme" content="light dark"><body style="margin:24px;font:14px/1.5 system-ui,sans-serif;user-select:none"><b>Stopping your server…</b><br>Agents at work are brought to a stop, so they can carry on where they were next time.'));
}
