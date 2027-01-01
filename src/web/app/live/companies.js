// The companies of one Serve: which this person may open, and adding another, for an administrator of a server that can take one in.
import { loadCompanyRegistry } from '../../core/company.js';
import { loadServeUser, SignInRequired, userHeaders } from '../../core/identity.js';
import { within } from '../../core/session.js';
import { asks } from './ask.js';

/** How long to wait for a reading, and for a company to be made. */
const READ_MS = 15_000, MAKE_MS = 60_000;
/** Whether a request failed without the server having said anything of it. */
const unheard = error => !error.status || [502, 503, 504].includes(error.status);

/** fetch: that of the session. */
export function serverCompanies(fetch) {
  const ask = asks(fetch);
  /** Those this person may open, each { id, name }. None is an answer: they have no company here. It throws where the server did not say. */
  const list = () => within(READ_MS, async signal => {
    const get = (path, init) => fetch(path, { ...init, signal });
    const said = await loadCompanyRegistry({ fetch: get, headers: userHeaders(await loadServeUser(get)) });
    if (said.unauthorized) throw new SignInRequired();
    if (said.failed || !Array.isArray(said.companies)) throw new Error('The server did not say which companies you may open.');
    return said.companies;
  });
  /** Whether this person is an administrator of this server: { adds }, whether they may add a company to it, or null for one who is not. An older server does not say that it takes one, and cannot. */
  const administers = () => within(READ_MS, signal => ask('/api/serve/admin', {}, signal)).then(said => ({ adds: said.adds_companies === true }), () => null);
  return {
    list,
    /** What this person signs in with, or '' where the server does not say. */
    username: () => within(READ_MS, signal => fetch('/api/auth/me', { signal })).then(answer => answer.ok ? answer.json() : {}).then(me => typeof me.username === 'string' ? me.username : '', () => ''),
    administers,
    /** Whether this person may add a company to this server. */
    mayAdd: () => administers().then(admin => Boolean(admin?.adds)),
    /**
     * Adds one, with this person as `handle` in it, and gives { companies, made }: all they may open now, and the id of the
     * new one. Without an answer that can be used it is not known whether it was made, and asking again would make a second.
     * What is thrown then has `companies` as they are now and `found`, those of them that have this name and were not there
     * before. One may be of this request or of another, as from a second tab, so it is for the person to say.
     */
    async add({ name, handle }) {
      // A list that could not be read would tell nothing later of what was made.
      const before = await list().catch(() => null);
      if (!before) throw new Error('The server does not answer. Nothing was added.');
      let id = null;
      try { ({ id } = await within(MAKE_MS, signal => ask('/api/serve/admin/companies', { name, handle }, signal))); }
      catch (error) { if (!unheard(error)) throw error; }
      const now = await list().catch(() => []);
      if (typeof id === 'string' && id) return { companies: now.some(one => one.id === id) ? now : [...before, { id, name }], made: id };
      throw Object.assign(new Error('The answer was lost.'), { code: 'OUTCOME_UNKNOWN', companies: now, found: now.filter(one => one.name === name && !before.some(old => old.id === one.id)) });
    },
  };
}
