// One signed-in person working in one company: the pieces of the core, put together.
// A user interface makes one of these after sign-in and uses `api` for everything it asks of Serve.
import { createApi, createTransport } from './api.js';
import { companyApiBase, companyPageHref } from './company.js';
import { createReader } from './http.js';
import { loadServeAccount, userHeaders, userStorageKey } from './identity.js';
import { createLive } from './live.js';
import { createLocalMemory, localMemoryKey } from './local-memory.js';
import { moveKept, placeOf } from './place.js';
import { createWriteJournal } from './write-journal.js';

/**
 * The key of a name under which something is kept on this device for `user` of `server`, whatever the company; see
 * createCompanyClient for `server` and `where`. It is the key of its `memory` for such a name.
 */
export const keptKey = ({ user, server, where }) => localMemoryKey(userStorageKey(user, placeOf({ id: server?.id, origin: where })), null);

/**
 * session: from createSession, already signed in. company: its id, or null for a Serve with a single unregistered company.
 * storage: lasting key-value storage for the journal and the person's local memory. windowStorage: the same for this window only. newId: gives a unique id.
 * hrefFor(company, route): where a person opens a journal entry to check it; defaults to Serve's own page addresses.
 * live: a createLive() to share between companies; one is made when left out.
 * onJournalChange runs whenever unresolved changes may show differently. onSignedOut runs when Serve refuses the session.
 * signal: gives up making it; what the client asks later is not bound to it. Throws SignInRequired when nobody is signed in.
 *
 * What is kept on the device is kept for the server it belongs to; see core/place.js. where: the address of the server as this
 * device reaches it, which is its place while it gives no ID. companyKey: what tells the company from every other of the
 * server for good, where the server gives that; its id otherwise. mine: the start of the names of the memory that the
 * interface keeps, as "workspace:". inherits: what was kept under those names before servers were told apart is this
 * address's, as the device used no other server then. It goes to the place of the address, and so is a server's own
 * only while that server gives no ID.
 */
export async function createCompanyClient({ session, company = null, companyKey = company, where = '', mine = '', inherits = false, storage, windowStorage = null, newId, live = createLive(), hrefFor = companyPageHref, onJournalChange = () => {}, onSignedOut = () => {}, signal }) {
  const { user, server } = await loadServeAccount(path => session.fetch(path, { signal }));
  const byAddress = placeOf({ origin: where }), place = placeOf({ id: server?.id, origin: where }), stores = [storage, windowStorage];
  const headers = userHeaders(user), base = companyApiBase(company), ownKey = userStorageKey(user, place);
  const keptOf = at => localMemoryKey(userStorageKey(user, at), companyKey)(mine);
  if (inherits) for (const store of stores) moveKept(store, keptOf(''), keptOf(byAddress));
  const memory = createLocalMemory({ storage, keyFor: localMemoryKey(ownKey, companyKey) });
  const reader = createReader({ fetch: session.fetch, base, headers, onUnauthorized: onSignedOut });
  const journal = createWriteJournal({ storage, key: ownKey('headcount.writes'), pageId: newId(), newId, fetch: session.fetch, headers, company, hrefFor,
    onChange: onJournalChange, onUnauthorized: onSignedOut });
  // After a change succeeds, everything on screen is read again at once instead of waiting for its timer.
  const scope = (company ?? '') + '/';
  const transport = createTransport({ reader, journal, base });
  const thenRefresh = send => async (...args) => { const result = await send(...args); live.invalidate(scope); return result; };
  const api = createApi({ ...transport, change: thenRefresh(transport.change), run: thenRefresh(transport.run) });
  const watching = (name, load, every) => live.watch(scope + name, load, { every });
  return {
    user, company, base,
    /** The server: { id, name }, or null for one from before servers had IDs. */
    server,
    /** Everything asked of Serve, by name. */
    api,
    /**
     * Live values a view subscribes to; see core/live.js. Each call with the same arguments gives the same value.
     * Use `custom` for anything not listed, with a name that tells its arguments apart.
     */
    watch: {
      /** Without those who have retired, who are most of a company that has run for long. */
      state: () => watching('state', signal => api.state(signal, { retired: false }), 3000),
      decisions: () => watching('decisions', signal => api.attention.decisions(signal), 2500),
      inbox: ({ collaborationsOnly = false } = {}) => watching('inbox:' + collaborationsOnly, signal => api.attention.inbox({ collaborationsOnly }, signal), 2500),
      conversations: filter => watching('conversations:' + JSON.stringify(filter ?? {}), signal => api.conversations.page(filter, signal), 5000),
      conversation: (id, window) => watching(`conversation:${id}:${JSON.stringify(window ?? {})}`, signal => api.conversations.get(id, window, signal), 2500),
      staff: handle => watching('staff:' + handle, signal => api.staff.get(handle, signal), 2500),
      staffProgress: handle => watching('staff-progress:' + handle, signal => api.staff.progress(handle, signal), 2500),
      staffActivity: handle => watching('staff-activity:' + handle, signal => api.staff.activity(handle, {}, signal), 2500),
      session: id => watching('session:' + id, signal => api.sessions.get(id, signal), 2500),
      sessionLog: (id, options) => watching(`session-log:${id}:${JSON.stringify(options ?? {})}`, signal => api.sessions.log(id, options, signal), 2500),
      sessionRecord: (id, options) => watching(`session-record:${id}:${JSON.stringify(options ?? {})}`, signal => api.sessions.record(id, options, signal), 2500),
      tickets: filter => watching('tickets:' + JSON.stringify(filter ?? {}), signal => api.tickets.list(filter, signal), 10000),
      ticket: id => watching('ticket:' + id, signal => api.tickets.get(id, signal), 4000),
      projects: () => watching('projects', signal => api.projects.list(signal), 10000),
      stoppages: () => watching('stoppages', signal => api.host.stoppages(signal), 5000),
      projectForge: slug => watching('project-forge:' + slug, signal => api.forge.project(slug, signal), 10000),
      custom: (name, load, every) => watching('custom:' + name, load, every),
    },
    /** The live values themselves: `pause` while the window is hidden, `resume` when it shows again. */
    live,
    /** Changes whose outcome is not known yet; see core/write-journal.js. */
    journal,
    /** Small values remembered on this device for this person and company. */
    memory,
    /** The same, for this window only: a reload leaves it, and no other window sees or changes it. */
    windowMemory: createLocalMemory({ storage: windowStorage, keyFor: localMemoryKey(ownKey, companyKey) }),
    /** The session's fetch for a path under this company, for binary content such as attachments. */
    fetchFile: (path, init = {}) => session.fetch(base + path, { ...init, headers: { ...headers, ...init.headers } }),
  };
}
