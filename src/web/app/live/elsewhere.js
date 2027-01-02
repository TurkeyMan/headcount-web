// The companies of the other servers a person uses from this page, for the one list that leads to any of them.
// Each server is asked with its own sign-in and nothing else, and one this browser holds no sign-in for is asked nothing.
// What a server said, it said to one sign-in: it is shown while that sign-in is the one held, and to no other.
import { loadCompanyRegistry } from '../../core/company.js';
import { loadServeAccount, userHeaders } from '../../core/identity.js';
import { within } from '../../core/session.js';

/**
 * How long to wait for a server; how long what it said is fresh; after how long it is not shown at all; and how long a
 * list about to open waits for servers to say it anew.
 */
const READ_MS = 15_000, FRESH_MS = 30_000, STALE_MS = 5 * 60_000, OPEN_MS = 1000;

/**
 * servers: the addresses of the other servers. sessionOf(origin): a session for one, with whatever sign-in this browser
 * holds for it now; it is made anew each time, so that a sign-in ended or replaced in another tab is seen. now: the
 * time. wait(ms): a promise done after that long.
 *
 * Gives { known(), look(), ready() }. known() is what the list shows now: [{ origin, name, companies }] for every server,
 * where `companies` are those the person may open there, each { id, name }, and `name` is the one the server gives itself,
 * or null. A server has none where it has no sign-in here, refused or did not answer, was not asked for a while, or was
 * asked with another sign-in than the one held now: no company is named that may not be this person's.
 * The Serve that hosts the page is asked with the browser's cookie, and nothing tells this page that another tab signed
 * somebody else in with it, or out. What it said is therefore never shown from what is kept: only as its answer to a
 * list about to open.
 * look() asks every server now, and is done when each has answered or has been given up on. ready() is for a list about
 * to open: null where all that is kept is fresh and known() is what to show; else a promise of what to show, done when
 * the servers that were due have answered, or after a moment. The hosting Serve is always due, is asked after the list
 * was asked for, and is in it only where it answered in that time.
 */
export function otherCompanies({ servers, sessionOf, now = () => Date.now(), wait = ms => new Promise(done => setTimeout(done, ms)) }) {
  // Of each server: what it said last, when it was asked last, the question under way, and whether it is to be asked again.
  const all = new Map(servers.map(origin => [origin, { has: null, at: -Infinity, asking: null, due: false }]));
  /** Whether a server is asked with the browser's cookie, so that only the server knows who is signed in. */
  const byCookie = origin => sessionOf(origin).hasCredentials() === null;
  /** Whether the sign-in held for a server now is the one called `by`. */
  const holds = (origin, by) => { const session = sessionOf(origin); return session.hasCredentials() !== false && session.heldSignIn() === by; };
  async function read(origin) {
    const session = sessionOf(origin);
    // Only the Serve that hosts the page is asked without a sign-in held here: its cookie is the browser's to send.
    if (session.hasCredentials() === false) return null;
    const by = session.heldSignIn();
    return within(READ_MS, async signal => {
      const get = (path, init) => session.fetch(path, { ...init, signal });
      // Who is signed in is asked first: the server says there which one it is, and another than the sign-in was made with gets nothing more.
      const account = await loadServeAccount(get);
      // The companies are asked for as that person, so a server where somebody else is signed in by then refuses.
      const said = await loadCompanyRegistry({ fetch: get, headers: userHeaders(account.user) });
      if (said.unauthorized || said.failed || !Array.isArray(said.companies)) return null;
      return { by, name: account.server?.name || null, companies: said.companies.map(({ id, name }) => ({ id, name })) };
    });
  }
  const ask = origin => {
    const one = all.get(origin);
    return one.asking ??= read(origin).catch(() => null).then(has => {
      // An answer to a sign-in that ended or was replaced meanwhile is nobody's here. It is dropped, and the server is asked again.
      const theirs = has !== null && holds(origin, has.by);
      Object.assign(one, { has: theirs ? has : null, at: now(), asking: null, due: has !== null && !theirs });
    });
  };
  const fresh = one => !one.due && now() - one.at <= FRESH_MS;
  /** What the list shows of a server. `answered`: it has answered a list that was about to open, which is now. */
  const shown = (origin, answered) => {
    const { has, at } = all.get(origin), is = has !== null && holds(origin, has.by) && (byCookie(origin) ? answered : now() - at <= STALE_MS);
    return { origin, name: is ? has.name : null, companies: is ? has.companies : [] };
  };
  return {
    known: () => servers.map(origin => shown(origin, false)),
    look: () => Promise.all(servers.map(ask)).then(() => {}),
    ready() {
      const due = servers.filter(origin => byCookie(origin) || !fresh(all.get(origin)));
      if (!due.length) return null;
      const answered = new Set();
      // A question to the hosting Serve that was under way may be from before somebody else signed in: it is asked once more.
      const anew = origin => byCookie(origin) ? Promise.resolve(all.get(origin).asking).then(() => ask(origin)) : ask(origin);
      return Promise.race([Promise.all(due.map(origin => anew(origin).then(() => answered.add(origin)))), wait(OPEN_MS)]).then(() => servers.map(origin => shown(origin, answered.has(origin))));
    },
  };
}
