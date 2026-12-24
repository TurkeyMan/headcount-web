// The server put in a folder: the one that was there stays until the new one is in its place.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { putServer } from '../put-server.js';

const tar = process.platform === 'win32' ? join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
/** A place with a server that says "old" in it, unless `staged` is false, and the archive of one that says "new". */
function place(t, { staged = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'put-server-')), folder = join(root, 'server'), pack = join(root, 'pack'), archive = join(root, 'a.tar.gz');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  if (staged) { mkdirSync(folder); writeFileSync(join(folder, 'headcount'), 'old'); }
  mkdirSync(join(pack, 'headcount-1'), { recursive: true }); writeFileSync(join(pack, 'headcount-1', 'headcount'), 'new');
  execFileSync(tar, ['-czf', archive, '-C', pack, 'headcount-1']);
  const bytes = readFileSync(archive);
  rmSync(pack, { recursive: true }); rmSync(archive);
  return { root, folder, bytes, there: () => readdirSync(root).sort(), server: () => readFileSync(join(folder, 'headcount'), 'utf8') };
}
const put = (at, how) => putServer(at.bytes, 'a.tar.gz', at.folder, how);
/** Renames, but the new server cannot take its place; with `ever`, nothing can be put there. */
const stuck = (at, { ever = false, instead = () => {} } = {}) => (from, to) => {
  if (to === at.folder && (ever || basename(from) === 'new')) { instead(); throw new Error('The folder is held'); }
  renameSync(from, to);
};

test('the new server takes the place of the one that was there, and nothing is left beside it', t => {
  const at = place(t);
  put(at);
  assert.equal(at.server(), 'new');
  assert.deepEqual(at.there(), ['server']);
});

test('where there was none, it is put', t => {
  const at = place(t, { staged: false });
  put(at);
  assert.equal(at.server(), 'new');
  assert.deepEqual(at.there(), ['server']);
});

test('an archive that cannot be unpacked leaves the server that was there', t => {
  const at = place(t);
  assert.throws(() => putServer(Buffer.from('not an archive'), 'a.tar.gz', at.folder));
  assert.equal(at.server(), 'old');
  assert.deepEqual(at.there(), ['server']);
  const none = place(t, { staged: false });
  assert.throws(() => putServer(Buffer.from('not an archive'), 'a.tar.gz', none.folder));
  assert.deepEqual(none.there(), []);
});

test('a new server that cannot take its place gives the old one back', t => {
  const at = place(t);
  assert.throws(() => put(at, { rename: stuck(at) }), /The folder is held/);
  assert.equal(at.server(), 'old');
  assert.deepEqual(at.there(), ['server']);
});

test('an old one that cannot go back is kept where it was moved to', t => {
  const at = place(t);
  assert.throws(() => put(at, { rename: stuck(at, { ever: true }) }), /The folder is held/);
  const [kept, ...more] = at.there();
  assert.match(kept, /^server\.new-\w+$/);
  assert.deepEqual(more, []);
  assert.equal(readFileSync(join(at.root, kept, 'before', 'headcount'), 'utf8'), 'old');
});

test('a server that another run put there meanwhile stays', t => {
  const at = place(t);
  const other = () => { mkdirSync(at.folder); writeFileSync(join(at.folder, 'headcount'), 'theirs'); };
  assert.throws(() => put(at, { rename: stuck(at, { instead: other }) }), /The folder is held/);
  assert.equal(at.server(), 'theirs');
  assert.deepEqual(at.there(), ['server']);
});

test('what another run works on is not touched', t => {
  const at = place(t), theirs = join(at.root, 'server.new-theirs');
  mkdirSync(theirs); writeFileSync(join(theirs, 'half'), 'theirs');
  put(at);
  assert.throws(() => put(at, { rename: stuck(at) }), /The folder is held/);
  assert.deepEqual(at.there(), ['server', 'server.new-theirs']);
  assert.equal(readFileSync(join(theirs, 'half'), 'utf8'), 'theirs');
});
