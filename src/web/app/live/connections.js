// The companies a person can open on the other servers this browser is signed in to, for asking one of them for access
// and for reading a server's own record of a request. Each server is asked with its own sign-in and nothing else.
//
// A connection is chosen once, by the person, and holds from then on what it was chosen with: the address, the sign-in,
// the server's ID and the company's. Whatever is asked over it is asked under that sign-in or not at all, and nothing a
// server answers leads to another address.
import { companyApiBase, loadCompanyRegistry } from '../../core/company.js';
import { loadServeAccount, userHeaders } from '../../core/identity.js';
import { within } from '../../core/session.js';

const READ_MS = 15_000;

/** The sign-in a connection was chosen with is no longer the one held for its server. Nothing more is asked over it. */
export class Unbound extends Error {
  constructor(host) { super(`Your sign-in to ${host} is no longer the one this was begun with. Nothing more was sent. Begin again.`); }
}

/**
 * servers: the addresses of the other servers. sessionOf(origin): a session for one, with whatever sign-in this browser
 * holds for it now. hostOf(origin): what a person calls that address. own: the ID of the server of the page, which no
 * other may go by.
 *
 * Gives { list(), at(connection) }.
 *
 * list() asks every server the browser holds a sign-in for who is signed in and which companies are theirs, and gives
 * { companies, twice }. `companies` are connections: { origin, host, signIn, user, server: { id, name }, company: { id,
 * name, uid } }. A server that gives no ID, or no lasting ID for a company, has none: such a one can neither ask nor be
 * asked. `twice` are the hosts of servers that go by an ID another one here has too, the page's own among them: it
 * cannot be told which is meant, so none of them is offered.
 *
 * at(connection) gives { record(request), deliver(record), bound() }: that company's own record of a request, and laying
 * a record before it. Both throw Unbound where the sign-in is no longer the one the connection was chosen with, before
 * asking and after. What the server refuses is thrown in its words, with its `code`. bound() says, without asking
 * anything, whether that sign-in is still the one held: what was read over a connection is good only while it is.
 */
export function connections({ servers, sessionOf, hostOf, own = null }) {
  const held = (origin, by) => { const session = sessionOf(origin); return session.hasCredentials() !== false && session.heldSignIn() === by; };

  async function read(origin) {
    const session = sessionOf(origin);
    if (session.hasCredentials() === false) return null;
    const signIn = session.heldSignIn();
    const said = await within(READ_MS, async signal => {
      const get = (path, init) => session.fetch(path, { ...init, signal });
      const account = await loadServeAccount(get);
      if (!account.server) return null;
      const registry = await loadCompanyRegistry({ fetch: get, headers: userHeaders(account.user) });
      if (registry.unauthorized || registry.failed || !Array.isArray(registry.companies)) return null;
      return { account, companies: registry.companies };
    }).catch(() => null);
    if (!said || !held(origin, signIn)) return null;
    const { account: { user, server }, companies } = said;
    return { id: server.id, host: hostOf(origin), companies: companies.filter(one => typeof one?.uid === 'string' && one.uid !== '')
      .map(({ id, name, uid }) => ({ origin, host: hostOf(origin), signIn, user, server, company: { id, name, uid } })) };
  }

  async function asked(to, path, body) {
    const bound = () => held(to.origin, to.signIn);
    if (!bound()) throw new Unbound(to.host);
    const headers = userHeaders(to.user);
    const { response, json } = await within(READ_MS, async signal => {
      const response = await sessionOf(to.origin).fetch(companyApiBase(to.company.id) + path, body === undefined ? { headers, signal }
        : { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
      return { response, json: await response.json().catch(() => null) };
    });
    if (!bound() || response.status === 401) throw new Unbound(to.host);
    if (!response.ok) throw Object.assign(new Error(json?.error || response.statusText || 'The server refused.'), { status: response.status, ...(json?.code ? { code: json.code } : {}) });
    return json;
  }

  return {
    async list() {
      const found = (await Promise.all(servers.map(read))).filter(Boolean);
      const twice = id => id === own || found.filter(one => one.id === id).length > 1;
      return { companies: found.filter(one => !twice(one.id)).flatMap(one => one.companies), twice: found.filter(one => twice(one.id)).map(one => one.host) };
    },
    at: to => ({
      record: request => asked(to, 'access/' + encodeURIComponent(request)),
      deliver: record => asked(to, 'access/deliver', { record }),
      bound: () => held(to.origin, to.signIn),
    }),
  };
}
