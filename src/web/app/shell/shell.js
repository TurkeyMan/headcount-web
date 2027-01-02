// The frame of the app: the rail of modes, the navigator, the workspace, and the overlays reached from anywhere.
import * as L from '../../core/workspace-layout.js';
import { el, fill, onKey } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { showMenu } from '../ui/menu.js';
import { createStore } from '../ui/store.js';
import { renderView } from '../views/index.js';
import { standsFor } from '../ui/parts.js';
import { point } from '../ui/pointed.js';
import { enableLinks } from '../workspace/links.js';
import { createWorkspace } from '../workspace/workspace.js';
import { hireForm, showHire } from './hire.js';
import { showImport } from './import.js';
import { showLeave } from './leave.js';
import { showModelPicker } from './model-picker.js';
import { createNavigator, MODES } from './navigator.js';
import { showPalette } from './palette.js';
import { pauseItems } from './pause.js';
import { showSettings } from './settings.js';
import { setTheme } from './theme.js';
import { showArticle } from './article-forms.js';
import { showNewChat } from './chat-forms.js';
import { showAnnounce } from './announce.js';
import { showHandOver, showWorker } from './team-forms.js';
import { showTicket } from './ticket-forms.js';
import { badgeOf, waitingOn } from './waiting.js';

/**
 * Starts the app in `root` for one company. `company` supplies what is shown (see sample/company.js).
 * `memory` keeps the person's layout and choices: { read(key) -> value or null, write(key, value) }. `memory.ofWindow` is
 * the same for this window only.
 * `account({ x, y })`, when given, returns the menu of the signed-in person: who they are, other companies, signing out.
 * It may give a promise of it instead, and nothing where it has shown one itself at that place.
 * windows, in the desktop app only, is what createWorkspace takes, with { carried, close, waiting, onOpenView, tone, onInFront } besides. A window torn off from
 * the main one shows its workspace alone, opens with the view it was made for, and closes when nothing is left in it.
 * `say`, when given, is one line the person is told as it opens. It covers nothing they need and goes by itself.
 * `show`, when given, is what to open at the start: { address, post } for a thing, or one post of a chat, and { mode } for a list.
 * `front(address)`, when given, is told what is in use, at the start and whenever that changes: an address, or null for nothing.
 * `linkOf` is what createWorkspace takes.
 * `server()`, when given, is what the server is called while the person uses several, so that the company is named with it, else null.
 * Gives { stop(), open({ address, post }) }: stop ends the app's hold on the page.
 */
