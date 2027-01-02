// The entry of the client when it is hosted on its own: connect to a Serve, sign in, choose a company.
// It uses only the core, loaded by relative path, so any file server can host this folder.
// After sign-in it starts the workspace on the chosen company.
import { browser } from '../core/browser.js';
import { createCompanyClient, keptKey } from '../core/client.js';
import { keptName } from '../core/kept-workspace.js';
import { loadServeAccount, SignInRequired } from '../core/identity.js';
import { createSession, NoAnswer, SignInFailed, within } from '../core/session.js';
import { cameFrom, fromOld, pathOf, thingIn } from './address.js';
import { asks } from './live/ask.js';
import { serverCompanies } from './live/companies.js';
import { createLiveCompany } from './live/company.js';
import { connections, sidesHere } from './live/connections.js';
import { otherCompanies } from './live/elsewhere.js';
import { accessPages, liveSettings } from './live/settings.js';
import { showNewCompany } from './shell/company-forms.js';
import { showSettings } from './shell/settings.js';
import { startShell } from './shell/shell.js';

const app = document.getElementById('app');
// Present where the page runs in the desktop app. The app asks the server on the page's behalf and holds the sign-in, so to
// the page it is as if that server hosted it; the page only says which server to use.
const desktop = globalThis.headcountDesktop ?? null;
const server = desktop ? await desktop.server() : null;
/** In the desktop app, whether other servers are in use beside this page's. The app says when that changes, and no more of them. */
let several = server?.several === true, renamed = null;
desktop?.onServers(now => { several = now === true; renamed?.(); });
/** A window torn off from the main one. It opens the company of the window it came from, and has no sign-in of its own to ask for. */
const secondary = Boolean(server?.window.secondary);
/** The server a session is with, as a person would name it. */
const nameOf = session => session.origin || server?.address || location.origin;
const SERVE_KEY = 'headcount:serve', SERVES_KEY = 'headcount:serves', COMPANY_KEY = 'headcount:company', BEFORE_KEY = 'headcount:before';
const remembered = { get: key => { try { return browser.storage.getItem(key); } catch { return null; } },
  set: (key, value) => { try { if (value) browser.storage.setItem(key, value); else browser.storage.removeItem(key); } catch {} } };
/** The name under which the company a person opened last on a server is kept, with what else is kept for them there. */
const LAST = 'workspace:company';
/** The host of a server, as a person reads it in an address. */
const hostOf = origin => { try { return new URL(origin || location.origin).host; } catch { return origin; } };
/** The servers the person has chosen here. An address may name one of these, and leads to no other unasked. */
function chosenServers() {
  let chosen = [];
  try { chosen = JSON.parse(remembered.get(SERVES_KEY)) ?? []; } catch { /* damaged: only the one used last is known */ }
  return new Set([remembered.get(SERVE_KEY), ...Array.isArray(chosen) ? chosen : []].filter(Boolean));
}

// In a browser the address says which company is open, as #/its-id, so each tab has its own and keeps it. After it may
// come the thing in use there, as #/its-id/ticket/T-12 (see address.js): the address follows what is in use, so it can
// be sent to someone. Where the person chose the server, that follows as ?serve=its-address. Windows of the desktop
// app show no address, and the app keeps which company each is for.
let ofWindow = server?.window.company ?? null;
/** The address of a company, and of the thing at `path` in it if one is given. */
const addressOf = (session, company, path = null) => '#/' + encodeURIComponent(company.id) + (path ? '/' + path : '') + serveIn(session.origin);
/** A server as an address names it. The page's own, where a Serve hosts the page, is named by the address of the page. */
const spelled = origin => origin || location.origin;
/**
 * What an address has to name the server at `origin`: nothing where an address without it leads there. That is so for the
 * page's own server until the person chooses another, which an address that names none is for from then on.
 */
const serveIn = origin => {
  const named = chosenServers().has(origin) ? origin : remembered.get(SERVE_KEY) ? spelled(origin) : null;
  return named ? '?serve=' + encodeURIComponent(named) : '';
};
/**
 * What the address names, or the app's window is for: the id of a company and the origin of a server, each or null, and
 * the `thing` named in the company: { address, post }, { unknown: true } for one that is nothing here, or null.
 */
function addressed() {
  if (desktop) return { company: ofWindow, serve: null, thing: null };
  const [, id, path, more] = /^#\/([^/?]*)(?:\/([^?]*))?(?:\?(.*))?/.exec(location.hash) ?? [];
  let company = id || null, serve = null;
  try { company &&= decodeURIComponent(company); } catch { /* as it stands, then: there is none by that name */ }
  try { const url = new URL(new URLSearchParams(more).get('serve')); if (/^https?:$/.test(url.protocol)) serve = url.origin; } catch { /* none, or not one */ }
  return { company, serve, thing: thingIn(path) };
}
// The server leads here from an address of the client before this one, and says so in `was`. The fragment is then that
// client's, and never the id of a company. It is put in this page's words at once, so that a reload or a bookmark
// carries no `was`. What it named in a company it did not name is kept for the company that opens.
let carried = null;
if (!desktop && new URLSearchParams(location.search).has('was')) {
  const from = cameFrom(location.search), old = from ? fromOld(location.hash) : null, rest = new URLSearchParams(location.search);
  rest.delete('was');
  const path = old?.address ? pathOf(old.address, old.post) : null;
  if (from && (from.company === null || !path)) carried = old;
  history.replaceState(null, '', location.pathname + (String(rest) && '?' + rest)
    + (!from ? location.hash : from.company === null ? '' : '#/' + encodeURIComponent(from.company) + (path ? '/' + path : '')));
}
/**
 * The address as the page last wrote it or was told of it. The browser changes the address first and tells the page after.
 * What the page has in hand in between may belong to where it was, so it writes nothing over an address it has yet to be told of.
 */
