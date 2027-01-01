// Where this device keeps what belongs to one server: unsent text, what is open, what has been read, changes whose
// outcome is not known. Two servers may each have a user 1 and a company of the same name, so neither number nor name
// says whose something is.
//
// A server that gives an ID has its place under that ID, whatever address it is reached at. One that gives none, being
// from before servers had IDs, has its place under its address. Nothing moves from one place to another: an ID found at
// an address says who is there now, not who was there before, and an update and a replacement look the same from here.
// So a server that gives an ID for the first time starts with nothing, and what was kept for its address stays there.

/** The place of a server: the start of every key of what is kept for it. `id`: the ID it gives, or none; `origin`: its address as this device reaches it. */
export const placeOf = ({ id = null, origin }) => id ? 'server:' + id + ':' : 'at:' + origin + ':';

/**
 * Moves every entry whose key starts with `from` to `to` followed by the rest of its key. One whose new key is taken
 * stays where it is, as what is there is the newer. Storage that cannot be read or refuses leaves things as they were.
 */
export function moveKept(storage, from, to) {
  let keys = [];
  try { keys = storage.keys(); } catch { /* nothing is moved */ }
  for (const key of keys) {
    if (!key.startsWith(from)) continue;
    const target = to + key.slice(from.length);
    try {
      if (storage.getItem(target) !== null) continue;
      const value = storage.getItem(key);
      if (value === null) continue;
      storage.setItem(target, value);
      storage.removeItem(key);
    } catch { /* it stays */ }
  }
}
