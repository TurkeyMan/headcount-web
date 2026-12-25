// What of a server's paths is shown in the file manager, and what is not even looked for.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isHere } from '../src/addresses.js';
import { foldersOf, onlyHere, reveal } from '../src/reveal.js';

const MOUNTS = ['22 1 8:1 / / rw - ext4 /dev/sda1 rw', '30 22 0:40 / /home/ada/far rw - nfs4 host:/x rw', '31 22 0:41 / /home/ada/my\\040share rw shared:1 - cifs //host/x rw',
  '32 22 0:42 / /home/ada/auto rw - autofs systemd-1 rw', '33 22 0:43 / /home/ada/strange rw - fuse.sshfs host: rw', '34 22 8:2 / /home/ada/twice rw - ext4 /dev/sdb rw', '35 34 0:44 / /home/ada/twice rw - nfs host:/x rw', ''].join('\n');
/** A computer where everything is there but what is `gone`, and whose `links` lead elsewhere. It notes what is looked for. */
function computer(platform, { gone = [], links = [], drives = { C: 'Fixed', D: 'Fixed', E: 'Removable', N: 'Network', Q: 'NoRootDirectory' }, mounts = async () => MOUNTS } = {}) {
  const looked = [];
  return { looked, platform, mounts, driveType: async letter => { if (!drives[letter]) throw new Error('No answer'); return drives[letter]; },
    look: async path => { looked.push(path); if (gone.includes(path)) throw new Error('ENOENT'); return { isSymbolicLink: () => links.includes(path) }; } };
}
const asked = async (path, folders, system) => {
  const shown = [];
  const said = await reveal(path, { folders, system, shell: { showItemInFolder: one => shown.push(one) } });
  return { said, looked: system.looked, shown };
};
const REFUSED = { said: false, looked: [], shown: [] };

test('a file in a folder the agent works in is shown', async () => {
  assert.deepEqual(await asked('D:/work/src/../a b.js', ['D:\\other', 'd:\\Work'], computer('win32')), { said: true, looked: ['D:\\', 'D:\\work', 'D:\\work\\a b.js'], shown: ['D:\\work\\a b.js'] });
  assert.deepEqual(await asked('/home/ada/./..a.js', ['/home/ada'], computer('linux')), { said: true, looked: ['/', '/home', '/home/ada', '/home/ada/..a.js'], shown: ['/home/ada/..a.js'] });
  assert.equal((await asked('E:\\work', ['E:\\work'], computer('win32'))).said, true, 'the folder itself');
});

test('one that is not there is not', async () => {
  assert.deepEqual((await asked('D:\\work\\gone.js', ['D:\\work'], computer('win32', { gone: ['D:\\work\\gone.js'] }))).shown, []);
});

test('a path outside those folders is not looked for', async () => {
  for (const path of ['D:\\secret.txt', 'D:\\work\\..\\secret.txt', 'D:\\worker\\a.js', 'D:\\', 'C:\\work\\a.js']) assert.deepEqual(await asked(path, ['D:\\work'], computer('win32')), REFUSED, path);
  for (const path of ['/etc/hosts', '/home/ada/../bo/a.js', '/home/adam', '/home/Ada/a.js', '/']) assert.deepEqual(await asked(path, ['/home/ada'], computer('linux')), REFUSED, path);
  assert.deepEqual(await asked('D:\\work\\a.js', [], computer('win32')), REFUSED);
});

test('a network share, a device, part of a path or no path at all is not looked for', async () => {
  for (const path of ['\\\\share.example\\a\\b', '//share.example/a/b', '\\\\?\\C:\\a', '\\\\.\\pipe\\a', 'C:a.js', 'src/a.js', '/etc/hosts', 'C:\\a.js:hidden', 'C:\\a\\.. \\b', 'C:\\a.', 'file:///C:/a.js', 'C:\\a\0.js', 'C:\\' + 'a'.repeat(5000), '', null, 7, { toString: () => 'C:\\a.js' }])
    assert.deepEqual(await asked(path, ['C:\\'], computer('win32')), REFUSED, String(path));
  for (const path of ['src/a.js', '~/a.js', 'C:\\a.js', '/a\n']) assert.deepEqual(await asked(path, ['/'], computer('linux')), REFUSED, path);
});

test('nothing is looked for on a drive of another computer, or on one the system does not tell of', async () => {
  for (const drive of ['N', 'Q', 'X']) assert.deepEqual(await asked(drive + ':\\work\\a.js', [drive + ':\\work'], computer('win32')), REFUSED, drive);
  for (const folder of ['far', 'my share', 'auto', 'strange', 'twice']) assert.deepEqual(await asked(`/home/ada/${folder}/a.js`, ['/home/ada'], computer('linux')), REFUSED, folder);
  for (const mounts of [async () => '', async () => { throw new Error('No answer'); }]) assert.deepEqual(await asked('/home/ada/a.js', ['/home/ada'], computer('linux', { mounts })), REFUSED);
  assert.deepEqual(await asked('/Users/ada/a.js', ['/Users/ada'], computer('darwin')), REFUSED);
});

test('a link on the way is not followed', async () => {
  assert.deepEqual(await asked('D:\\work\\linked\\a.js', ['D:\\work'], computer('win32', { links: ['D:\\work\\linked'] })), { said: false, looked: ['D:\\', 'D:\\work', 'D:\\work\\linked'], shown: [] });
  assert.deepEqual(await asked('/home/ada/a.js', ['/home/ada'], computer('linux', { links: ['/home'] })), { said: false, looked: ['/', '/home'], shown: [] });
});