let told = location.hash;
/** Changes the address without a step for the Back button. */
const readdress = hash => {
  if (desktop || location.hash !== told) return;
  if (told !== hash) history.replaceState(null, '', hash || location.pathname + location.search);
  told = location.hash;
};
/** The server an address is for that names none: the one found at the start, or chosen since. Null until it is known. */
let unnamed = null;
/** The page's own server, as ownServer() found it; undefined until then. */
let mine;
/** The person went to a server they had chosen, or to the page's own: an address that names none is for it from now on. */
const wentTo = (origin, own) => { unnamed = origin; remembered.set(SERVE_KEY, origin === own ? null : origin); };
/**
 * Where the person was when they asked for another server: { hash, origin }. Until they are signed in somewhere again, the
 * form that asks for a server offers the way back, also after a server could not be reached, or was and asks for a sign-in.
 */
let wasAt = null;
const goBack = () => { const { hash, origin } = wasAt; wasAt = null; wentTo(origin, mine); readdress(hash); goByAddress(); };
/**
 * Where the page is, or is going: a server, null for none, and once they are known the companies there and the id of the one
 * open or opening. `stuck`: it could not get there.
 */
const goingTo = origin => ({ origin, companies: null, id: null, stuck: false });
let at = goingTo(null), steps = 0;
/** Begins a step on the way to a workspace. Gives late(), whether another was begun since: then this one shows nothing more. */
function begin(to) { if (to) at = to; const mine = ++steps; return () => mine !== steps; }

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (value === true) node.setAttribute(name, '');
    else if (value !== false && value != null) node.setAttribute(name, value);
  }
  node.append(...children.flat().filter(child => child != null && child !== false));
  return node;
}
const show = (...nodes) => { app.replaceChildren(...nodes.filter(Boolean)); app.querySelector('[autofocus]')?.focus(); };
const heading = (title, detail) => [el('h1', {}, title), detail ? el('p', { class: 'quiet' }, detail) : null];

let stopWatching = () => {};
/** Opens the thing an address names, { address, post }, in the workspace that is open, where one is. */
let openThing = null;
/** How long opening the workspace may take after a sign-in. It may include renewing it, which goes on by itself if it takes longer. */
const START_MS = 15_000;
/** Until when each server takes no more sign-ins, after too many wrong passwords. */
const heldUntil = new Map();
/** The server that has just ended the sign-in in use, until that is said where a new one is asked for, or another server is chosen. */
let endedAt = null;
/** The server whose sign-in was forgotten because another server answered in its place, until that is said where a new one is asked for. */
let changedAt = null;
/** What the workspace says once when it opens, or null. */
let toSay = null;
/** The name under which this window keeps one line to say once the page has started again, with whose it is. */
const SAY_KEY = 'headcount:say';
/** Starts the page again. `say` is said once it has, to `whose` workspace alone: the same person in the same company of the same server. */
const startAgain = (whose, say) => { try { if (say) browser.windowStorage.setItem(SAY_KEY, JSON.stringify({ whose, say })); } catch { /* it goes unsaid */ } location.reload(); };
/** What was left to say before the page started again. It is taken by the first workspace to open, and said only if it is `whose`: nobody else is told of it. */
const leftToSay = whose => {
  try {
    const left = JSON.parse(browser.windowStorage.getItem(SAY_KEY));
    browser.windowStorage.removeItem(SAY_KEY);
    return left?.whose === whose && typeof left.say === 'string' ? left.say : null;
  } catch { return null; }
};
/** Notes a sign-in that `asked` to be remembered and was not, as a server may only turn out to refuse that once it is signed in to. */
const noteForgotten = (asked, { remembered }) => { toSay = asked && remembered === false ? 'Your sign-in could not be remembered here. You will be asked for it again next time.' : null; };

/** The origin of an address as a person types it. Without a scheme it is https, or http for a server on this computer. */
function typedOrigin(typed) {
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(typed)) return new URL(typed).origin;
  const url = new URL('https://' + typed);
  return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ? new URL('http://' + typed).origin : url.origin;
}

/** Whether a typed address says it all, having a scheme or a port, and not just a name. */
const inFull = typed => /:\/\/|:\d+\/?$/.test(typed);

/** Asks which Serve to use. One who asked for another server is offered the way back to where they were. */
function askForServe(message, address = (desktop ? server.last : remembered.get(SERVE_KEY)) ?? '') {
  const input = el('input', { type: 'text', inputmode: 'url', name: 'serve', required: true, autofocus: true, placeholder: 'serve.example', value: address, autocomplete: 'url', autocapitalize: 'none', spellcheck: 'false' });
  const error = el('p', { class: 'error', role: 'alert' }, message ?? '');
  const own = desktop && server.own;
  const button = el('button', { class: own && !address ? '' : 'primary', type: 'submit' }, 'Connect');
  show(...heading('Connect to Headcount', own ? 'Your company can live on this computer, or on a server you already have.' : 'Enter the address of the Headcount Serve you work with.'),
    own ? onThisComputer(own, !address) : null,
    el('form', { class: 'card', onsubmit: async event => {
      event.preventDefault();
      let origin;
      try { origin = typedOrigin(input.value.trim()); } catch { error.textContent = 'Enter an address, such as serve.example.'; return; }
      button.disabled = true; error.textContent = '';
      if (!desktop) {
        // The server that hosts this page is reached as the page's own, also when its address is typed.
        if (origin !== location.origin || await ownServer() !== '') return connect(origin, { chosen: true });
        wentTo('', '');
        return connect('');
      }
      const refused = await desktop.useServer(origin, inFull(input.value.trim()));
      if (refused.error) { error.textContent = refused.error; button.disabled = false; }
    } }, own ? el('h2', {}, 'On another server') : null, el('label', {}, 'Serve address', input), error, el('div', {}, button)),
    wasAt ? el('p', {}, el('button', { class: 'link', onclick: goBack }, 'Back')) : null);
  if (own && !address) app.querySelector('.own button.primary')?.focus();
}

