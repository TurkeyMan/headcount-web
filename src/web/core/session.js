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
import { SignInRequired } from './identity.js';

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
 * mayBeSilent(error): whether a request that failed with `error` may have reached a server that chose not to answer. Where
 * the host cannot tell, every failure may be one.
 */
export function createSession({ fetch, origin = '', mode = origin ? 'token' : 'cookie', stores = {}, lock, newId, now = () => Date.now(), mayBeSilent = () => true, onSignedOut = () => {} }) {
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
  // The window's own sign-in comes first; otherwise the one remembered on this device.
  if (mode === 'token') credentials = readStore(stores.session) ?? readStore(remembered());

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
    // Renewing early is a convenience: when it fails for a passing reason the request still goes with the held token.
    if (expiresSoon()) await refresh().catch(() => {});
    const first = credentials;
    // With no credential the request still goes, bare, so the caller gets Serve's own refusal.
    const send = held => fetch(origin + path, { ...init, credentials: 'omit',
      headers: held ? { ...init.headers, authorization: 'Bearer ' + held.token } : { ...init.headers } });
    const response = await send(first);
    if (!first || response.status !== 401) return response;
    const sameSignIn = () => credentials?.sign_in === first.sign_in;
    if (!sameSignIn()) return response;
    if (credentials.token !== first.token) return send(credentials);   // renewed by another request meanwhile
    if (credentials.refresh_token) {
      try { await refresh(); }
      catch (error) { if (!(error instanceof SignInRequired)) throw error; return response; }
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
    const response = await heard(SIGN_IN_MS, path, mode === 'token' ? { ...asked, remember, mode } : { ...asked, remember })
      .catch(error => { throw new SignInFailed(error.message, 0); });
    if (response.none) throw new SignInFailed(response.error, 0);
    if (!response.ok) {
      const wait = Number(response.headers.get('retry-after'));
      throw new SignInFailed(response.error, response.status, response.status === 429 && Number.isFinite(wait) ? wait : null);
    }
    if (mode !== 'token') return { remembered: response.said?.remembered ?? null };
    if (typeof response.said?.token !== 'string') throw new Error('What answered is not a Headcount server.');
    const next = { ...response.said, sign_in: newId() };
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
