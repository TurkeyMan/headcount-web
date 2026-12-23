// The server the app runs itself, on its own: a stand-in for the program, started and stopped as the real one is.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { createOwnServer, folderIn } from '../src/own-server.js';

const root = mkdtempSync(join(tmpdir(), 'headcount-own-'));
after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));   // the one that does not wait leaves folders with an é in their name
// Does as `turns` in its folder says, one word for each start: answer, or what it ends with. Each start is noted in `starts`.
const program = join(root, 'program.mjs');
writeFileSync(program, `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
appendFileSync('starts', JSON.stringify({ args: process.argv.slice(2), home: process.env.HARNESS_HOME ?? null }) + '\\n');
const turns = existsSync('turns') ? readFileSync('turns', 'utf8').split(' ') : [], turn = turns.shift() ?? 'answer';
writeFileSync('turns', turns.join(' ') || 'answer');
const say = { used: [1, 'Another host is running this company (process 1).'], code44: [44, 'In use'], broken: [1, 'First line\\ncore.Failed@C:\\\\src\\\\serve.d(12): The disk is full\\n----------------\\n0x0001 in main'], again: [42, ''] }[turn];
if (say) { console.error(say[1]); process.exitCode = say[0]; }
else {
  console.log('Listening for requests on http://127.0.0.1:1/');
  const server = createServer((q, r) => { r.end('hello'); if (q.url !== '/') setTimeout(() => { if (q.url === '/crash') console.error('It broke'); process.exit(q.url === '/again' ? 42 : 3); }, 20); });
  server.listen(0, '127.0.0.1', () => {
    const line = 'Headcount is answering at http://127.0.0.1:' + server.address().port + (turn === 'split' ? '' : ' (API only)') + '\\n';
    if (turn === 'late') tell = () => process.stdout.write(line);
    if (turn === 'silent' || turn === 'late' || turn === 'stubborn') return;
    if (turn !== 'split') return process.stdout.write(line);
    process.stdout.write(line.slice(0, -4)); setTimeout(() => process.stdout.write(line.slice(-4, -1)), 100); setTimeout(() => process.stdout.write(line.slice(-1)), 200);
  });
  if (turn === 'stubborn') process.on('SIGTERM', () => {});
  let asked = '', tell = null;
  process.stdin.on('data', part => { asked += part; if (!['deaf', 'stubborn'].includes(turn) && asked.includes('stop\\n')) { appendFileSync('stopped', 'x'); tell?.(); setTimeout(() => process.exit(0), tell ? 600 : 0); } });
}
`);
let count = 0;
function make(turns, options = {}) {
  const folder = join(root, 'a folder é ' + ++count);
  if (turns) { mkdirSync(folder); writeFileSync(join(folder, 'turns'), turns); writeFileSync(join(folder, 'headcount-app.conf'), ''); }
  const own = createOwnServer({ program: process.execPath, args: [program], env: { ...process.env, HARNESS_HOME: 'elsewhere' }, ...options });
  const starts = () => readFileSync(join(folder, 'starts'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  return { own, folder, starts };
}
const get = async address => (await fetch(address)).text();
const until = async wanted => { for (let tries = 0; !wanted(); tries++) { assert.ok(tries < 200); await wait(20); } };

test('it is started once, on its own folder and nothing of the person\'s environment, and stops when asked', async () => {
  const { own, folder, starts } = make();
  const [one, two] = await Promise.all([own.start(folder), own.start(folder)]);
  assert.equal(one, two);
  assert.equal(await own.start(folder), one);
  assert.equal(await get(await own.address()), 'hello');
  const settings = join(folder, 'headcount-app.conf');
  assert.deepEqual(starts(), [{ args: ['serve', '--attached', '--config', settings, '--port', '0'], home: null }]);
  assert.match(readFileSync(settings, 'utf8'), new RegExp('^serve_home = ' + RegExp.escape(folder) + '$', 'm'));
  assert.equal(own.running, true);
  await Promise.all([own.stop(), own.stop()]);
  assert.equal(readFileSync(join(folder, 'stopped'), 'utf8'), 'x', 'it was asked and not killed');
  assert.equal(own.running, false);
  await assert.rejects(own.address());
  // What the person added to its settings stays.
  writeFileSync(settings, 'max_agents = 3\nserve_home = old\n');
  await own.start(folder);
  assert.equal(readFileSync(settings, 'utf8'), `max_agents = 3\nserve_home = ${folder}\n`);
  assert.ok(existsSync(join(folder, 'server.previous.log')));
  await own.stop();
});

test('one still stopping is waited for', async () => {
  const { own, folder, starts } = make('used code44 answer');
  await own.start(folder);
  assert.equal(starts().length, 3);
  await own.stop();
  const never = make('used used used used used used', { inUse: 600 });
  await assert.rejects(never.own.start(never.folder), /Another host is running/);
});

test('why it did not start is told, and it can be started again', async () => {
  const { own, folder, starts } = make('broken answer');
  await assert.rejects(own.start(folder), /^Error: The disk is full$/);
  assert.equal(own.trouble, 'The disk is full');
  await assert.rejects(own.address());
  assert.equal(starts().length, 1, 'a request does not start it over and over');
  await own.start();
  assert.equal(own.trouble, null);
  await own.stop();
  const missing = createOwnServer({ program: join(root, 'nothing') });
  await assert.rejects(missing.start(join(root, 'missing')), /ENOENT/);
});

test('one that asks to be started again is, and one that ended by itself is after a while', async () => {
  const { own, folder, starts } = make(null, { failed: 300 });
  await get(await own.start(folder) + '/again');
  await until(() => starts().length === 2);
  assert.equal(await get(await own.address()), 'hello');
  await get(await own.address() + '/crash');
  await until(() => own.trouble);
  assert.equal(own.trouble, 'It broke');
  await assert.rejects(own.address());
  await wait(320);
  assert.equal(await get(await own.address()), 'hello');
  assert.equal(starts().length, 3);
  await own.stop();
});

test('stopped while it starts, it does not come up; started while it stops, it comes up after', async () => {
  const { own, folder } = make();
  const early = assert.rejects(own.start(folder), /stopping/);
  await wait(5);
  await own.stop();
  const back = own.start(folder);
  await early;
  await back;
  const stopping = own.stop(), url = await own.start(folder);
  await stopping;
  assert.equal(await get(url), 'hello');
  await own.stop();
});

test('one that does not stop is ended', async () => {
  const { own, folder } = make('deaf', { stopping: 200 });
  await own.start(folder);
  await own.stop();
  assert.equal(own.running, false);
});

test('its address is read only once the whole line is there', async () => {
  const { own, folder } = make('split');
  assert.equal(await get(await own.start(folder)), 'hello');
  await own.stop();
});

test('one that never answers is given up and stopped, and can be started again', async () => {
  const { own, folder, starts } = make('silent answer', { answering: 700 });
  await assert.rejects(own.start(folder), /did not answer in time/);
  assert.equal(own.running, false);
  assert.equal(readFileSync(join(folder, 'stopped'), 'utf8'), 'x');
  assert.equal(await get(await own.start()), 'hello');
  assert.equal(starts().length, 2);
  await own.stop();
});

test('one that answers after it was given up is not used, and is gone before the next', async () => {
  const { own, folder, starts } = make('late answer', { answering: 1500 });
  const given = assert.rejects(own.start(folder), /did not answer in time/);
  await until(() => existsSync(join(folder, 'stopped')));
  await wait(100);
  assert.equal(own.running, true, 'it is waited for');
  await given;
  assert.equal(own.running, false);
  assert.equal(await get(await own.start()), 'hello');
  assert.equal(starts().length, 2);
  await own.stop();
});

test('one that refuses to end is ended all the same', async () => {
  const { own, folder } = make('stubborn answer', { answering: 700, stopping: 200 });
  await assert.rejects(own.start(folder), /did not answer in time/);
  assert.equal(own.running, false);
  await own.start();
  await own.stop();
});

test('a folder another server came to use after it was chosen is left alone', async () => {
  const { own, folder } = make();
  assert.equal(folderIn(folder), folder);
  mkdirSync(folder); writeFileSync(join(folder, 'auth.db'), 'theirs');
  await assert.rejects(own.start(folder), /has had other things put in it/);
  assert.deepEqual(readdirSync(folder), ['auth.db'], 'nothing is written there and nothing started');
});

test('a company that was there and is gone is not met with an empty one', async () => {
  const { own, folder } = make();
  await assert.rejects(own.start(folder, true), /no longer holds your company/);
  assert.equal(existsSync(folder), false);
  await own.start(folder, false);
  await own.stop();
  renameSync(folder, folder + ' moved');
  await assert.rejects(own.start(), /no longer holds your company/);
});

test('a folder with other things in it is left alone', () => {
  const at = name => join(root, 'folders', name), fill = (name, file) => { mkdirSync(at(name), { recursive: true }); writeFileSync(join(at(name), file), ''); };
  assert.equal(folderIn(at('new')), at('new'));
  fill('mine', 'headcount-app.conf'); fill('mine', 'auth.db');
  assert.equal(folderIn(at('mine')), at('mine'));
  fill('papers', 'letter.txt');
  assert.equal(folderIn(at('papers')), join(at('papers'), 'Headcount'));
  fill('theirs', 'auth.db');
  assert.throws(() => folderIn(at('theirs')), /another server/);
  fill('both', 'letter.txt'); fill('both/Headcount', 'letter.txt');
  assert.throws(() => folderIn(at('both')), /Choose an empty folder/);
});
