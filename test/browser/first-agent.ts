// Adding an agent with a job of its own, and the account it runs on, in a real browser on a company read from Serve.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { CompanyContext } from '#headcount/company.ts';
import { registerCompany } from '#headcount/company-registration.ts';
import { DB } from '#headcount/db.ts';
import { Harness } from '#headcount/harness.ts';
import { openWebCompanies } from '#headcount/web-companies.ts';
import { startWeb } from '#headcount/web.ts';
import { seedFixtureLogin } from '../fixtures/auth-client.ts';
import { startFileServer } from '../fixtures/file-server.ts';
import { webDir } from '../../tools/server-checkout.ts';

const pass = (name: string) => console.log('PASS ' + name);
const files = await startFileServer(webDir), shots = process.env.SCAFFOLD_SHOTS;
const root = mkdtempSync(join(tmpdir(), 'headcount-first-agent-')), authDb = join(root, 'auth.db');
// The sign-ins of whoever runs this are left alone.
for (const [name, folder] of [['CLAUDE_CONFIG_DIR', 'claude'], ['CODEX_HOME', 'codex']]) mkdirSync(process.env[name] = join(root, folder));
const h = new Harness(new DB(new CompanyContext(join(root, 'company'), 'fixture')));
h.definePosition({ slug: 'manager', title: 'Manager', can_manage: true });
const operator = h.hire({ handle: 'operator', name: 'Olive Operator', kind: 'human', position: 'manager' });
registerCompany(h.db, { name: 'Fixture Company', owner: operator.handle });
// Two accounts with what they offer, so there is something to choose between.
const checkedAt = new Date().toISOString();
for (const [name, provider, model] of [['anthropic', 'claude', 'claude-opus-fixture'], ['openai', 'codex', 'gpt-fixture']] as const)
  h.setAccountUsage(h.defineAccount({ name, provider }).id, { ok: true, checked_at: checkedAt, windows: [], models: [{ id: model }] });

