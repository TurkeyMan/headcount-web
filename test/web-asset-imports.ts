// Check that the standalone module imports resolve through the same file lookup Serve uses.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { webDir } from '../tools/server-checkout.ts';
import { WebFiles } from '#headcount/web-files.ts';

const files = new WebFiles(webDir);

const missing: string[] = [];
const seen = new Set<string>();
const visit = (file: string, from: string) => {
  if (seen.has(file)) return;
  seen.add(file);
  const asset = files.file(file);
  if (!asset) { missing.push(`${file} (imported by ${from})`); return; }
  for (const m of asset.body.toString('utf8').matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]((?:\.\/|\/)[\w./-]+\.m?js)['"]/g)) {
    visit(m[1].startsWith('./') ? file.replace(/[^/]+$/, m[1].slice(2)) : m[1].slice(1), file);
  }
};
for (const page of ['index.html', 'login.html', 'serve-users.html']) visit(page, 'the web directory');
for (const file of readdirSync(webDir).filter(f => /\.m?js$/.test(f))) visit('assets/' + file, 'the web directory');

assert.deepEqual(missing, [], `web scripts imported but not served by Headcount Serve:\n${missing.join('\n')}`);
console.log(`web asset imports: ${seen.size} files checked, all served`);
