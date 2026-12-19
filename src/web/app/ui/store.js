// A value the interface draws from, with change notices.

/** { get(), set(next | change => next), subscribe(listener) -> stop }. Listeners get (value, previous). */
export function createStore(initial) {
  let value = initial;
  const listeners = new Set();
  return {
    get: () => value,
    set(next) {
      const previous = value;
      value = typeof next === 'function' ? next(value) : next;
      if (value !== previous) for (const listener of [...listeners]) listener(value, previous);
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
}