/** The app's own server, as one to choose. `first`: it is what most people here will want. */
function onThisComputer(own, first) {
  const error = el('p', { class: 'error', role: 'alert' }), place = el('span', { class: 'place' }, own.folder ?? '');
  let { before } = own;   // a company is kept there already
  const named = () => { button.textContent = before ? 'Open' : 'Start'; };
  const button = el('button', { class: first ? 'primary' : '', disabled: !own.folder, onclick: async () => {
    button.disabled = true; button.textContent = 'Starting…'; error.textContent = '';
    const refused = await desktop.useOwnServer().catch(failure => ({ error: failure.message }));
    if (refused.error) { error.textContent = 'It did not start: ' + refused.error; button.disabled = false; named(); }
  } });
  named();
  return el('section', { class: 'card own' }, el('h2', {}, 'On this computer'),
    el('p', {}, 'Headcount runs here while the app is open. Closing the app stops it.'),
    el('p', { class: 'quiet' }, 'Kept in ', place, ' ', el('button', { class: 'link', onclick: async () => {
      const picked = await desktop.chooseFolder();
      error.textContent = picked.error ?? '';
      if (picked.folder) { place.textContent = picked.folder; before = picked.before; button.disabled = false; named(); }
    } }, 'Change folder…')),
    error, el('div', {}, button));
}

/** The page of the app's own server, which is not running and says why. */
async function ownStopped() {
  const { own } = await desktop.server();
  const error = el('p', { class: 'error', role: 'alert' }, own.trouble ?? '');
  const button = el('button', { class: 'primary', autofocus: true, onclick: async () => {
    button.disabled = true; button.textContent = 'Starting…'; error.textContent = '';
    const refused = await desktop.useOwnServer().catch(failure => ({ error: failure.message }));
    if (!refused.error) return connect('');
    error.textContent = refused.error; button.disabled = false; button.textContent = 'Start it again';
  } }, 'Start it again');
  show(...heading('Your server is not running', `It keeps your company in ${own.folder}. What it writes as it runs is in server.log there.`),
    el('div', { class: 'card' }, error, button), secondary ? null : elsewhere());
}

/** Asks for another Serve. The desktop app signs out of this one first and asks on a page of its own. */
const elsewhere = () => el('p', {}, el('button', { class: 'link', onclick: () => { if (desktop) return desktop.leaveServer(); begin(goingTo(null)); readdress(''); askForServe(); } }, 'Use a different Serve'));

/** The server gave no answer to someone who has a sign-in for it. It may be stopped, or no longer know that sign-in and not say so. */
const unanswered = (session, remember) => show(...heading('Could not reach the server', `${nameOf(session)} does not answer. It may not be running, or your sign-in may be too old for it.`),
  el('div', { class: 'card choices' }, el('button', { class: 'primary', autofocus: true, onclick: () => connect(session.origin) }, 'Try again'), el('button', { onclick: () => signIn(session, remember) }, 'Sign in again')), secondary ? null : elsewhere());

/** Signs out and asks for a new sign-in, also of a server that is not there to say whether it remembers people. */
async function signOut(session) {
  stopWatching();
  const late = begin(goingTo(session.origin));
  await session.signOut();
  const status = await session.status().catch(() => null);
  if (!late()) signIn(session, Boolean(status?.remember_allowed && session.canRemember));
}

/** A session with the server at `origin`, with whatever sign-in this browser holds for it. */
const sessionWith = origin => createSession({ fetch: browser.fetch, origin, lock: browser.lock, newId: browser.newId,
  stores: { session: browser.windowStorage, remembered: browser.storage }, sameServer: true, onServerChanged: () => { changedAt = origin; } });

/** Connects to a Serve at `origin`; "" is the server this page itself came from. `chosen`: the person named it, so it is used from now on. */
async function connect(origin, { chosen = false } = {}) {
  const late = begin(goingTo(origin));
  if (endedAt !== origin) endedAt = null;
  const session = sessionWith(origin);
  let status;
  try { status = await session.status(); }
  catch {
    if (late()) return;
    at.stuck = true;
    if (desktop && server.own?.used) return ownStopped();
    if (desktop) return show(...heading('Could not reach the server', `${server.address} does not answer. It may not be running.`),
      el('div', { class: 'card' }, el('button', { class: 'primary', autofocus: true, onclick: () => connect(origin) }, 'Try again')), secondary ? null : elsewhere());
    return askForServe(`Could not reach a Headcount Serve at ${origin}. Check the address, and that the Serve allows this page's address (${location.origin}) in its allowed origins.`, origin);
  }
  if (late()) return;
  if (chosen) { unnamed = origin; remembered.set(SERVES_KEY, JSON.stringify([...chosenServers().add(origin)])); remembered.set(SERVE_KEY, origin); }
  const remember = Boolean(status.remember_allowed && session.canRemember);
  // A silent server is asked nothing it would not answer.
  if (status.silent && !(session.hasCredentials() ?? status.signed_in)) return signIn(session, remember, { silent: true });
  if (!status.bootstrapped) {
    if (status.setup) return setUp(session, remember);
    return show(...heading('This server has no users yet', firstUser(session, status.setup)), elsewhere());
  }
  await onward(session, remember, late => enter(session, remember, late), status.silent);
}

/**
 * What to do about a server that has no users and offers no setup to this page. Its `setup` is false where the first
 * user cannot be made from here: a new server makes it only for a page opened on its own computer, and one asked there
 * that still refuses has a company already, and no sign-in to it. A server from before any could be set up says nothing.
 */
function firstUser(session, setup) {
  if (setup !== false) return 'It is too old to make its first one here. Update the server.';
  let at = null;
  try { at = new URL(nameOf(session)); } catch { /* the app's own server, which is on this computer */ }
  if (!at || ['localhost', '127.0.0.1', '[::1]'].includes(at.hostname)) return 'It has a company already, so its first user is made from a terminal on its computer. Stop the server, then run: headcount auth-bootstrap';
  return `Its first user is made on the computer it runs on. Open ${at.port ? `http://127.0.0.1:${at.port}/app/` : 'its page'} there${at.port ? '' : ', at http://127.0.0.1 and the port it runs on'}.`;
}

/**
 * Carries out a step towards the workspace, and says what stopped it. The step is given late(), which says whether another
 * was asked for since. `silent`: the server may leave unanswered what it does not like.
 */
async function onward(session, remember, step, silent = false) {
  const late = begin();
  try { await step(late); }
  catch (error) {
    if (late()) return;
    if (error instanceof SignInRequired) return signIn(session, remember);
    at.stuck = true;
    if (silent || error instanceof NoAnswer) unanswered(session, remember);
    else show(...heading('Something went wrong', error.message), el('p', {}, el('button', { onclick: () => connect(session.origin) }, 'Try again')));
  }
}

