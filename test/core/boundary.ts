// The core is the non-visual half of the client. It must not depend on the visual half or on the page:
// its modules import only each other, and only browser.js may reach for what the browser provides.
// The check parses each module and looks at the names it uses without declaring them, so comments, strings and
// injected arguments such as a `fetch` parameter never count, while code inside a template expression does.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { webDir } from '../../tools/server-checkout.ts';
import { freeNames, importedModules } from './free-names.ts';

/** The language itself, plus the few utilities every JavaScript host provides that hold no page or network state. */
const ALLOWED = new Set([
  'Array', 'Boolean', 'Date', 'Error', 'JSON', 'Map', 'Math', 'Number', 'Object', 'Promise', 'RegExp', 'Set', 'String', 'Symbol',
  'TypeError', 'Uint8Array', 'WeakMap', 'WeakRef', 'WeakSet', 'Infinity', 'NaN', 'undefined',
  'decodeURIComponent', 'encodeURIComponent', 'isNaN', 'parseFloat', 'parseInt',
  'AbortController', 'TextEncoder', 'URLSearchParams', 'structuredClone', 'clearTimeout', 'setTimeout',
]);

function problemsIn(name: string, source: string): string[] {
  const problems: string[] = [];
  for (const target of importedModules(source))
    if (!target.startsWith('./') || target.includes('..')) problems.push(`${name}: imports ${target} from outside the core`);
  if (name === 'browser.js') return problems;
  for (const used of freeNames(source)) if (!ALLOWED.has(used))
    problems.push(`${name}: uses the global "${used}"; take it as an argument instead`);
  return problems;
}

// The check itself: what it must refuse and what it must let through.
const refused = (source: string, global: string) =>
  assert.deepEqual(problemsIn('sample.js', source), [`sample.js: uses the global "${global}"; take it as an argument instead`], source);
const accepted = (source: string) => assert.deepEqual(problemsIn('sample.js', source), [], source);
refused('export const title = () => document.title;', 'document');
refused('export const label = name => `${name} on ${document.title}`;', 'document');
refused('export const load = url => fetch(url);', 'fetch');
refused('export const load = ({ fetch }) => fetch("/a"); export const other = () => fetch("/b");', 'fetch');
refused('export const id = () => globalThis.crypto.randomUUID();', 'globalThis');
refused('export const where = () => location.hash;', 'location');
accepted('export const load = ({ fetch }) => fetch("/api/state");');
accepted('export function create({ storage, fetch }) { return { read: key => storage.getItem(key), get: url => fetch(url) }; }');
accepted('export const help = "Reload the window if the document is stale"; // fetch and document are only words here');
accepted('export const label = ref => `${ref} opens in this window`;');
accepted('export const route = { location: "#/team", history: [] }; export const at = route.location;');
assert.deepEqual(problemsIn('sample.js', 'import { el } from "../app/main.js"; export const x = el;'), ['sample.js: imports ../app/main.js from outside the core']);
assert.deepEqual(problemsIn('sample.js', 'export * from "/app/main.js";'), ['sample.js: imports /app/main.js from outside the core']);
assert.deepEqual(problemsIn('sample.js', 'export const load = name => import(name);'), ['sample.js: imports (computed) from outside the core']);
accepted('export const route = "session-import"; export const text = [route, "from \'../app/main.js\'"];');
assert.deepEqual(problemsIn('browser.js', 'export const browser = { fetch: (...args) => globalThis.fetch(...args) };'), []);

const core = join(webDir, 'core');
const files = readdirSync(core, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile());
assert.ok(files.length > 0, 'core directory is empty');
const problems: string[] = [];
for (const entry of files) {
  const name = join(entry.parentPath, entry.name).slice(core.length + 1).replaceAll('\\', '/');
  if (!name.endsWith('.js')) { problems.push(`${name}: only JavaScript modules belong in the core`); continue; }
  problems.push(...problemsIn(name, readFileSync(join(core, name), 'utf8')));
}
assert.deepEqual(problems, [], 'the core must stay independent of the page:\n' + problems.join('\n'));
console.log(`PASS core boundary: ${files.length} modules import only the core and use no global the browser provides`);
