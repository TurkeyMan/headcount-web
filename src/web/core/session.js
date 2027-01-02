// The signed-in session with one Serve: connecting, signing in, staying signed in and signing out.
//
// Two modes, never mixed. In cookie mode Serve hosts the client and the browser carries an HttpOnly cookie,
// so this module holds no credential. In token mode the client is hosted elsewhere: sign-in returns a session
// token that this module keeps and sends as a bearer credential, and never puts in a URL.
//
// Where a token is kept follows what the person chose. Without "remember me" it goes to `stores.session`,
// which should not outlive the window. With it, the token and its refresh credential go to `stores.remembered`,
// which every window of the client on this device shares. Each is cleared on sign-out and whenever Serve refuses it.
//
// A session object belongs to one sign-in. Each sign-in gets an identity of its own that stays with its
// credentials through every renewal. The object only ever adopts or repeats a request with credentials of
// that same sign-in: when another sign-in takes its place in a store, the object is signed out instead,
// and the newer sign-in's entry is never overwritten or removed by the older one.
import { ServerChanged, SignInRequired } from './identity.js';

/** Refresh this long before the session token expires, so a request in flight does not meet the expiry. */
const REFRESH_MARGIN_MS = 60_000;
/** How long to wait for a server to say what it is, to sign in or renew a sign-in, and to end one. One that stays silent may leave the connection open. */
const STATUS_MS = 8_000, SIGN_IN_MS = 30_000, SIGN_OUT_MS = 10_000;
/** How much longer where the page is hosted by what it asks. That may be asking a server itself, within the limits above, and is to answer first. */
const HOSTED_MS = 5_000;
/** Whether an answer stands for none: a proxy's word that the server behind it says nothing (from 520 on they are Cloudflare's own), or the empty 404 of one reached without a proxy. */
const isNone = (response, text) => [502, 503, 504, 520, 521, 522, 523, 524].includes(response.status) || response.status === 404 && !text && !response.headers.get('content-type');

export class NoAnswer extends Error {
  constructor() { super('No answer came in time.'); }
}

/** Gives what ask(signal) gives, or throws NoAnswer once `ms` have gone by, whether or not `ask` heeds the signal. */
export async function within(ms, ask) {
  const limit = new AbortController();
  let timer;
  const up = new Promise((_, fail) => { timer = setTimeout(() => { fail(new NoAnswer()); limit.abort(); }, ms); });
  try { return await Promise.race([ask(limit.signal), up]); } finally { clearTimeout(timer); }
}

export class SignInFailed extends Error {
  /** status: the HTTP status, or 0 when no answer came. retryAfter: seconds to wait when sign-in is throttled, else null. */
  constructor(message, status, retryAfter = null) { super(message); this.status = status; this.retryAfter = retryAfter; }
}

/** The key that holds this Serve's credentials in a store. One Serve never reads another's. */
export const credentialsKey = origin => 'headcount:session:' + origin;

/**
 * fetch: the plain network fetch. origin: the Serve address such as "https://serve.example", or "" when Serve
 * hosts the client. onSignedOut: called once each time Serve ends the session or the person signs out.
 *
 * Token mode also needs: newId, which gives a unique id; stores: { session, remembered }, each with getItem,
 * setItem and removeItem; and, for "remember me", lock(name, run), which runs `run` while no other window of
 * this client runs the same name. Renewing a remembered sign-in from two windows at once makes Serve revoke the
 * device, so without a lock nothing is remembered: `canRemember` is false and the remembered store is not used.
 *
 * sameServer: a token sign-in is used only with the server it was made with. It is kept with the ID its server gave, and
 * that server has to give the same ID whenever the sign-in is renewed and whenever it is asked who is signed in. One
 * that gives another, or none, ends the sign-in on this device: the request throws ServerChanged and onServerChanged
 * is called. The request that brought it to light is not sent, and none is until the person signs in again. A sign-in to a server that gives no ID is then not remembered, whatever was asked: it lasts for the
 * window. Without sameServer nothing of this is done: the host sees to it itself. The cookie of a Serve that hosts
 * the client is the browser's to send and is never looked at here.
 *
 * mayBeSilent(error): whether a request that failed with `error` may have reached a server that chose not to answer. Where
 * the host cannot tell, every failure may be one.
 */
