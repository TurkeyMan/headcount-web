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
 * core: the client core's { createSession, SignInFailed, ServerChanged, SignInRequired }. origin: the server this relay speaks to, and the only one. fetch: the network. vault: where a remembered sign-in is
 * kept, { available, getItem, setItem, removeItem }; one that is not available remembers nothing. newId gives a unique id.
 * mayBeSilent(error) tells whether a failed request may have reached a server that does not answer; see createSession.
 * ended({ byPerson }) is told when the sign-in ends: by the person signing out, or because the server refused it.
 * began() is told when somebody has signed in.
 *
 * sameServer: as for createSession: true, or 'orNone' for the server the app was set up with. A sign-in is then used only
 * with the server it was made with. One read from where it was kept was made in an earlier run: before anything else is
 * asked with it, the relay itself asks the server who is signed in, which says which server it is. Until that has held,
 * nothing a page or the app asks goes out; where it does not hold, the sign-in is forgotten and what was asked is
 * answered here as refused, and is not sent. verify: { due(), set(is) }, kept by the app for this server's address: set
 * when the server turned out to be another, so that it is still known after the app was closed. While it is due nobody
 * is signed in who does not say they found out that this is the server they mean, `verified` with the sign-in; a
 * sign-in that works clears it.
 * A sign-in is also held to the person it was made for, whom the server names when it is asked who is signed in: see
 * samePerson there. One the server answers for with another person, or with nobody, is forgotten like one it refuses.
 * What that person had open is not shown to whoever the server names now, and the next one signs in anew.
 * A sign-in made in this run is held to the same: until the server has named the person it is for, it is not used,
 * the app is not told of it, and the note about the server stays. began() is told once it has.
 * What is asked goes with the sign-in held then, and what comes of it is for that sign-in alone: once it is over, by a
 * sign-out, a refusal or another sign-in, what is under way for it ends, and its answer is not given to the page.
 * Without a sign-in the server is asked only how to sign in.
 *
 * Gives { answer(request), close(), name(), signedIn(), proved(), owner() }, where `request` is a Request whose path is asked of the server. Closing ends what
 * is under way, signs out, and asks, keeps and answers nothing after. name() is what the server last told the one signed
 * in that it is called, and '' where it told of none: heard here, so that the app need not take a page's word for it.
 * signedIn() is which sign-in is held: a number that is another after each sign-in and each sign-out, or null for none.
 * proved(): whether a sign-in is held that the server has answered for in this run, asking it where that is still to do.
 * owner(): whose that sign-in is, as one word for the server and the person together, or null before the server has answered for it.
 */
