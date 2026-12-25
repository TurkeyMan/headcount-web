// Bringing in what Claude Code remembers of a folder: into a project from its settings, and along with a session. In a real
// browser on a company read from Serve, with a Claude profile made for it.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { claudeProjectFolder } from '#headcount/claude-memories.ts';
import { SessionImports } from '#headcount/external-session-import.ts';
import { pass, signedIn } from '../fixtures/signed-in.ts';

const made = realpathSync.native(mkdtempSync(join(tmpdir(), 'headcount-claude-'))), profile = join(made, 'profile'), cwd = join(made, 'site'), [source, second] = [randomUUID(), randomUUID()];
const remembers = (folder: string, files: Record<string, string>) => { const dir = join(profile, 'projects', claudeProjectFolder(folder), 'memory'); mkdirSync(dir, { recursive: true }); for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text); };
mkdirSync(cwd);
remembers(cwd, { 'style.md': '---\nname: code-style\ndescription: Tabs, not spaces\n---\nUse **tabs**.\n', 'deploy.md': 'Deploy with the release script.\n', 'empty.md': '' });
remembers(join(made, 'elsewhere'), { 'other.md': 'Of no matter here.\n' });
for (const id of [source, second]) writeFileSync(join(profile, 'projects', claudeProjectFolder(cwd), id + '.jsonl'), JSON.stringify({ type: 'user', uuid: randomUUID(), parentUuid: null, isSidechain: false, sessionId: id, cwd,
  timestamp: new Date().toISOString(), message: { role: 'user', content: 'How is the site built?' } }) + '\n');

