// The GitHub page of the settings on a company read from Serve, in a real browser: a token is connected, what it
// reaches is shown, agents are let to push through it, a repository is linked to a project, and it is disconnected.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startFileServer } from '../fixtures/file-server.ts';
import { GITHUB_PAT, inServeForgeFixture } from '../fixtures/in-serve-forge.ts';
import { webDir } from '../../tools/server-checkout.ts';

const files = await startFileServer(webDir);
const allowedBefore = process.env.HARNESS_ALLOWED_ORIGINS;
process.env.HARNESS_ALLOWED_ORIGINS = files.origin;
const fixture = await inServeForgeFixture();
const browser = await chromium.launch({ executablePath: process.env.WEB_BOOT_CHROMIUM });
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const problems: string[] = [];
  page.on('pageerror', error => problems.push(String(error)));
  await page.goto(files.origin + '/app/');
  await page.getByLabel('Serve address').fill(fixture.web.url);
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.getByLabel('Name').fill(fixture.credentials.login);
  await page.getByLabel('Password').fill(fixture.credentials.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.locator('.company-mark').waitFor();

  await page.getByRole('button', { name: 'Settings' }).click();
  const settings = page.locator('.settings');
  await settings.locator('nav').getByRole('button', { name: 'GitHub', exact: true }).click();
  // Nothing is connected yet. A token is pasted, and it is not kept in the page once sent.
  await settings.getByRole('button', { name: 'Connect with a token' }).click();
  const form = settings.locator('.add-form');
  await form.getByLabel('Token').fill(GITHUB_PAT);
  await form.getByLabel('Called').fill('Fixture token');
  await form.getByRole('button', { name: 'Connect with a token' }).click();
  // The connection opens on its own page: who it is, what it reaches and what agents may do through it.
  await settings.getByText('Fixture token · @fixture-user').first().waitFor();
  assert.equal(await settings.locator('.setting[data-key="state"] .value').innerText(), 'ok');
  assert.equal(await settings.locator('.setting[data-key="reaches"] .value').innerText(), '1 repository');
  await settings.getByText('example/repository').first().waitFor();
  assert.equal(await page.content().then(html => html.includes(GITHUB_PAT)), false);
  const access = () => fixture.h.db.get<{ access: string }>('SELECT access FROM forge_accounts WHERE id=1')!.access;
  assert.equal(access(), 'read_only');
  await settings.locator('.setting[data-key="access"]').getByRole('combobox').selectOption('read_write');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await assert.doesNotReject(async () => { for (let i = 0; access() !== 'read_write'; i++) { if (i > 50) throw new Error('not saved'); await page.waitForTimeout(100); } });
  console.log('PASS a token is connected and agents are let to push through it');

  const nav = (name: string) => settings.locator('nav').getByRole('button', { name, exact: true });
  // The same page says which project each repository is for, and links it to one.
  const linked = () => fixture.h.db.all<{ base: string; access: string }>('SELECT base, access FROM forge_project_repositories');
  const reached = settings.locator('.setting[data-key="repositories"] tbody tr', { hasText: 'example/repository' });
  await reached.getByText('none yet').waitFor();
  await settings.getByRole('button', { name: 'Link to a project' }).click();
  assert.equal(await form.getByLabel('Repository').inputValue(), await form.getByLabel('Repository').locator('option', { hasText: 'example/repository' }).getAttribute('value'));
  await form.getByLabel('Project').selectOption({ label: 'Repository project' });
  await form.getByLabel('Agents may').selectOption('read_only');
  await form.getByRole('button', { name: 'Link to a project' }).click();
  await reached.getByText('Repository project').waitFor();
  assert.deepEqual(linked().map(one => [one.base, one.access]), [['main', 'read_only']]);
  // A project whose links cannot be read is named, beside the link that is known.
  fixture.h.defineProject({ by: 1, slug: 'unread', name: 'Unread project' });
  const unread = (url: URL) => url.pathname.endsWith('/project/unread/forge');
  await page.route(unread, route => route.fulfill({ status: 500, json: { error: 'Not now.' } }));
  const again = async () => { await nav('GitHub').click(); await settings.locator('.item-list .row', { hasText: 'Fixture token' }).click(); };
  await again();
  await reached.getByText('Repository project · could not read Unread project').waitFor();
  await page.unroute(unread);
  await again();
  await reached.getByText('Repository project', { exact: true }).waitFor();
  fixture.h.db.run('DELETE FROM forge_project_repositories');
  console.log('PASS a repository is linked to a project from the connection that reaches it');

  // A project is linked to a repository the connection reaches, and unlinked after asking.
  await nav('Projects').click();
  await settings.locator('.item-list .row', { hasText: 'Repository project' }).click();
  await settings.getByRole('button', { name: 'Link a repository' }).click();
  await settings.locator('.add-form').getByLabel('Repository').selectOption({ label: 'example/repository · through Fixture token · @fixture-user' });
  await settings.locator('.add-form').getByRole('button', { name: 'Link a repository' }).click();
  const link = settings.locator('.things tbody tr', { hasText: 'example/repository' });
  await link.waitFor();
  assert.match(await link.innerText(), /main[\s\S]*Fixture token[\s\S]*push/);
  assert.deepEqual(linked().map(one => [one.base, one.access]), [['main', 'read_write']]);
  await link.getByRole('button', { name: 'Unlink' }).click();
  await settings.getByText('Unlink this repository from the project?').waitFor();
  await link.locator('.act').getByRole('button', { name: 'Unlink' }).click();
  await link.waitFor({ state: 'detached' });
  assert.deepEqual(linked(), []);
  console.log('PASS a project is linked to a repository and unlinked');

  await nav('GitHub').click();
  await settings.locator('.item-list .row', { hasText: 'Fixture token' }).click();
  // Disconnecting asks first, in place.
  await settings.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await settings.getByText('Disconnect this connection to GitHub?').waitFor();
  await settings.locator('.act').getByRole('button', { name: 'Disconnect', exact: true }).click();
  await settings.locator('.setting[data-key="state"] .value', { hasText: 'disconnected' }).waitFor();
  assert.equal(await settings.locator('.setting[data-key="access"]').count(), 0);
  console.log('PASS a connection is disconnected after asking');
  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  if (allowedBefore === undefined) delete process.env.HARNESS_ALLOWED_ORIGINS; else process.env.HARNESS_ALLOWED_ORIGINS = allowedBefore;
  await fixture.close();
  files.close();
}
