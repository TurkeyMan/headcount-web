// The windows of the app: the main one, and those a tab was torn off into. Where each stood, and what a torn-off one
// holds, is kept, so they come back. Carrying a tab from one window to another is followed here, since a page sees the
// pointer only by its own edges.
import { readJson, writeWhole } from './vault.js';

const LEAST = { width: 480, height: 360 };
const text = (value, most) => typeof value === 'string' && value.length > 0 && value.length <= most;
const boundsOf = given => given && ['x', 'y', 'width', 'height'].every(key => Number.isInteger(given[key])) ? { x: given.x, y: given.y, width: Math.max(LEAST.width, given.width), height: Math.max(LEAST.height, given.height) } : null;
const inside = (point, box) => point.x >= box.x && point.x < box.x + box.width && point.y >= box.y && point.y < box.y + box.height;
const escaped = words => words.replace(/[&<>"]/g, sign => `&#${sign.charCodeAt(0)};`);

/**
 * file: where to keep them. make(options, { secondary }): a new window on a page of the app. pageFor(host): the address of its page.
 * Every call from a page is by its web contents. `carried` is what a page says of a view: its address and title, and
 * whatever else the page that takes it needs; only its address and title are looked at here.
 */
export function createWindows({ BrowserWindow, screen, file, make, pageFor }) {
  const kept = readJson(file) ?? {};
  const open = new Map();   // web contents id -> { id, window, secondary, host, company, layout, carried, landing }
  let waiting = (Array.isArray(kept.others) ? kept.others : []).filter(one => text(one?.id, 40) && text(one.host, 80) && (one.company === null || text(one.company, 200)) && one.layout);
  let mainAt = { bounds: boundsOf(kept.main?.bounds), maximized: kept.main?.maximized === true }, recent = [], ending = false, saving = null, carrying = null;

  /** Where a window stood, unless the screen it stood on is gone. */
  const stillThere = bounds => bounds && screen.getAllDisplays().some(({ workArea: area }) => bounds.x < area.x + area.width - 40 && bounds.x + bounds.width > area.x + 40 && bounds.y >= area.y - 10 && bounds.y < area.y + area.height - 40) ? bounds : null;
  function save() {
    clearTimeout(saving); saving = null;
    const others = [...open.values()].filter(one => one.secondary && one.layout).map(({ id, host, company, layout, window }) => ({ id, host, company, layout, bounds: window.getNormalBounds() }));
    writeWhole(file, JSON.stringify({ main: mainAt, others: [...others, ...waiting] }));
  }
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
    window.on('close', () => { if (!one.secondary && !ending) end(); });
    window.on('closed', () => {
      open.delete(key); recent = recent.filter(other => other !== one);
      if (carrying?.from === one) stopCarrying();
      lost(one);
      if (!ending) saveSoon();
    });
    return one;
  }
  /** The main window closing ends the app. What stands open is written down first, so it all comes back. */
  function end() {
    if (ending) return;
    stopCarrying(); save(); ending = true;
    for (const one of [...open.values()]) if (one.secondary) one.window.destroy();
  }
  const openOther = ({ id, host, company, layout = null, carried = null, landing = null, bounds }) => {
    const one = add({ ...(stillThere(bounds) ?? { width: bounds?.width ?? 760, height: bounds?.height ?? 900 }) }, { id, secondary: true, host, company, layout, carried, landing });
    one.window.loadURL(pageFor(host));
    return one;
  };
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
    if (got && !to.window.isDestroyed()) { if (to.window.isMinimized()) to.window.restore(); to.window.focus(); }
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
    openMain(url) {
      const one = add(stillThere(mainAt.bounds) ?? {}, { secondary: false, host: new URL(url).hostname, company: null });
      if (mainAt.maximized) one.window.maximize();
      one.window.loadURL(url);
      one.window.webContents.on('did-navigate', (event, to) => { one.host = new URL(to).hostname; one.company = null; });
    },
    isMain: contents => open.get(contents.id)?.secondary === false,
    /** Brings the main window to the front with a view opened in it. */
    openInMain(address) {
      const main = [...open.values()].find(one => !one.secondary);
      if (!main) return;
      if (main.window.isMinimized()) main.window.restore();
      main.window.focus(); send(main, 'open-view', address);
    },
    /** Brings the main window to another page of the app. */
    show(url) { [...open.values()].find(one => !one.secondary)?.window.loadURL(url); },
    /** What a page needs to know of the window it is in. */
    about(contents) {
      const one = open.get(contents.id);
      return { secondary: one?.secondary === true, company: one?.company ?? null, layout: one?.layout ?? null, carried: one?.layout ? null : one?.carried ?? null, landing: one?.landing ?? null };
    },
    /** What a torn-off window holds, told by its page as it changes. */
    keep(contents, layout) { const one = open.get(contents.id); if (one?.secondary && layout && JSON.stringify(layout).length < 1e6) { one.layout = layout; saveSoon(); } },
    /** The main window shows a company: the windows torn off from this server come back. */
    signedIn(contents, company) {
      const one = open.get(contents.id);
      if (!one || one.secondary || !(company === null || text(company, 200))) return;
      one.company = company;
      const back = waiting.filter(other => other.host === one.host);
      waiting = waiting.filter(other => other.host !== one.host);
      for (const other of back) openOther({ ...other, bounds: boundsOf(other.bounds) });
      if (back.length) one.window.focus();
    },
    /** The sign-in to a server ended. Its torn-off windows close: for good when the person signed out, else until they sign in again. */
    signedOut(host, forGood) {
      for (const one of [...open.values()]) if (one.secondary && one.host === host) {
        if (!forGood && one.layout) waiting.push({ id: one.id, host, company: one.company, layout: one.layout, bounds: one.window.getNormalBounds() });
        one.window.destroy();
      }
      if (forGood) waiting = waiting.filter(one => one.host !== host);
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
      const from = open.get(contents.id), main = [...open.values()].find(one => !one.secondary && one.host === from?.host && one.company === from.company);
      if (!main || !text(carried?.address, 500)) return false;
      return giveTo(main, { carried });
    },
    close(contents) { const one = open.get(contents.id); if (one?.secondary) one.window.close(); },
    front() { const one = recent[0]; if (one) { if (one.window.isMinimized()) one.window.restore(); one.window.focus(); } },
    end,
  };
}