try {
  await signedIn((h, me) => {
    h.defineProject({ slug: 'site', name: 'Site', by: me.id });
    h.definePosition({ slug: 'hands', title: 'Hands', kind: 'worker', project: 'site', reports_to: 'manager' });
    h.saveAdditionalWorkdirs(me.id, 'project', 'site', [cwd], 0);
    h.setAccountUsage(h.defineAccount({ name: 'studio', provider: 'claude', kind: 'config_dir', value: profile }).id, { ok: true, checked_at: new Date().toISOString(), windows: [], default_model: 'claude-opus-fixture', models: [{ id: 'claude-opus-fixture' }] });
    h.ctxSet(me, 'P:site', 'deploy', 'Ask before it goes out.');
  }, async ({ h, me, page, shot }) => {
    page.setDefaultTimeout(10_000);
    const settings = page.locator('.window.settings'), form = page.getByRole('dialog').last(), held = (scope: string) => h.ctxScopeIndex(me, scope).entries.map(one => one.key).sort();
    const pick = (name: string) => form.locator('.memory-picks label', { hasText: name });

    // Into a project. The folder it works in is found by itself, and what is there already is told apart.
    await page.locator('.rail').getByRole('button', { name: 'Settings' }).click();
    await settings.locator('nav').getByRole('button', { name: 'Projects' }).click();
    await settings.getByRole('button', { name: /^Site/ }).click();
    await settings.getByRole('button', { name: 'Import from Claude Code…' }).click();
    await form.getByLabel('Account').selectOption('studio');
    await form.getByText('1 new, 1 changed, 1 left out').waitFor();
    assert.match(await form.getByLabel('Folder').locator('option:checked').innerText(), /site · 3 memories · this project works here$/);
    await pick('empty.md').getByText('left out: empty body').waitFor();
    assert.equal(await pick('deploy').getByRole('checkbox').isChecked(), true);
    await pick('deploy').getByRole('checkbox').uncheck();
    await shot('memory-import');
    await form.getByRole('button', { name: 'Import', exact: true }).click();
    await settings.locator('.memories summary', { hasText: 'code-style' }).getByText('Tabs, not spaces').waitFor();
    assert.deepEqual([held('P:site'), h.ctxGet(me, 'P:site', 'deploy').value], [['code-style', 'deploy'], 'Ask before it goes out.']);
    await settings.getByRole('button', { name: 'Import from Claude Code…' }).click();
    await form.getByLabel('Account').selectOption('studio');
    await form.getByText('1 changed, 1 already there, 1 left out').waitFor();
    await pick('deploy').getByRole('checkbox').uncheck();
    assert.equal(await form.getByRole('button', { name: 'Import', exact: true }).isDisabled(), true);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await settings.waitFor({ state: 'detached' });
    pass('what Claude Code remembers is brought into a project, only what was chosen');

    // With a session, to the new agent itself.
    await page.locator('.rail').getByRole('button', { name: 'Team', exact: true }).click();
    await page.getByRole('button', { name: 'Add an agent to Hands' }).click();
    await page.locator('.pool-form').getByRole('button', { name: 'Import a session…' }).click();
    await form.getByLabel('Account').selectOption('studio');
    await form.locator('.import-row', { hasText: 'The site' }).click();
    await form.getByText('What Claude Code remembers of this folder').waitFor();
    await form.getByLabel('Put them in').selectOption({ label: 'The new agent' });
    await form.getByText('2 new, 1 left out').waitFor();
    await form.getByLabel('What to call the new agent').fill('Sid');
    await form.getByRole('checkbox', { name: 'The working folder shown above is right.' }).check();
    await shot('memory-import-session');
    await form.getByRole('button', { name: 'Import', exact: true }).click();
    await form.waitFor({ state: 'detached', timeout: 30_000 });
    assert.deepEqual([held('@sid'), held('P:site')], [['code-style', 'deploy'], ['code-style', 'deploy']]);
    assert.equal(h.ctxGet(me, 'P:site', 'deploy').value, 'Ask before it goes out.');
    pass('a session brings the memories of its folder along, to where they were put');

    // The session comes in and its memories do not. The agent is there and is shown, and it is said what is missing. The
    // form is gone, and the session is no longer offered: another import would make a second agent of it.
    const set = h.ctxSet;
    h.ctxSet = () => { throw new Error('The disk is full.'); };
    await page.getByRole('button', { name: 'Add an agent to Hands' }).click();
    await page.locator('.pool-form').getByRole('button', { name: 'Import a session…' }).click();
    await form.getByLabel('Account').selectOption('studio');
    await form.locator('.import-row', { hasText: 'The other' }).click();
    await form.getByLabel('Put them in').selectOption({ label: 'The new agent' });
    await form.getByText('2 new, 1 left out').waitFor();
    await form.getByLabel('What to call the new agent').fill('Olga');
    await form.getByRole('checkbox', { name: 'The working folder shown above is right.' }).check();
    await form.getByRole('button', { name: 'Import', exact: true }).click();
    const missed = page.getByRole('dialog', { name: 'The session is here, without its memories' });
    await missed.getByRole('alert').getByText('The disk is full.').waitFor({ timeout: 30_000 });
    h.ctxSet = set;
    assert.deepEqual([await page.getByRole('dialog').count(), await missed.getByRole('button').allInnerTexts(), held('@olga')], [1, ['Close'], []]);
    await shot('memory-import-missed');
    await missed.getByRole('button', { name: 'Close' }).click();
    await page.locator('.navigator .row', { hasText: 'Olga' }).waitFor();
    await page.locator('.stack.focused .tab.active', { hasText: 'Olga' }).waitFor();
    await page.getByRole('button', { name: 'Add an agent to Hands' }).click();
    await page.locator('.pool-form').getByRole('button', { name: 'Import a session…' }).click();
    await form.getByLabel('Account').selectOption('studio');
    await form.locator('.import-row', { hasText: 'The third' }).waitFor();
    assert.equal(await form.locator('.import-row', { hasText: 'The other' }).count(), 0);
    pass('a session whose memories could not be copied is there, and is not offered again');
  }, (h, root) => ({ scheduled: () => h, sessionImports: new SessionImports([h], async () => [[source, 'The site'], [second, 'The other'], [randomUUID(), 'The third']].map(([id, title]) => ({ id, title, cwd, model: 'claude-opus-fixture' })), join(root, 'checkout'), join(root, 'tmp')) }));
} finally { rmSync(made, { recursive: true, force: true, maxRetries: 5 }); }