export function createRelay({ core: { createSession, SignInFailed, ServerChanged = class {}, SignInRequired = class {} }, origin, fetch, vault, newId, mayBeSilent, ended = () => {}, began = () => {}, sameServer = false, verify = { due: () => false, set() {} } }) {
  const held = new Map(), turns = new Map(), signingIn = new Set(), closed = new AbortController();
  /** In use, then parting from the server once nothing else is under way, then over. */
  let stage = 'open', leaving = false;
  // What the server is called, as the sign-in there is now was last told. What an earlier sign-in is told, or an earlier question, comes too late to say.
  let called = '', signedIn = 0, asks = 0, heard = 0;
  // What is under way for the sign-in held ends with it. A sign-in is told from every other by the ID the session gives
  // it, so one that takes the place of another is another from the moment it is held: `current()` is the number of the
  // one held now, and is asked wherever that matters.
  let during = new AbortController(), holder = null, last = null;
  const turn = () => { signedIn++; last = holder?.heldSignIn() ?? null; during.abort(); during = new AbortController(); };
  const current = () => { if ((holder?.heldSignIn() ?? null) !== last) turn(); return signedIn; };
  /** All that is asked without a credential: how to sign in, a sign-in, and its renewal. */
  const BARE = ['/api/auth/status', '/api/auth/login', '/api/auth/setup', '/api/auth/refresh'];
  const memory = { getItem: key => held.get(key) ?? null, setItem: (key, value) => { held.set(key, value); }, removeItem: key => { held.delete(key); } };
  const untilOver = store => ({ getItem: key => store.getItem(key), removeItem: key => store.removeItem(key), setItem(key, value) { if (stage === 'over') throw new Error('No longer in use'); store.setItem(key, value); } });
  // The app is one process, so taking turns in it is enough to renew a sign-in from one place at a time.
  const lock = (name, run) => { const turn = (turns.get(name) ?? Promise.resolve()).then(run, run); turns.set(name, turn.catch(() => {})); return turn; };
  // A redirect is never followed: the credential and the answer stay between the app and the server that was chosen.
  const network = async (url, init = {}) => {
    if (!url.startsWith(origin + '/')) throw new Error('Asked of another server');
    if (stage === 'over' || (stage === 'parting' && !LAST.includes(url.slice(origin.length)))) throw new Error('No longer in use');
    // What was asked under a sign-in that ended while it waited is not sent bare: it is answered here.
    if (!init.headers?.authorization && !BARE.includes(new URL(url).pathname)) return refused('Sign in required.');
    const signal = AbortSignal.any([stage === 'parting' ? AbortSignal.timeout(PARTING) : closed.signal, ...(init.signal ? [init.signal] : [])]);
    return fetch(url, { ...init, signal, redirect: 'error', credentials: 'omit' });
  };
  const session = createSession({ fetch: network, origin, mode: 'token', newId, mayBeSilent, sameServer, samePerson: Boolean(sameServer), onServerChanged: () => verify.set(true),
    onSignedOut: () => { called = ''; turn(); ended({ byPerson: leaving || stage !== 'open' }); }, lock: vault.available ? lock : undefined, stores: { session: untilOver(memory), remembered: untilOver(vault) } });
  holder = session; last = session.heldSignIn();
  const refused = (error, more = {}) => json({ error, ...more }, 401);
  const another = () => refused('The server at this address is not the one you were signed in to.', { verify: true });
  // The sign-in that was kept, if any, is still to be answered for by the server. `proven` names the sign-in that was.
  let proven = sameServer && session.hasCredentials() ? null : signedIn, proving = null;
  /** Whether the server has named the person the sign-in held is for. A host that does not hold sign-ins to their server asks for none of this. */
  const bound = () => !sameServer || session.heldFor()?.person != null;
  /** The server has answered for the sign-in held: it is used from now on, the note about the server is done with, and the app is told. */
  const proves = of => { if (proven === of) return; proven = of; verify.set(false); began(); };
  /**
   * Asks the server who is signed in, with the sign-in held, and for that one alone. It throws where the server is another,
   * or does not say. Where it names another person, the sign-in has ended. It is asked once for a sign-in at a time, and
   * what comes of it is for that sign-in only: one that took its place meanwhile is asked for by itself, and hears
   * nothing of this, neither an answer nor a failure.
   */
  const prove = () => {
    const of = current();
    if (proving?.of === of) return proving.asked;
    const mine = { of };
    mine.asked = (async () => {
      try {
        const response = await session.fetch('/api/auth/me', { headers: { accept: 'application/json' }, signIn: session.heldSignIn() });
        if (of !== current()) return;   // refused, and so ended; or somebody signed in meanwhile
        if (!response.ok || !bound()) throw new Error('The server did not say who is signed in');
        proves(of);
      } catch (error) { if (error instanceof ServerChanged || !(error instanceof SignInRequired)) throw error; } finally { if (proving === mine) proving = null; }
    })();
    return (proving = mine).asked;
  };

  /** Signs in by `way`, the session's signIn or setUp, with what the page asks it with. */
  async function signIn(request, way) {
    const { remember, verified, ...asked } = await request.json();
    if (closed.signal.aborted) throw new Error('No longer in use');
    // A password is not given for the asking to a server that took the place of another.
    if (verify.due() && verified !== true) return json({ error: 'Find out that this is the server you mean before you sign in to it again.', verify: true }, 409);
    const signing = way({ ...asked, remember: remember === true });
    signingIn.add(signing);
    let remembered;
    // Granted, it is held, and is another sign-in than the one before from then on: what the server answered for that
    // one says nothing for this. It is used once the server has said whom it is for, which it was asked at once: see prove.
    try { ({ remembered } = await signing); called = ''; const of = current(); if (bound()) proves(of); }
    catch (error) {
      if (!(error instanceof SignInFailed) || error.status === 0) throw error;
      return json({ error: error.message }, error.status, error.retryAfter === null ? {} : { 'retry-after': String(error.retryAfter) });
    } finally { signingIn.delete(signing); }
    return json({ ok: true, remembered });
  }

  async function answer(request) {
    if (closed.signal.aborted) throw new Error('No longer in use');
    const { pathname, search } = new URL(request.url), post = request.method === 'POST';
    if (pathname === '/api/auth/status') { const status = await session.status(); return json({ ...status, remember_allowed: Boolean(status.remember_allowed && session.canRemember), signed_in: session.hasCredentials(), ...(verify.due() ? { verify: true } : {}) }); }
    if (pathname === '/api/auth/login' && post) return signIn(request, session.signIn);
    if (pathname === '/api/auth/setup' && post) return signIn(request, session.setUp);
    if (pathname === '/api/auth/logout' && post) { leaving = true; try { await session.signOut(); } finally { leaving = false; } return json({ ok: true }); }
    // Renewing is done here when it is due; a page that asked for it would be handed a credential.
    if (['/api/auth/login', '/api/auth/setup', '/api/auth/logout', '/api/auth/refresh'].includes(pathname)) return json({ error: 'Not asked from here' }, 404);
    // It is asked under the sign-in held as it comes, and is sent and answered under that one or not at all: what a
    // page began before a sign-out or another sign-in is not carried out for whoever is signed in after.
    const of = current(), under = session.heldSignIn(), cut = during.signal;
    const headers = Object.fromEntries(ASKED.filter(name => request.headers.has(name)).map(name => [name, request.headers.get(name)]));
    let response, asked;
    try {
      const body = request.method === 'GET' || request.method === 'HEAD' ? {} : { body: await request.arrayBuffer() };
      // The server answers for a sign-in before anything else is asked with it. An answer for another one does not count.
      for (let tries = 0; current() === of && proven !== of && session.hasCredentials(); tries++) {
        if (tries > 2) return refused('Sign in required.');
        await prove();
      }
      if (current() !== of) return refused('Sign in required.');
      asked = ++asks;
      response = await session.fetch(pathname + search, { method: request.method, headers, signal: AbortSignal.any([cut, request.signal]), signIn: under, ...body });
    } catch (error) {
      if (closed.signal.aborted) throw error;
      if (error instanceof ServerChanged) return another();
      if (error instanceof SignInRequired || current() !== of) return refused('Sign in required.');
      throw error;
    }
    // The sign-in it was asked under is over: what came of it is not for whoever is here now.
    if (current() !== of) return refused('Sign in required.');
    if (pathname === '/api/auth/me' && request.method === 'GET' && response.ok) response.clone().json().then(said => { if (of === current() && asked > heard) { heard = asked; called = typeof said?.server?.name === 'string' ? said.server.name : ''; } }, () => {});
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
  const proved = async () => {
    if (proven !== current() && session.hasCredentials()) await prove().catch(() => {});
    return stage === 'open' && session.hasCredentials() && proven === current();
  };
  const owner = () => { const of = stage === 'open' && proven === current() ? session.heldFor() : null; return of?.person != null ? JSON.stringify([of.server, of.person]) : null; };
  return { answer, close, name: () => called, signedIn: () => stage === 'open' && session.hasCredentials() ? current() : null, proved, owner };
}