const allowedBefore = process.env.HARNESS_ALLOWED_ORIGINS;
process.env.HARNESS_ALLOWED_ORIGINS = files.origin;
let web: ReturnType<typeof startWeb> | undefined;
const browser = await chromium.launch({ executablePath: process.env.WEB_BOOT_CHROMIUM });
try {
  const companies = openWebCompanies(h, operator.handle, undefined);
  await new Promise<void>(onListening => { web = startWeb(h, { me: operator.handle, companies, authDb, port: 0, publicOrigin: '', onListening }); });
  const login = await seedFixtureLogin(authDb, [{ company_id: 'fixture', staff_id: operator.id }]);
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const problems: string[] = [];
  page.on('pageerror', error => problems.push(String(error)));
  const shot = async (name: string) => { if (shots) { await page.waitForTimeout(250); await page.screenshot({ path: `${shots}/${name}.png` }); } };

  await page.goto(files.origin + '/app/');
  await page.getByLabel('Serve address').fill(web!.url);
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByLabel('Name').fill(login.login);
  await page.getByLabel('Password').fill(login.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.locator('.company-mark[title="Fixture Company"]').waitFor();
  await page.getByRole('button', { name: 'Team', exact: true }).click();

  // An agent with a job of its own: the job is made with it, and is told what it runs on.
  const add = page.locator('.navigator-head').getByRole('button', { name: 'Add an agent' });
  await add.click();
  const hiring = page.getByRole('dialog', { name: 'Add an agent' });
  await hiring.getByLabel('Name', { exact: true }).fill('Ivy');
  await hiring.getByRole('radio', { name: /^openai/ }).click();
  assert.equal(await hiring.getByRole('button', { name: 'Add Ivy' }).isDisabled(), true, 'it has no job yet');
  await hiring.getByLabel('Job').fill('Manager');
  await hiring.getByRole('button', { name: 'Add Ivy' }).click();
  await hiring.getByRole('alert').getByText('Manager is your own job').waitFor();
  await hiring.getByLabel('Job').fill('Release Scribe');
  await shot('live-hire');
  await hiring.getByRole('button', { name: 'Add Ivy' }).click();
  await page.locator('.tab.active', { hasText: 'Ivy' }).waitFor({ timeout: 15_000 });
  assert.equal(await page.getByLabel('Message').evaluate(box => box === document.activeElement), true, 'the chat is ready to be written in');
  const scribe = h.db.get<any>("SELECT * FROM positions WHERE slug='release-scribe'")!;
  assert.deepEqual([scribe.title, scribe.kind, h.db.get<any>('SELECT slug FROM positions WHERE id=?', scribe.reports_to)?.slug], ['Release Scribe', 'standing', 'manager']);
  assert.match(scribe.worker_model_pairs, /gpt-fixture/);
  // One who joins a job there already is runs on what it does, and a name that is taken is refused in place.
  await add.click();
  await hiring.getByLabel('Name', { exact: true }).fill('Ivy');
  // However it is written, it is the job there is.
  for (const written of ['release scribe', 'Release-Scribe']) {
    await hiring.getByLabel('Job').fill('Something new');
    await hiring.getByRole('radiogroup').waitFor();
    await hiring.getByLabel('Job').fill(written);
    await hiring.getByText('There is a job Release Scribe already. Ivy joins it').waitFor();
    assert.equal(await hiring.getByRole('radiogroup').isVisible(), false);
  }
  await hiring.getByRole('button', { name: 'Add Ivy' }).click();
  await hiring.getByRole('alert').getByText(/taken/).waitFor();
  await hiring.getByRole('button', { name: 'Cancel' }).click();
  pass('an agent is added with a job of its own');

  // A name that is taken is said before a job is made for it, so the next try chooses anew what that runs on.
  const roleOf = (slug: string) => h.db.get<any>('SELECT * FROM positions WHERE slug=? AND deleted_at IS NULL', slug);
  await add.click();
  await hiring.getByLabel('Name', { exact: true }).fill('Ivy');
  await hiring.getByLabel('Job').fill('Copy Editor');
  await hiring.getByRole('radio', { name: /^openai/ }).click();
  await hiring.getByRole('button', { name: 'Add Ivy' }).click();
  await hiring.getByRole('alert').getByText('@ivy is taken').waitFor();
  assert.equal(roleOf('copy-editor'), undefined);
  await hiring.getByLabel('Name', { exact: true }).fill('June');
  await hiring.getByRole('radio', { name: /^anthropic/ }).click();
  await hiring.getByRole('button', { name: 'Add June' }).click();
  await page.locator('.tab.active', { hasText: 'June' }).waitFor({ timeout: 15_000 });
  assert.match(roleOf('copy-editor').worker_model_pairs, /claude-opus-fixture/);
  assert.doesNotMatch(roleOf('copy-editor').worker_model_pairs, /gpt-fixture/);

  // When Serve refuses the agent after all, the job stays. The person is told that it is there, and is not offered a
  // choice that would not count. One made in its place by someone else meanwhile is left alone.
  await add.click();
  await hiring.getByLabel('Name', { exact: true }).fill('Lee');
  await hiring.getByLabel('Job').fill('Proof Reader');
  await hiring.getByRole('radio', { name: /^openai/ }).click();
  let replacement = 0;
  const adding = (url: URL) => url.pathname.endsWith('/tool/staff_hire');
  await page.route(adding, route => {
    h.db.run('DELETE FROM positions WHERE slug=?', 'proof-reader');
    replacement = h.definePosition({ slug: 'proof-reader', title: 'Proof Reader' }).id;
    return route.fulfill({ status: 400, json: { ok: false, error: 'Not now.' } });
  });
  await hiring.getByRole('button', { name: 'Add Lee' }).click();
  await hiring.getByRole('alert').getByText('Not now. The job Proof Reader had been made for Lee by then.').waitFor();
  await hiring.getByText('There is a job Proof Reader already.').waitFor();
  assert.equal(await hiring.getByRole('radiogroup').isVisible(), false);
  assert.equal(roleOf('proof-reader').id, replacement);
  await page.unroute(adding);

  // A job someone else makes while the form is open is not joined, nor changed, without a word.
  await hiring.getByLabel('Job').fill('Indexer');
  await hiring.getByRole('radio', { name: /^openai/ }).click();
  h.definePosition({ slug: 'indexer', title: 'Indexer' });
  await hiring.getByRole('button', { name: 'Add Lee' }).click();
  await hiring.getByRole('alert').getByText('The job Indexer has been made in the meantime').waitFor();
  assert.equal(roleOf('indexer').worker_model_pairs, null);
  assert.equal(h.db.get("SELECT 1 FROM staff WHERE handle='lee'"), undefined);
  await hiring.getByText('There is a job Indexer already.').waitFor();
  // Nor is another one made in its place.
  h.db.run('DELETE FROM positions WHERE slug=?', 'indexer');
  h.definePosition({ slug: 'between', title: 'Between' });   // so the new one has an id of its own
  h.definePosition({ slug: 'indexer', title: 'Indexer' });
  await hiring.getByRole('button', { name: 'Add Lee' }).click();
  await hiring.getByRole('alert').getByText('The job Indexer has been made in the meantime').waitFor();
  assert.equal(h.db.get("SELECT 1 FROM staff WHERE handle='lee'"), undefined);
  await hiring.getByRole('button', { name: 'Add Lee' }).click();
  await page.locator('.tab.active', { hasText: 'Lee' }).waitFor({ timeout: 15_000 });
  // Between the last look and the making of the job, only the server can tell. This one does not look, so its answer is given for it.
  await add.click();
  await hiring.getByLabel('Name', { exact: true }).fill('Max');
  await hiring.getByLabel('Job').fill('Binder');
  await hiring.getByRole('radio', { name: /^openai/ }).click();
  await page.route('**/tool/position_define', async route => {
    assert.equal(route.request().postDataJSON().expected_model_choices_version, '');
    h.definePosition({ slug: 'binder', title: 'Binder' });
    await route.fulfill({ status: 409, json: { ok: false, error: 'There is such a role.', code: 'VERSION_CHANGED' } });
  }, { times: 1 });
  await hiring.getByRole('button', { name: 'Add Max' }).click();
  await hiring.getByRole('alert').getByText('The job Binder has been made in the meantime. Add Max again to join it.').waitFor();
  assert.deepEqual([roleOf('binder').worker_model_pairs, h.db.get("SELECT 1 FROM staff WHERE handle='max'")], [null, undefined]);
  await hiring.getByText('There is a job Binder already.').waitFor();
  await hiring.getByRole('button', { name: 'Add Max' }).click();
  await page.locator('.tab.active', { hasText: 'Max' }).waitFor({ timeout: 15_000 });
  pass('an agent never joins or changes a job without the person being told');

  // A sign-in is ready only with a model it offers, whatever was chosen for it before.
  const [claude, codex] = ['anthropic', 'openai'].map(name => h.account(name).id);
  h.db.run("UPDATE accounts SET default_model='claude-gone' WHERE id=?", claude);
  h.db.run("UPDATE accounts SET default_model='gpt-gone' WHERE id=?", codex);
  h.setAccountUsage(codex, { ok: true, checked_at: checkedAt, windows: [], models: [] });
  await add.click();
  await hiring.getByRole('radio', { name: 'openai It offers no models' }).waitFor();
  await hiring.getByRole('radio', { name: 'anthropic claude-opus-fixture' }).click();
  await hiring.getByLabel('Name', { exact: true }).fill('Kit');
  await hiring.getByLabel('Job').fill('Archivist');
  await hiring.getByRole('button', { name: 'Add Kit' }).click();
  await page.locator('.tab.active', { hasText: 'Kit' }).waitFor({ timeout: 15_000 });
  assert.match(roleOf('archivist').worker_model_pairs, /claude-opus-fixture/);
  pass('a sign-in counts as ready only with a model it offers');

  // An account is added in the settings.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.locator('.settings');
  await settings.locator('nav').getByRole('button', { name: 'Model accounts', exact: true }).click();
  await settings.getByRole('button', { name: 'Add an account' }).click();
  const form = settings.locator('.add-form');
  await form.getByLabel('Name', { exact: true }).fill('Spare Key');
  await form.getByLabel('Signs in with').selectOption('api_key_env');
  await form.getByLabel('Its folder').fill('SPARE_KEY');
  await form.getByRole('button', { name: 'Add an account' }).click();
  await settings.getByText('a key in an environment variable').waitFor();
  assert.deepEqual({ ...h.db.get<any>("SELECT provider, kind, value FROM accounts WHERE name='spare-key'") }, { provider: 'claude', kind: 'api_key_env', value: 'SPARE_KEY' });
  pass('a model account is added in the settings');
  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  if (allowedBefore === undefined) delete process.env.HARNESS_ALLOWED_ORIGINS; else process.env.HARNESS_ALLOWED_ORIGINS = allowedBefore;
  await web?.close();
  files.close();
  h.db.raw.close();
  // A program Serve asked whether it is signed in may still be ending there; not blocking lets it.
  await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
}
