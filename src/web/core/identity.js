// Who is signed in to Serve, and how their requests and stored data are marked.

export class SignInRequired extends Error {
  constructor() { super('Sign in required.'); }
}

/**
 * The server that answers is not the one the sign-in was made with: it gives another ID, or none. The sign-in has been
 * forgotten. Whether to sign in there again is for the person to find out some other way than by asking that server.
 */
export class ServerChanged extends SignInRequired {}

/**
 * Who is signed in, and to which server: { user, server }. `user` is the Serve account id as a string. `server` is
 * { id, name }, where the name is one its administrator gave it and may be empty; null for a server from before servers
 * had IDs. Throws SignInRequired when there is no session.
 */
export async function loadServeAccount(fetch) {
  const response = await fetch('/api/auth/me');
  if (response.status === 401) throw new SignInRequired();
  if (!response.ok) throw new Error('Could not load the signed-in account.');
  const { id, server } = await response.json();
  if (!Number.isSafeInteger(id) || id < 1) throw new Error('Serve returned an invalid account.');
  const known = typeof server?.id === 'string' && server.id !== '';
  return { user: String(id), server: known ? { id: server.id, name: typeof server.name === 'string' ? server.name : '' } : null };
}

/** The signed-in Serve account id as a string. Throws SignInRequired when there is no session. */
export const loadServeUser = async fetch => (await loadServeAccount(fetch)).user;

/** Sent with every request so a request made after an account switch fails closed. */
export const userHeaders = user => ({ 'X-Headcount-User': user });

/**
 * Maps a storage key to this user's own key, so accounts sharing a browser never read each other's data. `place` is
 * the start of every key of the user's server, from core/place.js, so that a user of one server never reads what a user
 * of the same number kept for another.
 */
export const userStorageKey = (user, place = '') => key => user ? `${place}serve-user:${user}:${key}` : key;
