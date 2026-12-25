// Puts the server the app can run itself in desktop/server, for the tests and to be packed: the release named in
// server.json, once what was read is known to be it. Given the path of an archive, takes that one instead and says so.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), folder = join(here, 'server'), windows = process.platform === 'win32';
const pinned = JSON.parse(readFileSync(join(here, 'server.json'), 'utf8')), system = `${windows ? 'windows' : process.platform}-${process.arch}`;
let archive = process.argv[2] && resolve(process.argv[2]);

rmSync(folder, { recursive: true, force: true });
mkdirSync(folder);
if (archive) console.log(`Not the pinned server, but ${archive}`);
else {
  const wanted = pinned.sha256[system];
  if (!wanted) throw new Error(`There is no server for ${system}`);
  const name = `headcount-${pinned.version}-${system}.${windows ? 'zip' : 'tar.gz'}`;
  const answer = await fetch(`https://github.com/TurkeyMan/headcount/releases/download/v${pinned.version}/${name}`);
  if (!answer.ok) throw new Error(`${name} could not be read: ${answer.status}`);
  const bytes = Buffer.from(await answer.arrayBuffer()), found = createHash('sha256').update(bytes).digest('hex');
  if (found !== wanted) throw new Error(`${name} is not the one that was pinned: its SHA-256 is ${found}`);
  archive = join(folder, name);
  writeFileSync(archive, bytes);
}
// The tar of Windows reads a zip as well; another found first on the path may not. The files are in one folder of the archive.
execFileSync(windows ? join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar', ['-xf', archive, '-C', folder, '--strip-components=1']);
if (dirname(archive) === folder) rmSync(archive);
