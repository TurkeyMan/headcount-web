// The addresses the app's pages have, and the servers they stand for.
//
// Pages load from a scheme of the app's own. Each server has a host of its own under it, so what the client keeps for
// one server is never read for another, and a page can only ever ask the server its address stands for.
import { createHash } from 'node:crypto';

export const SCHEME = 'app';
/** The host of the page that asks which server to use. It stands for no server. */
export const CHOOSER = 'headcount';
/** The host of the page that asks for a server to use beside those in use. It stands for no server either. */
export const BESIDE = 'another';

/** Whether `origin` is this computer by any of the names it has for itself, so that a server there has its paths here. */
export const isHere = origin => /^((.+\.)?localhost\.?|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1?\]|\[::ffff:(7f[\da-f]{2}:[\da-f]+|0:0)\])$/.test(new URL(origin).hostname);

/** A server's address as the app keeps it, such as "https://serve.example". Throws, in words for the person, where it cannot be used. */
export function serverOrigin(typed) {
  let url;
  try { url = new URL(String(typed).trim()); } catch { throw new Error('Enter a full address, such as https://serve.example.'); }
  if (url.protocol === 'https:') return url.origin;
  if (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return url.origin;
  throw new Error(url.protocol === 'http:' ? 'Use https:// for a server that is not on this computer, so your password is not sent in the open.' : 'Enter an address that starts with https://.');
}

/**
 * The server that the web client at `origin` says is its own, or null where none is said. One name can so stand for both,
 * though the server is at another port or place. It is believed only where a person could have typed what it says, and
 * nobody but this computer names a server on this computer. `fetch` is the network.
 */
export async function serverNamedAt(origin, fetch) {
  try {
    const answer = await fetch(origin + '/app/server.json', { redirect: 'error', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(8000) });
    const named = answer.ok ? serverOrigin((await answer.json()).address) : null;
    return named && isHere(named) && !isHere(origin) ? null : named;
  } catch { return null; }
}

/** Stands for the server the app runs itself, whose real address is another at each start. No name can ever lead to it. */
export const OWN = 'http://own-server.invalid';

export const hostOf = origin => 's-' + createHash('sha256').update(origin).digest('hex').slice(0, 24);
export const pageOf = origin => `${SCHEME}://${origin ? hostOf(origin) : CHOOSER}/app/`;
export const pageAt = host => `${SCHEME}://${host}/app/`;
/** The host whose page `url` is, or null where it is no page of the app. What a server answered is never one, though it has the same host. */
export function pageHost(url) {
  try { const { protocol, hostname, pathname } = new URL(url); return protocol === SCHEME + ':' && pathname === '/app/' ? hostname : null; } catch { return null; }
}
