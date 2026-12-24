// Who holds which role, for a time or for good, and roles and model accounts copied and deleted, from the settings of a company
// read from Serve.
import assert from 'node:assert/strict';
import { pass, signedIn } from '../fixtures/signed-in.ts';

await signedIn((h, me) => {
  h.definePosition({ slug: 'builder', title: 'Builder', reports_to: 'manager' });
  h.definePosition({ slug: 'checker', title: 'Checker', reports_to: 'manager' });
  h.definePosition({ slug: 'hand', title: 'Hand', kind: 'worker', reports_to: 'manager', role_prompt: 'Do one thing.' });
  h.hire({ handle: 'bo', name: 'Bo', kind: 'agent', position: 'builder' });
  h.hire({ handle: 'cy', name: 'Cy', kind: 'agent', position: 'checker' });
  h.defineAccount({ name: 'spare', provider: 'claude' });
}, async ({ h, page, shot }) => {
  const dialog = page.getByRole('dialog'), field = (name: string) => dialog.getByLabel(name, { exact: true }), press = (name: string) => dialog.getByRole('button', { name, exact: true }).first().click();
  const eventually = async (what: () => boolean, says: string) => { for (const end = Date.now() + 8000; !what();) { assert.ok(Date.now() < end, says); await page.waitForTimeout(50); } };
  const roles = (handle: string) => h.seatsOf(h.staff(handle).id).map(one => one.slug).sort().join(' ');
  const person = (handle: string) => page.locator(`.navigator .row.person[data-address="chat/@${handle}"]`);
  const menu = async (handle: string, item: string) => { await person(handle).click({ button: 'right' }); await page.getByRole('menuitem', { name: item }).click(); };
  const heading = (words: string) => page.locator('.settings .pane-head h3').filter({ hasText: words }).waitFor();
  await page.getByRole('button', { name: 'Team', exact: true }).click();

  // A role is given for a time or for good, and taken away, from the person and from the role.
  await menu('cy', 'Settings for Cy…');
  await press('Give a role');
  await field('Role').selectOption({ label: 'Builder' });
  await field('Until, if not for good').fill('2099-01-31');
  await press('Give a role');
  await eventually(() => roles('cy') === 'builder checker', 'Cy holds both');
  const until = h.db.get<{ until: string }>("SELECT s.until FROM seats s JOIN positions p ON p.id=s.position_id WHERE p.slug='builder' AND s.staff_id=?", h.staff('cy').id)!.until;
  assert.equal(new Date(until).getTime(), new Date('2099-01-31T23:59:59').getTime());
  await shot('roles-held');
  await dialog.locator('tr', { hasText: 'Checker' }).getByRole('button', { name: 'Take away' }).click();
  await dialog.getByText('Take this role from them?').waitFor();
  await press('Take away');
  await eventually(() => roles('cy') === 'builder', 'Cy no longer checks');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.locator('.settings nav').getByRole('button', { name: 'Roles', exact: true }).click();
  await page.locator('.item-list .row', { hasText: 'Checker' }).click();
  await press('Give it to someone');
  await field('Who').selectOption('bo');
  await press('Give it to someone');
  await eventually(() => roles('bo') === 'builder checker', 'Bo checks as well');
  pass('a role is given, for a time too, and taken away');

  // A role in use is not deleted. Its copy has its settings and opens to be changed, and can be deleted again.
  await dialog.getByText('First take it from everyone who holds it: bo.').waitFor();
  assert.equal(await dialog.getByRole('button', { name: 'Delete this role' }).isDisabled(), true);
  await page.locator('.settings .crumb').click();
  await page.locator('.item-list .row', { hasText: 'Hand' }).click();
  await press('Copy');
  assert.equal(await field('Title').nth(1).inputValue(), 'Hand (copy)');
  await field('Title').nth(1).fill('Helper');
  await shot('role-copy');
  await press('Copy');
  await heading('Helper');
  assert.deepEqual([h.position('helper').kind, h.position('helper').role_prompt], ['worker', 'Do one thing.']);
  await press('Delete this role');
  await dialog.getByText('Delete Helper for good?').waitFor();
  await press('Delete this role');
  await page.locator('.item-list .row', { hasText: 'Hand' }).waitFor();
  assert.equal(h.positions().some(one => one.slug === 'helper'), false);
  assert.equal(await page.locator('.item-list .row', { hasText: 'Helper' }).count(), 0);
  pass('a role is copied, and deleted once nobody holds it');

  await page.locator('.settings nav').getByRole('button', { name: 'Model accounts', exact: true }).click();
  await page.locator('.item-list .row', { hasText: 'spare' }).click();
  await press('Delete this account');
  await press('Delete this account');
  await page.locator('.item-list .row', { hasText: 'anthropic' }).waitFor();
  assert.equal(h.accounts().some(one => one.name === 'spare'), false);
  await page.keyboard.press('Escape');
  pass('a model account is deleted');

  // Where no one is left to give it to, or no role is left to give, that is said in place of the button.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.locator('.settings nav').getByRole('button', { name: 'Roles', exact: true }).click();
  await page.locator('.item-list .row', { hasText: 'Checker' }).click();
  await press('Give it to someone');
  const left = await field('Who').locator('option').evaluateAll(all => all.map(one => (one as HTMLOptionElement).value));
  await press('Cancel');
  for (const handle of left) {
    await press('Give it to someone');
    await field('Who').selectOption(handle);
    await press('Give it to someone');
    await eventually(() => roles(handle).split(' ').includes('checker'), `${handle} checks`);
  }
  await dialog.getByText('Everyone has this role.').waitFor();
  assert.equal(await dialog.getByRole('button', { name: 'Give it to someone' }).count(), 0);
  await page.keyboard.press('Escape');
  for (const { slug } of h.positions()) h.seat(h.staff('bo').id, slug);
  await menu('bo', 'Settings for Bo…');
  await dialog.getByText('Bo has every role.').waitFor();
  assert.equal(await dialog.getByRole('button', { name: 'Give a role' }).count(), 0);
  pass('where nothing is left to choose from, that is said');
});
