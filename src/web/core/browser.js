// The browser services the core needs. This is the only core file that reaches for browser globals;
// every other core module receives these services as arguments, so it also runs under Node with fakes.
export const browser = {
  fetch: (...args) => globalThis.fetch(...args),
  // Calls go to localStorage each time: reading the property itself can throw when storage is blocked.
  storage: {
    getItem: key => globalThis.localStorage.getItem(key),
    setItem: (key, value) => globalThis.localStorage.setItem(key, value),
    removeItem: key => globalThis.localStorage.removeItem(key),
  },
  newId: () => globalThis.crypto.randomUUID(),
  sha256: bytes => globalThis.crypto.subtle.digest('SHA-256', bytes),
  releaseUrl: url => globalThis.URL?.revokeObjectURL(url),
};
