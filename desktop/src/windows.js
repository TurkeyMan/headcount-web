// The windows of the app: one for each company the person has open, on each server in use, and those a tab was torn off into. Where each stood,
// and what a torn-off one holds, is kept, so they come back. Carrying a tab from one window to another is followed here, since a page sees the
// pointer only by its own edges.
import { readJson, writeWhole } from './vault.js';

const LEAST = { width: 480, height: 360 };
const text = (value, most) => typeof value === 'string' && value.length > 0 && value.length <= most;
const boundsOf = given => given && ['x', 'y', 'width', 'height'].every(key => Number.isInteger(given[key])) ? { x: given.x, y: given.y, width: Math.max(LEAST.width, given.width), height: Math.max(LEAST.height, given.height) } : null;
const inside = (point, box) => point.x >= box.x && point.x < box.x + box.width && point.y >= box.y && point.y < box.y + box.height;
const escaped = words => words.replace(/[&<>"]/g, sign => `&#${sign.charCodeAt(0)};`);

/**
 * file: where to keep them. make(options, { secondary, host }): a new window for the pages of a host. It can show those of
 * another only where mayGo(contents, host) says so of its web contents. pageFor(host): the address of its page.
 * lasting(host): whether the windows of a host come back when the app is started again; of others nothing is written down.
 * Every call from a page is by its web contents. `carried` is what a page says of a view: its address and title, and
 * whatever else the page that takes it needs; only its address and title are looked at here.
 * A company's window shows it whole, and its page may go from company to company. The torn-off windows of a company close
 * when its window closes or goes to another company, and come back with it. The app ends when the last window of a company is closed.
 *
 * Which company a window shows, and what a torn-off one holds, is of the person who had it open on that server. The app
 * says who is signed in to a host, once the server has answered for it: owned(host, owner), `owner` being one word for
 * the server and the person. What is kept is kept with that word, and is shown to a page, brought back or written down
 * again only while the same one is signed in there. What was kept for another is dropped when somebody else signs in.
 */
export function createWindows({ BrowserWindow, screen, file, make, pageFor, mayGo = () => true, lasting = () => true }) {
  const kept = readJson(file) ?? {};
  // Web contents id -> { window, secondary, host, company }, and of a torn-off one { id, layout, carried, landing }. The company
  // of a window is null until its page shows one; `wanted` is the one it showed last, or is to show.
  const open = new Map();
  const listOf = (given, fits) => (Array.isArray(given) ? given : []).filter(one => text(one?.host, 80) && text(one.owner, 200) && (one.company === null || text(one.company, 200)) && fits(one));
  // Who is signed in to each host, as the app said: see above. None while nobody is, or the server has not answered for it.
  const owners = new Map();
  const ownerOf = host => owners.get(host) ?? null;
  /** Whether what a window, or something kept, is of belongs to whoever is signed in to its host now. */
  const theirs = one => one.owner != null && one.owner === ownerOf(one.host);
  // Those that come back at the next sign-in. A torn-off one that is `asleep` waits for the window of its company.
  let waiting = listOf(kept.others, one => text(one.id, 40) && one.layout), companies = listOf(kept.companies, one => one.company !== null);
  let mainAt = { bounds: boundsOf(kept.main?.bounds), maximized: kept.main?.maximized === true }, recent = [], ending = false, saving = null, carrying = null;
  /** The windows of companies, the one used last first. */
  const mains = () => recent.filter(one => !one.secondary);

  /** Where a window stood, unless the screen it stood on is gone. */
  const stillThere = bounds => bounds && screen.getAllDisplays().some(({ workArea: area }) => bounds.x < area.x + area.width - 40 && bounds.x + bounds.width > area.x + 40 && bounds.y >= area.y - 10 && bounds.y < area.y + area.height - 40) ? bounds : null;
  function save() {
    clearTimeout(saving); saving = null;
    const others = [...open.values()].filter(one => one.secondary && one.layout).map(asTorn), stays = one => lasting(one.host) && one.owner != null;
    writeWhole(file, JSON.stringify({ main: mainAt, companies: [...mains().filter(one => one.wanted).map(asCompany), ...companies].filter(stays), others: [...others, ...waiting].filter(stays) }));
  }
  const asTorn = ({ id, host, owner, company, layout, window }) => ({ id, host, owner, company, layout, bounds: window.getNormalBounds() });
  const asCompany = ({ host, owner, wanted, window }) => ({ host, owner, company: wanted, bounds: window.getNormalBounds(), maximized: window.isMaximized() });
  const saveSoon = () => { if (!ending) saving ??= setTimeout(save, 400); };

  function add(options, record) {
    const window = make({ width: 1440, height: 900, minWidth: LEAST.width, minHeight: LEAST.height, ...options }, record), key = window.webContents.id;
    const one = { ...record, window };
    open.set(key, one); recent.unshift(one);
    window.on('focus', () => { recent = [one, ...recent.filter(other => other !== one)]; });
    for (const name of ['resize', 'move', 'maximize', 'unmaximize']) window.on(name, () => {
      if (!one.secondary) mainAt = { bounds: window.getNormalBounds(), maximized: window.isMaximized() };
      saveSoon();
    });
    for (const name of ['did-navigate', 'render-process-gone']) window.webContents.on(name, () => lost(one, true));
    window.on('close', () => {
      if (one.secondary || ending) return;
      if (mains().length === 1) return end();
      leaves(one, one.wanted);
    });
    window.on('closed', () => {
      open.delete(key); recent = recent.filter(other => other !== one);
      if (carrying?.from === one) stopCarrying();
      lost(one);
      if (!ending) saveSoon();
    });
    return one;
  }
  /** A window is for a company from now on, also before its page shows it, so that no other window goes there meanwhile. */
  function takes(one, company) {
    const before = one.wanted;
    one.wanted = company; one.owner = ownerOf(one.host);
    if (before !== company) leaves(one, before);
  }
  /** A window no longer shows a company. Its torn-off windows go with it, unless another window shows the company too. */
  function leaves(one, company) {
    if (company && !mains().some(other => other !== one && other.host === one.host && other.wanted === company)) putAway(other => other.host === one.host && other.company === company, true);
  }
  /** Closes torn-off windows, to come back later. */
  function putAway(which, asleep = false) {
    for (const one of [...open.values()]) if (one.secondary && which(one)) { if (one.layout) waiting.push({ ...asTorn(one), asleep }); one.window.destroy(); }
  }
  /** The last window of a company closing ends the app. What stands open is written down first, so it all comes back. */
  function end() {
    if (ending) return;
    stopCarrying(); save(); ending = true;
    for (const one of [...open.values()]) if (one.secondary) one.window.destroy();
  }
  const openOther = ({ id, host, company, layout = null, carried = null, landing = null, bounds }) => {
    const one = add({ ...(stillThere(bounds) ?? { width: bounds?.width ?? 760, height: bounds?.height ?? 900 }) }, { id, secondary: true, host, owner: ownerOf(host), company, layout, carried, landing });
    one.window.loadURL(pageFor(host));
    return one;
  };
  /** Opens a window for a company, or for the page at `url`, where no company is known yet. The company is of `owner`: of whoever is signed in, where none is named. */
  function openCompany(host, { company = null, owner = ownerOf(host), bounds = null, maximized = false }, url = pageFor(host)) {
    const one = add(stillThere(bounds) ?? {}, { secondary: false, host, owner, company: null, wanted: company });
    if (maximized) one.window.maximize();
    one.window.loadURL(url);
    one.window.webContents.on('did-navigate', () => { one.company = null; });
    return one;
  }
  /** Brings a window to the page of another host, which is the app's alone to do. Where it cannot show that page, a new one takes its place. */
  function bring(one, host, url = pageFor(host)) {
    if (!mayGo(one.window.webContents, host)) {
      const to = openCompany(host, { bounds: one.window.getNormalBounds(), maximized: one.window.isMaximized() }, url);
      one.window.destroy();
      return to;
    }
    if (one.host !== host) { one.wanted = null; one.owner = null; }
    one.host = host; one.company = null;
    one.window.loadURL(url);
    return one;
  }
  const toFront = ({ window }) => { if (window.isMinimized()) window.restore(); window.focus(); };
  const newId = () => 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const send = (one, name, ...given) => { if (!one.window.isDestroyed()) one.window.webContents.send(name, ...given); };

  // Carrying: while the pointer is outside the window a tab came from, a label follows it, and the window it is over
  // marks where the tab would land, as for a tab of its own.
  const placeIn = (one, point) => { const box = one.window.getContentBounds(), zoom = one.window.webContents.getZoomFactor(); return { x: Math.round((point.x - box.x) / zoom), y: Math.round((point.y - box.y) / zoom) }; };
  const windowAt = (point, from) => recent.find(one => one !== from && one.host === from.host && one.company === from.company && one.window.isVisible() && !one.window.isMinimized() && inside(point, one.window.getContentBounds()));
  function stopCarrying() {
    if (!carrying) return;
    clearInterval(carrying.timer);
    if (carrying.over) send(carrying.over, 'carried-over', null);
    if (!carrying.label.isDestroyed()) carrying.label.destroy();
    carrying = null;
  }
  function carry(contents, { address, title }) {
    const from = open.get(contents.id);
    stopCarrying();
    if (!from || !text(address, 500) || !text(title, 500)) return;
    const label = new BrowserWindow({ width: 260, height: 34, frame: false, transparent: true, resizable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true, show: false, hasShadow: false, webPreferences: { sandbox: true, javascript: false } });
    label.setIgnoreMouseEvents(true);
    label.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<body style="margin:0;overflow:hidden"><div style="box-sizing:border-box;display:inline-block;max-width:250px;height:26px;padding:0 10px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font:700 13px/24px 'Segoe UI',sans-serif;color:#131820;background:#fbfcfd;border:1px solid #131820">${escaped(title)}</div>`));
    const follow = () => {
      const point = screen.getCursorScreenPoint(), over = windowAt(point, from) ?? null;
      if (!label.isDestroyed()) { label.setPosition(point.x + 12, point.y + 12); if (!label.isVisible()) label.showInactive(); }
      if (carrying.over && carrying.over !== over) send(carrying.over, 'carried-over', null);
      if (over) send(over, 'carried-over', { ...placeIn(over, point), address, title });
      carrying.over = over;
    };
    carrying = { from, label, over: null, timer: setInterval(follow, 16) };
    follow();
  }
  // A view has moved once the page it was given to says that it holds it. Until then, and if that never comes, the page it
  // came from keeps it, with all that was typed in it. A page asks before it takes a view in: one that is slow to is told
  // that the view stays where it was, and changes nothing; one that was let have it is waited for as long as it is there.
  const giving = new Map();   // landing -> { to, taken, done(got), take() }
  function give(to, landing, wait) {
    return new Promise(resolve => {
      const late = setTimeout(() => done(false), wait), done = got => { clearTimeout(late); giving.delete(landing); resolve(got); };
      const one = { to, taken: false, done, take: () => { clearTimeout(late); one.taken = true; } };
      giving.set(landing, one);
    });
  }
  /** A page is gone. What it had begun to take in, or all it was given when its window went too, was not taken. */
  function lost(to, takenOnly = false) { for (const one of [...giving.values()]) if (one.to === to && (one.taken || !takenOnly)) one.done(false); }
  async function giveTo(to, landed) {
    const landing = newId(), taken = give(to, landing, 3000);
    send(to, 'landed', { ...landed, landing });
    const got = await taken;
    if (got && !to.window.isDestroyed()) toFront(to);
    return got;
  }
  /** In a window of its own, which goes again if its page never comes to hold it. */
  async function giveToNew(from, carried, bounds) {
    const landing = newId(), to = openOther({ id: newId(), host: from.host, company: from.company, carried, landing, bounds });
    const got = await give(to, landing, 20_000);
    if (!got && !to.window.isDestroyed()) to.window.destroy();
    return got;
  }
  /** Puts what was carried down where the pointer is: in the window there, or in a new one. True once it is held there. */
  function drop(contents, carried) {
    const from = open.get(contents.id);
    if (!from || !text(carried?.address, 500)) return false;
    const point = screen.getCursorScreenPoint(), over = windowAt(point, from);
    stopCarrying();
    if (over) return giveTo(over, { ...placeIn(over, point), carried });
    return giveToNew(from, carried, { x: point.x - 90, y: point.y - 14, width: 760, height: from.window.getNormalBounds().height });
  }

  return {
    /**
     * The first window: where the one used last there stood. The company that one showed is kept with it for the person
     * who had it open, and is told to its page once the app says that they are signed in. The others come back then.
     */
    start(url) {
      const host = new URL(url).hostname, last = companies.find(one => one.host === host);
      companies = companies.filter(one => one !== last);
      openCompany(host, last ? { ...last, bounds: boundsOf(last.bounds) } : mainAt, url);
    },
    /** The window that whoever is signed in to a host had last comes back, where one was kept and none is open. Its others follow once its page shows a company. */
    back(host) {
      const last = companies.find(one => one.host === host && theirs(one));
      if (!last || mains().some(one => one.host === host)) return;
      companies = companies.filter(one => one !== last);
      openCompany(host, { ...last, bounds: boundsOf(last.bounds) });
    },
    /** Tells the page of every window what `of(host)` gives for its host. */
    tell(name, of) { for (const one of open.values()) send(one, name, of(one.host)); },
    /** The host whose pages a window is for, as the app set it: what a page there says of itself does not change it. */
    hostOf: contents => open.get(contents.id)?.host ?? null,
    /** Whether a page is that of a company's window, and not of a torn-off one. */
    isMain: contents => open.get(contents.id)?.secondary === false,
    /** Whether the person has the company of a page before them, in any of its windows. */
    inFront(contents) {
      const one = open.get(contents.id), front = open.get(BrowserWindow.getFocusedWindow()?.webContents.id);
      return Boolean(one && front && (front === one || front.host === one.host && front.company === one.company));
    },
    /** Tells the page of the company's window the person has before them. */
    tellFront(name) {
      const front = open.get(BrowserWindow.getFocusedWindow()?.webContents.id);
      for (const one of mains()) if (front && (one === front || one.host === front.host && one.company === front.company)) send(one, name);
    },
    /** Whether windows of more than one company are open. */
    several: () => mains().length > 1,
    /** Brings a window to the front with a view opened in it. */
    openIn(contents, address) { const one = open.get(contents.id); if (one) { toFront(one); send(one, 'open-view', address); } },
    /** Brings the window that asks to the page of another host. */
    go(contents, host) { const one = open.get(contents.id); if (one && !one.secondary) bring(one, host); },
    /**
     * Brings a window of another host to the front, or opens one beside the window that asks. `leaving`: the window that
     * asks has nothing more to show, and goes.
     */
    toHost(contents, host, leaving = false) {
      const from = open.get(contents.id);
      if (!from || from.secondary || from.host === host) return;
      const there = mains().find(one => one.host === host);
      if (there) toFront(there);
      else {
        const last = companies.find(one => one.host === host && theirs(one)), at = from.window.getNormalBounds();
        companies = companies.filter(one => one !== last);
        toFront(openCompany(host, last ? { ...last, bounds: boundsOf(last.bounds) } : { bounds: leaving ? at : { ...at, x: at.x + 40, y: at.y + 40 } }));
      }
      if (leaving) from.window.destroy();
      saveSoon();
    },
    /**
     * Brings the window of a company of another host to the front, or opens one for it beside the window that asks. The
     * page there shows the company once it has found that the person may open it.
     */
    toCompany(contents, host, company) {
      const from = open.get(contents.id);
      if (!from || from.secondary || from.host === host || !text(company, 200)) return;
      const there = mains().find(one => one.host === host && one.wanted === company);
      if (there) toFront(there);
      else {
        const last = companies.find(one => one.host === host && one.company === company && theirs(one)), at = from.window.getNormalBounds();
        companies = companies.filter(one => one !== last);
        toFront(openCompany(host, last ? { ...last, bounds: boundsOf(last.bounds) } : { company, bounds: { ...at, x: at.x + 40, y: at.y + 40 } }));
      }
      saveSoon();
    },
    /**
     * A server is no longer in use. Its windows close, and nothing of them comes back. The window that asked for it, or else
     * one of them, stays and shows the page of `host` instead.
     */
    left(contents, was, host) {
      const asked = open.get(contents.id), stays = asked && !asked.secondary && asked.host === was ? asked : mains().find(one => one.host === was);
      putAway(one => one.host === was);
      waiting = waiting.filter(one => one.host !== was); companies = companies.filter(one => one.host !== was);
      if (stays) bring(stays, host);
      for (const one of mains()) if (one.host === was && !one.window.isDestroyed()) one.window.destroy();
      saveSoon();
    },
    /**
     * Brings the window of a company to the front. Without one, opens it where `make` says so; else the window that asks is to
     * go there itself, and is the company's from this moment. True when another window is the company's now.
     */
    companyWindow(contents, { company, make } = {}) {
      const from = open.get(contents.id);
      if (!from || from.secondary || !text(company, 200)) return false;
      const there = mains().find(one => one !== from && one.host === from.host && one.wanted === company);
      if (there) toFront(there);
      else if (make === true) {
        const at = from.window.getNormalBounds();
        openCompany(from.host, { company, bounds: { ...at, x: at.x + 40, y: at.y + 40 } });
      } else takes(from, company);
      saveSoon();
      return Boolean(there) || make === true;
    },
    /** What a page needs to know of the window it is in. What the window is for is told only while the one it is for is signed in. */
    about(contents) {
      const one = open.get(contents.id);
      if (!one || !theirs(one)) return { secondary: one?.secondary === true, company: null, layout: null, carried: null, landing: null };
      return { secondary: one.secondary, company: (one.secondary ? one.company : one.wanted) ?? null, layout: one.layout ?? null, carried: one.layout ? null : one.carried ?? null, landing: one.landing ?? null };
    },
    /**
     * Who is signed in to a host, as the server there answered for it. What was kept there for another is dropped, and a
     * window that was for another's company is for none.
     */
    owned(host, owner) {
      if (!text(owner, 200)) return;
      owners.set(host, owner);
      waiting = waiting.filter(one => one.host !== host || one.owner === owner); companies = companies.filter(one => one.host !== host || one.owner === owner);
      for (const one of mains()) if (one.host === host && one.owner !== owner) { one.wanted = null; one.owner = null; }
      saveSoon();
    },
    /** What a torn-off window holds, told by its page as it changes. */
    keep(contents, layout) { const one = open.get(contents.id); if (one?.secondary && layout && JSON.stringify(layout).length < 1e6) { one.layout = layout; saveSoon(); } },
    /** A window shows a company: the windows of this server that were open come back, and those put away with this company. */
    signedIn(contents, company) {
      const one = open.get(contents.id);
      if (!one || one.secondary || !(company === null || text(company, 200))) return;
      // Before the app has said who is signed in there, a page shows nobody's company: what the window was for stays as it is.
      if (ownerOf(one.host) === null) return;
      // Never two for one company: a page that went where another window is gives way to it.
      const there = company !== null && mains().find(other => other !== one && other.host === one.host && other.wanted === company);
      if (there) { leaves(one, one.wanted); one.window.destroy(); return toFront(there); }
      takes(one, company);
      one.company = company;
      // What comes back is what the one signed in had open. Before the app has said who that is, nothing does.
      const back = waiting.filter(other => other.host === one.host && theirs(other) && (!other.asleep || other.company === company)), beside = companies.filter(other => other.host === one.host && theirs(other));
      waiting = waiting.filter(other => !back.includes(other)); companies = companies.filter(other => !beside.includes(other));
      for (const other of beside) if (!mains().some(there => there.host === other.host && there.wanted === other.company)) openCompany(other.host, { ...other, bounds: boundsOf(other.bounds) });
      for (const other of back) openOther({ ...other, bounds: boundsOf(other.bounds) });
      if (back.length || beside.length) one.window.focus();
      saveSoon();
    },
    /** The sign-in to a server ended. All its windows but one close: for good when the person signed out, else until they sign in again. */
    signedOut(host, forGood) {
      owners.delete(host);
      putAway(one => one.host === host);
      const [, ...others] = mains().filter(one => one.host === host);
      for (const one of others) { if (one.wanted) companies.push(asCompany(one)); one.window.destroy(); }
      if (forGood) { waiting = waiting.filter(one => one.host !== host); companies = companies.filter(one => one.host !== host); }
      saveSoon();
    },
    /** A page is about to take in the view it was given. True when it may, which is once, and only while the view is still to be had. */
    taking(contents, landing) { const one = giving.get(landing); if (!one || one.taken || one.to !== open.get(contents.id)) return false; one.take(); return true; },
    /** A page says whether it holds the view it took. */
    received(contents, given) { const one = giving.get(given?.landing); if (one?.taken && one.to === open.get(contents.id)) one.done(given.got === true); },
    carry, drop, carryBack: contents => { if (carrying && open.get(contents.id) === carrying.from) stopCarrying(); },
    /** A new window beside the one asked from, for the menu's and the keyboard's way to do the same. */
    openBeside(contents, carried) {
      const from = open.get(contents.id);
      if (!from || !text(carried?.address, 500)) return false;
      const at = from.window.getNormalBounds();
      return giveToNew(from, carried, { x: at.x + 60, y: at.y + 60, width: 760, height: at.height });
    },
    toMain(contents, carried) {
      const from = open.get(contents.id), main = mains().find(one => one.host === from?.host && one.company === from.company);
      if (!main || !text(carried?.address, 500)) return false;
      return giveTo(main, { carried });
    },
    close(contents) { const one = open.get(contents.id); if (one?.secondary) one.window.close(); },
    front() { if (recent[0]) toFront(recent[0]); },
    end,
  };
}
