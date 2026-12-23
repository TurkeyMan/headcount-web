// What the Windows installer asks of the app. It starts the app with one of these words when it has installed, updated
// or is about to remove it, and expects the app to see to its shortcuts and end.
import { spawn } from 'node:child_process';
import { basename, dirname, resolve } from 'node:path';

/** True when the app was started by the installer and must end; `done` runs once the shortcuts are seen to. */
export function startedByInstaller({ platform, argv, execPath }, done, run = spawn) {
  if (platform !== 'win32') return false;
  const asked = argv[1], act = { '--squirrel-install': '--createShortcut', '--squirrel-updated': '--createShortcut', '--squirrel-uninstall': '--removeShortcut' }[asked];
  if (act) {
    const child = run(resolve(dirname(execPath), '..', 'Update.exe'), [`${act}=${basename(execPath)}`], { detached: true, stdio: 'ignore' });
    let ended = false;
    const end = () => { if (!ended) { ended = true; done(); } };
    child.on('close', end); child.on('error', end);
    return true;
  }
  if (asked === '--squirrel-obsolete') { done(); return true; }
  return false;
}
