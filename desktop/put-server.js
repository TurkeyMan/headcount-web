// Puts an archive of the server in a folder. A server that is there stays until the new one is whole, and comes back
// if the new one cannot take its place.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const windows = process.platform === 'win32';
// The tar of Windows reads a zip as well; another found first on the path may not. The files are in one folder of the archive.
const untar = (archive, into) => execFileSync(windows ? join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar', ['-xf', archive, '-C', into, '--strip-components=1'], { stdio: ['ignore', 'ignore', 'pipe'] });

/** Unpacks `bytes`, the archive called `name`, and has it take the place of `folder`. It works in a folder beside it that is this run's alone, so two runs never touch each other's. */
export function putServer(bytes, name, folder, { unpack = untar, rename = renameSync } = {}) {
  const work = mkdtempSync(folder + '.new-'), fresh = join(work, 'new'), before = join(work, 'before'), archive = join(work, name);
  let aside = false;
  try {
    mkdirSync(fresh);
    writeFileSync(archive, bytes);
    unpack(archive, fresh);
    if (existsSync(folder)) { rename(folder, before); aside = true; }
    try { rename(fresh, folder); aside = false; }
    catch (error) {
      // Back it goes, unless another run has put its own there meanwhile. If it cannot go back, it is kept where it is.
      if (aside && !existsSync(folder)) rename(before, folder);
      aside = false;
      throw error;
    }
  } finally {
    if (!aside) rmSync(work, { recursive: true, force: true });
  }
}
