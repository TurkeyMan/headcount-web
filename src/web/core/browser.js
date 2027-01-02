// The browser services the core needs. This is the only core file that reaches for browser globals;
// every other core module receives these services as arguments, so it also runs under Node with fakes.
export const browser = {
  fetch: (...args) => globalThis.fetch(...args),
  // Calls go to localStorage each time: reading the property itself can throw when storage is blocked.
  storage: {
    getItem: key => globalThis.localStorage.getItem(key),
    setItem: (key, value) => globalThis.localStorage.setItem(key, value),
    removeItem: key => globalThis.localStorage.removeItem(key),
    keys: () => Object.keys(globalThis.localStorage),
  },
  // Kept for this window only; used for a sign-in the person did not ask to be remembered.
  windowStorage: {
    getItem: key => globalThis.sessionStorage.getItem(key),
    setItem: (key, value) => globalThis.sessionStorage.setItem(key, value),
    removeItem: key => globalThis.sessionStorage.removeItem(key),
    keys: () => Object.keys(globalThis.sessionStorage),
  },
  // Runs one holder of a name at a time across every window of this client. Absent where the browser cannot arrange it.
  lock: globalThis.navigator?.locks ? (name, run) => globalThis.navigator.locks.request(name, run) : undefined,
  newId: () => globalThis.crypto.randomUUID(),
  // What sealing something under a code takes. A browser gives it only to a page it got safely; elsewhere there is none.
  sealing: globalThis.crypto?.subtle ? { crypto: globalThis.crypto, btoa: text => globalThis.btoa(text), atob: text => globalThis.atob(text), toText: bytes => new globalThis.TextDecoder().decode(bytes) } : undefined,
  sha256: bytes => globalThis.crypto.subtle.digest('SHA-256', bytes),
  releaseUrl: url => globalThis.URL?.revokeObjectURL(url),
};
