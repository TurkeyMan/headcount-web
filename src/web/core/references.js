// References to records: tickets (T-12), conversations (C-5, C-5:812 for one message), decisions (D-3),
// knowledge base articles (kb:slug) and people (@handle).

/** Exactly one reference and nothing else. */
export const REFERENCE = /^(?:T-\d+|C-\d+(?::[1-9]\d*)?|D-\d+|kb:[a-z0-9-]+|@[a-z0-9][a-z0-9_-]*)$/;

/**
 * The address a link in stored text may point to, or null when it may not be followed: a reference
 * (resolved by refHref), http(s), mailto or an in-page anchor. Stored text is untrusted.
 */
export function safeHref(url, refHref) {
  const u = String(url).trim();
  if (REFERENCE.test(u)) return refHref ? refHref(u) : null;
  if (/^(?:https?:\/\/|mailto:)/i.test(u) || u.startsWith('#')) return u;
  return null;
}

/** Labels for refs the page was not given: `load(refs)` answers with an object keyed by ref (see the server's
 *  ref-labels route). A link built before its label is known is passed to `track(ref, node, update)` and is updated
 *  when the label arrives, so text can render at once and fill in. Labels are kept for `ttl` ms. A failed load
 *  leaves the plain link as it is. */
export function createRefLabels(load, ttl = 60_000) {
  const known = new Map(), tracked = new Map(), inflight = new Set();
  let queue = new Set(), timer = null;
  const flush = async () => {
    timer = null;
    const refs = [...queue]; queue = new Set();
    for (let i = 0; i < refs.length; i += 256) {
      const chunk = refs.slice(i, i + 256);
      let found = null;
      try { found = await load(chunk); } catch { /* keep plain links */ }
      for (const ref of chunk) {
        inflight.delete(ref);
        const label = found && Object.hasOwn(found, ref) ? found[ref] : null;
        known.set(ref, { label: label ?? (found ? null : known.get(ref)?.label ?? null), at: Date.now() });
        for (const { node, update } of tracked.get(ref) ?? []) { const n = node.deref(); if (n && label) update(n, label); }
        tracked.delete(ref);
      }
    }
  };
  const want = ref => {
    if (inflight.has(ref)) return;
    inflight.add(ref); queue.add(ref); timer ??= setTimeout(flush, 0);
  };
  return {
    /** The label for ref: undefined while unknown (it is then fetched), null when the server has none, and a stale
     *  label is returned while it is refreshed. */
    get(ref) {
      const e = known.get(ref);
      if (!e || Date.now() - e.at > ttl) want(ref);
      return e ? e.label : undefined;
    },
    track(ref, node, update) {
      if (!tracked.has(ref)) tracked.set(ref, []);
      tracked.get(ref).push({ node: new WeakRef(node), update });
      want(ref);
    },
  };
}
