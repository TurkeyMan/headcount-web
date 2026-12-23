// The server the app runs itself, on a folder of its own, for as long as the app is open. The app starts it and asks it to
// stop; it also stops by itself when the app is gone, since then its standard input ends.
import { spawn as spawnProcess } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

/** Written into the folder of the app's own server: its settings, and the sign that the folder is that server's. */
const SETTINGS = 'headcount-app.conf';
/** Read only from a whole line: a part of one could end in the middle of the port, which is then another program's. */
const ANSWERS = /^Headcount is answering at (http:\/\/127\.0\.0\.1:(\d{1,5}))(?:[ \r][^\n]*)?\n/m;
const START_AGAIN = 42, IN_USE = 44, IN_USE_SAYS = /Another host is running this company/;

/** Whether `folder` is that of a server the app ran before. */
export const isOwn = folder => folder !== null && existsSync(join(folder, SETTINGS));
const isEmpty = folder => !existsSync(folder) || readdirSync(folder).length === 0;

/** The folder to keep a server in when the person picks `picked`. One with other things in it gets a folder of its own there. */
export function folderIn(picked) {
  if (/[\r\n]/.test(picked)) throw new Error('That folder cannot be used.');
  for (const folder of [picked, ...(basename(picked) === 'Headcount' ? [] : [join(picked, 'Headcount')])]) {
    if (isEmpty(folder) || isOwn(folder)) return folder;
    if (existsSync(join(folder, 'auth.db'))) throw new Error(`${folder} holds the data of another server. Choose another folder.`);
  }
  throw new Error(`${picked} already has other things in it. Choose an empty folder.`);
}

/**
 * program: the server's program. The rest is for tests: args to put before its own, and how long to wait, in milliseconds,
 * for a server before it to end (inUse), for it to answer (answering) and to stop (stopping), and before a failed one is tried again unasked (failed).
 */
