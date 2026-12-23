// The client's own files, read out of the app. Only the new interface and the core it stands on are given.
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
// Scripts come only from the app, and the page may ask only where it stands. Style attributes carry sizes the interface works out.
const POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";

/** Gives a function answering a path such as "/app/main.js" out of `folder`. */
export function createFiles(folder) {
  return async path => {
    let asked;
    try { asked = decodeURIComponent(path); } catch { return new Response('Not found', { status: 404 }); }
    if (asked.endsWith('/')) asked += 'index.html';
    const file = normalize(join(folder, asked)), type = TYPES[extname(file)];
    if (!type || !['app', 'core'].some(part => file.startsWith(join(folder, part) + sep))) return new Response('Not found', { status: 404 });
    try { return new Response(await readFile(file), { headers: { 'content-type': type, 'content-security-policy': POLICY, 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache' } }); }
    catch { return new Response('Not found', { status: 404 }); }
  };
}
