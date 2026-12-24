// The core session against a real Serve: token sign-in from a client hosted elsewhere, remembered devices with
// rotating refresh, sign-out, and what is kept where. Cookie mode is checked for the requests it sends.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CompanyContext } from '#headcount/company.ts';
import { registerCompany } from '#headcount/company-registration.ts';
import { DB } from '#headcount/db.ts';
import { Harness } from '#headcount/harness.ts';
import { openWebCompanies } from '#headcount/web-companies.ts';
import { startWeb } from '../fixtures/start-serve.ts';
import { ServeAuth } from '#headcount/serve-auth.ts';
import { seedFixtureLogin } from '../fixtures/auth-client.ts';
import { loadServeUser, SignInRequired } from '../../src/web/core/identity.js';
import { createSession, credentialsKey, NoAnswer, SignInFailed } from '../../src/web/core/session.js';

const pass = (name: string) => console.log('PASS ' + name);
const memoryStore = () => {
  const values = new Map<string, string>();
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), removeItem: (key: string) => void values.delete(key) };
};

const root = mkdtempSync(join(tmpdir(), 'headcount-core-session-'));
const authDb = join(root, 'auth.db');
const h = new Harness(new DB(new CompanyContext(join(root, 'company'), 'fixture')));
const operator = h.hire({ handle: 'operator', kind: 'human' });
const peer = h.hire({ handle: 'peer', kind: 'human' });
registerCompany(h.db, { name: 'Fixture', owner: operator.handle });
const clientOrigin = 'http://127.0.0.1:5999';
const before = process.env.HARNESS_ALLOWED_ORIGINS;
process.env.HARNESS_ALLOWED_ORIGINS = clientOrigin;
let web: ReturnType<typeof startWeb> | undefined;
try {
  const companies = openWebCompanies(h, operator.handle, undefined);
  let serve = '', key = '';
  /** Starts Serve, or starts it again. Serve allows a dozen sign-ins a minute, more than this file makes in one run. */
  const startServe = async () => {
    await web?.close();
    await new Promise<void>(onListening => { web = startWeb(h, { me: operator.handle, companies, authDb, port: 0, publicOrigin: '', onListening }); });
    serve = web!.url; key = credentialsKey(serve);
  };
  await startServe();
  const account = await seedFixtureLogin(authDb, [{ company_id: 'fixture', staff_id: operator.id }]);
  const second = { login: 'second', password: 'second-person-password-1' };
  { const auth = new ServeAuth(authDb); try { auth.setGrant(await auth.createUser({ username: second.login, display_name: 'Second', password: second.password }), 'fixture', peer.id); } finally { auth.close(); } }
  const whoIs = async (session: { fetch: (path: string) => Promise<Response> }) => (await (await session.fetch('/api/auth/me')).json()).id;

  // Every request the client sends, as a browser page at another origin would send it.
  const sent: { url: string; init: RequestInit }[] = [];
  const browserFetch = (url: string, init: RequestInit = {}) => {
    sent.push({ url, init });
    return fetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), origin: clientOrigin } });
  };
  let queue: Promise<unknown> = Promise.resolve();
  const lock = (name: string, run: () => Promise<void>) => { const turn = queue.then(run, run); queue = turn.catch(() => {}); return turn; };
  let ids = 0;
  const newStores = () => ({ session: memoryStore(), remembered: memoryStore() });
  /** One window of the client. Windows on one device share `remembered`; each has a `session` store of its own. */
  const client = (stores = newStores(), extra: Record<string, unknown> = {}) => {
    let signedOut = 0;
    const session = createSession({ fetch: browserFetch, origin: serve, stores, lock, newId: () => 'sign-in-' + ++ids, onSignedOut: () => signedOut++, ...extra });
    return { session, stores, signedOut: () => signedOut };
  };

  {
    const { session } = client();
    assert.deepEqual(await session.status(), { bootstrapped: true, remember_allowed: true });
    assert.equal(session.mode, 'token');
    assert.equal(session.hasCredentials(), false);
    await assert.rejects(loadServeUser(session.fetch), SignInRequired);
    await assert.rejects(session.signIn({ login: account.login, password: 'wrong' }),
      (error: unknown) => error instanceof SignInFailed && error.status === 401 && error.retryAfter === null);
    assert.equal(session.hasCredentials(), false);
    pass('status needs no sign-in; a wrong password is refused and nothing is kept');
  }

  {
    const { session, stores, signedOut } = client();
    sent.length = 0;
    await session.signIn(account);
    assert.equal(session.hasCredentials(), true);
    assert.match(await loadServeUser(session.fetch), /^\d+$/);
    const kept = JSON.parse(stores.session.values.get(key)!);
    assert.match(kept.token, /^hc_sess_/);
    assert.equal(kept.refresh_token, undefined);
    assert.equal(stores.remembered.values.size, 0, 'an ordinary sign-in is not kept beyond the window');
    for (const { url, init } of sent) {
      assert.ok(!url.includes('hc_sess_'), 'no credential in a URL');
      assert.equal(init.credentials, 'omit', 'token mode never sends cookies');
    }
    assert.equal((await session.fetch('/api/company-registry')).status, 200);

    // The same window, loaded again, finds the session in its window store.
    const again = client(stores);
    assert.equal(again.session.hasCredentials(), true);
    assert.equal((await again.session.fetch('/api/auth/me')).status, 200);

    await session.signOut();
    assert.equal(signedOut(), 1);
    assert.equal(stores.session.values.size, 0);
    assert.equal(session.hasCredentials(), false);
    assert.equal((await session.fetch('/api/auth/me')).status, 401);
    // Serve ended the session itself: the other holder of the same token is refused and forgets it.
    assert.equal((await again.session.fetch('/api/auth/me')).status, 401);
    assert.equal(again.signedOut(), 1);
    pass('ordinary token sign-in, authorised requests, sign-out revokes on Serve and clears the store');
  }

  {
    let clock = Date.now();
    const { session, stores, signedOut } = client(undefined, { now: () => clock });
    assert.deepEqual(await session.signIn({ ...account, remember: true }), { remembered: true });
    const first = JSON.parse(stores.remembered.values.get(key)!);
    assert.match(first.refresh_token, /^hc_ref_/);
    assert.equal(stores.session.values.size, 0);
    assert.equal((await session.fetch('/api/auth/me')).status, 200);
    assert.equal(JSON.parse(stores.remembered.values.get(key)!).token, first.token, 'a fresh token is not renewed');

    // Close to expiry the next request renews first. Concurrent requests share one refresh.
    clock = Date.parse(first.expires_at) - 30_000;
    sent.length = 0;
    const responses = await Promise.all([session.fetch('/api/auth/me'), session.fetch('/api/company-registry'), session.fetch('/api/auth/me')]);
    assert.deepEqual(responses.map(r => r.status), [200, 200, 200]);
    assert.equal(sent.filter(s => s.url.endsWith('/api/auth/refresh')).length, 1, 'one refresh for concurrent requests');
    const second = JSON.parse(stores.remembered.values.get(key)!);
    assert.notEqual(second.token, first.token);
    assert.notEqual(second.refresh_token, first.refresh_token);
    assert.equal(second.sign_in, first.sign_in, 'a renewal keeps the identity of its sign-in');
    const refreshRequest = sent.find(s => s.url.endsWith('/api/auth/refresh'))!;
    assert.equal((refreshRequest.init.headers as Record<string, string>).authorization, undefined, 'refresh carries only the refresh credential');
    clock = Date.now();

    // Another window renews: this one adopts the stored pair instead of spending its own stale credential.
    const other = client({ session: memoryStore(), remembered: stores.remembered });
    const third = await (await fetch(serve + '/api/auth/refresh', { method: 'POST', headers: { 'content-type': 'application/json', origin: clientOrigin }, body: JSON.stringify({ refresh_token: second.refresh_token }) })).json();
    stores.remembered.setItem(key, JSON.stringify({ ...third, sign_in: second.sign_in }));
    sent.length = 0;
    assert.equal((await session.fetch('/api/auth/me')).status, 200, 'the refused request is repeated with the adopted token');
    assert.equal(sent.filter(s => s.url.endsWith('/api/auth/refresh')).length, 0, 'no refresh with a spent credential');
    assert.equal(signedOut(), 0);

    // A session token Serve no longer accepts, with a good refresh credential: renew once and repeat the request.
    const current = JSON.parse(stores.remembered.values.get(key)!);
    stores.remembered.setItem(key, JSON.stringify({ ...current, token: 'hc_sess_' + 'x'.repeat(43) }));
    const stale = client({ session: memoryStore(), remembered: stores.remembered });
    sent.length = 0;
    assert.equal((await stale.session.fetch('/api/auth/me')).status, 200);
    assert.equal(sent.filter(s => s.url.endsWith('/api/auth/refresh')).length, 1);

    // Revoked on Serve: the refresh is refused, the credential is forgotten and the caller sees the refusal.
    await other.session.signOut();
    assert.equal((await stale.session.fetch('/api/auth/me')).status, 401);
    assert.equal(stale.signedOut(), 1);
    assert.equal(stores.remembered.values.size, 0);
    assert.equal(stale.session.hasCredentials(), false);
    pass('remembered sign-in: early renewal, shared refresh, adopting another window\'s pair, refusal forgets the device');
  }

  {
    // Two windows of one remembered sign-in reach the expiry together: one renewal serves both.
    let clock = Date.now();
    const device = memoryStore();
    const a = client({ session: memoryStore(), remembered: device }, { now: () => clock });
    await a.session.signIn({ ...account, remember: true });
    const b = client({ session: memoryStore(), remembered: device }, { now: () => clock });
    clock = Date.parse(JSON.parse(device.values.get(key)!).expires_at) - 30_000;
    sent.length = 0;
    const both = await Promise.all([a.session.fetch('/api/auth/me'), b.session.fetch('/api/auth/me')]);
    assert.deepEqual(both.map(r => r.status), [200, 200]);
    assert.equal(sent.filter(s => s.url.endsWith('/api/auth/refresh')).length, 1, 'windows that share a lock renew once');
    assert.equal(a.signedOut() + b.signedOut(), 0);
    await a.session.signOut();
    pass('two windows renewing together share one refresh');
  }

  {
    // Without a lock shared by every window, nothing is remembered, so two windows can never spend one credential twice.
    let clock = Date.now();
    const device = memoryStore();
    const unlocked = (stores: ReturnType<typeof newStores>) => client(stores, { lock: undefined, now: () => clock });
    const a = unlocked({ session: memoryStore(), remembered: device });
    assert.equal(a.session.canRemember, false);
    sent.length = 0;
    await a.session.signIn({ ...account, remember: true });
    assert.equal(JSON.parse(sent[0].init.body as string).remember, false, 'Serve is not asked to remember');
    assert.equal(device.values.size, 0, 'nothing is kept on the device');
    const kept = JSON.parse(a.stores.session.values.get(key)!);
    assert.equal(kept.refresh_token, undefined);
    // A credential remembered earlier, when a lock was available, is left alone rather than renewed unguarded.
    const withLock = client({ session: memoryStore(), remembered: device });
    await withLock.session.signIn({ ...account, remember: true });
    const b = unlocked({ session: memoryStore(), remembered: device }), c = unlocked({ session: memoryStore(), remembered: device });
    assert.equal(b.session.hasCredentials(), false);
    clock = Date.parse(JSON.parse(device.values.get(key)!).expires_at) - 30_000;
    sent.length = 0;
    const answers = await Promise.all([a.session.fetch('/api/auth/me'), b.session.fetch('/api/auth/me'), c.session.fetch('/api/auth/me')]);
    assert.deepEqual(answers.map(r => r.status), [200, 401, 401]);
    assert.equal(sent.filter(s => s.url.endsWith('/api/auth/refresh')).length, 0, 'no refresh without a lock');
    clock = Date.now();
    assert.equal((await withLock.session.fetch('/api/auth/me')).status, 200, 'the remembered device was not revoked');
    await withLock.session.signOut(); await a.session.signOut();
    pass('without a shared lock nothing is remembered and no refresh is sent');
  }

  {
    // Another person signs in on this device while a request of the first person is outstanding.
    // The request must not be repeated as the other person.
    const device = memoryStore();
    let held: { release: (response: Response) => void } | null = null, holdNext = false;
    const gated = (url: string, init: RequestInit = {}) => {
      if (holdNext && url.endsWith('/api/company-registry')) { holdNext = false; sent.push({ url, init }); return new Promise<Response>(release => { held = { release }; }); }
      return browserFetch(url, init);
    };
    const first = client({ session: memoryStore(), remembered: device }, { fetch: gated });
    await first.session.signIn({ ...account, remember: true });
    const firstUser = await whoIs(first.session);
    holdNext = true;
    const pending = first.session.fetch('/api/company-registry');
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(held, 'the request is outstanding');

    const other = client({ session: memoryStore(), remembered: device });
    await other.session.signIn({ ...second, remember: true });
    const otherUser = await whoIs(other.session);
    assert.notEqual(otherUser, firstUser);
    const otherPair = device.values.get(key)!;

    sent.length = 0;
    held!.release(new Response(JSON.stringify({ error: 'Sign in required' }), { status: 401, headers: { 'content-type': 'application/json' } }));
    const answer = await pending;
    assert.equal(answer.status, 401, 'the refusal is returned as it is');
    assert.deepEqual(sent, [], 'nothing is sent again: not a refresh, and not the request under the other sign-in');
    assert.equal(first.signedOut(), 1);
    assert.equal(first.session.hasCredentials(), false);
    assert.equal((await first.session.fetch('/api/auth/me')).status, 401, 'the first window does not continue as the other person');
    assert.equal(device.values.get(key), otherPair, 'the other sign-in is left untouched');
    assert.equal(await whoIs(other.session), otherUser);

    // The same in one window: signing in again there does not let an older request continue under the new sign-in.
    const window = client({ session: memoryStore(), remembered: memoryStore() }, { fetch: gated });
    await window.session.signIn(account);
    holdNext = true; held = null;
    const outstanding = window.session.fetch('/api/company-registry');
    await new Promise(resolve => setImmediate(resolve));
    await window.session.signIn(second);
    sent.length = 0;
    held!.release(new Response('{}', { status: 401, headers: { 'content-type': 'application/json' } }));
    assert.equal((await outstanding).status, 401);
    assert.deepEqual(sent, []);
    assert.equal(await whoIs(window.session), otherUser, 'the window itself is the new person');
    await other.session.signOut(); await window.session.signOut();
    pass('a request is never repeated under another person\'s sign-in');
  }

  await startServe();
  {
    // An older renewal is still waiting for Serve when another sign-in takes the device. The newer sign-in must survive.
    let clock = Date.now();
    let gate: { open: () => void } | null = null, holdRefresh = false, refuse = false;
    const slowRefresh = async (url: string, init: RequestInit = {}) => {
      if (!holdRefresh || !url.endsWith('/api/auth/refresh')) return browserFetch(url, init);
      holdRefresh = false;
      const real = await browserFetch(url, init);
      await new Promise<void>(open => { gate = { open }; });
      return refuse ? new Response(JSON.stringify({ error: 'Invalid refresh credential' }), { status: 401, headers: { 'content-type': 'application/json' } }) : real;
    };
    const gateReady = async () => { while (!gate) await new Promise(resolve => setImmediate(resolve)); };
    /** An old window whose renewal is held at Serve, on a fresh device. */
    const heldRenewal = async () => {
      const device = memoryStore();
      const old = client({ session: memoryStore(), remembered: device }, { fetch: slowRefresh, now: () => clock });
      clock = Date.now();
      await old.session.signIn({ ...account, remember: true });
      clock = Date.parse(JSON.parse(device.values.get(key)!).expires_at) - 30_000;
      gate = null; holdRefresh = true;
      const pending = old.session.fetch('/api/auth/me');
      await gateReady();
      return { device, old, pending };
    };

    // Another window signs in through the client: it waits its turn, then its entry is the one that stays.
    {
      const { device, old, pending } = await heldRenewal();
      const newer = client({ session: memoryStore(), remembered: device }, { now: () => clock });
      let signedIn = false;
      const signing = newer.session.signIn({ ...second, remember: true }).then(() => { signedIn = true; });
      await new Promise(resolve => setTimeout(resolve, 150));
      assert.equal(signedIn, false, 'a remembered sign-in waits for the renewal under way');
      gate!.open();
      assert.equal((await pending).status, 200);
      await signing;
      const kept = JSON.parse(device.values.get(key)!);
      clock = Date.now();
      assert.equal(await whoIs(newer.session), await whoIs({ fetch: path => fetch(serve + path, { headers: { authorization: 'Bearer ' + kept.token, origin: clientOrigin } }) }), 'the device holds the newer sign-in');
      const newerUser = await whoIs(newer.session);
      // The old window finds out at its next renewal, and leaves the newer entry alone.
      clock = Date.parse(kept.expires_at) - 30_000;
      const before = device.values.get(key);
      assert.equal((await old.session.fetch('/api/auth/me')).status, 401);
      assert.equal(old.signedOut(), 1);
      assert.equal(device.values.get(key), before);
      clock = Date.now();
      assert.equal(await whoIs(newer.session), newerUser);
      await newer.session.signOut();
    }

    // The device's entry is replaced without the lock (a window that could not take it). Publication is checked again.
    for (const refused of [false, true]) {
      const { device, old, pending } = await heldRenewal();
      // A window that does not share the lock, so it cannot wait its turn.
      const elsewhere = client({ session: memoryStore(), remembered: memoryStore() }, { lock: (name: string, run: () => Promise<void>) => run() });
      await elsewhere.session.signIn({ ...second, remember: true });
      const replacement = elsewhere.stores.remembered.values.get(key)!;
      device.setItem(key, replacement);
      refuse = refused;
      gate!.open();
      assert.equal((await pending).status, 401, 'the old window does not continue');
      refuse = false;
      assert.equal(device.values.get(key), replacement, refused ? 'a refused renewal does not remove the newer entry' : 'a finished renewal does not overwrite the newer entry');
      assert.equal(old.signedOut(), 1);
      assert.equal(old.session.hasCredentials(), false);
      clock = Date.now();
      const taken = client({ session: memoryStore(), remembered: device });
      assert.equal(await whoIs(taken.session), await whoIs(elsewhere.session), 'the newer credentials still work');
      await elsewhere.session.signOut();
    }
    pass('an older renewal never overwrites or removes a newer sign-in on the device');
  }

  {
    // Cookie mode: Serve hosts the client. The browser holds the cookie; the client holds nothing.
    const requests: { url: string; init: RequestInit }[] = [];
    const stores = { session: memoryStore(), remembered: memoryStore() };
    const session = createSession({ stores, fetch: async (url: string, init: RequestInit = {}) => {
      requests.push({ url, init });
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    } });
    assert.equal(session.mode, 'cookie');
    assert.equal(session.hasCredentials(), null);
    assert.deepEqual(await session.signIn({ login: 'a', password: 'b', remember: true }), { remembered: null });
    assert.equal(requests[0].url, '/api/auth/login');
    assert.deepEqual(JSON.parse(requests[0].init.body as string), { login: 'a', password: 'b', remember: true });
    assert.equal(requests[0].init.credentials, 'same-origin');
    await session.fetch('/api/state', { headers: { 'X-Headcount-User': '1' } });
    assert.deepEqual(requests[1], { url: '/api/state', init: { headers: { 'X-Headcount-User': '1' } } });
    assert.equal(stores.session.values.size + stores.remembered.values.size, 0);
    pass('cookie mode sends same-origin requests and stores no credential');
  }

  {
    // Long waits pass a hundred times as fast here.
    const wait = globalThis.setTimeout;
    globalThis.setTimeout = ((run: () => void, ms = 0) => wait(run, ms >= 5000 ? ms / 100 : ms)) as typeof setTimeout;
    try {
      const never = (signal?: AbortSignal | null) => new Promise<never>((_, fail) => signal?.addEventListener('abort', () => fail(signal.reason)));
      // The connection stays open, with nothing said, or with an answer begun and never finished.
      const mute = (_: string, { signal }: RequestInit) => never(signal);
      const halting = (status = 200) => async (_: string, { signal }: RequestInit) => new Response(new ReadableStream({
        start(body) { body.enqueue(new TextEncoder().encode('{')); signal?.addEventListener('abort', () => body.error(signal.reason)); } }), { status });
      const to = (fetch: unknown, origin = 'https://serve.example', stores = newStores()) => createSession({ fetch, origin, stores, lock, newId: () => 'id' } as Parameters<typeof createSession>[0]);
      const silent = { bootstrapped: true, remember_allowed: true, silent: true };
      const noAnswer = (error: unknown) => error instanceof SignInFailed && error.status === 0;
      // A server reached without the proxy before it answers with an empty 404 and no word of what it is.
      const empty = async () => new Response(null, { status: 404 }), notFound = async () => Response.json({ error: 'Not found' }, { status: 404 });
      // One behind a proxy that says so for it, with a page of its own.
      for (const status of [502, 520, 524]) {
        const page = async () => new Response('<!doctype html><title>error</title>', { status, headers: { 'content-type': 'text/html' } });
        assert.deepEqual(await to(page).status(), silent);
        await assert.rejects(to(page).signIn({ login: 'ada', password: 'x' }), noAnswer);
      }
      assert.deepEqual(await to(empty).status(), silent);
      await assert.rejects(to(empty).signIn({ login: 'ada', password: 'x' }), noAnswer);
      await assert.rejects(to(notFound).status(), /Not found/);
      await assert.rejects(to(notFound).signIn({ login: 'ada', password: 'x' }), (error: unknown) => error instanceof SignInFailed && error.status === 404);
      for (const stalls of [mute, halting(), halting(401)]) {
        assert.deepEqual(await to(stalls).status(), silent);
        await assert.rejects(to(stalls, 'http://127.0.0.1:9').status(), NoAnswer, 'only one with an https address may be silent');
        await assert.rejects(to(stalls).signIn({ login: 'ada', password: 'x', remember: true }), noAnswer);
      }
      // A sign-in due for renewal: what was asked goes on with the one that is held, which is kept.
      for (const stalls of [mute, halting()]) {
        const stores = newStores(), held = { token: 'old', refresh_token: 'r', sign_in: 'one', expires_at: new Date(Date.now() + 1000).toISOString() };
        stores.remembered.setItem(credentialsKey('https://serve.example'), JSON.stringify(held));
        const session = to((url: string, init: RequestInit) => url.endsWith('/refresh') ? stalls(url, init) : Promise.resolve(Response.json(init.headers)), undefined, stores);
        assert.deepEqual(await (await session.fetch('/api/x')).json(), { authorization: 'Bearer old' });
        assert.deepEqual(JSON.parse(stores.remembered.values.get(credentialsKey('https://serve.example'))!), held);
        const parting = to(mute, undefined, stores);
        await parting.signOut();
        assert.equal(parting.hasCredentials(), false);
        assert.equal(stores.remembered.values.size, 0);
      }
    } finally { globalThis.setTimeout = wait; }
    pass('a server that never answers is not waited for without end');
  }
} finally {
  if (before === undefined) delete process.env.HARNESS_ALLOWED_ORIGINS; else process.env.HARNESS_ALLOWED_ORIGINS = before;
  await web?.close();
  h.db.raw.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
