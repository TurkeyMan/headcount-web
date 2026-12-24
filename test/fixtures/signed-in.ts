// A company of its own on a local Serve, and a browser signed in to it with the new interface, for the tests of one thing
// that is done in it. The page comes from a plain file server, so nothing rests on Serve hosting it.
import { mkdirSync, mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright';
import { CompanyContext } from '#headcount/company.ts';
import { registerCompany } from '#headcount/company-registration.ts';
import { DB } from '#headcount/db.ts';
import { Harness } from '#headcount/harness.ts';
import { openWebCompanies } from '#headcount/web-companies.ts';
import { startWeb } from '#headcount/web.ts';
import { seedFixtureLogin } from './auth-client.ts';
import { startFileServer } from './file-server.ts';
import { webDir } from '../../tools/server-checkout.ts';

export type SignedIn = { h: Harness; me: ReturnType<Harness['hire']>; page: Page; shot(name: string): Promise<void> };

/**
 * Runs `test` as Olive Operator, a person who manages the company, on a workspace that is open. `prepare` fills the
 * company first. `serve` gives what Serve is started with beside it, from the company and an empty folder. What the page
 * throws fails the test.
 */
export async function signedIn(prepare: (h: Harness, me: SignedIn['me']) => void, test: (given: SignedIn) => Promise<void>, serve: (h: Harness, root: string) => Partial<Parameters<typeof startWeb>[1]> = () => ({})) {
  const root = mkdtempSync(join(tmpdir(), 'headcount-signed-in-')), authDb = join(root, 'auth.db'), shots = process.env.SCAFFOLD_SHOTS;
  // The sign-ins of whoever runs this are left alone.
  const before = { ...process.env };
  for (const [name, folder] of [['CLAUDE_CONFIG_DIR', 'claude'], ['CODEX_HOME', 'codex']] as const) mkdirSync(process.env[name] = join(root, folder));
  const files = await startFileServer(webDir);
  process.env.HARNESS_ALLOWED_ORIGINS = files.origin;
  const h = new Harness(new DB(new CompanyContext(join(root, 'company'), 'fixture')));
  h.definePosition({ slug: 'manager', title: 'Manager', can_manage: true });
  const me = h.hire({ handle: 'operator', name: 'Olive Operator', kind: 'human', position: 'manager' });
  registerCompany(h.db, { name: 'Fixture Company', owner: me.handle });
  // Two model accounts with what they offer, so agents can be given something to run on.
  for (const [name, provider, model] of [['anthropic', 'claude', 'claude-opus-fixture'], ['openai', 'codex', 'gpt-fixture']] as const)
    h.setAccountUsage(h.defineAccount({ name, provider }).id, { ok: true, checked_at: new Date().toISOString(), windows: [], models: [{ id: model }] });
  let web: ReturnType<typeof startWeb> | undefined;
  const browser = await chromium.launch({ executablePath: process.env.WEB_BOOT_CHROMIUM });
  try {
    prepare(h, me);
    const companies = openWebCompanies(h, me.handle, undefined);
    await new Promise<void>(onListening => { web = startWeb(h, { me: me.handle, companies, authDb, port: 0, publicOrigin: '', onListening, ...serve(h, root) }); });
    const login = await seedFixtureLogin(authDb, [{ company_id: 'fixture', staff_id: me.id }]);
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } }), problems: string[] = [];
    page.on('pageerror', error => problems.push(String(error)));
    await page.goto(files.origin + '/app/');
    // A page that does not start says why at once, in place of a wait for what never comes.
    await page.getByLabel('Serve address').waitFor({ timeout: 15_000 }).catch(error => { throw problems.length ? new Error('The page did not start: ' + problems.join('\n')) : error; });
    await page.getByLabel('Serve address').fill(web!.url);
    await page.getByRole('button', { name: 'Connect' }).click();
    await page.getByLabel('Name').waitFor({ timeout: 15_000 }).catch(async error => { throw new Error(`No sign-in came. The page says: ${(await page.locator('body').innerText()).replace(/\s+/g, ' ')}\n${error.message}`); });
    await page.getByLabel('Name').fill(login.login);
    await page.getByLabel('Password').fill(login.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.locator('.company-mark[title="Fixture Company"]').waitFor();
    await test({ h, me, page, shot: async name => { if (shots) { await page.waitForTimeout(250); await page.screenshot({ path: `${shots}/${name}.png` }); } } });
    if (problems.length) throw new Error('The page threw: ' + problems.join('\n'));
  } finally {
    await browser.close();
    for (const name of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'HARNESS_ALLOWED_ORIGINS']) if (before[name] === undefined) delete process.env[name]; else process.env[name] = before[name];
    await web?.close();
    files.close();
    h.db.raw.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
export const pass = (name: string) => console.log('PASS ' + name);