/** Asks for a sign-in. `message` says why, and `silent` that the server has not been heard yet. */
function signIn(session, rememberAllowed, { message = '', silent = false } = {}) {
  const late = begin(goingTo(session.origin));
  const login = el('input', { type: 'text', name: 'login', required: true, autofocus: true, autocomplete: 'username' });
  const password = el('input', { type: 'password', name: 'password', required: true, autocomplete: 'current-password' });
  const remember = el('input', { type: 'checkbox', name: 'remember' });
  // Another server in the place of the one signed in to is not to be given a password for the asking.
  const another = 'The server at this address is not the one you were signed in to, so that sign-in was forgotten. Before you sign in again, find out from whoever runs it that it is the server you mean.';
  if (changedAt === session.origin) message = another;
  if (endedAt === session.origin) message ||= 'You have been signed out. Sign in again to go on.';
  endedAt = changedAt = null;
  const error = el('p', { class: 'error', role: 'alert' }, message);
  const button = el('button', { class: 'primary', type: 'submit' }, 'Sign in');
  // The desktop app holds the sign-in, and knows still after it was closed that the server turned out to be another. It
  // then takes a sign-in only from one who says they found out, which is asked here, with the address it is about.
  const sure = el('input', { type: 'checkbox', name: 'verified', required: true }), found = el('label', { class: 'inline', hidden: true });
  const toVerify = () => { if (!found.hidden) return; found.append(sure, `I have found out that ${nameOf(session)} is the server I mean`); found.hidden = false; error.textContent = another; };
  if (desktop) void session.status().then(status => { if (status.verify && !late()) toVerify(); }, () => {});
  // A server that has had too many wrong passwords says so once and then nothing, so no more are sent until it listens again.
  function hold() {
    const left = Math.ceil(((heldUntil.get(session.origin) ?? 0) - Date.now()) / 1000);
    button.disabled = left > 0;
    if (left > 0) { error.textContent = `Too many attempts. Try again in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}.`; setTimeout(() => { if (button.isConnected) hold(); }, 1000); }
    else if (heldUntil.delete(session.origin)) error.textContent = '';
  }
  show(...heading('Sign in to Headcount', nameOf(session)), silent && !message ? el('p', { class: 'quiet' }, 'This server has not answered yet. One on the internet says nothing before you sign in.') : null,
    el('form', { class: 'card', onsubmit: async event => {
      event.preventDefault();
      button.disabled = true; error.textContent = '';
      try {
        const signedIn = await session.signIn({ login: login.value, password: password.value, remember: remember.checked, verified: !found.hidden && sure.checked });
        if (late()) return;
        noteForgotten(remember.checked, signedIn);
      } catch (failure) {
        button.disabled = false;
        if (failure instanceof SignInFailed && failure.status === 409 && desktop) { toVerify(); return; }
        // A second more than it asked for, as it may count from a little later.
        if (failure instanceof SignInFailed && failure.retryAfter !== null) { heldUntil.set(session.origin, Date.now() + (failure.retryAfter + 1) * 1000); hold(); }
        else error.textContent = failure instanceof SignInFailed && failure.status === 401 ? 'That name and password do not match.'
          : failure instanceof SignInFailed && failure.status === 0 ? `No answer from ${nameOf(session)}. Check the address, and that the server is running. After too many wrong passwords it may also say nothing for a while.`
          : failure.message || 'Could not sign in.';
        password.select();
        return;
      }
      await onward(session, rememberAllowed, late => enter(session, rememberAllowed, late), silent);
    } },
      el('label', {}, 'Name', login), el('label', {}, 'Password', password),
      rememberAllowed ? el('label', { class: 'inline' }, remember, 'Remember me on this device') : null,
      error, found, el('div', {}, button)),
    session.origin || desktop ? elsewhere() : null);
  if (heldUntil.has(session.origin)) hold();
}

