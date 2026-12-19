// Browser-local memory: drafts, the last member tab, panel sizes. It is never sent to the server, and
// storage failures (private mode, quota) are ignored.

/**
 * The storage key for a piece of client memory. Drafts are kept per company on company pages; draft text
 * stored before company pages existed stays readable only on the plain page and is never imported or deleted.
 */
export const localMemoryKey = (userKey, company) => name =>
  userKey('harness:' + (company && name.startsWith('draft:') ? 'company:' + encodeURIComponent(company) + ':' : '') + name);

export function createLocalMemory({ storage, keyFor = name => name }) {
  return {
    get: name => { try { return storage.getItem(keyFor(name)); } catch { return null; } },
    /** Like get, but undefined when storage cannot be read (null: nothing stored). */
    read: name => { try { return storage.getItem(keyFor(name)); } catch { return undefined; } },
    /** An empty value removes the entry. */
    set: (name, value) => { try { if (value) storage.setItem(keyFor(name), value); else storage.removeItem(keyFor(name)); } catch {} },
  };
}