test('the folders are those the server gives the session and its agent', async () => {
  const answers = { 'staff/ada': { sessions: [{ id: 'S-4' }, { id: 'S-3' }] }, 'session/S-3': { home: 'D:\\homes\\S-3' }, 'session/S-3/workdirs': { configured: ['D:\\gone'], available: ['N:\\far', '\\\\share.example\\a', 'D:/homes/S-3'] }, 'staff/ada/workdirs': { available: ['C:\\work'] } };
  const read = asks => async path => { asks.push(path); return answers[path.replace(/^\/api\/(company\/north\/)?/, '')] ?? null; };
  const asks = [], windows = { platform: 'win32' };
  assert.deepEqual(await foldersOf(read(asks), { company: 'north', person: 'ada', session: 'S-3' }, windows), ['D:\\homes\\S-3', 'N:\\far', 'C:\\work']);
  assert.deepEqual(asks, ['/api/company/north/staff/ada', '/api/company/north/session/S-3', '/api/company/north/session/S-3/workdirs', '/api/company/north/staff/ada/workdirs']);
  assert.deepEqual(await foldersOf(async path => path.endsWith('/workdirs') ? null : answers[path.slice(5)], { company: null, person: 'ada', session: 'S-3' }, windows), ['D:\\homes\\S-3'], 'what is refused is left out');
  assert.deepEqual(await foldersOf(async () => null, { company: null, person: 'ada', session: 'S-3' }, windows), []);
  // Where the session names them all, nothing else is asked. Null, as for one that ended, is not an empty list.
  const all = [], named = folders => async path => { all.push(path.slice(5)); return path.endsWith('/S-3') ? { home: 'D:\\homes\\S-3', folders } : answers[path.slice(5)] ?? null; };
  assert.deepEqual(await foldersOf(named(['D:\\homes\\S-3', 'E:\\ticket', '..\\up', 7]), { company: null, person: 'ada', session: 'S-3' }, windows), ['D:\\homes\\S-3', 'E:\\ticket']);
  assert.deepEqual(all, ['staff/ada', 'session/S-3']);
  assert.deepEqual(await foldersOf(named(null), { company: null, person: 'ada', session: 'S-3' }, windows), ['D:\\homes\\S-3', 'N:\\far', 'C:\\work']);
  const none = [];
  for (const of of [null, {}, { company: '..', person: 'ada', session: 'S-3' }, { company: 'north', person: '../x', session: 'S-3' }, { company: 'north', person: 'ada', session: 'S-3/../S-4' }]) assert.deepEqual(await foldersOf(read(none), of, windows), []);
  assert.deepEqual(none, []);
});

test('a session and an agent that do not belong together have no folders, and nothing is looked for', async () => {
  const answers = { 'staff/ada': { sessions: [{ id: 'S-3' }] }, 'staff/bo': { sessions: [{ id: 'S-4' }] }, 'staff/cy': { sessions: [] }, 'staff/di': {}, 'staff/ada/workdirs': { available: ['C:\\ada'] }, 'staff/bo/workdirs': { available: ['C:\\bo'] },
    'staff/cy/workdirs': { available: ['C:\\bo'] }, 'staff/di/workdirs': { available: ['C:\\bo'] }, 'staff/gone/workdirs': { available: ['C:\\bo'] }, 'session/S-3': { home: 'D:\\homes\\S-3' }, 'session/S-3/workdirs': { available: ['C:\\three'] } };
  const read = async path => answers[path.slice('/api/'.length)] ?? null;
  assert.deepEqual(await foldersOf(read, { company: null, person: 'ada', session: 'S-3' }, { platform: 'win32' }), ['D:\\homes\\S-3', 'C:\\three', 'C:\\ada']);
  for (const person of ['bo', 'cy', 'di', 'gone']) {
    const folders = await foldersOf(read, { company: null, person, session: 'S-3' }, { platform: 'win32' }), system = computer('win32');
    assert.deepEqual([folders, await onlyHere(folders, system)], [[], []], person);
    for (const path of ['D:\\homes\\S-3\\a.js', 'C:\\three\\a.js', 'C:\\ada\\a.js', 'C:\\bo\\a.js']) assert.deepEqual(await asked(path, folders, system), REFUSED, person + ' ' + path);
  }
});

test('files are offered only in the folders that are on this computer', async () => {
  const system = computer('win32', { gone: ['D:\\gone'], links: ['D:\\linked'] });
  assert.deepEqual(await onlyHere(['D:\\work', 'N:\\far', 'D:\\linked', 'D:\\gone', 'X:\\a', 'C:\\work'], system), ['D:\\work', 'C:\\work']);
  assert.ok(system.looked.every(path => /^[CD]:/.test(path)));
});

test('only a server on this computer has paths here', () => {
  for (const here of ['http://127.0.0.1:4780', 'http://localhost:1', 'http://[::1]:1', 'https://localhost', 'https://LOCALHOST.', 'https://serve.localhost', 'https://127.1', 'https://127.9.9.9', 'https://2130706433', 'https://0.0.0.0', 'https://[::]', 'https://[::ffff:127.0.0.1]']) assert.equal(isHere(here), true, here);
  for (const not of ['https://serve.example', 'https://localhost.example', 'https://notlocalhost', 'https://127.0.0.1.example', 'https://10.0.0.2', 'https://[::2]', 'https://[::ffff:10.0.0.2]']) assert.equal(isHere(not), false, not);
});
