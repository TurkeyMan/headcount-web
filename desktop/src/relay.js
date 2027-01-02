// Answers what the client's page asks of its server.
//
// To the page it looks as if the server hosted it: it asks "/api/..." where it stands and holds no credential. The
// sign-in is held here instead, by the client core's own session, which keeps the token, renews it and ends it. A token
// never reaches the page: signing in and out are carried out here, and the page is told only whether they worked.

/** What a page may say with a request, and what it is told with an answer. Nothing that carries a credential is in either. */
const ASKED = ['accept', 'content-type', 'x-headcount-user'];
const TOLD = ['content-type', 'content-disposition', 'retry-after', 'last-modified', 'etag'];
// An answer is something to read. One a page could run, or that could be a page, is told as plain text; and should a
// window ever show an answer as its page, that page may run and load nothing.
const ACTIVE = /^(?!image\/)[^;]*(html|xml|script|css|wasm)/i;
const INERT = { 'content-security-policy': "default-src 'none'; sandbox", 'x-content-type-options': 'nosniff' };
/** How long a server that does not answer can hold up signing out of it, and all that is asked while doing so. */
const PARTING = 5000, LAST = ['/api/auth/logout', '/api/auth/refresh'];
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

/**
 * core: the client core's { createSession, SignInFailed }. origin: the server this relay speaks to, and the only one. fetch: the network. vault: where a remembered sign-in is
 * kept, { available, getItem, setItem, removeItem }; one that is not available remembers nothing. newId gives a unique id.
 * mayBeSilent(error) tells whether a failed request may have reached a server that does not answer; see createSession.
 * ended({ byPerson }) is told when the sign-in ends: by the person signing out, or because the server refused it.
 * began() is told when somebody has signed in.
 * Gives { answer(request), close(), name(), signedIn() }, where `request` is a Request whose path is asked of the server. Closing ends what
 * is under way, signs out, and asks, keeps and answers nothing after. name() is what the server last told the one signed
 * in that it is called, and '' where it told of none: heard here, so that the app need not take a page's word for it.
 * signedIn() is which sign-in is held: a number that is another after each sign-in and each sign-out, or null for none.
 */
export function createRelay({ core: { createSession, SignInFailed }, origin, fetch, vault, newId, mayBeSilent, ended = () => {}, began = () => {} }) {
  const held = new Map(), turns = new Map(), signingIn = new Set(), closed = new AbortController();
  /** In use, then parting from the server once nothing else is under way, then over. */
  let stage = 'open', leaving = false;
  // What the server is called, as the sign-in there is now was last told. What an earlier sign-in is told, or an earlier question, comes too late to say.
  let called = '', signedIn = 0, asks = 0, heard = 0;
  const memory = { getItem: key => held.get(key) ?? null, setItem: (key, value) => { held.set(key, value); }, removeItem: key => { held.delete(key); } };
  const untilOver = store => ({ getItem: key => store.getItem(key), removeItem: key => store.removeItem(key), setItem(key, value) { if (stage === 'over') throw new Error('No longer in use'); store.setItem(key, value); } });
  // The app is one process, so taking turns in it is enough to renew a sign-in from one place at a time.
  const lock = (name, run) => { const turn = (turns.get(name) ?? Promise.resolve()).then(run, run); turns.set(name, turn.catch(() => {})); return turn; };
  // A redirect is never followed: the credential and the answer stay between the app and the server that was chosen.
  const network = (url, init = {}) => {
    if (!url.startsWith(origin + '/')) throw new Error('Asked of another server');
    if (stage === 'over' || (stage === 'parting' && !LAST.includes(url.slice(origin.length)))) throw new Error('No longer in use');
    const signal = AbortSignal.any([stage === 'parting' ? AbortSignal.timeout(PARTING) : closed.signal, ...(init.signal ? [init.signal] : [])]);
    return fetch(url, { ...init, signal, redirect: 'error', credentials: 'omit' });
  };
  const session = createSession({ fetch: network, origin, mode: 'token', newId, mayBeSilent, onSignedOut: () => { called = ''; signedIn++; ended({ byPerson: leaving || stage !== 'open' }); }, lock: vault.available ? lock : undefined, stores: { session: untilOver(memory), remembered: untilOver(vault) } });

  /** Signs in by `way`, the session's signIn or setUp, with what the page asks it with. */
  async function signIn(request, way) {
    const { remember, ...asked } = await request.json();
    if (closed.signal.aborted) throw new Error('No longer in use');
    const signing = way({ ...asked, remember: remember === true });
    signingIn.add(signing);
    let remembered;
    try { ({ remembered } = await signing); called = ''; signedIn++; began(); }
    catch (error) {
      if (!(error instanceof SignInFailed) || error.status === 0) throw error;
      return json({ error: error.message }, error.status, error.retryAfter === null ? {} : { 'retry-after': String(error.retryAfter) });
    } finally { signingIn.delete(signing); }
    return json({ ok: true, remembered });
  }

  async function answer(request) {
    if (closed.signal.aborted) throw new Error('No longer in use');
    const { pathname, search } = new URL(request.url), post = request.method === 'POST';
    if (pathname === '/api/auth/status') { const status = await session.status(); return json({ ...status, remember_allowed: Boolean(status.remember_allowed && session.canRemember), signed_in: session.hasCredentials() }); }
    if (pathname === '/api/auth/login' && post) return signIn(request, session.signIn);
    if (pathname === '/api/auth/setup' && post) return signIn(request, session.setUp);
    if (pathname === '/api/auth/logout' && post) { leaving = true; try { await session.signOut(); } finally { leaving = false; } return json({ ok: true }); }
    // Renewing is done here when it is due; a page that asked for it would be handed a credential.
    if (['/api/auth/login', '/api/auth/setup', '/api/auth/logout', '/api/auth/refresh'].includes(pathname)) return json({ error: 'Not asked from here' }, 404);
    const headers = Object.fromEntries(ASKED.filter(name => request.headers.has(name)).map(name => [name, request.headers.get(name)]));
    const of = signedIn, asked = ++asks;
    const response = await session.fetch(pathname + search, { method: request.method, headers, signal: request.signal,
      ...(request.method === 'GET' || request.method === 'HEAD' ? {} : { body: await request.arrayBuffer() }) });
    if (pathname === '/api/auth/me' && request.method === 'GET' && response.ok) response.clone().json().then(said => { if (of === signedIn && asked > heard) { heard = asked; called = typeof said?.server?.name === 'string' ? said.server.name : ''; } }, () => {});
    const told = Object.fromEntries(TOLD.filter(name => response.headers.has(name)).map(name => [name, response.headers.get(name)]));
    if (ACTIVE.test(told['content-type'] ?? 'text/html')) told['content-type'] = 'text/plain; charset=utf-8';
    return new Response([204, 205, 304].includes(response.status) ? null : response.body, { status: response.status, statusText: response.statusText, headers: { ...told, ...INERT } });
  }
  // A sign-in the server had already granted is let finish first, so that it too is signed out of.
  async function close() {
    closed.abort();
    await Promise.allSettled(signingIn);
    stage = 'parting';
    await session.signOut();
    stage = 'over';
  }
  return { answer, close, name: () => called, signedIn: () => stage === 'open' && session.hasCredentials() ? signedIn : null };
}
