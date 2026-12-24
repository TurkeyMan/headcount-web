// Keeps what was typed and not sent on this device, so that it is there again after a reload or a new start.
//
// The windows of a company keep it in one place, each its own: { [address]: { [window]: typed } }, where typed is a list of
// what views have packed. What a window left behind goes to the first that shows the address after it has gone. While
// both are open neither sees the other's.

/** A longer list is kept without its pictures. The browser gives a page only a few million characters for everything. */
const MOST = 1_000_000;
const LOCK = 'headcount:window:';

const written = typed => Boolean(typed.pictures?.length || typed.note?.trim() || typed.choice != null || typed.talk?.length || Object.values(typed.unsent ?? {}).some(text => text.trim()));
function withoutPictures({ pictures = [], ...typed }) {
  return { ...typed, ...(typed.talk ? { talk: typed.talk.map(withoutPictures) } : {}), ...(pictures.length ? { says: { ...typed.says, Chat: [typed.says?.Chat, 'The pictures were too large to keep. Add them again.'].filter(Boolean).join(' ') } } : {}) };
}

/**
 * The name of this window, the same after a reload. A window that is open holds a lock of its name until `stopped`. One
 * opened from another starts with a copy of what that one remembers, its name too, and takes a new name as that is held.
 * A page just reloaded may have to wait a moment for the one before it to let go.
 */
async function nameOfWindow(stopped) {
  const fresh = Math.random().toString(36).slice(2);
  let name = fresh;
  try { name = sessionStorage.getItem('headcount:window') ?? fresh; } catch { /* it has no name to keep */ }
  // Where there are no locks every other window is taken to have gone: text may then show in two, and none is lost.
  const hold = (name, options) => new Promise((held, refused) => { navigator.locks.request(LOCK + name, options, () => { held(true); return stopped; }).catch(refused); });
  if (navigator.locks && !await hold(name, { signal: AbortSignal.timeout(1000) }).catch(() => false)) { name = fresh; await hold(name, {}).catch(() => {}); }
  try { sessionStorage.setItem('headcount:window', name); } catch { /* as above */ }
  return name;
}

/**
 * store: { read(), write(entries) }, where read gives what was written last, or null.
 * Gives { take(address), save(typed), stop() }.
 */
export function createUnsent(store) {
  const asked = new Set(), mine = new Set(), { promise: stopped, resolve: stop } = Promise.withResolvers(), named = nameOfWindow(stopped);
  let me = null, over = false;   // me is known before anything is taken
  // What is typed for an address before what was left there has been read is kept under a name of its own, held as the window's is.
  const early = 'early:' + Math.random().toString(36).slice(2);
  void navigator.locks?.request(LOCK + early, () => stopped).catch(() => {});
  const entries = () => { const kept = store.read(); return kept && typeof kept === 'object' && !Array.isArray(kept) ? kept : {}; };
  /** `entries` with the lists of `address` as `change` makes them, and without the address where none are left. */
  const withLists = (entries, address, change) => {
    const { [address]: lists = {}, ...rest } = entries, changed = change({ ...lists });
    return Object.keys(changed).length ? { ...rest, [address]: changed } : rest;
  };
  const windows = async () => new Set(navigator.locks ? (await navigator.locks.query()).held.map(one => one.name) : []);

  return {
    /** What was left for `address`, as a list. Asked for once; from then on this window keeps what it holds of it. */
    async take(address) {
      if (asked.has(address)) return [];
      asked.add(address);
      me = await named;
      const open = await windows().catch(() => new Set()), taken = [];
      if (over) return [];   // what is kept is for whoever opens next
      const next = withLists(entries(), address, ({ [early]: here, ...lists }) => {
        for (const window of [me, ...Object.keys(lists)]) if (Array.isArray(lists[window]) && (window === me || !open.has(LOCK + window))) { taken.push(...lists[window]); delete lists[window]; }
        return taken.length ? { ...lists, [me]: taken } : lists;
      });
      mine.add(address);
      store.write(next);
      return taken;
    },
    /** Keeps what this window holds now: a Map from each address to a list of what its views packed. */
    save(typed) {
      const before = entries();
      let after = before;
      for (const address of asked) {
        const all = (typed.get(address) ?? []).filter(written), name = mine.has(address) ? me : early;
        after = withLists(after, address, ({ [name]: old, ...lists }) => all.length ? { ...lists, [name]: JSON.stringify(all).length > MOST ? all.map(withoutPictures) : all } : lists);
      }
      if (JSON.stringify(after) !== JSON.stringify(before)) store.write(after);
    },
    stop() { over = true; stop(); },
  };
}
