// Changing what a role runs on while somebody else does: in a real browser on a company read from Serve.
// The server these tests run on does not look whether a role's choices changed since they were read, so that is played here.
import assert from 'node:assert/strict';
import { pass, signedIn } from '../fixtures/signed-in.ts';

await signedIn(h => {
  h.definePosition({ slug: 'builder', title: 'Builder', reports_to: 'manager' });
  h.setAccountUsage(h.account('anthropic').id, { ok: true, checked_at: new Date().toISOString(), windows: [], models: [{ id: 'claude-opus-fixture', effort_levels: ['low', 'high'] }] });
}, async ({ h, me, page, shot }) => {
  page.setDefaultTimeout(8000);
  const [claude, codex] = ['anthropic', 'openai'].map(name => h.account(name).id), CLAUDE = { account_id: claude, model: 'claude-opus-fixture' }, CODEX = { account_id: codex, model: 'gpt-fixture' };
  const row = (slug: string) => h.db.get<any>('SELECT * FROM positions WHERE slug=? AND deleted_at IS NULL', slug), pairs = (slug: string) => JSON.parse(row(slug)?.worker_model_pairs ?? '[]') as any[];
  const choices = (slug: string) => pairs(slug).map(one => one.model), efforts = (slug: string) => pairs(slug).map(one => one.effort ?? null);
  const version = (slug: string) => row(slug) ? `v${row(slug).id}:${row(slug).worker_model_pairs ?? ''}` : '';
  let guards = true, meanwhile: (() => void) | null = null;
  const sent: any[] = [];
  await page.route(url => url.pathname.endsWith('/positions'), async route => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch(), given = await response.json(), roles = given.positions ?? given;
    if (guards) for (const role of roles) role.model_choices_version = version(role.slug);
    return route.fulfill({ response, json: given });
  });
  await page.route('**/tool/position_define', async route => {
    const body = route.request().postDataJSON(), { expected_model_choices_version: expected, ...rest } = body;
    sent.push(body);
    meanwhile?.(); meanwhile = null;
    if (guards && expected !== undefined && expected !== version(rest.slug))
      return route.fulfill({ status: 409, contentType: 'application/json', headers: { 'access-control-allow-origin': new URL(page.url()).origin }, body: JSON.stringify({ ok: false, error: 'The role changed after it was read.', code: 'VERSION_CHANGED' }) });
    return route.continue();
  });
  const settings = page.locator('.settings'), bar = settings.locator('.save-bar'), model = (at: number) => settings.getByLabel(`Model, and the account it runs on ${at}`);
  const roles = async () => { await settings.locator('nav').getByRole('button', { name: 'Roles', exact: true }).click(); await settings.locator('.item-list').waitFor(); };
  const builder = async () => { await roles(); await settings.locator('.item-list .row', { hasText: 'Builder' }).click(); await settings.getByRole('button', { name: 'Add a model' }).waitFor(); };
  const press = () => bar.getByRole('button', { name: 'Save', exact: true }).click(), save = async () => { await press(); await bar.waitFor({ state: 'hidden' }); };
  await page.getByRole('button', { name: 'Settings', exact: true }).click();

  // What was read is told with what is saved, and only where the models are changed.
  await builder();
  await settings.getByLabel('Answerable for').fill('Builds.');
  await save();
  assert.deepEqual(sent.at(-1), { slug: 'builder', description: 'Builds.' });
  const read = version('builder');
  await settings.getByRole('button', { name: 'Add a model' }).click();
  await model(1).selectOption({ label: 'gpt-fixture on openai' });
  await save();
  assert.deepEqual([sent.at(-1).expected_model_choices_version, choices('builder')], [read, ['gpt-fixture']]);
  pass('a role is saved with the choices that were read');

  // Somebody else chose in between. Nothing is saved, what they chose is shown, and what was chosen here stays.
  await settings.getByRole('button', { name: 'Add a model' }).click();
  await model(2).selectOption({ label: 'claude-opus-fixture on anthropic' });
  await settings.getByLabel('Answerable for').fill('Builds and repairs.');
  meanwhile = () => h.definePosition({ slug: 'builder', worker_model_pairs: [{ ...CLAUDE, effort: 'high' }], role_prompt: 'Told by another.' } as any);
  await press();
  await bar.getByText('Not saved: somebody changed what this role runs on meanwhile. Saving again puts yours in its place.').waitFor();
  assert.deepEqual([choices('builder'), row('builder').description], [['claude-opus-fixture'], 'Builds.']);
  await settings.locator('.setting.found[data-key="runs_on"]').getByText('Set meanwhile: claude-opus-fixture on anthropic, high').waitFor();
  assert.deepEqual([await model(1).inputValue(), await model(2).inputValue(), await settings.getByLabel('Answerable for').inputValue()], [`${codex}|gpt-fixture`, `${claude}|claude-opus-fixture`, 'Builds and repairs.']);
  assert.equal(await settings.getByLabel('Standing guidance').inputValue(), 'Told by another.', 'what was not changed here is shown as it is now');
  await shot('role-models-newer');
  await save();
  assert.deepEqual([choices('builder'), row('builder').description, row('builder').role_prompt], [['gpt-fixture', 'claude-opus-fixture'], 'Builds and repairs.', 'Told by another.']);
  assert.deepEqual(efforts('builder'), [null, null], 'the effort the other set goes too: the row here says the model\'s default');
  assert.equal(await settings.getByText('Set meanwhile').count(), 0);
  pass('a newer choice is shown and not undone unseen; saving again is meant');

  // Discarding leaves it as the other has set it.
  await settings.getByRole('button', { name: 'Remove 2' }).click();
  meanwhile = () => h.definePosition({ slug: 'builder', worker_model_pairs: [CLAUDE] } as any);
  await press();
  await bar.getByText('Saving again puts yours in its place.').waitFor();
  await bar.getByRole('button', { name: 'Discard' }).click();
  await bar.waitFor({ state: 'hidden' });
  assert.deepEqual([await model(1).inputValue(), choices('builder')], [`${claude}|claude-opus-fixture`, ['claude-opus-fixture']]);

  // The page is read again for another reason while something is changed on it. What was seen of the models still counts.
  await settings.getByLabel('Answerable for').fill('Builds, repairs and paints.');
  h.definePosition({ slug: 'builder', worker_model_pairs: [CODEX] } as any);
  await settings.locator('.setting[data-key="held"]').getByRole('button', { name: 'Give it to someone' }).click();
  await settings.locator('.setting[data-key="held"]').getByRole('button', { name: 'Give it to someone' }).last().click();
  await settings.locator('.setting[data-key="held"] td', { hasText: me.handle }).waitFor();
  await save();
  assert.deepEqual([choices('builder'), row('builder').description], [['gpt-fixture'], 'Builds, repairs and paints.'], 'a change of something else sends no models');
  pass('a change of something else never puts older models back');

  // One that is gone is said to be gone.
  await settings.getByRole('button', { name: 'Remove 1' }).click();
  meanwhile = () => h.db.run("UPDATE positions SET deleted_at='2026-01-01T00:00:00.000Z' WHERE slug='builder'");
  await press();
  await bar.getByText('Not saved: this role is no longer there.').waitFor();
  h.db.run("UPDATE positions SET deleted_at=NULL WHERE slug='builder'");
  await bar.getByRole('button', { name: 'Discard' }).click();
  pass('a role that was deleted meanwhile is said to be gone');

  // A new one never changes one there is, whether that was there before or is made at the same moment.
  const add = async (title: string) => { await roles(); await settings.getByRole('button', { name: 'New role' }).click(); await settings.getByLabel('Title', { exact: true }).fill(title); await settings.getByRole('button', { name: 'New role' }).last().click(); };
  const many = sent.length;
  await add('BUILDER');
  await settings.getByRole('alert').getByText('There is a role called that already.').waitFor();
  assert.deepEqual([sent.length, row('builder').title], [many, 'Builder']);
  meanwhile = () => h.definePosition({ slug: 'tester', title: 'Tests all', worker_model_pairs: [CODEX] } as any);
  await add('Tester');
  await settings.getByRole('alert').getByText('There is a role called that already.').waitFor();
  assert.deepEqual([sent.at(-1).expected_model_choices_version, row('tester').title, choices('tester')], ['', 'Tests all', ['gpt-fixture']]);
  await add('Painter');
  await settings.getByRole('button', { name: 'Add a model' }).waitFor();
  assert.equal(row('painter').title, 'Painter');
  pass('a new role never changes one there is');

  // A server that does not look is saved to as before.
  guards = false;
  await builder();
  await settings.getByRole('button', { name: 'Add a model' }).click();
  await save();
  assert.equal('expected_model_choices_version' in sent.at(-1), false);
  assert.equal(choices('builder').length, 2);
  pass('a server that does not look is saved to as before');

  // Before any account has told its models there is nothing to add, which is said.
  h.db.run('UPDATE accounts SET usage_json=NULL, usage_at=NULL');
  await roles();
  await settings.locator('.item-list .row', { hasText: 'Painter' }).click();
  await settings.locator('.setting[data-key="runs_on"]').getByText('No account has told its models yet. They are read under Model accounts.').waitFor();
  assert.equal(await settings.getByRole('button', { name: 'Add a model' }).count(), 0);
  pass('where there is no model to add, that is said');
});