export function createSession({ fetch, origin = '', mode = origin ? 'token' : 'cookie', stores = {}, lock, newId, now = () => Date.now(), mayBeSilent = () => true, onSignedOut = () => {}, sameServer = false, onServerChanged = () => {} }) {
  if (mode !== 'cookie' && mode !== 'token') throw new Error('Unknown sign-in mode: ' + mode);
  if (mode === 'token' && typeof newId !== 'function') throw new Error('Token sign-in needs newId');
  const canRemember = mode === 'cookie' || typeof lock === 'function';
  const key = credentialsKey(origin);
  const json = { 'content-type': 'application/json' };
  let credentials = null, refreshing = null;

  const readStore = store => {
    try {
      const value = JSON.parse(store?.getItem(key) ?? 'null');
      return value && typeof value.token === 'string' && typeof value.sign_in === 'string' ? value : null;
    } catch { return null; }
  };
  const remembered = () => canRemember ? stores.remembered : undefined;
  const ownStore = held => held.refresh_token ? remembered() : stores.session;
  function keep(next) {
    credentials = next;
    // A store that refuses the write leaves the session working for this window only.
    try { ownStore(next)?.setItem(key, JSON.stringify(next)); } catch {}
    // A remembered sign-in is the device's; this window stops holding one of its own.
    if (next.refresh_token) { try { stores.session?.removeItem(key); } catch {} }
  }
  /** Lets go of the credentials in memory. `clear` also removes them from their store, unless another sign-in is there now. */
  function drop({ clear }) {
    const held = credentials;
    if (!held) return;
    credentials = null;
    if (clear) {
      const store = ownStore(held);
      try { if (readStore(store)?.sign_in === held.sign_in) store.removeItem(key); } catch {}
    }
    onSignedOut();
  }
  // The ID a server gives for itself, or null for none.
  const idOf = id => typeof id === 'string' && id !== '' ? id : null;
  // A sign-in is remembered only with the ID of the server it was made with: what renews it later is checked against
  // that. One kept without an ID is from a server that gave none, or from before IDs were kept, which cannot be told
  // apart now: it is forgotten, and no ID is taken for it from what a server says later.
  const forgetUnnamed = () => {
    try { const kept = sameServer && readStore(remembered()); if (kept && !idOf(kept.server_id)) remembered().removeItem(key); } catch {}
  };
  // The window's own sign-in comes first; otherwise the one remembered on this device.
  if (mode === 'token') { forgetUnnamed(); credentials = readStore(stores.session) ?? readStore(remembered()); }
  /** Ends a sign-in whose server turned out to be another. Nothing of it is used again, and nothing is asked there until the person signs in anew. */
  let another = false;
  const changed = held => {
    if (!credentials || credentials.sign_in === held.sign_in) { another = true; drop({ clear: true }); }
    onServerChanged();
    return new ServerChanged();
  };

  /** A request that carries no credential of any kind: sign-in, refresh and the public status. */
  const anonymous = (path, body, signal) => fetch(origin + path, body === undefined
    ? { signal, credentials: mode === 'token' ? 'omit' : 'same-origin' }
    : { signal, method: 'POST', headers: json, body: JSON.stringify(body), credentials: mode === 'token' ? 'omit' : 'same-origin' });
  const limited = (ms, ask) => within(mode === 'cookie' ? ms + HOSTED_MS : ms, ask);
  /** Asks without a credential and reads the whole answer in that time: { status, ok, headers, none, said, error }. `said` is null when it is not JSON. */
  const heard = (ms, path, body) => limited(ms, async signal => {
    const response = await anonymous(path, body, signal), text = await response.text();
    let said = null;
    try { said = JSON.parse(text); } catch {}
    return { status: response.status, ok: response.ok, headers: response.headers, none: isNone(response, text), said, error: said?.error || response.statusText };
  });

  /**
   * Trades the refresh credential for a new pair. One at a time across every window: Serve revokes the device
   * when a spent credential is used again. Throws SignInRequired when this sign-in has ended.
   */
  function refresh() {
    return refreshing ??= (async () => {
      try {
        await lock('headcount:refresh:' + origin, async () => {
          const held = credentials;
          if (!held?.refresh_token) throw new SignInRequired();
          const latest = readStore(remembered());
          // Signed out in another window, or another sign-in took the device: this one has ended. Its store entry is not ours to clear.
          if (!latest || latest.sign_in !== held.sign_in) { drop({ clear: false }); throw new SignInRequired(); }
          // Another window renewed this same sign-in while this one waited: use its pair, the held one is spent.
          if (latest.refresh_token !== held.refresh_token) { credentials = latest; return; }
          const response = await heard(SIGN_IN_MS, '/api/auth/refresh', { refresh_token: held.refresh_token }), issued = response.said;
          if (response.status === 401 || response.status === 403) { drop({ clear: true }); throw new SignInRequired(); }
          if (!response.ok || typeof issued?.token !== 'string') throw new Error('Could not renew the session: ' + response.error);
          // What renews the sign-in says which server it is. Another, or one that does not say, gets nothing more.
          if (sameServer && (idOf(issued.server_id) !== idOf(held.server_id) || !idOf(held.server_id))) throw changed(held);
          // Signed out or replaced in this window while Serve answered: the new pair belongs to nobody here.
          if (credentials?.sign_in !== held.sign_in) throw new SignInRequired();
          // The device's entry is written only if it is still the one this renewal started from. Anything else
          // there was put by a newer sign-in or sign-out, and stays: this sign-in has ended.
          const current = readStore(remembered());
          if (current?.sign_in !== held.sign_in || current.refresh_token !== held.refresh_token) { drop({ clear: false }); throw new SignInRequired(); }
          keep({ ...issued, sign_in: held.sign_in });
        });
      } finally { refreshing = null; }
    })();
  }

  const expiresSoon = () => credentials?.refresh_token && Date.parse(credentials.expires_at) - now() < REFRESH_MARGIN_MS;

  /**
   * fetch for the Serve API: `path` starts with "/api/". In token mode it adds the credential, renews it when
   * it is about to expire, and after a refused request renews once and repeats the request. A refused request
   * was not carried out, so repeating it is safe; the body must be a string or a buffer so it can be sent again.
   * A request is only ever repeated for the sign-in it was first sent for.
   */
  async function authorised(path, init = {}) {
    if (mode === 'cookie') return fetch(origin + path, init);
    if (another) throw new ServerChanged();
    // Renewing early is a convenience: when it fails for a passing reason the request still goes with the held token.
    // Not where it showed the server to be another: the request then says nothing there, not even what it asks for.
    if (expiresSoon()) await refresh().catch(error => { if (error instanceof ServerChanged) throw error; });
    const first = credentials;
    // With no credential the request still goes, bare, so the caller gets Serve's own refusal.
    // Who is signed in is asked before anything of a company. The answer says which server it is, which has to be the
    // one the sign-in was made with: where that was kept, it is compared, and another server ends the sign-in here.
    // That holds for every answer, also the one to a request sent again once the sign-in was renewed.
    const send = async held => {
      const response = await fetch(origin + path, { ...init, credentials: 'omit',
        headers: held ? { ...init.headers, authorization: 'Bearer ' + held.token } : { ...init.headers } });
      if (sameServer && held && response.ok && path === '/api/auth/me' && 'server_id' in held) {
        const said = await response.clone().json().catch(() => null);
        if (idOf(said?.server?.id) !== idOf(held.server_id)) throw changed(held);
      }
      return response;
    };
    const response = await send(first);
    if (!first || response.status !== 401) return response;
    const sameSignIn = () => credentials?.sign_in === first.sign_in;
    if (!sameSignIn()) return response;
    if (credentials.token !== first.token) return send(credentials);   // renewed by another request meanwhile
    if (credentials.refresh_token) {
      try { await refresh(); }
      catch (error) { if (error instanceof ServerChanged || !(error instanceof SignInRequired)) throw error; return response; }
      return sameSignIn() ? send(credentials) : response;
    }
    drop({ clear: true });
    return response;
  }

  /**
   * Asks for a sign-in at `path` and keeps what is granted. Throws SignInFailed with Serve's reason; a throttled one carries
   * `retryAfter` seconds. Gives { remembered }: whether it is kept on this device, or null where only the server knows.
   */
  async function begin(path, asked, remember) {
    remember = remember && canRemember;
    const grant = async (path, asked, remember) => {
      const response = await heard(SIGN_IN_MS, path, mode === 'token' ? { ...asked, remember, mode } : { ...asked, remember })
        .catch(error => { throw new SignInFailed(error.message, 0); });
      if (response.none) throw new SignInFailed(response.error, 0);
      if (!response.ok) {
        const wait = Number(response.headers.get('retry-after'));
        throw new SignInFailed(response.error, response.status, response.status === 429 && Number.isFinite(wait) ? wait : null);
      }
      return response.said;
    };
    let said = await grant(path, asked, remember);
    if (mode !== 'token') return { remembered: said?.remembered ?? null };
    if (typeof said?.token !== 'string') throw new Error('What answered is not a Headcount server.');
    // A server that gives no ID cannot be told from another when a remembered sign-in comes to be renewed. What it
    // granted to be remembered is ended there, and it is asked for a sign-in that lasts for this window.
    if (sameServer && said.refresh_token && !idOf(said.server_id)) {
      await limited(SIGN_OUT_MS, signal => fetch(origin + '/api/auth/logout', { method: 'POST', headers: { ...json, authorization: 'Bearer ' + said.token }, body: '{}', credentials: 'omit', signal })).catch(() => {});
      said = await grant('/api/auth/login', { login: asked.login ?? asked.username, password: asked.password }, false);
      if (typeof said?.token !== 'string' || said.refresh_token) throw new Error('What answered is not a Headcount server.');
    }
    // The ID the server gives is kept with the sign-in, null for none, and is what it has to give from then on.
    const next = { ...said, ...(sameServer ? { server_id: idOf(said.server_id) } : {}), sign_in: newId() };
    another = false;
    // A remembered sign-in replaces the device's entry, so it waits its turn behind a renewal under way.
    if (next.refresh_token) await lock('headcount:refresh:' + origin, async () => keep(next));
    else keep(next);
    return { remembered: readStore(remembered())?.sign_in === next.sign_in };
  }

  return {
    mode, origin,
    /** Whether a sign-in can be remembered here. False in token mode without a lock shared by every window. */
    canRemember,
    fetch: authorised,
    /**
     * Whether this Serve has its first user, and whether it lets people be remembered. Needs no sign-in. One on the public
     * internet says nothing before a sign-in, so for an https address silence gives { silent: true } with what holds for
     * such a server, and only signing in tells the rest. Any other Serve answers, so there silence throws.
     */
    async status() {
      const response = await heard(STATUS_MS, '/api/auth/status').catch(error => {
        if (!origin.startsWith('https:') || !mayBeSilent(error)) throw error;
        return null;
      });
      if (!response || origin.startsWith('https:') && response.none) return { bootstrapped: true, remember_allowed: true, silent: true };
      if (!response.ok || !response.said) throw new Error('Could not reach Serve: ' + response.error);
      return response.said;
    },
    /** True when a credential is held. Always null in cookie mode, where only Serve knows; ask `fetch` instead. */
    hasCredentials: () => mode === 'cookie' ? null : credentials !== null,
    /**
     * Which sign-in is held: a name of its own that stays through every renewal, and is another once somebody signs in
     * again. Null for none, and in cookie mode, where only Serve knows. It is no credential.
     */
    heldSignIn: () => mode === 'cookie' ? null : credentials?.sign_in ?? null,
    /** Signs in and gives { remembered }, or throws SignInFailed. `remember` is ignored where `canRemember` is false. */
    signIn: ({ login, password, remember = false }) => begin('/api/auth/login', { login, password }, remember),
    /**
     * Makes the company and first person of a Serve that has neither, and signs them in, or throws SignInFailed. Serve offers
     * it as `setup` in its status; one that has been set up meanwhile answers 409.
     */
    setUp: ({ company, name, username, password, remember = false }) => begin('/api/auth/setup', { company, name, username, password }, remember),
    /** Ends the session on Serve and forgets the credential. The credential is forgotten even when Serve cannot be reached. */
    async signOut() {
      try { await limited(SIGN_OUT_MS, signal => authorised('/api/auth/logout', { method: 'POST', headers: json, body: '{}', signal })); }
      catch {}
      if (mode === 'token') drop({ clear: true }); else onSignedOut();
    },
  };
}
