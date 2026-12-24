// Showing a file an agent worked on where it lies, in the file manager of this computer. A path comes from what the agent
// did, so it is held to the folders the server gives that agent to work in, and to the drives of this computer. Nothing
// is looked for before both are known, as looking on another computer would sign in to it. Nothing is opened or run.
import { execFile } from 'node:child_process';
import { lstat, readFile } from 'node:fs/promises';
import { join, posix, win32 } from 'node:path';

/** Whether the server at `origin` runs on this computer, so that its paths are paths here. */
export const isHere = origin => ['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname);

const rules = platform => platform === 'win32' ? win32 : posix;

/** A whole path, tidied, or null. On Windows it starts with a drive, and no part ends in what Windows would leave out. */
function pathHere(path, platform) {
  if (typeof path !== 'string' || path.length > 4096 || /[\x00-\x1f]/.test(path)) return null;
  if (platform !== 'win32') return path.startsWith('/') ? posix.normalize(path) : null;
  const tidy = /^[A-Za-z]:[\\/][^:]*$/.test(path) ? win32.normalize(path) : null;
  return tidy && !/[. ](?:\\|$)/.test(tidy) ? tidy : null;
}

function isInside(folder, path, platform) {
  const { isAbsolute, relative, sep } = rules(platform), way = relative(folder, path);
  return way !== '..' && !way.startsWith('..' + sep) && !isAbsolute(way);
}

const driveType = letter => new Promise((resolve, reject) => execFile(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
  ['-NoProfile', '-NonInteractive', '-Command', `(New-Object IO.DriveInfo '${letter}').DriveType`], { windowsHide: true, timeout: 10_000 }, (error, said) => error ? reject(error) : resolve(said.trim())));
/** What this computer says of its drives: the type of a Windows drive, and the mounts of Linux. */
const SYSTEM = { platform: process.platform, look: lstat, driveType, mounts: () => readFile('/proc/self/mountinfo', 'utf8') };

const DISKS = ['Fixed', 'Removable', 'Ram'];
const FILESYSTEMS = ['ext2', 'ext3', 'ext4', 'btrfs', 'xfs', 'f2fs', 'zfs', 'bcachefs', 'tmpfs', 'vfat', 'exfat', 'ntfs3', 'fuseblk'];

/** Whether `path` lies on a drive of this computer, as far as the system can tell without looking for it. */
async function isOnOwnDrive(path, { platform, driveType, mounts }) {
  if (platform === 'win32') return DISKS.includes(await driveType(path[0]));
  if (platform !== 'linux') return false;
  let at = '', kind = null;
  for (const line of (await mounts()).split('\n')) {
    const [mount, source] = line.split(' - '), point = mount.split(' ')[4]?.replace(/\\([0-7]{3})/g, (_, code) => String.fromCharCode(parseInt(code, 8)));
    // Of two on one folder the later hides the earlier.
    if (source && point && point.length >= at.length && isInside(point, path, platform)) [at, kind] = [point, source.split(' ')[0]];
  }
  return FILESYSTEMS.includes(kind);
}

/** Whether `path` is there, on a drive of this computer, with no link on the way that could lead off it. */
async function isThere(path, system) {
  const { dirname } = rules(system.platform), way = [path];
  while (dirname(way[0]) !== way[0]) way.unshift(dirname(way[0]));
  try {
    if (!await isOnOwnDrive(path, system)) return false;
    for (const part of way) if ((await system.look(part)).isSymbolicLink()) return false;
    return true;
  } catch { return false; }
}

/**
 * The folders the server gives an agent's session to work in. The session names them all while it runs, to those who may
 * manage them; where it does not, they are its home, and those listed for it and for the agent.
 * read(path): the server's answer to a GET, or null. of: { company, person, session }, as a page names them; there are
 * none unless the server says that the session is that agent's.
 */
export async function foldersOf(read, of, { platform } = SYSTEM) {
  const { company, person, session } = of ?? {};
  if (!(company === null || /^[\w-]+$/.test(company)) || !/^[\w-]+$/.test(person) || !/^S-\d+$/.test(session)) return [];
  const base = company === null ? '/api/' : `/api/company/${company}/`;
  const agent = await read(`${base}staff/${person}`);
  if (!Array.isArray(agent?.sessions) || !agent.sessions.some(one => one?.id === session)) return [];
  const about = await read(`${base}session/${session}`);
  let given = about?.folders;
  if (!Array.isArray(given)) {
    const [own, persons] = await Promise.all([`session/${session}/workdirs`, `staff/${person}/workdirs`].map(path => read(base + path)));
    given = [about?.home, ...own?.available ?? [], ...persons?.available ?? []];
  }
  const folders = given.map(folder => pathHere(folder, platform));
  return [...new Set(folders.filter(folder => folder !== null))];
}

/** Those of `folders` whose files can be shown: they are there, on this computer. */
export async function onlyHere(folders, system = SYSTEM) {
  const told = new Map(), driveType = letter => told.get(letter) ?? told.set(letter, system.driveType(letter)).get(letter);
  const there = await Promise.all(folders.map(folder => isThere(folder, { ...system, driveType })));
  return folders.filter((folder, index) => there[index]);
}

/** Shows the file or folder at `path` in its folder, where that is one of `folders` or inside one. False where there is none. */
export async function reveal(path, { folders, shell, system = SYSTEM }) {
  const here = pathHere(path, system.platform);
  if (!here || !folders.some(folder => isInside(folder, here, system.platform)) || !await isThere(here, system)) return false;
  shell.showItemInFolder(here);
  return true;
}
