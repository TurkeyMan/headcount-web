// Puts the server the app can run itself in desktop/server, for the tests and to be packed: the release named in
// server.json, once what was read is known to be it.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { putServer } from './put-server.js';

const here = dirname(fileURLToPath(import.meta.url)), windows = process.platform === 'win32';
const pinned = JSON.parse(readFileSync(join(here, 'server.json'), 'utf8')), system = `${windows ? 'windows' : process.platform}-${process.arch}`;

const wanted = pinned.sha256[system];
if (!wanted) throw new Error(`There is no server for ${system}`);
const name = `headcount-${pinned.version}-${system}.${windows ? 'zip' : 'tar.gz'}`;
const answer = await fetch(`https://github.com/TurkeyMan/headcount/releases/download/v${pinned.version}/${name}`);
if (!answer.ok) throw new Error(`${name} could not be read: ${answer.status}`);
const bytes = Buffer.from(await answer.arrayBuffer()), found = createHash('sha256').update(bytes).digest('hex');
if (found !== wanted) throw new Error(`${name} is not the one that was pinned: its SHA-256 is ${found}`);
putServer(bytes, name, join(here, 'server'));