export function startShell(root, { company, memory, account = null, settings = [], windows = null, say = null, show = null, front = null, linkOf = null, server = null }) {
  const called = () => { const of = server?.(); return company.company.name + (of ? ' · ' + of : ''); };
  // What is open, and which list shows, is each window's own through a reload. A new window starts with the last there was.
  const mine = key => memory.ofWindow?.read(key) ?? memory.read(key), keepMine = (key, value) => memory.ofWindow?.write(key, value);
  const state = createStore({ theme: 'system', ...memory.read('choices'), mode: MODES.find(one => one.id === show?.mode)?.id ?? mine('choices')?.mode ?? 'attention' });
  const layout = createStore(L.restoreLayout(mine('layout')) ?? L.emptyLayout());
  for (const [key, store] of [['choices', state], ['layout', layout]]) {
    keepMine(key, store.get());
    store.subscribe(now => { memory.write(key, now); keepMine(key, now); });
  }

  const rail = el('nav', { class: 'rail', 'aria-label': 'Modes' });
  const navigator = el('aside', { class: 'navigator', 'aria-label': 'Navigator' });
  const main = el('main', { class: 'workspace', 'aria-label': 'Workspace' });
  const frame = el('div', { class: 'shell' + (windows?.secondary ? ' alone' : '') }, rail, navigator, main);
  fill(root, frame);
  // A narrow window has room for one of the two: the list, or what is open. See styles/narrow.css.
  const showList = yes => frame.classList.toggle('at-list', yes);
  showList(!windows?.secondary && layout.get().columns.length === 0);

  // A company with no agents has nothing to open, so its workspace offers to add the first. The form is made once and kept.
  let first = null;
  /** Opens the chat with an agent just added, ready to be written to. */
  const meet = handle => { workspace.open('chat/@' + handle); main.querySelector('.stack.focused .composer textarea')?.focus(); };
  const empty = () => {
    if (!company.ready || !company.hiring?.offered || company.people.some(p => p.kind === 'agent')) return first = null;
    if (!first) showList(false);
    return first ??= el('div', { class: 'workspace-first' }, hireForm(company, { first: true, then: meet }));
  };
  const workspace = createWorkspace({ root: main, layout, describe: company.describe, renderView: address => renderView(address, company), unsent: { read: () => memory.read('unsent'), write: entries => memory.write('unsent', entries), reached: company.reached ?? (async () => false) }, empty, windows, opened: () => showList(false), linkOf });
  // Changes of the settings that wait to be saved are kept through a reload. They are this window's: another may have its own.
  const unsaved = { read: () => memory.ofWindow?.read('settings') ?? null, write: changes => memory.ofWindow?.write('settings', changes) };
  const openSettings = (first, options) => showSettings(state, settings, first, { ...options, unsaved });
  const showSettingsOf = handle => openSettings('people/' + handle, { alone: true });
  frame.addEventListener('click', event => { const button = event.target.closest('[data-settings-of]'); if (button) showSettingsOf(button.dataset.settingsOf); });
  // A notice about a request for access leads to it, among the other companies, for who manages this one.
  frame.addEventListener('click', event => {
    const request = event.target.closest('[data-access-request]')?.dataset.accessRequest, page = settings.find(one => one.id === 'access');
    if (request && page) { page.look(request); openSettings('access', { key: 'request:' + request }); }
  });
  // An agent's menu also changes its model, from wherever the agent is named.
  const menuForAddress = (address, at) => {
    const person = company.describe(address).person;
    // A person is set up from where they are named: their own settings, and for an agent what it runs on.
    const details = person && settings.some(page => page.id === 'people') ? [{ label: `Settings for ${person.name}…`, run: () => showSettingsOf(person.handle) }] : [];
    const runsOn = person?.kind === 'agent' && company.modelChoices ? [{ label: 'Change model and effort…', run: () => showModelPicker(at.x, at.y, { person, company }) }] : [];
    const pauses = person?.kind === 'agent' && person.state !== 'retired' && company.pause && person.handle !== company.company.me.handle ? pauseItems(company, person) : [];
    // Only one from a pool hands over so: a standing role is given to another from the settings.
    if (pauses.length && person.live && person.pool && company.teamWork) pauses.push({ label: 'Hand over their work…', run: () => showHandOver(company, person) });
    // An agent other than the reader can be retired, and deleted with its records; one who has retired is brought back instead.
    const leaves = person?.kind === 'agent' && company.retire && person.handle !== company.company.me.handle ? ['divider',
      person.state !== 'retired' ? { label: `Retire ${person.name}…`, run: () => showLeave(company, person, 'retire') } : { label: `Restore ${person.name}…`, run: () => showLeave(company, person, 'restore') },
      { label: `Delete ${person.name}…`, run: () => showLeave(company, person, 'delete') }] : [];
    return [...workspace.menuForAddress(address, at.post), ...(details.length || runsOn.length || pauses.length ? ['divider', ...details, ...runsOn, ...pauses] : []), ...leaves];
  };
  enableLinks(frame, { ...workspace, menuForAddress, standsFor: async address => { await company.learn?.(address); return standsFor(company.describe(address)); } });

  const newArticle = company.articleWork ? () => showArticle(company, null, { then: slug => slug && workspace.open('kb/' + slug) }) : null;
  const newChat = company.chatWork ? () => showNewChat(company, { then: id => id && workspace.open('chat/' + id) }) : null;
  const startWorker = pool => showWorker(company, { pool, then: meet });
  const newTicket = company.ticketWork ? () => showTicket(company, null, { then: id => id && workspace.open('ticket/' + id) }) : null;
  const opens = entry => ({ ...entry, run: beside => beside ? workspace.openBeside(entry.address) : workspace.open(entry.address) });
  const search = () => showPalette([
    ...company.everything().map(opens),
    ...MODES.map(mode => ({ title: 'Show ' + mode.title, group: 'Go to', run: () => state.set(now => ({ ...now, mode: mode.id })) })),
    ...(newChat ? [{ title: 'New chat', group: 'Do', run: newChat }] : []),
    ...(newArticle ? [{ title: 'New article', group: 'Do', run: newArticle }] : []),
    ...(newTicket ? [{ title: 'New ticket', group: 'Do', run: newTicket }] : []),
    ...(company.teamWork && company.pools.length ? [{ title: 'Start a worker', group: 'Do', run: () => startWorker() }] : []),
    ...(company.unreadNotices == null ? [] : [opens({ title: 'Notices', group: 'Go to', address: 'notices/all' })]),
    ...(company.watch.cost ? [opens({ title: 'Cost', group: 'Go to', address: 'cost/all' })] : []),
    ...(company.watch.fullness ? [opens({ title: 'Limits over time', group: 'Go to', address: 'limits/all' })] : []),
    ...(company.watch.stopped ? [opens({ title: 'Stopped work', group: 'Go to', address: 'stopped/all' })] : []),
    ...(company.announce ? [{ title: 'Announce something', group: 'Do', run: () => showAnnounce(company) }] : []),
    { title: 'Settings', group: 'Go to', run: () => openSettings() },
  ], company.search && ((words, show) => company.search(words, (rows, busy) => show(rows.map(opens), busy))));

  // A page of the settings may have news, such as a new version of the server. It is looked for now and again, and marked
  // on the way to that page.
  const newsOf = () => windows?.secondary ? [] : settings.map(page => page.news?.says.get()).filter(Boolean);
  const lookings = windows?.secondary ? [] : settings.filter(page => page.news).map(page => {
    const { look, every, says } = page.news, looking = setInterval(look, every), stopHearing = says.subscribe(() => drawRail());
    void look();
    return () => { clearInterval(looking); stopHearing(); };
  });

  function drawRail() {
    const { mode } = state.get(), news = newsOf();
    fill(rail,
      el('div', { class: 'company-mark', title: called() }, company.company.name[0]),
      MODES.map(one => el('button', { class: 'rail-button', 'aria-label': one.title, title: one.title, 'aria-pressed': String(one.id === mode),
        onclick: () => { state.set(now => ({ ...now, mode: one.id })); showList(true); } }, icon(one.icon),
        one.id === 'attention' && company.attention.length ? el('span', { class: 'count' }, String(company.attention.length)) : null)),
      el('div', { class: 'spacer' }),
      account ? el('button', { class: 'rail-button', 'aria-label': 'Company', title: 'Company', onclick: event => {
        const at = event.currentTarget.getBoundingClientRect(), x = at.right + 4, y = at.top, show = items => { if (items) showMenu(x, y, items); };
        const items = account({ x, y });
        if (typeof items?.then === 'function') void items.then(show); else show(items);
      } }, icon('company')) : null,
      el('button', { class: 'rail-button', 'aria-label': 'Settings', title: ['Settings', ...news].join('. '), onclick: () => openSettings() }, icon('settings'), news.length ? el('span', { class: 'news' }) : null));
  }
  // Where agents wait for a free place, one who may raise the limit gets there from what says so.
  const running = settings.find(page => page.id === 'running');
  let mayRaise = false, askedAt = -Infinity;
  const onFull = () => {
    // Asked again now and then, as the file may get an error, or lose one.
    if (running && Date.now() - askedAt > 60_000) { askedAt = Date.now(); void running.mayRaise().then(yes => { if (yes !== mayRaise) { mayRaise = yes; list.draw(); } }); }
    return mayRaise ? () => openSettings('running', { key: 'max_agents' }) : null;
  };
  const list = createNavigator(navigator, { sample: company,
    isOpen: address => L.viewAt(layout.get(), address) !== null, onOpen: workspace.open, onJump: search, onAttention: () => state.set(now => ({ ...now, mode: 'attention' })), onLimits: () => openSettings('accounts'), onFull,
    onHire: company.hiring ? () => showHire(company, { then: meet }) : null,
    onTicket: newTicket, onChat: newChat, onArticle: newArticle, onWorker: company.teamWork ? startWorker : null,
    onImport: pool => showImport(company, pool, { then: meet }) });

  // In the desktop app the bars of its windows go with the colours of the page. They have one setting between them, which is the main window's to make.
  const tone = is => { if (!windows?.secondary) windows?.tone(is); };
  const dress = () => tone(setTheme(state.get().theme));
  state.subscribe((now, before) => { if (now.theme !== before.theme) dress(); if (now.mode !== before.mode) { drawRail(); list.draw(now.mode); } });
  // The theme is the person's: chosen in one window, it is taken up by the others that are open.
  const followTheme = () => { const { theme } = memory.read('choices') ?? {}; if (theme && theme !== state.get().theme) state.set(now => ({ ...now, theme })); };
  addEventListener('storage', followTheme);
  layout.subscribe((now, before) => { if (now.columns !== before.columns) list.draw(); if (now.columns.length === 0 && !windows?.secondary) showList(true); });
  // What the company shows changes under the frame: the lists, the count on the rail and the names on the tabs follow it.
  const stopFollowing = company.revision.subscribe(() => { drawRail(); list.draw(); workspace.retitle(); });
  const stopKeys = onKey(document, { 'Control+k': search, 'Control+,': () => openSettings() });

  const left = unsaved.read();
  if (left) openSettings(left.item ? `${left.page}/${left.item}` : left.page, { alone: left.alone });

  // A torn-off window is named after what is looked at in it, so the taskbar tells them apart.
  const named = () => { const view = L.focusedView(layout.get()); document.title = view ? company.describe(L.addressOf(view)).title : company.company.name; };
  const stopNaming = [];
  if (!windows?.secondary) {
    const name = () => { document.title = called() + ' – Headcount'; };
    name();
    stopNaming.push(company.revision.subscribe(name), () => { document.title = 'Headcount'; });
  } else {
    if (windows.carried) workspace.land({ carried: windows.carried, landing: windows.landing });
    named();
    stopNaming.push(layout.subscribe(now => { if (now.columns.length === 0) windows.close(); else named(); }), company.revision.subscribe(named));
  }

  // The app itself tells the person what waits on them while they look elsewhere, and shows how much on the taskbar.
  const toldApp = [];
  if (windows && !windows.secondary) {
    let told = '';
    const tell = () => {
      const items = company.ready ? waitingOn(company) : null, count = company.attention.length, now = JSON.stringify([items, count]);
      if (now !== told) { told = now; windows.waiting({ items, count, badge: badgeOf(count), company: company.company.name }); }
    };
    toldApp.push(company.revision.subscribe(tell), windows.onOpenView(workspace.open), windows.onInFront(() => dress()), () => windows.waiting({ items: null, count: 0 }));
    tell();
  }

  if (say) {
    const said = el('div', { class: 'opening-notice', role: 'status' }, el('span', {}, say), el('button', { class: 'icon-button', 'aria-label': 'Dismiss', title: 'Dismiss', onclick: () => said.remove() }, icon('close')));
    frame.append(said);
    setTimeout(() => said.remove(), 15_000);
  }

  dress();
  drawRail();
  list.draw(state.get().mode);
  /** Opens a thing, and marks the post of a chat that is meant, if one is. */
  const open = ({ address, post = null }) => { if (post != null) point(address, post); workspace.open(address); };
  if (show?.address) open(show);
  const inFront = now => { const view = L.focusedView(now); return view ? L.addressOf(view) : null; };
  const stopFront = front ? layout.subscribe((now, before) => { if (inFront(now) !== inFront(before)) front(inFront(now)); }) : () => {};
  front?.(inFront(layout.get()));
  return { open, renamed() { drawRail(); if (!windows?.secondary) document.title = called() + ' – Headcount'; }, stop() { stopFront(); for (const stopLooking of lookings) stopLooking(); stopFollowing(); stopKeys(); removeEventListener('storage', followTheme); for (const stopOne of [...stopNaming, ...toldApp]) stopOne(); workspace.stop(); tone('system'); fill(root); } };
}
