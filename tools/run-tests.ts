import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { serverPath, serverRoot, webDir, webRoot } from './server-checkout.ts';

const requested = process.argv.slice(2);
const browserFiles = new Set(readdirSync(join(webRoot, 'test/browser')).filter(file => file.endsWith('.ts')));
// Start longer scenarios first so their waits overlap other tests.
const priority = ['message-links.ts', 'decision-revise.ts', 'web-companies.ts', 'person-details-route-focus.ts',
  'start-failure.ts', 'message-panes-ordinary.ts', 'roles-clone-delete.ts', 'host-pause.ts']
  .filter(file => browserFiles.delete(file));
const files = requested.length ? requested : [...priority, ...browserFiles].map(file => 'test/browser/' + file)
  .concat([
    'activity-preview.mjs', 'attention-binding-http.mjs', 'attention-binding.mjs', 'attention.ts', 'browser-ui.mjs',
    'burn.ts', 'chat-ticket-regressions.ts', 'chat-ticket-titles.ts', 'chats-normal-entry.ts', 'chats-normal-http.ts',
    'company-binding.mjs', 'company-context.test.mjs', 'company-guidance-view.mjs',
    'conversation-selection.ts', 'core/access.mjs', 'core/address.mjs', 'core/api.ts', 'core/boundary.ts', 'core/drafts.mjs', 'core/elsewhere.mjs', 'core/live.mjs', 'core/local-memory.ts', 'core/kept-workspace.mjs', 'core/place.mjs', 'core/pull.mjs', 'core/resets.ts', 'core/routes-staff.mjs', 'core/session-server.mjs', 'core/server-restart.ts', 'core/session-notices.ts', 'core/session-steps.ts', 'core/session.ts', 'core/workspace-layout.mjs', 'core/write-journal.mjs', 'draft-files.mjs', 'image-viewer-http.ts', 'knowledge-controller.mjs',
    'knowledge-find-adapter.mjs', 'management-recovery.mjs', 'markup-links.ts', 'member-activity.ts',
    'message-lifecycle.mjs', 'message-reconciliation.mjs', 'message-state-shared-drafts.ts', 'message-state.mjs',
    'message-workspace.mjs', 'model-commit.ts', 'panel-resizer.ts', 'personal-conversations-api.mjs',
    'pr-ref.ts', 'pr-status-cli.ts', 'pr-status-ui.mjs', 'projects-fixture-http.mjs', 'projects-literal-new.mjs',
    'projects-normal-http.ts', 'projects-recovery-route.ts', 'projects.mjs', 'roles-configuration-http.ts',
    'roles-configuration.ts', 'session-ui-integration.ts', 'shell-composition-http.mjs', 'shell-http.ts',
    't100-visual-diagnostics.ts', 't142-fixture-http.mjs', 't145-fixture-http.mjs', 'ticket-filters-http.ts',
    'ticket-hierarchy.ts', 'tickets-fixture.ts', 'web-asset-imports.ts', 'web-companies.ts',
  ].map(file => 'test/' + file));

const jobs = Number(process.env.HARNESS_TEST_JOBS ?? Math.min(4, availableParallelism()));
if (!Number.isSafeInteger(jobs) || jobs < 1) throw new Error('HARNESS_TEST_JOBS must be a positive integer');
if (!existsSync(serverPath('src/cli.ts'))) throw new Error('Set HEADCOUNT_SERVER_DIR to a Headcount server checkout.');

const scratch = mkdtempSync(join(tmpdir(), 'headcount-web-tests-'));
const preload = pathToFileURL(join(import.meta.dirname, 'resolve-server.ts')).href;
const workers = Math.min(jobs, files.length);
const failures: string[] = [];
let next = 0;

function run(file: string, env: NodeJS.ProcessEnv) {
  return new Promise<void>((resolve, reject) => {
    const windows = process.platform === 'win32';
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', file], {
      cwd: webRoot, env, detached: !windows, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let expired = false;
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8').on('data', chunk => { output = (output + chunk).slice(-32_000); });
    }
    const timer = setTimeout(() => {
      expired = true;
      if (child.pid !== undefined) {
        if (windows) {
          spawnSync('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, timeout: 5000 });
          child.kill('SIGKILL');
        } else {
          try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already exited */ }
        }
      }
      child.stdout.destroy();
      child.stderr.destroy();
    }, 180_000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (code === 0 && !expired) resolve();
      else reject(new Error((expired ? 'Timed out' : 'Exited with ' + (signal ?? code)) + '\n' + output));
    });
  });
}

async function worker() {
  while (next < files.length) {
    const index = next++;
    const file = files[index];
    const home = join(scratch, String(index));
    mkdirSync(home);
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(PATH|PATHEXT|SystemRoot|WINDIR|ComSpec|SYSTEMDRIVE|OS|LANG|LC_ALL|NUMBER_OF_PROCESSORS|PLAYWRIGHT_BROWSERS_PATH|WEB_BOOT_CHROMIUM|FAILURE_DIR|SETTINGS_EDGE_BIN)$/i.test(key)));
    env.PLAYWRIGHT_BROWSERS_PATH ??= '0';
    Object.assign(env, {
      HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, TMP: home, TEMP: home, TMPDIR: home,
      HARNESS_HOME: join(home, 'data'), CODEX_HOME: join(home, 'codex'), CLAUDE_CONFIG_DIR: join(home, 'claude'),
      HARNESS_FIXTURE_HOME_ONLY: '1', HEADCOUNT_SERVER_DIR: serverRoot, HARNESS_WEB_DIR: webDir,
      NODE_OPTIONS: '--import=' + preload,
    });
    const start = performance.now();
    try {
      await run(file, env);
      console.log(`Passed ${file} in ${Math.round(performance.now() - start)}ms`);
    } catch (error) {
      failures.push(file);
      console.error(`Failed ${file} after ${Math.round(performance.now() - start)}ms\n${error instanceof Error ? error.message : error}`);
    }
  }
}

try {
  console.log(`Running ${files.length} test files with ${workers} workers`);
  await Promise.all(Array.from({ length: workers }, worker));
  if (failures.length) {
    console.error(`${failures.length} test files failed: ${failures.join(', ')}`);
    process.exitCode = 1;
  }
} finally {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
}
