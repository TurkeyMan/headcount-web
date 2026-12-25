// Opens a packed or installed app and checks that it reaches its first page. Run with the path of the program.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium } from 'playwright';

const program = process.argv[2];
assert.ok(program && existsSync(program), 'Give the path of the program; got ' + program);
const profile = mkdtempSync(join(tmpdir(), 'headcount-installed-')), port = join(profile, 'DevToolsActivePort');
const child = spawn(program, ['--user-data-dir=' + profile, '--remote-debugging-port=0'], { stdio: 'ignore' });
const ended = once(child, 'exit');
try {
  for (let tries = 0; !existsSync(port); tries++) { assert.ok(tries < 120 && child.exitCode === null, 'the app did not start'); await wait(250); }
  const browser = await chromium.connectOverCDP('http://127.0.0.1:' + readFileSync(port, 'utf8').split('\n')[0]);
  const context = browser.contexts()[0], page = context.pages()[0] ?? await context.waitForEvent('page');
  await page.getByRole('heading', { name: 'Connect to Headcount' }).waitFor({ timeout: 20_000 });
  assert.equal(page.url(), 'app://headcount/app/');
  console.log('PASS the packed app opens and asks which server to use');
  // Not started here: it would keep its company in the folder of whoever runs this.
  await page.getByRole('heading', { name: 'On this computer' }).waitFor();
  console.log('PASS it offers to run the server packed with it');
  // On Linux a sandbox can be missing. A page shut in has process numbers of its own and may ask the system for little (seccomp).
  if (process.platform === 'linux') {
    const read = (id, name) => { try { return readFileSync(`/proc/${id}/${name}`, 'utf8'); } catch { return ''; } };
    const ours = id => id === String(child.pid) || Number(id) > 1 && ours(/^PPid:\t(\d+)/m.exec(read(id, 'status'))?.[1] ?? 0);
    const pages = readdirSync('/proc').filter(id => /^\d+$/.test(id) && read(id, 'cmdline').includes('--type=renderer') && ours(id)).map(id => read(id, 'status'));
    assert.ok(pages.length > 0 && pages.every(status => /^NSpid:\t\d+\t\d+/m.test(status) && /^Seccomp:\t2$/m.test(status)), 'a page is not shut in:\n' + pages.join('\n'));
    console.log('PASS its pages are shut in');
  }
  await browser.close();
} finally {
  child.kill();
  await ended;
  // Windows can hold a file of the profile for a while after the app has ended, which says nothing of the app.
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch (error) { console.log('NOTE left behind: ' + error.message); }
}
