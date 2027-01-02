// What a company still has, of the things a kept workspace names, for who is signed in now. Each is asked of the
// server as the view of it asks first, so it is the server that says what is there and what this sign-in may read.
import { companyApiBase } from '../../core/company.js';
import { createReader } from '../../core/http.js';
import { userHeaders } from '../../core/identity.js';
import { pathOf } from '../address.js';
import { followed, pullName } from './pull.js';
import { burnScope } from './spend.js';

const enc = encodeURIComponent, PAGES = { limits: 'accounts', stopped: 'stoppages', notices: 'inbox' };
/** What the view of an address asks first: [path] for a read, [path, body] for one asked as a tool. Null for what no address can name. */
function askOf(address) {
  if (typeof address !== 'string' || pathOf(address) === null) return null;
  const cut = address.indexOf('/'), kind = address.slice(0, cut), id = address.slice(cut + 1);
  if (kind === 'chat') return [id[0] === '@' ? 'staff/' + enc(id.slice(1)) : 'conversation/' + enc(id)];
  if (kind === 'ticket') return ['ticket/' + enc(id)];
  if (kind === 'kb') return ['tool/kb_read', { slug: 'kb:' + id }];
  if (kind === 'decision') return ['tool/decision_get', { request: id }];
  if (kind === 'pr') { const { repo, number } = pullName(id); return ['tool/pr_get', { pr: `https://github.com/${repo}/pull/${number}` }]; }
  if (kind === 'cost') return ['burn?' + new URLSearchParams({ ...burnScope(id), window: '24h' })];
  return [PAGES[kind]];
}

/** The server no longer takes the sign-in it is asked with. Nothing is known of what is there, and nothing is to be brought. */
export class NotAsked extends Error {
  constructor() { super('The sign-in has changed. Open the copy again.'); }
}

/**
 * What the company has now, for the account, of `addresses`: { there, unsure }, two Sets. fetch: that of the session.
 * user: the number of the account, sent with each request so that one made after the sign-in changed is refused.
 * company: its id now.
 *
 * `there` are those the server answered for. What it refused in its own words, as a thing that is not there or not this
 * person's to read, is in neither set. `unsure` are those it said nothing certain of: it was not reached, it failed or
 * was too busy, or GitHub did not tell of a pull request within `within` ms. Those may be there, and are to be asked of
 * again. Throws NotAsked where the server does not take the sign-in.
 */
export async function thereIn({ fetch, user, company, addresses, within = 30_000, wait }) {
  const reader = createReader({ fetch, base: companyApiBase(company), headers: userHeaders(user) });
  // What the server answers: { value }, null for what it refuses in its own words, and undefined where it said nothing certain.
  const asked = async ([path, body]) => {
    const got = await reader.request(path, { body }).catch(() => null);
    if (!got) return undefined;
    const { response, json } = got;
    if (response.status === 401) throw new NotAsked();
    if (response.status === 408 || response.status === 429 || response.status >= 500) return undefined;
    if (!response.ok) return null;
    return body === undefined ? { value: json } : json?.ok === true ? { value: json.result } : null;
  };
  /** True for what is there, false for what the server refused, null for what is not known. */
  async function has(address) {
    const ask = askOf(address);
    if (!ask) return false;
    const first = await asked(ask);
    if (!first) return first === null ? false : null;
    if (!address.startsWith('pr/')) return true;
    // GitHub is asked, which the server does not wait for: the read is followed to its end, as the tab does. One that
    // failed or did not end in time tells nothing: GitHub may answer the next time.
    const told = await followed(first.value, async operation => (await asked(['tool/forge_artifact_status', { operation }]))?.value ?? { status: 'failed' }, { within, ...(wait ? { wait } : {}) });
    return told?.status === 'failed' || told?.status === 'pending' ? null : true;
  }
  // A few at a time, so that a long list does not crowd the server.
  const all = [...new Set(addresses)], there = new Set(), unsure = new Set();
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(6, all.length) }, async () => {
    while (next < all.length) { const address = all[next++], said = await has(address); if (said) there.add(address); else if (said === null) unsure.add(address); }
  }));
  return { there, unsure };
}