export function createOwnServer({ program, args = [], env = process.env, inUse = 60_000, answering = 120_000, stopping = 90_000, failed = 30_000 }) {
  // What tells a server of the person's own where its data is must not reach this one.
  const clean = Object.fromEntries(Object.entries(env).filter(([name]) => !/^(HARNESS|HEADCOUNT|ELECTRON)_/i.test(name)));
  let folder = null, child = null, url = null, starting = null, ending = null, wanted = false, known = false, trouble = null, failedAt = 0;

  function prepare() {
    // A company that was here and is not must not be met with an empty one in its place.
    if (known && !isOwn(folder)) throw new Error(`${folder} no longer holds your company. Put it back where it was, or use another server.`);
    // It was looked at when it was chosen, and another server may have been started in it since.
    if (!isOwn(folder) && !isEmpty(folder)) throw new Error(`${folder} has had other things put in it. Choose another folder.`);
    mkdirSync(folder, { recursive: true });
    const file = join(folder, SETTINGS), line = 'serve_home = ' + folder;
    let text = existsSync(file) ? readFileSync(file, 'utf8') : '# Settings of the server the Headcount app runs in this folder.\n';
    text = /^serve_home\s*=.*$/m.test(text) ? text.replace(/^serve_home\s*=.*$/m, () => line) : text.trimEnd() + '\n' + line + '\n';
    writeFileSync(file, text);
    const log = join(folder, 'server.log');
    if (existsSync(log)) renameSync(log, join(folder, 'server.previous.log'));
    return { file, log };
  }

  /** Asks a server to stop, and ends it if it does not: first in the way it can still answer to, then in the way it cannot refuse. */
  function ask(server) {
    let late = setTimeout(() => { server.kill(); late = setTimeout(() => server.kill('SIGKILL'), Math.min(5000, stopping)); }, stopping);
    server.once('close', () => clearTimeout(late));
    server.stdin.end('stop\n');
  }
  /** Starts the program once. Gives { url } when it answers, or { code, said } when it ended before it did. */
  function begin() {
    const { file, log } = prepare(), written = createWriteStream(log, { mode: 0o600 });
    written.on('error', () => {});
    let said = '', out = '', answered = false, tooLate = false;
    const mine = spawnProcess(program, [...args, 'serve', '--attached', '--config', file, '--port', '0'], { cwd: folder, env: clean, windowsHide: true, stdio: 'pipe' });
    child = mine;
    mine.stdin.on('error', () => {});   // it ended before it could be asked to
    return new Promise(resolve => {
      const slow = setTimeout(() => { tooLate = true; said += '\nIt did not answer in time.'; ask(mine); }, answering);
      const over = code => {
        if (child !== mine) return;
        clearTimeout(slow); child = null; written.end();
        url = null;
        if (!answered) return resolve({ code, said });
        if (ending || !wanted) return;
        if (code === START_AGAIN) return void start().catch(() => {});
        fail(said);
      };
      mine.on('error', error => { said += error.message; over(null); });
      mine.on('close', over);
      // It is over once it has ended and all it said is read. What it had started may hold on to where it wrote, and is not waited for.
      mine.on('exit', () => setTimeout(() => { mine.stdout.destroy(); mine.stderr.destroy(); }, 1000));
      mine.stderr.on('data', part => { written.write(part); said = (said + part).slice(-4000); });
      mine.stdout.on('data', part => {
        written.write(part);
        if (answered || tooLate) return;   // one that was given up is stopping, whatever it says now
        out = (out + part).slice(-4000);
        const found = ANSWERS.exec(out);
        if (found && +found[2] > 0 && +found[2] < 65536 && child === mine) { clearTimeout(slow); answered = true; resolve({ url: found[1] }); }
      });
    });
  }
  function fail(said) {
    // A program that broke gives its reason and then, under a line, where in its code that was.
    const last = said.split(/^-{5,}\s*$/m)[0].trim().split(/\r?\n/).filter(Boolean).at(-1);
    trouble = last?.replace(/^[\w.]+@.*?\(\d+\): /, '') ?? 'It ended without saying why.'; failedAt = Date.now();
    return new Error(trouble);
  }

  async function bringUp() {
    await ending;
    const until = Date.now() + inUse;
    for (;;) {
      if (!wanted) throw new Error('The server is stopping');
      let end;
      try { end = await begin(); } catch (error) { throw fail(error.message); }
      if (!wanted) throw new Error('The server is stopping');
      if (end.url) { trouble = null; known = true; return url = end.url; }
      if (end.code === START_AGAIN) continue;
      // The one before it, left by an app that ended at once, is still stopping.
      if ((end.code === IN_USE || IN_USE_SAYS.test(end.said)) && Date.now() < until) { await wait(500); continue; }
      throw fail(end.said);
    }
  }
  /**
   * Starts the server on `into`, or on the folder it had, unless it runs. Gives its address, or throws with what it said.
   * `before`: it has run there before, so what it left must be there.
   */
  function start(into = folder, before = known && into === folder) {
    if (url) return Promise.resolve(url);
    if (starting && !wanted) return starting.catch(() => {}).then(() => start(into, before));   // it is being given up
    if (!starting) { folder = into; known = before; wanted = true; trouble = null; starting = bringUp().finally(() => { starting = null; }); }
    return starting;
  }

  return {
    start,
    get running() { return child !== null; },
    /** What it said when it last ended by itself, or null. */
    get trouble() { return trouble; },
    /** Where it answers, for a request to it. One that ended by itself is started again, though not over and over. */
    address() {
      if (url) return Promise.resolve(url);
      if (starting) return starting;
      return wanted && Date.now() - failedAt >= failed ? start() : Promise.reject(new Error('The server is not running'));
    },
    /** Asks it to stop and waits until it has. */
    stop() {
      wanted = false; trouble = null; url = null;
      if (!child) return Promise.resolve();
      const mine = child;
      return ending ??= new Promise(resolve => {
        mine.once('close', () => { ending = null; resolve(); });
        ask(mine);
      });
    },
  };
}

/** Where the program of the server is, packed into the app, or null where the app came without one. */
export function ownProgram({ packaged, resources, given, platform = process.platform }) {
  const program = packaged ? join(resources, 'server', platform === 'win32' ? 'headcount.exe' : 'headcount') : given;
  return program && existsSync(program) ? program : null;
}
