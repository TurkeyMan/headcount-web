// The write journal: every change sent to the server is recorded in browser storage first, so an
// outcome that was never learned is shown to the user instead of being lost or silently repeated.
//
// - A write is sent only after its pending entry is stored and read back. If the journal cannot be
//   written, or the stored journal is unreadable, the write is refused before sending and nothing changes.
// - The entry is removed only after the complete acknowledgement is read, parsed and judged a definite outcome.
// - Anything else (network error, cut-off or malformed body, server fault, or the page being left) leaves
//   an unknown outcome bound to the company it was sent in. It is never retried, completed or released
//   automatically. If even marking it unknown fails, the pending entry still shows as unknown.
//
// The journal is shared by every page of this user on this origin.

/** A pending entry written by another page counts as unknown once it is this old. */
export const STALE_PENDING_MS = 120_000;

/** Up to two identifying values from a tool's arguments, for the description of a write. */
export const writeRefs = args => ['ticket', 'session', 'conversation', 'slug', 'handle', 'project', 'position']
  .map(name => args?.[name]).filter(value => typeof value === 'string' || typeof value === 'number').slice(0, 2).join(' ');

// Judging an acknowledgement: 'ok', 'refused' (a definite no from the server) or 'unknown'.
/** A tool replies {ok:true,result} or, refused by the server, {ok:false,error} with a 4xx status. */
export const acceptTool = (response, json) =>
  json && typeof json === 'object' && typeof json.ok === 'boolean' && (json.ok ? response.ok : response.status >= 400 && response.status < 500)
    ? (json.ok ? 'ok' : 'refused') : 'unknown';
/** A plain route replies with any JSON body on success, or {ok:false} with a 4xx status when refused. */
export const acceptRoute = (response, json) =>
  response.ok && json !== undefined ? 'ok' : response.status >= 400 && response.status < 500 && json?.ok === false ? 'refused' : 'unknown';

/**
 * storage: getItem/setItem. key: where the journal lives. pageId: identifies this page among the user's pages.
 * company: the company this page writes to, or null. hrefFor(company, route): where a user checks an entry.
 * onChange runs whenever the journal may show differently. onUnauthorized runs when the session has ended.
 */
export function createWriteJournal({ storage, key, pageId, newId, fetch, headers, company, hrefFor, onChange = () => {}, onUnauthorized = () => {} }) {
  const inFlight = new Map();

  /** Throws when storage is unavailable or the stored journal is damaged; never treats either as an empty history. */
  function read() {
    let raw;
    try { raw = storage.getItem(key); } catch { throw new Error('browser storage is unavailable'); }
    if (raw == null) return [];
    let rows; try { rows = JSON.parse(raw); } catch { rows = null; }
    if (!Array.isArray(rows)) throw new Error('the stored change log is damaged (left untouched)');
    return rows;
  }
  function write(change) { storage.setItem(key, JSON.stringify(change(read()))); }
  function tryWrite(change) { try { write(change); return true; } catch { return false; } finally { onChange(); } }

  const entryHref = row => hrefFor(row.company, row.route || '');

  /**
   * Sends one write. accept judges the acknowledgement. recoveryRoute is where the user can check the
   * result; draftOwner names the draft (dm:<handle>, conv:C-n) whose composers stay locked while this
   * entry is unresolved. Resolves with the reply; throws the server's refusal, with the code the server gave
   * it if any, or an error with code 'OUTCOME_UNKNOWN' and the journal entry's id and href.
   */
  async function send(url, body, what, accept, recoveryRoute = '', draftOwner) {
    const id = newId();
    try {
      write(rows => [...rows, { id, page: pageId, state: 'pending', company, what, route: recoveryRoute, at: new Date().toISOString(), ...(draftOwner ? { draft: draftOwner } : {}) }]);
      if (!read().some(row => row.id === id)) throw new Error('the entry did not persist');
    } catch (error) {
      onChange();
      throw new Error(`Not sent: this change could not be recorded first (${error.message}). Nothing was changed.`);
    }
    let settled; inFlight.set(id, new Promise(resolve => { settled = resolve; }));
    const unknown = () => {
      tryWrite(rows => rows.map(row => row.id === id ? { ...row, state: 'unknown' } : row));
      return Object.assign(new Error(`Outcome unknown: ${what}. It was not resent; check before trying again.`),
        { code: 'OUTCOME_UNKNOWN', journal: { id, href: hrefFor(company, recoveryRoute || '') } });
    };
    try {
      let response, json;
      try {
        response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
        json = JSON.parse(await response.text());
      } catch { throw unknown(); }
      const outcome = accept(response, json);
      if (outcome === 'unknown') throw unknown();
      tryWrite(rows => rows.filter(row => row.id !== id));   // if this fails the entry stays and shows as unknown
      if (response.status === 401) onUnauthorized();
      if (outcome === 'refused') throw Object.assign(new Error(json.error || response.statusText), json.code ? { code: json.code } : {});
      return json;
    } finally { inFlight.delete(id); settled(); onChange(); }
  }

  return {
    key, pageId, read, tryWrite, send, entryHref,
    hasInFlight: () => inFlight.size > 0,
    isInFlight: id => inFlight.has(id),
    /** The entries to show the user as unknown: marked so, or pending with no request still running for them. */
    unresolved(rows = read(), now = Date.now()) {
      return rows.filter(row => row.state === 'unknown' ||
        (row.page === pageId ? !inFlight.has(row.id) : now - Date.parse(row.at) > STALE_PENDING_MS));
    },
    /** Removes exactly this entry; true only when a readable journal no longer holds it. Never resends. */
    dismiss(id) {
      tryWrite(rows => rows.filter(row => row.id !== id));
      try { return !read().some(row => row.id === id); } catch { return false; }
    },
    /** Leaving the page cannot learn an outcome: whatever this page still has in flight becomes unknown. */
    abandonInFlight() {
      if (inFlight.size) tryWrite(rows => rows.map(row => row.page === pageId && row.state === 'pending' ? { ...row, state: 'unknown' } : row));
    },
    /** Waits a bounded time for in-flight writes; anything still pending is left as unknown, never as failed. */
    async settle(ms = 10_000) {
      if (!inFlight.size) return;
      await Promise.race([Promise.allSettled([...inFlight.values()]), new Promise(resolve => setTimeout(resolve, ms))]);
    },
  };
}
