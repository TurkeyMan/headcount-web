// A session whose record holds an entry of a kind this page has never heard of, as a newer server may write: in a real
// browser on a company read from Serve. The server these tests run on writes no such entry, so one is played here.
import assert from 'node:assert/strict';
import { recordsFor } from '#headcount/records.ts';
import { pass, signedIn } from '../fixtures/signed-in.ts';

let ada: { id: number };
await signedIn(h => {
  h.definePosition({ slug: 'builder', title: 'Builder', reports_to: 'manager' });
  ada = h.hire({ handle: 'ada', name: 'Ada', kind: 'agent', position: 'builder' });
}, async ({ h, page }) => {
  const at = new Date().toISOString();
  h.db.run(`INSERT INTO sessions (staff_id,status,runtime,sdk_session_id,created_at,updated_at) VALUES (?,?,?,?,?,?)`, ada.id, 'idle', 'gemini', 'fixture-record', at, at);
  const sid = h.db.get<{ id: number }>('SELECT max(id) AS id FROM sessions')!.id;
  recordsFor(h.context).appendGemini(sid, 'fixture-record', [{ role: 'user', kind: 'text', text: 'Build the form.' }, { role: 'assistant', kind: 'text', text: 'The form is built.' }]);
  await page.route(url => /\/session\/[^/]+\/record$/.test(url.pathname), async route => {
    const response = await route.fetch(), given = await response.json();
    given.entries.push({ n: 100, role: 'host', kind: 'something_new', name: null, text: 'Told by a newer server.' }, { n: 101, role: 'assistant', kind: 'text', text: 'And on it goes.' },
      // One that carries the name of a call still waiting for its result is not that result.
      { n: 102, role: 'assistant', kind: 'call', id: 'c9', name: 'fetch_page', text: 'https://example.test/' }, { n: 103, role: 'host', kind: 'another_new', name: 'fetch_page', text: 'Not what the call gave.' });
    return route.fulfill({ response, json: given });
  });
  const session = page.locator('.view', { has: page.locator('.composer') }).locator('.session');
  await page.getByRole('button', { name: 'Team', exact: true }).click();
  await page.locator('.navigator .row', { hasText: 'Ada' }).first().click();
  await page.locator('.view', { has: page.locator('.composer') }).getByRole('button', { name: 'Session', exact: true }).click();

  // It is one more step, called by its kind, and says what it says when opened. What stands around it reads as before.
  await session.locator('.said', { hasText: 'The form is built.' }).waitFor({ timeout: 15_000 });
  await session.locator('.said', { hasText: 'And on it goes.' }).waitFor();
  const steps = session.locator('details.steps', { hasText: 'something_new' });
  await steps.locator('summary').first().click();
  await steps.locator('details.step summary', { hasText: 'something_new' }).click();
  await steps.getByText('Told by a newer server.').waitFor();
  pass('an entry of a kind not known here is shown as a step, and the session still reads');

  const later = session.locator('details.steps', { hasText: 'another_new' });
  await later.locator('summary').first().click();
  const [call, other] = [later.locator('details.step', { hasText: 'fetch_page' }), later.locator('details.step', { hasText: 'another_new' })];
  await call.locator('summary').click();
  await other.locator('summary').click();
  await other.getByText('Not what the call gave.').waitFor();
  assert.deepEqual([await later.locator('details.step').count(), await call.getByText('Not what the call gave.').count()], [2, 0]);
  pass('one that carries the name of a waiting call is a step of its own, not that call\'s result');
});
