// Who is signed in to Serve, and how their requests and stored data are marked.

export class SignInRequired extends Error {
  constructor() { super('Sign in required.'); }
}

/** The signed-in Serve account id as a string. Throws SignInRequired when there is no session. */
export async function loadServeUser(fetch) {
  const response = await fetch('/api/auth/me');
  if (response.status === 401) throw new SignInRequired();
  if (!response.ok) throw new Error('Could not load the signed-in account.');
  const { id } = await response.json();
  if (!Number.isSafeInteger(id) || id < 1) throw new Error('Serve returned an invalid account.');
  return String(id);
}

/** Sent with every request so a request made after an account switch fails closed. */
export const userHeaders = user => ({ 'X-Headcount-User': user });

/** Maps a storage key to this user's own key, so accounts sharing a browser never read each other's data. */
export const userStorageKey = user => key => user ? `serve-user:${user}:${key}` : key;