/** A handle made from a person's name: the first word of it, in the letters a handle can have. */
const handleFrom = name => (name.trim().split(/\s+/)[0] ?? '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9_-]/g, '').replace(/^[-_]+/, '');

/** Asks for what a new server needs: its company, and the person who runs it. */
function setUp(session, rememberAllowed) {
  const company = el('input', { type: 'text', name: 'company', required: true, autofocus: true, maxlength: 200, autocomplete: 'organization' });
  const username = el('input', { type: 'text', name: 'username', required: true, maxlength: 64, pattern: '[a-z0-9][a-z0-9_\\-]*', title: 'Lowercase letters, digits, - and _', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', oninput: () => { chosen = username.value !== ''; } });
  const name = el('input', { type: 'text', name: 'name', required: true, maxlength: 100, autocomplete: 'name', oninput: () => { if (!chosen) username.value = handleFrom(name.value); } });
  const password = el('input', { type: 'password', name: 'password', required: true, minlength: 12, maxlength: 256, autocomplete: 'new-password' });
  const visible = el('input', { type: 'checkbox', name: 'show', onchange: () => { password.type = visible.checked ? 'text' : 'password'; } });
  const remember = el('input', { type: 'checkbox', name: 'remember', checked: true });
  const error = el('p', { class: 'error', role: 'alert' });
  const button = el('button', { class: 'primary', type: 'submit' }, 'Set up');
  const late = begin(goingTo(session.origin));
  let chosen = false;   // a username the person typed is theirs, and no longer follows the name
  show(...heading('Set up Headcount', 'This server is new. Name your company and make your own sign-in; you will be the one who runs it.'),
    el('form', { class: 'card', onsubmit: async event => {
      event.preventDefault();
      button.disabled = true; error.textContent = '';
      try {
        const asked = rememberAllowed && remember.checked;
        const signedIn = await session.setUp({ company: company.value.trim(), name: name.value.trim(), username: username.value, password: password.value, remember: asked });
        if (late()) return;
        noteForgotten(asked, signedIn);
      } catch (failure) {
        if (late()) return;
        if (failure instanceof SignInFailed && failure.status === 409) return signIn(session, rememberAllowed, { message: 'This server has been set up already. Sign in to it.' });
        button.disabled = false;
        error.textContent = failure.message || 'Could not set up the server.';
        return;
      }
      // It is done and cannot be done twice. Whatever fails from here on is said by itself, and tried again without it.
      await onward(session, rememberAllowed, late => enter(session, rememberAllowed, late));
    } },
      el('label', {}, 'Company', company), el('label', {}, 'Your name', name),
      el('label', {}, 'Username', username, el('small', { class: 'quiet' }, 'What you sign in with, and what agents call you.')),
      el('label', {}, 'Password', password, el('small', { class: 'quiet' }, 'At least 12 characters.')),
      el('label', { class: 'inline' }, visible, 'Show the password'),
      rememberAllowed ? el('label', { class: 'inline' }, remember, 'Remember me on this device') : null,
      error, el('div', {}, button)),
    session.origin || desktop ? elsewhere() : null);
}

/** Signed in: choose a company and open it. */
async function enter(session, remember, late) {
  // Who is signed in comes first: the server says there which one it is, and nothing of a company is asked of another than the sign-in was made with.
  const account = await within(START_MS, signal => loadServeAccount(path => session.fetch(path, { signal })));
  const companies = await serverCompanies(session.fetch).list();
  if (late()) return;
  // Which company the app's window is for is told to whoever had it open there, so it is asked once they are signed in.
  if (desktop && !secondary) { ofWindow = (await desktop.server()).window.company ?? null; if (late()) return; }
  wasAt = null;
  const { company: named } = addressed();
  // What a torn-off window holds is of its company alone.
  if (secondary && named !== null && !companies.some(c => c.id === named)) return desktop.closeWindow();
  if (companies.length === 0) return none(session, remember, late);
  // The company opened last is this person's on this server, and so known only now. What was noted before servers were told
  // apart is a hint where the rest of then is this server's: only a company that is there is opened.
  const last = named ?? remembered.get(keptKey({ ...account, where: nameOf(session) })(LAST))
    ?? (!account.server && before() === session.origin ? remembered.get(COMPANY_KEY) : null);
  const company = companies.find(c => c.id === last) ?? (companies.length === 1 ? companies[0] : null);
  // Another company than the address names is never opened unsaid.
  const missing = named !== null && company?.id !== named ? `There is no company “${named}” here that you may open.` : null;
  if (company) {
    if (missing) toSay = [toSay, missing].filter(Boolean).join(' ');
    return open(session, remember, companies, company, late);
  }
  at = { ...goingTo(session.origin), companies, id: named, session, remember };
  show(...heading('Choose a company', missing), el('div', { class: 'card' },
    companies.map(c => el('p', {}, el('button', { onclick: () => onward(session, remember, late => open(session, remember, companies, c, late)) }, c.name)))),
    signOutLine(session));
}

/**
 * Signed in, and no company of this server is theirs: they were given none, or the person they were there no longer works in
 * it. The address keeps the company it names, for when they are given it. One who may add a company can, and is its first person.
 * An administrator of the server can give themselves one that is there: who may open what is theirs to say.
 */
async function none(session, remember, late) {
  at = { ...goingTo(session.origin), companies: [], id: addressed().company, session, remember };
  const inServer = serverCompanies(session.fetch), admin = secondary ? null : await inServer.administers(), mayAdd = Boolean(admin?.adds);
  if (late()) return;
  show(...heading('No company yet', mayAdd ? `You are signed in to ${nameOf(session)}, but work in none of its companies. Add one of your own, or give yourself access to one that is there.`
    : admin ? `You are signed in to ${nameOf(session)}, but work in none of its companies. As an administrator of the server, you can give yourself access to one.`
    : `You are signed in to ${nameOf(session)}, but have not been given a company there. Ask an administrator of the server for one.`),
    el('div', { class: 'card choices' },
      mayAdd ? el('button', { class: 'primary', autofocus: true, onclick: () => onward(session, remember, () => addFirst(session, remember, inServer)) }, 'Add a company') : null,
      admin ? el('button', { class: mayAdd ? null : 'primary', autofocus: !mayAdd, onclick: () => access(session) }, 'Users and access') : null,
      el('button', { class: admin ? null : 'primary', autofocus: !admin, onclick: () => connect(session.origin) }, 'Try again')),
    signOutLine(session), secondary ? null : elsewhere());
}

/**
 * Shows an administrator who works in no company who may sign in to the server and what each may open: the pages the
 * settings of a workspace have for it, which they have no workspace to find in. Closing them looks for a company again.
 * They close by themselves when the address leads elsewhere.
 */
function access(session) {
  const late = begin();
  show();
  styles(true);
  let left = false;
  const close = showSettings(null, accessPages(asks(session.fetch)), 'grants', { then: () => { stopWatching = () => {}; styles(false); if (!left && !late()) connect(session.origin); } });
  stopWatching = () => { left = true; close(); };
}

/** Asks an administrator without a company for the one to add, and opens it. */
async function addFirst(session, remember, inServer) {
  const late = begin(), handle = await inServer.username();
  if (late()) return;
  const name = el('input', { type: 'text', name: 'company', required: true, autofocus: true, maxlength: 200, autocomplete: 'organization' });
  const mine = el('input', { type: 'text', name: 'handle', required: true, maxlength: 64, value: handle, autocapitalize: 'none', spellcheck: 'false' });
  const error = el('p', { class: 'error', role: 'alert' }), button = el('button', { class: 'primary', type: 'submit' }, 'Add and open');
  const back = () => onward(session, remember, late => enter(session, remember, late));
  show(...heading('New company', 'It has its own people, agents, tickets and knowledge, apart from the companies already here. You are the first person in it.'),
    el('form', { class: 'card', onsubmit: async event => {
      event.preventDefault();
      button.disabled = true; error.textContent = '';
      let added;
      try { added = await inServer.add({ name: name.value.trim(), handle: mine.value.trim().replace(/^@/, '') }); }
      catch (failure) {
        if (late()) return;
        // Whether it was made is not known: asking again could make a second, so they look first.
        if (failure.code === 'OUTCOME_UNKNOWN') return void error.replaceChildren(failure.message + ' It may have been added. ', el('button', { type: 'button', class: 'link', onclick: back }, 'See whether it was'));
        button.disabled = false;
        return void (error.textContent = failure.message || 'Could not add the company.');
      }
      if (late()) return;
      const { companies, made } = added;
      await onward(session, remember, late => open(session, remember, companies, companies.find(one => one.id === made), late));
    } },
      el('label', {}, 'Name', name), el('label', {}, 'Your handle', mine, el('small', { class: 'quiet' }, 'What its agents call you.')),
      error, el('div', {}, button)),
    el('p', {}, el('button', { class: 'link', onclick: back }, 'Back')));
}

const signOutLine = session => el('p', {}, el('button', { class: 'link', onclick: () => signOut(session) }, 'Sign out'));

// The Back button, or a person, changed the address. It is followed also on the way somewhere, and after that failed.
if (!desktop) addEventListener('hashchange', () => {
  told = location.hash;
  const { origin, companies, id, stuck, session, remember } = at, { company, serve, thing } = addressed();
  // The page's own server may be named in full, where another was chosen since.
  const to = serve === null ? unnamed : mine != null && serve === spelled(mine) && !chosenServers().has(serve) ? mine : serve;
  if (to === null || to !== origin || stuck) { stopWatching(); return goByAddress(); }
  if (!companies) return;   // before the companies are known, the address is read when they are
  // The same company: the address may name another thing in it.
  if (company === id) return void openThing?.(thing);
  const next = companies.find(one => one.id === company);
  void onward(session, remember, late => { if (next) return open(session, remember, companies, next, late); stopWatching(); return enter(session, remember, late); });
});
/** Goes to the server an address names, or asks first where the person has not chosen it here. */
function arrive(origin) {
  if (chosenServers().has(origin)) return connect(origin);
  begin(goingTo(origin));
  askForServe('This address leads to a server you have not used here. Connect only if you know it.', origin);
}

/** Opens a company in the workspace. The pages before it have their own plain styles; the workspace brings its own. */
async function open(session, remember, companies, company, late) {
  stopWatching();
  at = { ...goingTo(session.origin), companies, id: company?.id ?? null, session, remember };
  ofWindow = company?.id ?? null;
  // What the address names in this company is opened in it. It stays in the address meanwhile, for a start that fails.
  const named = addressed(), thing = company && named.company === company.id ? named.thing : null;
  readdress(company ? addressOf(session, company, thing?.address ? pathOf(thing.address, thing.post) : null) : '');
  // What is kept on this device is kept for this server, and for the company by what tells it from the others for good.
  const companyKey = company?.uid ?? company?.id ?? null;
  const client = await within(START_MS, signal => createCompanyClient({ session, signal, company: company?.id ?? null, companyKey, where: nameOf(session), mine: 'workspace:',
    inherits: before() === session.origin, storage: browser.storage, windowStorage: browser.windowStorage, newId: browser.newId,
    onSignedOut: () => { if (late()) return; stopWatching(); endedAt = session.origin; connect(session.origin); } }));
  if (!desktop) await ownServer();
  if (late()) return;
  endedAt = null;
  if (company && !secondary) client.memory.set(LAST, company.id);
  // The other servers of this person: the page's own and those they chose here. With any, each thing says which server it is of:
  // by the name the server gives itself, else by its host. Another is called by its host, as only a sign-in tells its name.
  const servers = desktop ? [] : [mine, ...chosenServers()].filter((one, place, all) => one != null && spelled(one) !== spelled(session.origin) && all.findIndex(other => other != null && spelled(other) === spelled(one)) === place);
  const toServer = (origin, company = null) => '#/' + (company ? encodeURIComponent(company.id) : '') + '?serve=' + encodeURIComponent(spelled(origin));
  // The companies the person may open on those, each asked of its server with the sign-in held for it here. A server
  // with none, or that does not answer, is led to as before, and says there what it wants.
  const elsewhere = otherCompanies({ servers: company && !secondary ? servers : [], sessionOf: sessionWith });
  void elsewhere.look();
  // While the page is before the person they are asked now and then, so that the list opens at once with what they say now.
  const asking = setInterval(() => { if (!document.hidden) void elsewhere.look(); }, 25_000);
  /**
   * The list, made of what the other servers have for the person now: once those that were not asked of late have said
   * it, or a moment has gone by. In the desktop app the app itself knows the other servers, and the page none.
   */
  const whenAsked = items => () => { const due = elsewhere.ready(); return due ? due.then(items) : items(elsewhere.known()); };
  const another = () => {
    wasAt = { hash: location.hash, origin: session.origin };
    stopWatching(); begin(goingTo(null)); readdress('');
    askForServe(null, '');
  };
  /**
   * Leaves a server the person chose here: they are signed out of it, and it is no longer among theirs, so that no address
   * leads to it unasked. What this browser keeps for it stays as it is. The page goes to its own server, else to the one
   * chosen before, else asks for one.
   */
  const leave = async () => {
    stopWatching();
    const late = begin(goingTo(null)), left = session.origin;
    await session.signOut();
    const home = await ownServer(), rest = [...chosenServers()].filter(one => one !== left);
    remembered.set(SERVES_KEY, JSON.stringify(rest));
    wentTo(home ?? rest.at(-1) ?? null, home);
    if (late()) return;
    readdress('');
    goByAddress();
  };
  // The person's choices go with them from company to company of a server; what is open, typed and read belongs to the company they are in.
  const kept = key => keptName(key, company ? companyKey : null);
  // Whose workspace this is: the person, in this company, of this server as it is known now.
  const whose = JSON.stringify([client.server?.id ?? null, nameOf(session), client.user, companyKey]);
  // What had been read was kept by the company's name alone. It is this company's where the page had used no other server, and this one is known by its address as then.
  if (company && !client.server && before() === session.origin && client.memory.get(kept('read')) === null) client.memory.set(kept('read'), remembered.get('headcount:readUpTo:' + company.name));
  const memory = {
    read(key) { if (secondary && key === 'layout') return server.window.layout; try { return JSON.parse(client.memory.get(kept(key))); } catch { return null; } },
    write(key, value) { if (secondary && key === 'layout') return void desktop.keepLayout(value); client.memory.set(kept(key), JSON.stringify(value)); },
    ofWindow: {
      read(key) { try { return JSON.parse(client.windowMemory.get(kept(key))); } catch { return null; } },
      write(key, value) { client.windowMemory.set(kept(key), value && JSON.stringify(value)); },
    },
  };
  const live = createLiveCompany({ client, name: company?.name ?? 'Headcount', memory, files: desktop && server.here ? {
    folders: (person, session) => desktop.workFolders({ company: company?.id ?? null, person, session }),
    reveal: (person, session, path) => desktop.reveal({ company: company?.id ?? null, person, session }, path),
  } : null });
  styles(true);
  const windows = desktop && { secondary, carried: server.window.carried, landing: server.window.landing, taking: desktop.taking, received: desktop.received, carry: desktop.carry, carryBack: desktop.carryBack, drop: desktop.drop, openWindow: desktop.openWindow, toMain: desktop.toMain,
    close: desktop.closeWindow, onCarriedOver: desktop.onCarriedOver, onLanded: desktop.onLanded, waiting: desktop.waiting, onOpenView: desktop.onOpenView, tone: desktop.tone, onInFront: desktop.onInFront };
  const old = carried, shown = thing?.address ? { ...thing, mode: old?.mode } : old;
  carried = null;
  // The post of a chat that an address named stays in the address while that chat is in use, so that a reload marks it again.
  let marked = shown?.post != null ? shown : null, inUse = null;
  const front = address => { inUse = address; if (marked?.address !== address) marked = null; readdress(addressOf(session, company, address && pathOf(address, marked?.post))); };
  const say = [toSay, leftToSay(whose), thing?.unknown ? 'That address names nothing that can be opened here.' : null].filter(Boolean).join(' ') || null;
  toSay = null;
  /** The address that opens a thing of this company for someone else. The desktop app shows none: it gives the one of the server's own page. */
  const linkOf = !company ? null : (address, post) => {
    const path = pathOf(address, post), page = !desktop ? location.origin + location.pathname : /^https?:\/\//.test(server.address ?? '') ? server.address + '/app/' : null;
    return path && page ? page + (desktop ? '#/' + encodeURIComponent(company.id) + '/' + path : addressOf(session, company, path)) : null;
  };
  // Whether another company can be added is asked at the start, so that the menu knows when it opens.
  const inServer = serverCompanies(session.fetch);
  let mayAdd = false;
  if (company && !secondary && client.watch.state().value?.server_admin !== false) void inServer.mayAdd().then(may => { mayAdd = may; });
  const others = companies.filter(one => one.id !== company?.id), goTo = async (companies, to) => {
    if (desktop && await desktop.companyWindow(to.id)) return;   // it has a window, which is in front now; else this one is the company's from here on
    if (!desktop) { history.pushState(null, '', addressOf(session, to)); told = location.hash; }
    return onward(session, remember, late => open(session, remember, companies, to, late));
  };
  /** What a server is called beside a company: the name it gives itself where no other server here goes by the same, else its host. */
  const called = (origin, name, seen) => name && ![{ origin: session.origin, name: client.server?.name }, ...seen].some(other => other.origin !== origin && other.name === name) ? name : hostOf(spelled(origin));
  /**
   * In the desktop app with other servers in use, the app shows the list of companies itself, with theirs in it: nothing of
   * another server is told to this page. The page says where, and is told what was chosen of its own, which it does as
   * its own menu would. `own`: the items of that menu, shown where the app shows none.
   */
  let gone = false;
  const byApp = ({ x, y }, own) => !desktop || secondary || !several ? own() : desktop.companyMenu({ x, y, adds: mayAdd }).then(chose => {
    if (chose === false) return own();
    if (gone || !chose) return null;
    const to = others.find(one => one.id === chose.company), named = { new: 'New company…', 'sign-out': 'Sign out', leave: 'Sign out and change server…' }[chose.act];
    if (to) void goTo(companies, to); else if (named) void Promise.resolve(own()).then(items => items.find(item => item.label === named)?.run());
    return null;
  }, own);
  const shell = startShell(app, { company: live.company, memory, windows, say, linkOf, show: shown, server: () => (desktop ? several : servers.length) ? client.server?.name || hostOf(nameOf(session)) : null,
    front: !company || desktop ? null : front, settings: liveSettings(client, live.company, { fetch: session.fetch, company: company?.id ?? null,
      kept: company && !secondary ? { storage: browser.storage, sealing: browser.sealing, address: nameOf(session), origin: location.origin, open: company.id, companies, reload: say => startAgain(whose, say) } : null,
      // For asking another company for access: those the person can open here, and on the other servers they are signed in to.
      // In the desktop app a page reaches no other server: there the app itself carries, and the page is told only that it did.
      // Another company of this server is asked as its own managers are, for a person who manages both and gives access for both at once.
      between: { here: hostOf(nameOf(session)), others: companies.filter(one => one.id !== company?.id),
        beside: company && !secondary ? sidesHere({ session, user: client.user, host: hostOf(nameOf(session)) }) : null,
        reach: desktop || !company || secondary ? null : connections({ servers, sessionOf: sessionWith, hostOf: origin => hostOf(spelled(origin)), own: client.server?.id ?? null }),
        app: desktop && company && !secondary ? { several: () => several, ask: () => desktop.accessAsk(), check: request => desktop.accessCheck(request) } : null } }), account: at => byApp(at, whenAsked(seen => [
    { label: `Signed in as @${live.company.company.me.handle}`, hint: client.server?.name ? client.server.name + ' · ' + hostOf(nameOf(session)) : nameOf(session), disabled: true },
    ...(others.length || mayAdd || seen.some(one => one.companies.length) ? ['divider'] : []),
    ...others.map(one => ({ label: 'Switch to ' + one.name, hint: seen.length ? called(session.origin, client.server?.name, seen) : null, run: () => goTo(companies, one),
      ...(desktop ? { apart: { label: `Open ${one.name} in a new window`, run: () => desktop.companyWindow(one.id, true) } } : { href: addressOf(session, one), apart: { label: `Open ${one.name} in a new tab` } }) })),
    // The companies of the other servers, in the same list: choosing one goes to its server.
    ...seen.flatMap(at => at.companies.map(one => ({ label: 'Switch to ' + one.name, hint: called(at.origin, at.name, seen), href: toServer(at.origin, one),
      run: () => { wentTo(at.origin, mine); location.hash = toServer(at.origin, one); }, apart: { label: `Open ${one.name} in a new tab` } }))),
    ...(mayAdd ? [{ label: 'New company…', run: () => showNewCompany({ add: inServer.add, handle: live.company.company.me.handle, then: ({ companies, made }) => { void goTo(companies, companies.find(one => one.id === made)); } }) }] : []),
    ...(desktop ? secondary ? [] : ['divider',
      { label: 'Another server…', run: () => desktop.anotherServer() }]
    : ['divider',
      ...seen.filter(at => !at.companies.length).map(({ origin: one }) => ({ label: 'Go to ' + hostOf(one), href: toServer(one), run: () => { wentTo(one, mine); location.hash = toServer(one); }, apart: { label: `Open ${hostOf(one)} in a new tab` } })),
      { label: 'Another server…', run: another }]),
    'divider',
    { label: 'Sign out', run: () => signOut(session) },
    ...(desktop ? [{ label: 'Sign out and change server…', run: () => { stopWatching(); return desktop.leaveServer(); } }]
      // The page's own server is where the page lives, and is not left.
      : chosenServers().has(session.origin) && session.origin !== mine ? [{ label: 'Leave this server', run: leave }] : []),
  ])) });
  if (desktop && !secondary) desktop.signedIn(company?.id ?? null);
  const visibility = () => { if (document.hidden) return client.live.pause(); client.live.resume(); void elsewhere.ready(); };
  document.addEventListener('visibilitychange', visibility);
  // An address changed to one that names nothing goes back to saying what is in use.
  openThing = named => { if (named?.address) { marked = named.post != null ? named : null; shell.open(named); } else if (company) front(inUse); };
  renamed = shell.renamed;
  stopWatching = () => { gone = true; openThing = null; renamed = null; shell.stop(); live.stop(); styles(false); clearInterval(asking); document.removeEventListener('visibilitychange', visibility); stopWatching = () => {}; };
}

/** Switches between the plain styles of the pages before sign-in and the styles of the workspace. */
function styles(workspace) {
  let sheet = document.getElementById('workspace-styles');
  if (!sheet) { sheet = el('link', { rel: 'stylesheet', href: 'styles/index.css', id: 'workspace-styles' }); document.head.append(sheet); }
  sheet.disabled = !workspace;
  document.getElementById('plain-styles').disabled = workspace;
  app.setAttribute('aria-live', workspace ? 'off' : 'polite');
  if (!workspace) document.documentElement.removeAttribute('data-theme');
}

/**
 * Goes where the address says: at the start, and when it changes. Where it names no server, that is the one the person chose
 * last. Else, when Serve itself hosts this page, that Serve is used without asking. Where the page is hosted apart, server.json
 * beside it may name the server, as { "address": "https://serve.example" }. Otherwise the person is asked for the address once.
 * An address may name the page's own server too, which leads there also after the person chose another.
 */
async function goByAddress() {
  const late = begin(goingTo(null)), { serve } = addressed();
  if (serve !== null && !chosenServers().has(serve)) {
    const found = await ownServer();
    if (late()) return;
    if (found !== null && serve === spelled(found)) return connect(found);
  }
  if (serve !== null) return arrive(serve);
  unnamed ??= remembered.get(SERVE_KEY);
  if (unnamed === null) {
    const found = await ownServer();
    if (late()) return;
    unnamed = found;
  }
  if (unnamed !== null) connect(unnamed); else askForServe();
}

/**
 * What a file of this page's own host says: { said }, its JSON, or null for none. `sure` is whether that is known: it is
 * not where no answer came in time, the host failed, or what it gave could not be read.
 */
const readBeside = path => within(8_000, async signal => {
  const response = await browser.fetch(path, { signal });
  return response.ok ? { said: await response.json(), sure: true } : { said: null, sure: response.status < 500 };
}).catch(() => ({ said: null, sure: false }));
let own = null, hostKnown = false;
/**
 * The server this page is for without being told: "" for the Serve that hosts it, else the one server.json names, or null.
 * Asked once. `hostKnown` says afterwards whether it is known that a Serve hosts the page or that none does.
 */
const ownServer = () => own ??= (async () => {
  const status = await readBeside('/api/auth/status');
  hostKnown = status.sure;
  if (typeof status.said?.bootstrapped === 'boolean') return '';
  try { return new URL((await readBeside('server.json')).said?.address).origin; } catch { return null; }
})().then(found => mine = found);

/**
 * The server whose things they are that this page kept before it told servers apart, which have no server on them: the
 * Serve that hosts the page, "", where the person never chose another here. Then it is the only one the page can have
 * used. A page hosted apart has used whichever server a file beside it named then, or the person chose, and of those
 * chosen only the last was noted at first; so there, and for whoever chose a server, they are nobody's and stay as they
 * are: null. It is found once, at the first start that tells servers apart and before another can be chosen, and
 * remembered. A start that cannot learn whether a Serve hosts the page leaves it open, undefined, for the next: until
 * then they are nobody's too. The desktop app has a page for each server, so there it is always the server of the page.
 */
function before() {
  if (desktop) return '';
  try { return JSON.parse(remembered.get(BEFORE_KEY)).of; } catch { return undefined; }
}
async function settleBefore() {
  if (before() !== undefined) return;
  let kept = [];
  try { kept = browser.storage.keys(); } catch { /* nothing can be kept here */ }
  // A page that kept nothing has nothing to give.
  if (!kept.some(key => key.startsWith('serve-user:') || key.startsWith('headcount:readUpTo:'))) return remembered.set(BEFORE_KEY, JSON.stringify({ of: null }));
  if (remembered.get(SERVE_KEY) !== null || remembered.get(SERVES_KEY) !== null) return remembered.set(BEFORE_KEY, JSON.stringify({ of: null }));
  const found = await ownServer();
  if (hostKnown) remembered.set(BEFORE_KEY, JSON.stringify({ of: found === '' ? '' : null }));
}

await settleBefore();
// In the desktop app the page's address already says which server it is for, and the app's first page is for none.
if (!desktop) goByAddress(); else if (server.address) connect(''); else askForServe();
