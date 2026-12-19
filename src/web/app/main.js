// The entry of the client when it is hosted on its own: connect to a Serve, sign in, choose a company.
// It uses only the core, loaded by relative path, so any file server can host this folder.
// After sign-in it starts the workspace on the chosen company.
import { browser } from '../core/browser.js';
import { createCompanyClient } from '../core/client.js';
import { loadCompanyRegistry } from '../core/company.js';
import { loadServeUser, SignInRequired, userHeaders } from '../core/identity.js';
import { createSession, SignInFailed } from '../core/session.js';
import { createLiveCompany } from './live/company.js';
import { liveSettings } from './live/settings.js';
import { startShell } from './shell/shell.js';

const app = document.getElementById('app');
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
const show = (...nodes) => { app.replaceChildren(...nodes); app.querySelector('[autofocus]')?.focus(); };
const heading = (title, detail) => [el('h1', {}, title), detail ? el('p', { class: 'quiet' }, detail) : null];

let stopWatching = () => {};

/** Asks which Serve to use. */
function askForServe(message, address = remembered.get(SERVE_KEY) ?? '') {
  const input = el('input', { type: 'url', name: 'serve', required: true, autofocus: true, placeholder: 'https://serve.example', value: address, autocomplete: 'url' });
  const error = el('p', { class: 'error', role: 'alert' }, message ?? '');
  const button = el('button', { class: 'primary', type: 'submit' }, 'Connect');
  show(...heading('Connect to Headcount', 'Enter the address of the Headcount Serve you work with.'),
    el('form', { class: 'card', onsubmit: async event => {
      event.preventDefault();
      let origin;
      try { origin = new URL(input.value.trim()).origin; } catch { error.textContent = 'Enter a full address, such as https://serve.example.'; return; }
      button.disabled = true; error.textContent = '';
      await connect(origin);
    } }, el('label', {}, 'Serve address', input), error, el('div', {}, button)));
}

/** Connects to a Serve at `origin`; "" is the server this page itself came from. */
async function connect(origin) {
  const session = createSession({ fetch: browser.fetch, origin, lock: browser.lock, newId: browser.newId,
    stores: { session: browser.windowStorage, remembered: browser.storage } });
  let status;
  try { status = await session.status(); }
  catch {
    return askForServe(`Could not reach a Headcount Serve at ${origin}. Check the address, and that the Serve allows this page's address (${location.origin}) in its allowed origins.`, origin);
  }
  if (origin) remembered.set(SERVE_KEY, origin);
  if (!status.bootstrapped) {
    return show(...heading('This Serve has no users yet', `Open ${origin || location.origin} in a browser once to create its first user, then come back.`),
      el('p', {}, el('button', { class: 'link', onclick: () => askForServe() }, 'Use a different Serve')));
  }
  try { await enter(session, await loadServeUser(session.fetch)); }
  catch (error) {
    if (error instanceof SignInRequired) signIn(session, status.remember_allowed && session.canRemember);
    else show(...heading('Something went wrong', error.message), el('p', {}, el('button', { onclick: () => connect(origin) }, 'Try again')));
  }
}

function signIn(session, rememberAllowed, message = '') {
  const login = el('input', { type: 'text', name: 'login', required: true, autofocus: true, autocomplete: 'username' });
  const password = el('input', { type: 'password', name: 'password', required: true, autocomplete: 'current-password' });
  const remember = el('input', { type: 'checkbox', name: 'remember' });
  const error = el('p', { class: 'error', role: 'alert' }, message);
  const button = el('button', { class: 'primary', type: 'submit' }, 'Sign in');
  show(...heading('Sign in to Headcount', session.origin || location.origin),
    el('form', { class: 'card', onsubmit: async event => {
      event.preventDefault();
      button.disabled = true; error.textContent = '';
      try {
        await session.signIn({ login: login.value, password: password.value, remember: remember.checked });
        await enter(session, await loadServeUser(session.fetch));
      } catch (failure) {
        button.disabled = false;
        error.textContent = failure instanceof SignInFailed && failure.retryAfter !== null
          ? `Too many attempts. Try again in ${Math.ceil(failure.retryAfter)} seconds.`
          : failure instanceof SignInFailed && failure.status === 401 ? 'That name and password do not match.'
          : failure.message || 'Could not sign in.';
        password.select();
      }
    } },
      el('label', {}, 'Name', login), el('label', {}, 'Password', password),
      rememberAllowed ? el('label', { class: 'inline' }, remember, 'Remember me on this device') : null,
      error, el('div', {}, button)),
    session.origin ? el('p', {}, el('button', { class: 'link', onclick: () => askForServe() }, 'Use a different Serve')) : null);
}

/** Signed in: choose a company and open it. */
async function enter(session, user) {
  const { companies } = await loadCompanyRegistry({ fetch: session.fetch, headers: userHeaders(user) });
  const last = remembered.get(COMPANY_KEY);
  const company = companies.find(c => c.id === last) ?? (companies.length === 1 ? companies[0] : null);
  if (companies.length === 0 || company) return open(session, companies, company);
  show(...heading('Choose a company'), el('div', { class: 'card' },
    companies.map(c => el('p', {}, el('button', { onclick: () => open(session, companies, c) }, c.name)))),
    signOutLine(session));
}

const signOutLine = session => el('p', {}, el('button', { class: 'link', onclick: async () => { stopWatching(); await session.signOut(); signIn(session, (await session.status()).remember_allowed && session.canRemember); } }, 'Sign out'));

/** Opens a company in the workspace. The pages before it have their own plain styles; the workspace brings its own. */
async function open(session, companies, company) {
  stopWatching();
  if (company) remembered.set(COMPANY_KEY, company.id);
  const client = await createCompanyClient({ session, company: company?.id ?? null, storage: browser.storage, newId: browser.newId,
    onSignedOut: () => { stopWatching(); connect(session.origin); } });
  const live = createLiveCompany({ client, name: company?.name ?? 'Headcount' });
  // The person's choices go with them from company to company; what is open belongs to the company it was opened in.
  const kept = key => 'workspace:' + key + (key === 'layout' && company ? ':' + company.id : '');
  const memory = {
    read(key) { try { return JSON.parse(client.memory.get(kept(key))); } catch { return null; } },
    write(key, value) { client.memory.set(kept(key), JSON.stringify(value)); },
  };
  styles(true);
  const shell = startShell(app, { company: live.company, memory, settings: liveSettings(client, live.company, { fetch: session.fetch, company: company?.id ?? null }), account: () => [
    { label: `Signed in as @${live.company.company.me.handle}`, hint: session.origin || location.origin, disabled: true },
    ...(companies.length > 1 ? ['divider', ...companies.filter(one => one.id !== company?.id).map(one => ({ label: 'Switch to ' + one.name, run: () => open(session, companies, one) }))] : []),
    'divider',
    { label: 'Sign out', run: async () => { stopWatching(); await session.signOut(); signIn(session, (await session.status()).remember_allowed && session.canRemember); } },
  ] });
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

// When Serve itself hosts this page, use it without asking. Anywhere else, ask for the Serve's address once.
const stored = remembered.get(SERVE_KEY);
if (stored) connect(stored);
else {
  let hostedByServe = false;
  try {
    const response = await browser.fetch('/api/auth/status');
    hostedByServe = response.ok && typeof (await response.json()).bootstrapped === 'boolean';
  } catch {}
  if (hostedByServe) connect(''); else askForServe();
}
