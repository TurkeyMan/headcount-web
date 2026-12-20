// Pointing at one thing inside a view. A link may name a post of a chat as well as the chat; opening it says which
// post is meant, and the view that shows the chat marks it.
const waiting = new Map(), hearers = new Set();

/** Says that `address` was opened to show `at` (a post's id). A view already showing the address hears of it at once. */
export function point(address, at) {
  waiting.set(address, at);
  for (const hear of [...hearers]) hear(address);
}
/** What `address` was last pointed at and has not been shown yet, or null. Asking takes it. */
export function takePoint(address) {
  const at = waiting.get(address) ?? null;
  waiting.delete(address);
  return at;
}
/** Calls hear(address) each time something is pointed at; gives a function that stops. */
export function onPoint(hear) { hearers.add(hear); return () => hearers.delete(hear); }
