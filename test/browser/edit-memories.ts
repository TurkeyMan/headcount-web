// Reading what an agent, a role and a project remember, adding to it, changing it and deleting from it: in the agent's
// context and in the settings. In a real browser on a company read from Serve.
import assert from 'node:assert/strict';
import { pass, signedIn } from '../fixtures/signed-in.ts';

await signedIn((h, me) => {
  h.defineProject({ slug: 'site', name: 'Site', by: me.id });
  h.definePosition({ slug: 'builder', title: 'Builder', reports_to: 'manager', project: 'site' });
  const ada = h.hire({ handle: 'ada', name: 'Ada', kind: 'agent', position: 'builder' });
  h.ctxSet(ada, 'me', 'open work', 'Pick up at the **form**.', 'Where the form stands');
  h.ctxSet(ada, 'P:site', 'how it builds', 'Run the build twice.');
}, async ({ h, me, page, shot }) => {
  page.setDefaultTimeout(8000);
  // The window on top is the last of them.
  const windows = page.getByRole('dialog'), form = windows.last(), field = (name: string) => form.getByLabel(name, { exact: true }), press = (name: string) => form.getByRole('button', { name, exact: true }).click();
  const isLeft = async (many: number) => { await page.waitForFunction(n => document.querySelectorAll('.overlay').length === n, many); };
  const held = (scope: string) => h.ctxScopeIndex(me, scope).entries.map(one => one.key).sort(), read = (scope: string, key: string) => h.ctxGet(me, scope, key);

  await page.locator('.rail').getByRole('button', { name: 'Team', exact: true }).click();
  await page.locator('.navigator .row', { hasText: 'Ada' }).first().click();
  const view = page.locator('.view'), memory = (name: string) => view.locator('details.memory', { hasText: name });
  await view.getByRole('button', { name: 'Context', exact: true }).click();
  await memory('open work').locator('summary').click();
  await memory('open work').locator('strong', { hasText: 'form' }).waitFor();
  await shot('memory-read');

  // One is added to any place the agent reads from; a name that is taken there is refused.
  await view.getByRole('button', { name: 'Add a memory' }).click();
  assert.equal(await field('For').locator('option:checked').innerText(), 'Personal');
  await field('For').selectOption({ label: 'Project: Site' });
  await field('Name').fill('how it builds');
  await field('Text').fill('Build once.');
  await shot('memory-add');
  await press('Add it');
  await form.getByText('There is a memory called “how it builds” there already.').waitFor();
  assert.equal(read('P:site', 'how it builds').value, 'Run the build twice.');
  await field('For').selectOption({ label: 'Role: Builder' });
  await field('Name').fill('house style');
  await field('In a line').fill('Read before writing any page');
  await press('Add it');
  await isLeft(0);
  await memory('house style').getByText('Read before writing any page').waitFor();
  assert.deepEqual([read('builder', 'house style').value, read('builder', 'house style').summary], ['Build once.', 'Read before writing any page']);
  pass('what an agent remembers is read, and one is added where it belongs');

  // Somebody else changes it while it is being changed here. That is said once; saving again is meant.
  await memory('open work').getByRole('button', { name: 'Change…' }).click();
  assert.deepEqual([await field('In a line').inputValue(), await field('Text').inputValue()], ['Where the form stands', 'Pick up at the **form**.']);
  await field('Text').fill('Pick up at the list.');
  await page.waitForTimeout(5);
  h.ctxSet(h.staff('ada'), 'me', 'open work', 'The form is done.');
  await press('Save');
  await form.getByText('@ada changed this memory while you were writing.').waitFor();
  assert.equal(read('@ada', 'open work').value, 'The form is done.');
  await press('Save');
  await isLeft(0);
  await memory('open work').getByText('Pick up at the list.').waitFor();
  assert.deepEqual([read('@ada', 'open work').value, read('@ada', 'open work').summary], ['Pick up at the list.', 'Where the form stands']);
  // The same when it comes between the page's look and its save. The server these tests run on does not look as it saves, so
  // its answer is given for it.
  await memory('open work').getByRole('button', { name: 'Change…' }).click();
  await field('Text').fill('Pick up at the end.');
  await page.route('**/tool/context_set', async route => {
    const was = read('@ada', 'open work').updated_at;
    await page.waitForTimeout(5);
    h.ctxSet(h.staff('ada'), 'me', 'open work', 'Between the two.');
    assert.equal(route.request().postDataJSON().expected_updated_at, was);
    await route.fulfill({ status: 409, contentType: 'application/json', headers: { 'access-control-allow-origin': new URL(page.url()).origin }, body: JSON.stringify({ ok: false, error: 'The memory "open work" was changed after it was read.', code: 'VERSION_CHANGED' }) });
  }, { times: 1 });
  await press('Save');
  await form.getByText('@ada changed this memory while you were writing.').waitFor();
  assert.deepEqual([read('@ada', 'open work').value, await field('Text').inputValue()], ['Between the two.', 'Pick up at the end.']);
  await press('Save');
  await isLeft(0);
  await memory('open work').getByText('Pick up at the end.').waitFor();
  await memory('open work').getByRole('button', { name: 'Delete…' }).click();
  await press('Delete');
  await isLeft(0);
  await memory('open work').waitFor({ state: 'detached' });
  assert.deepEqual(held('@ada'), []);
  pass('it is changed, not over what somebody else wrote unsaid, and deleted');

  // In the settings of a role, a project and a person the same is done over the settings, which are there again after.
  const settings = page.locator('.window.settings'), kept = settings.locator('.memories');
  await page.locator('.rail').getByRole('button', { name: 'Settings' }).click();
  await settings.locator('nav').getByRole('button', { name: 'Projects' }).click();
  await settings.getByRole('button', { name: /^Site/ }).click();
  await kept.locator('summary', { hasText: 'how it builds' }).click();
  await kept.getByText('Run the build twice.').last().waitFor();
  await kept.scrollIntoViewIfNeeded();
  await shot('memory-settings');
  await kept.getByRole('button', { name: 'Change…' }).click();
  await isLeft(2);
  await field('Text').fill('Run it once.');
  await shot('memory-over-settings');
  await page.keyboard.press('Escape');
  await form.getByText('What you wrote here is not saved.').waitFor();
  await press('Save');
  await isLeft(1);
  await kept.locator('.memory-text').getByText('Run it once.').waitFor();
  await kept.getByRole('button', { name: 'Add a memory' }).click();
  await isLeft(2);
  await page.keyboard.press('Escape');
  await isLeft(1);
  await settings.getByRole('button', { name: 'Projects', exact: true }).first().waitFor();
  await kept.getByRole('button', { name: 'Delete…' }).click();
  await press('Delete');
  await isLeft(1);
  await kept.getByText('None.').waitFor();
  assert.deepEqual(held('P:site'), []);
  await settings.locator('nav').getByRole('button', { name: 'Roles' }).click();
  await settings.getByRole('button', { name: /^Builder/ }).click();
  await kept.locator('summary', { hasText: 'house style' }).waitFor();
  await page.keyboard.press('Escape');
  await isLeft(0);
  pass('the settings of a project and a role hold theirs, and stay open under the form');
});
