// The most agents a server runs at a time: one that has to wait for a place says so. No host runs here, and the server these
// tests use does not tell its places, so they are put into what it says.
import assert from 'node:assert/strict';
import { pass, signedIn } from '../fixtures/signed-in.ts';

await signedIn((h, me) => {
  h.definePosition({ slug: 'worker', title: 'Worker', reports_to: 'manager' });
  const ada = h.hire({ handle: 'ada', name: 'Ada', kind: 'agent', position: 'worker' });
  h.queuePrompt(ada.id, 'Tidy the forms');
}, async ({ page, shot }) => {
  let places: { taken: number; of: number } | null | undefined;
  await page.route(url => url.pathname.endsWith('/state'), async route => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, json: { ...await answer.json(), places } });
  });
  const line = page.locator('.navigator .row.person[data-address="chat/@ada"] .doing'), foot = page.locator('.navigator .full');
  const head = page.locator('.view-head').first(), session = page.locator('.session-facts').first();
  await page.getByRole('button', { name: 'Team', exact: true }).click();
  await page.locator('.navigator .row.person[data-address="chat/@ada"]').click();
  await page.getByRole('radio', { name: 'Session' }).or(page.getByRole('button', { name: 'Session', exact: true })).first().click();
  const starting = async () => {
    await line.getByText('starting', { exact: true }).waitFor({ timeout: 15_000 });
    await head.getByText('Starting', { exact: true }).first().waitFor();
    await session.getByText('Starting', { exact: true }).waitFor();
    assert.equal(await foot.count(), 0);
  };
  await starting();

  places = { taken: 48, of: 48 };
  await line.getByText('Waiting for a free place (48 of 48 agents working)').waitFor({ timeout: 15_000 });
  await head.getByText('Waiting for a free place', { exact: true }).first().waitFor();
  await head.getByText('48 of 48 agents working').waitFor();
  await session.getByText('Waiting for a free place', { exact: true }).waitFor();
  assert.equal(await foot.innerText(), 'No free place · 48 of 48 agents working');
  await shot('no-free-place');
  pass('an agent that waits for a free place says so, and so does the foot of the navigator');

  places = { taken: 47, of: 48 };
  await starting();
  places = { taken: 50, of: 48 };   // the limit was lowered while they worked
  await line.getByText('Waiting for a free place (50 of 48 agents working)').waitFor({ timeout: 15_000 });
  places = null;
  await starting();
  pass('with places to spare, or none told, it is starting as before');
  await page.unrouteAll({ behavior: 'wait' });
});
