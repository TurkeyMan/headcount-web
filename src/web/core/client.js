// One signed-in person working in one company: the pieces of the core, put together.
// A user interface makes one of these after sign-in and uses `api` for everything it asks of Serve.
import { createApi, createTransport } from './api.js';
import { companyApiBase, companyPageHref } from './company.js';
import { createReader } from './http.js';
import { loadServeUser, userHeaders, userStorageKey } from './identity.js';
import { createLocalMemory, localMemoryKey } from './local-memory.js';
import { createWriteJournal } from './write-journal.js';

/**
 * session: from createSession, already signed in. company: its id, or null for a Serve with a single unregistered company.
 * storage: lasting key-value storage for the journal and the person's local memory. newId: gives a unique id.
 * hrefFor(company, route): where a person opens a journal entry to check it; defaults to Serve's own page addresses.
 * onJournalChange runs whenever unresolved changes may show differently. onSignedOut runs when Serve refuses the session.
 * Throws SignInRequired when nobody is signed in.
 */
export async function createCompanyClient({ session, company = null, storage, newId, hrefFor = companyPageHref, onJournalChange = () => {}, onSignedOut = () => {} }) {
  const user = await loadServeUser(session.fetch);
  const headers = userHeaders(user), base = companyApiBase(company), ownKey = userStorageKey(user);
  const reader = createReader({ fetch: session.fetch, base, headers, onUnauthorized: onSignedOut });
  const journal = createWriteJournal({ storage, key: ownKey('headcount.writes'), pageId: newId(), newId, fetch: session.fetch, headers, company, hrefFor,
    onChange: onJournalChange, onUnauthorized: onSignedOut });
  return {
    user, company, base,
    /** Everything asked of Serve, by name. */
    api: createApi(createTransport({ reader, journal, base })),
    /** Changes whose outcome is not known yet; see core/write-journal.js. */
    journal,
    /** Small values remembered on this device for this person and company. */
    memory: createLocalMemory({ storage, keyFor: localMemoryKey(ownKey, company) }),
    /** The session's fetch for a path under this company, for binary content such as attachments. */
    fetchFile: (path, init = {}) => session.fetch(base + path, { ...init, headers: { ...headers, ...init.headers } }),
  };
}
