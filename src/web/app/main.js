// The entry of the client when it is hosted on its own: connect to a Serve, sign in, choose a company.
// It uses only the core, loaded by relative path, so any file server can host this folder.
// After sign-in it starts the workspace on the chosen company.
import { browser } from '../core/browser.js';
import { createCompanyClient } from '../core/client.js';
import { SignInRequired } from '../core/identity.js';
import { createSession, NoAnswer, SignInFailed, within } from '../core/session.js';
import { serverCompanies } from './live/companies.js';
import { createLiveCompany } from './live/company.js';
import { liveSettings } from './live/settings.js';
import { showNewCompany } from './shell/company-forms.js';
import { startShell } from './shell/shell.js';

const app = document.getElementById('app');
// Present where the page runs in the desktop app. The app asks the server on the page's behalf and holds the sign-in, so to
// the page it is as if that server hosted it; the page only says which server to use.
const desktop = globalThis.headcountDesktop ?? null;
const server = desktop ? await desktop.server() : null;
/** A window torn off from the main one. It opens the company of the window it came from, and has no sign-in of its own to ask for. */
const secondary = Boolean(server?.window.secondary);
/** The server a session is with, as a person would name it. */
const nameOf = session => session.origin || server?.address || location.origin;
const SERVE_KEY = 'headcount:serve', COMPANY_KEY = 'headcount:company';
const remembered = { get: key => { try { return browser.storage.getItem(key); } catch { return null; } },
  set: (key, value) => { try { if (value) browser.storage.setItem(key, value); else browser.storage.removeItem(key); } catch {} } };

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
/** How long opening the workspace may take after a sign-in. It may include renewing it, which goes on by itself if it takes longer. */
const START_MS = 15_000;
/** Until when each server takes no more sign-ins, after too many wrong passwords. */
const heldUntil = new Map();
/** The server that has just ended the sign-in in use, until that is said where a new one is asked for, or another server is chosen. */
let endedAt = null;
/** What the workspace says once when it opens, or null. */
let toSay = null;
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

/** Asks which Serve to use. */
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
      if (!desktop) return connect(origin, { chosen: true });
      const refused = await desktop.useServer(origin, inFull(input.value.trim()));
      if (refused.error) { error.textContent = refused.error; button.disabled = false; }
    } }, own ? el('h2', {}, 'On another server') : null, el('label', {}, 'Serve address', input), error, el('div', {}, button)));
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
const elsewhere = () => el('p', {}, el('button', { class: 'link', onclick: () => desktop ? desktop.leaveServer() : askForServe() }, 'Use a different Serve'));

/** The server gave no answer to someone who has a sign-in for it. It may be stopped, or no longer know that sign-in and not say so. */
const unanswered = (session, remember) => show(...heading('Could not reach the server', `${nameOf(session)} does not answer. It may not be running, or your sign-in may be too old for it.`),
  el('div', { class: 'card choices' }, el('button', { class: 'primary', autofocus: true, onclick: () => connect(session.origin) }, 'Try again'), el('button', { onclick: () => signIn(session, remember) }, 'Sign in again')), secondary ? null : elsewhere());

/** Asks for a sign-in after signing out, also of a server that is not there to say whether it remembers people. */
async function signInAgain(session) {
  const status = await session.status().catch(() => null);
  signIn(session, Boolean(status?.remember_allowed && session.canRemember));
}

/** Connects to a Serve at `origin`; "" is the server this page itself came from. `chosen`: the person named it, so it is used from now on. */
async function connect(origin, { chosen = false } = {}) {
  if (endedAt !== origin) endedAt = null;
  const session = createSession({ fetch: browser.fetch, origin, lock: browser.lock, newId: browser.newId,
    stores: { session: browser.windowStorage, remembered: browser.storage } });
  let status;
  try { status = await session.status(); }
  catch {
    if (desktop && server.own?.used) return ownStopped();
    if (desktop) return show(...heading('Could not reach the server', `${server.address} does not answer. It may not be running.`),
      el('div', { class: 'card' }, el('button', { class: 'primary', autofocus: true, onclick: () => connect(origin) }, 'Try again')), secondary ? null : elsewhere());
    return askForServe(`Could not reach a Headcount Serve at ${origin}. Check the address, and that the Serve allows this page's address (${location.origin}) in its allowed origins.`, origin);
  }
  if (chosen) remembered.set(SERVE_KEY, origin);
  const remember = Boolean(status.remember_allowed && session.canRemember);
  // A silent server is asked nothing it would not answer.
  if (status.silent && !(session.hasCredentials() ?? status.signed_in)) return signIn(session, remember, { silent: true });
  if (!status.bootstrapped) {
    if (status.setup) return setUp(session, remember);
    return show(...heading('This Serve has no users yet', `Open ${nameOf(session)} in a browser once to create its first user, then come back.`),
      elsewhere());
  }
  await onward(session, remember, () => enter(session, remember), status.silent);
}

