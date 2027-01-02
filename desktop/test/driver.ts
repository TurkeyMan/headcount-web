// What the tests of the app share: throwaway servers on this machine, and the app started on a profile of its own.
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { _electron, type ElectronApplication, type Page } from 'playwright';
import { CompanyContext } from '#headcount/company.ts';
import { registerCompany } from '#headcount/company-registration.ts';
import { DB } from '#headcount/db.ts';
import { Harness } from '#headcount/harness.ts';
import { openWebCompanies } from '#headcount/web-companies.ts';
import { startWeb } from '#headcount/web.ts';
import { seedFixtureLogin } from '../../test/fixtures/auth-client.ts';

// The servers allow no other origin, as a server is by default.
delete process.env.HARNESS_ALLOWED_ORIGINS;
export type Account = { login: string; password: string };

/** A server with one company of its own, holding the agents named. */
export const serve = (root: string, name: string, ...agents: string[]) => serveAll(root, { [name]: agents });
/** A server with companies, each by its name with the agents it holds, and one person who is in them all. */
export async function serveAll(root: string, holding: Record<string, string[]>) {
  const all = Object.entries(holding).map(([name, agents]) => {
    const h = new Harness(new DB(new CompanyContext(join(root, name), name)));
    h.definePosition({ slug: 'manager', title: 'Manager', can_manage: true });
    h.definePosition({ slug: 'builder', title: 'Builder', reports_to: 'manager' });
    h.hire({ handle: 'operator', name: 'Olive Operator', kind: 'human', position: 'manager' });
    for (const agent of agents) h.hire({ handle: agent.toLowerCase(), name: agent, kind: 'agent', position: 'builder' });
    registerCompany(h.db, { name: name + ' company', owner: 'operator' });
    return h;
  });
  const [h] = all, operator = h.staff('operator'), authDb = join(root, h.context.id + '-auth.db');
  let web!: ReturnType<typeof startWeb>;
  const companies = openWebCompanies(h, operator.handle, all.length === 1 ? undefined : { version: 2, revision: 'test', companies: all.map(one => ({ id: one.context.id, home: one.context.home, operator: operator.handle })) });
  await new Promise<void>(onListening => { web = startWeb(h, { me: operator.handle, companies, authDb, port: 0, publicOrigin: '', onListening }); });
  const account: Account = await seedFixtureLogin(authDb, all.map(one => ({ company_id: one.context.id, staff_id: one.staff('operator').id })));
  return { h, all, url: web.url, origin: new URL(web.url).origin, account, async close() { await web.close(); companies.close(); for (const one of all) one.db.raw.close(); } };
}

/** The app on the profile in `folder`, with `given` in its environment. `problems` gathers what goes wrong in any of its pages. */
export function driveApp(folder: string, given: Record<string, string> = {}) {
  const env = { ...process.env } as Record<string, string>, problems: string[] = [], own = join(import.meta.dirname, '..');
  for (const name of Object.keys(env)) if (/^(HARNESS|HEADCOUNT|ELECTRON|NODE_OPTIONS)/.test(name)) delete env[name];
  Object.assign(env, given);
  let app: ElectronApplication | undefined;
  return {
    problems,
    get app() { return app!; },
    async open(): Promise<Page> {
      app = await _electron.launch({ executablePath: createRequire(import.meta.url)('electron'), args: [own, '--user-data-dir=' + folder], cwd: own, env });
      const watch = (page: Page) => {
        page.on('pageerror', error => problems.push(String(error)));
        page.on('console', message => { if (/Content Security Policy|Refused to/.test(message.text())) problems.push(message.text()); });
      };
      app.on('window', watch);
      const page = await app.firstWindow();
      watch(page);
      return page;
    },
    async close() { await app?.close(); app = undefined; },
  };
}
/**
 * Waits for a click that closes the window it is in. Playwright may find the window gone before it is done with the click,
 * and says so as a failure; here that is what the click was for. A click that fails in any other way still does.
 */
export const closing = (click: Promise<unknown>) => click.catch(error => { if (!/has been closed/.test(String(error))) throw error; });
export async function signIn(page: Page, account: Account, remember: boolean) {
  await page.getByLabel('Name').fill(account.login);
  await page.getByLabel('Password').fill(account.password);
  if (remember) await page.getByLabel('Remember me on this device').check();
  await page.getByRole('button', { name: 'Sign in' }).click();
}
export async function team(page: Page, name: string) {
  await page.getByRole('button', { name: 'Team', exact: true }).click();
  await page.locator('.navigator .row', { hasText: name }).first().waitFor();
}
// Only files: on Linux the profile also holds links and sockets that lead nowhere a test can read.
export const written = (folder: string): string[] => readdirSync(folder, { withFileTypes: true, recursive: true }).filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name));