/** Carries out a step towards the workspace, and says what stopped it. `silent`: the server may leave unanswered what it does not like. */
async function onward(session, remember, step, silent = false) {
  try { await step(); }
  catch (error) {
    if (error instanceof SignInRequired) signIn(session, remember);
    else if (silent || error instanceof NoAnswer) unanswered(session, remember);
    else show(...heading('Something went wrong', error.message), el('p', {}, el('button', { onclick: () => connect(session.origin) }, 'Try again')));
  }
}

/** Asks for a sign-in. `message` says why, and `silent` that the server has not been heard yet. */
function signIn(session, rememberAllowed, { message = '', silent = false } = {}) {
  const login = el('input', { type: 'text', name: 'login', required: true, autofocus: true, autocomplete: 'username' });
  const password = el('input', { type: 'password', name: 'password', required: true, autocomplete: 'current-password' });
  const remember = el('input', { type: 'checkbox', name: 'remember' });
  if (endedAt === session.origin) message ||= 'You have been signed out. Sign in again to go on.';
  endedAt = null;
  const error = el('p', { class: 'error', role: 'alert' }, message);
  const button = el('button', { class: 'primary', type: 'submit' }, 'Sign in');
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
        noteForgotten(remember.checked, await session.signIn({ login: login.value, password: password.value, remember: remember.checked }));
      } catch (failure) {
        button.disabled = false;
        // A second more than it asked for, as it may count from a little later.
        if (failure instanceof SignInFailed && failure.retryAfter !== null) { heldUntil.set(session.origin, Date.now() + (failure.retryAfter + 1) * 1000); hold(); }
        else error.textContent = failure instanceof SignInFailed && failure.status === 401 ? 'That name and password do not match.'
          : failure instanceof SignInFailed && failure.status === 0 ? `No answer from ${nameOf(session)}. Check the address, and that the server is running. After too many wrong passwords it may also say nothing for a while.`
          : failure.message || 'Could not sign in.';
        password.select();
        return;
      }
      await onward(session, rememberAllowed, () => enter(session, rememberAllowed), silent);
    } },
      el('label', {}, 'Name', login), el('label', {}, 'Password', password),
      rememberAllowed ? el('label', { class: 'inline' }, remember, 'Remember me on this device') : null,
      error, el('div', {}, button)),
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
  let chosen = false;   // a username the person typed is theirs, and no longer follows the name
  show(...heading('Set up Headcount', 'This server is new. Name your company and make your own sign-in; you will be the one who runs it.'),
    el('form', { class: 'card', onsubmit: async event => {
      event.preventDefault();
      button.disabled = true; error.textContent = '';
      try {
        const asked = rememberAllowed && remember.checked;
        noteForgotten(asked, await session.setUp({ company: company.value.trim(), name: name.value.trim(), username: username.value, password: password.value, remember: asked }));
      } catch (failure) {
        if (failure instanceof SignInFailed && failure.status === 409) return signIn(session, rememberAllowed, { message: 'This server has been set up already. Sign in to it.' });
        button.disabled = false;
        error.textContent = failure.message || 'Could not set up the server.';
        return;
      }
      // It is done and cannot be done twice. Whatever fails from here on is said by itself, and tried again without it.
      await onward(session, rememberAllowed, () => enter(session, rememberAllowed));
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
async function enter(session, remember) {
  const companies = await serverCompanies(session.fetch).list();
  const last = secondary ? server.window.company : remembered.get(COMPANY_KEY);
  const company = companies.find(c => c.id === last) ?? (companies.length === 1 ? companies[0] : null);
  if (companies.length === 0 || company) return open(session, remember, companies, company);
  show(...heading('Choose a company'), el('div', { class: 'card' },
    companies.map(c => el('p', {}, el('button', { onclick: () => onward(session, remember, () => open(session, remember, companies, c)) }, c.name)))),
    signOutLine(session));
}

const signOutLine = session => el('p', {}, el('button', { class: 'link', onclick: async () => { stopWatching(); await session.signOut(); await signInAgain(session); } }, 'Sign out'));

/** Opens a company in the workspace. The pages before it have their own plain styles; the workspace brings its own. */
async function open(session, remember, companies, company) {
  stopWatching();
  if (company && !secondary) remembered.set(COMPANY_KEY, company.id);
  const client = await within(START_MS, signal => createCompanyClient({ session, signal, company: company?.id ?? null, storage: browser.storage, windowStorage: browser.windowStorage, newId: browser.newId,
    onSignedOut: () => { stopWatching(); endedAt = session.origin; connect(session.origin); } }));
  endedAt = null;
  const live = createLiveCompany({ client, name: company?.name ?? 'Headcount', files: desktop && server.here ? {
    folders: (person, session) => desktop.workFolders({ company: company?.id ?? null, person, session }),
    reveal: (person, session, path) => desktop.reveal({ company: company?.id ?? null, person, session }, path),
  } : null });
  // The person's choices go with them from company to company; what is open and what is typed belong to the company they are in.
  const kept = key => 'workspace:' + key + (key !== 'choices' && company ? ':' + company.id : '');
  const memory = {
    read(key) { if (secondary && key === 'layout') return server.window.layout; try { return JSON.parse(client.memory.get(kept(key))); } catch { return null; } },
    write(key, value) { if (secondary && key === 'layout') return void desktop.keepLayout(value); client.memory.set(kept(key), JSON.stringify(value)); },
    ofWindow: {
      read(key) { try { return JSON.parse(client.windowMemory.get(kept(key))); } catch { return null; } },
      write(key, value) { client.windowMemory.set(kept(key), value && JSON.stringify(value)); },
    },
  };
  styles(true);
  const windows = desktop && { secondary, carried: server.window.carried, landing: server.window.landing, taking: desktop.taking, received: desktop.received, carry: desktop.carry, carryBack: desktop.carryBack, drop: desktop.drop, openWindow: desktop.openWindow, toMain: desktop.toMain,
    close: desktop.closeWindow, onCarriedOver: desktop.onCarriedOver, onLanded: desktop.onLanded, waiting: desktop.waiting, onOpenView: desktop.onOpenView, tone: desktop.tone };
  const say = toSay;
  toSay = null;
  // Whether another company can be added is asked at the start, so that the menu knows when it opens.
  const inServer = serverCompanies(session.fetch);
  let mayAdd = false;
  if (company && !secondary && client.watch.state().value?.server_admin !== false) void inServer.mayAdd().then(may => { mayAdd = may; });
  const others = companies.filter(one => one.id !== company?.id), goTo = (companies, to) => onward(session, remember, () => open(session, remember, companies, to));
  const shell = startShell(app, { company: live.company, memory, windows, say, settings: liveSettings(client, live.company, { fetch: session.fetch, company: company?.id ?? null }), account: () => [
    { label: `Signed in as @${live.company.company.me.handle}`, hint: nameOf(session), disabled: true },
    ...(others.length || mayAdd ? ['divider'] : []),
    ...others.map(one => ({ label: 'Switch to ' + one.name, run: () => goTo(companies, one) })),
    ...(mayAdd ? [{ label: 'New company…', run: () => showNewCompany({ add: inServer.add, handle: live.company.company.me.handle, then: ({ companies, made }) => { void goTo(companies, companies.find(one => one.id === made)); } }) }] : []),
    'divider',
    { label: 'Sign out', run: async () => { stopWatching(); await session.signOut(); await signInAgain(session); } },
    ...(desktop ? [{ label: 'Sign out and change server…', run: () => { stopWatching(); return desktop.leaveServer(); } }] : []),
  ] });
  if (desktop && !secondary) desktop.signedIn(company?.id ?? null);
  const visibility = () => document.hidden ? client.live.pause() : client.live.resume();
  document.addEventListener('visibilitychange', visibility);
  stopWatching = () => { shell.stop(); live.stop(); styles(false); document.removeEventListener('visibilitychange', visibility); stopWatching = () => {}; };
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

// When Serve itself hosts this page, use it without asking. Where the page is hosted apart, server.json beside it may name the
// server, as { "address": "https://serve.example" }. Otherwise ask for the Serve's address once.
// In the desktop app the page's address already says which server it is for, and the app's first page is for none.
const stored = desktop ? null : remembered.get(SERVE_KEY);
if (desktop) { if (server.address) connect(''); else askForServe(); }
else if (stored) connect(stored);
else {
  // null when there is no such answer, also when none comes in time.
  const read = path => within(8_000, async signal => { const response = await browser.fetch(path, { signal }); return response.ok ? await response.json() : null; }).catch(() => null);
  const hostedByServe = typeof (await read('/api/auth/status'))?.bootstrapped === 'boolean';
  let named = null;
  if (!hostedByServe) try { named = new URL((await read('server.json'))?.address).origin; } catch {}
  if (hostedByServe) connect(''); else if (named) connect(named); else askForServe();
}
