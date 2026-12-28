// What shows when a provider's safeguards stopped an agent's session, and the ways to let it go on: in a real browser on a
// company read from Serve. The server these tests run on tells none of it, so what it would tell and answer is played here.
import assert from 'node:assert/strict';
import { recordsFor } from '#headcount/records.ts';
import { pass, signedIn } from '../fixtures/signed-in.ts';

let ada: { id: number }, bea: { id: number };
await signedIn(h => {
  h.definePosition({ slug: 'builder', title: 'Builder', reports_to: 'manager' });
  ada = h.hire({ handle: 'ada', name: 'Ada', kind: 'agent', position: 'builder' });
  bea = h.hire({ handle: 'bea', name: 'Bea', kind: 'agent', position: 'builder' });
}, async ({ h, page, shot }) => {
  page.setDefaultTimeout(8000);
  const at = new Date().toISOString();
  const anthropic = h.db.get<{ id: number }>(`SELECT id FROM accounts WHERE name='anthropic'`)!.id;
  const session = (staff: number, status: string, name: string) => {
    h.db.run(`INSERT INTO sessions (staff_id,status,runtime,sdk_session_id,created_at,updated_at) VALUES (?,?,?,?,?,?)`, staff, status, 'gemini', name, at, at);
    const id = h.db.get<{ id: number }>('SELECT max(id) AS id FROM sessions')!.id;
    recordsFor(h.context).appendGemini(id, name, [{ role: 'user', kind: 'text', text: 'Build the form.' }]);
    h.db.run(`UPDATE sessions SET runtime='claude', account_id=?, model='claude-opus-fixture' WHERE id=?`, anthropic, id);
    return id;
  };
  // Ada's session had failed, so there is none alive to switch; it ran on another model than the one saved for her. Bea's is alive.
  h.setStaff('ada', { model: 'gpt-fixture', account: 'openai' });
  const sid = session(ada.id, 'failed', 'fixture-record'), live = session(bea.id, 'idle', 'fixture-live');

  // What the server tells of the agent and of what waits on the reader, and what it answers when asked to let it go on.
  const stops: Record<string, Record<string, unknown> | null> = { ada: null, bea: null }, switched: any[] = [];
  let refuses = false, handedOver = 0;
  const asked: { path: string; body: unknown }[] = [];
  await page.route(url => url.pathname.endsWith('/state'), async route => {
    const response = await route.fetch(), given = await response.json();
    for (const [handle, stop] of Object.entries(stops)) if (stop) { Object.assign(given.staff.find((one: any) => one.handle === handle), { state: 'flagged', provider_stop: stop }); (given.provider_stops ??= []).push({ ...stop, staff: handle }); }
    return route.fulfill({ response, json: given });
  });
  await page.route(url => /\/session\/[^/]+\/continue$/.test(url.pathname), async route => {
    const headers = { 'access-control-allow-origin': new URL(page.url()).origin };
    if (refuses) return route.fulfill({ status: 409, headers, json: { ok: false, error: 'a newer session has taken its place' } });
    asked.push({ path: new URL(route.request().url()).pathname, body: route.request().postDataJSON() });
    stops.ada = null;
    return route.fulfill({ headers, json: { told: 'It goes on.' } });
  });
  // A switch of a session that is alive is the server's own, which takes it as leave to go on.
  await page.route(url => url.pathname.endsWith('/tool/session_switch'), async route => { switched.push(route.request().postDataJSON()); stops.bea = null; await route.continue(); });
  await page.route(url => url.pathname.endsWith('/tool/session_handover'), async route => { handedOver++; await route.continue(); });
  const view = page.locator('.view:visible', { has: page.locator('.composer') }), note = view.locator('.stop-note'), inList = page.locator('.navigator .row', { hasText: 'Ada' }).first();
  const mode = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await mode('Team');
  await inList.click();

  // A server that tells nothing of it: all is as it was.
  await view.getByRole('button', { name: 'Change model and effort' }).waitFor({ timeout: 15_000 });
  assert.deepEqual([await note.count(), await page.locator('.navigator').getByText('Stopped by').count()], [0, 0]);
  pass('nothing shows where the server tells of no stop');

  // Stopped: said in the list, in the head of the chat and at its top, with the provider's own words as they came.
  const SAID = 'This content was flagged for <b>possible</b> cybersecurity risk.';
  const told = (more: object = {}) => ({ provider: 'OpenAI', kind: 'cyber', message: SAID, link: 'https://example.test/why', at: new Date().toISOString(), doing: 'T-7 Build the form', session: 'S-' + sid, ...more });
  stops.ada = told();
  await note.waitFor({ timeout: 15_000 });
  await inList.getByText('Stopped by OpenAI', { exact: true }).waitFor();
  await view.locator('.view-head .pill', { hasText: 'Stopped by OpenAI' }).waitFor();
  await note.getByText('Stopped by OpenAI', { exact: true }).waitFor();
  await note.getByText('Ada was working on T-7 Build the form. This may be a false alarm, and nothing is lost').waitFor();
  assert.equal(await note.locator('.ref').innerText(), 'T-7', 'the ticket it was on can be opened');
  assert.equal(await note.locator('q').innerText(), SAID, 'what the provider said stands as it came');
  assert.equal(await note.locator('q b').count(), 0, 'and is never taken for markup');
  assert.equal(await note.getByRole('link', { name: 'Learn more' }).getAttribute('href'), 'https://example.test/why');
  await page.locator('.navigator .filter', { hasText: 'Needs you' }).click();
  await inList.waitFor();
  await page.locator('.navigator .filter', { hasText: 'All' }).click();
  await shot('provider-stop');
  pass('a stop is said in the list and in the chat, with what the provider said as plain words');

  // It waits on the reader, and leads to the chat.
  await mode('Attention');
  const waits = page.locator('.navigator .row', { hasText: 'Ada was stopped by OpenAI' });
  await waits.getByText('T-7 Build the form').waitFor();
  await mode('Chats');
  await mode('Attention');
  await waits.click();
  await note.waitFor();
  pass('it stands among what waits on the reader, and opens the chat');

  // A link that is not an https address is not offered, and a provider that is not named is not made up.
  stops.ada = told({ provider: null, link: 'javascript:alert(1)' });
  await note.getByText('Stopped by its provider', { exact: true }).waitFor({ timeout: 15_000 });
  assert.equal(await note.locator('a').count(), 0);
  // Words that hold the link themselves: the address in them opens it, and it is not offered a second time.
  stops.ada = told({ message: 'Flagged. See https://example.test/why.' });
  await note.locator('q a', { hasText: 'https://example.test/why' }).waitFor({ timeout: 15_000 });
  assert.deepEqual([await note.locator('q').innerText(), await note.locator('q a').getAttribute('href'), await note.locator('a').count()], ['Flagged. See https://example.test/why.', 'https://example.test/why', 1]);
  pass('a link that is not https is left out, one that is in the words opens from there, and a provider not named is not guessed');

  // Try again: what the server refuses is said, and stays while that stop stands, however often it is read anew. What was said
  // of one stop is not said of a newer one. Then it is asked once, with nothing in the ask, and the note goes.
  const stood = told(), refused = note.getByText('Could not go on: a newer session has taken its place');
  stops.ada = stood;
  await note.locator('q', { hasText: SAID }).waitFor({ timeout: 15_000 });   // the page holds the stop that is asked of
  refuses = true;
  await note.getByRole('button', { name: 'Try again' }).click();
  await refused.waitFor();
  stops.ada = { ...stood, doing: 'T-8 Ship the form' };   // the same stop, read anew: other words show that the page has it
  await note.getByText('Ada was working on T-8 Ship the form.').waitFor({ timeout: 15_000 });
  assert.deepEqual([await refused.count(), await view.locator('.view-head .pill', { hasText: 'Stopped by OpenAI' }).count()], [1, 1], 'the refusal and the stop stand');
  stops.ada = told();
  await refused.waitFor({ state: 'detached', timeout: 15_000 });
  refuses = false;
  await note.getByRole('button', { name: 'Try again' }).click();
  await note.waitFor({ state: 'detached', timeout: 15_000 });
  assert.deepEqual(asked.map(one => [one.path.split('/').slice(-3).join('/'), one.body]), [[`session/S-${sid}/continue`, {}]]);
  pass('Try again asks the server to let it go on; a refusal is said, and stays while its stop stands');

  // Switch model, where no session is alive: the choice goes with the ask to go on, and the agent's saved model is left alone.
  // The model saved for her is another than the one the session ran on, so choosing it is a change, and is sent.
  stops.ada = told();
  await note.getByRole('button', { name: 'Switch model' }).click({ timeout: 15_000 });
  const picker = page.locator('.model-picker');
  await picker.getByText('openai').click();
  await picker.getByRole('radio', { name: /gpt-fixture/ }).click();
  await picker.getByText('It goes on from where it was stopped, on this model.').waitFor();
  await picker.getByRole('button', { name: 'Apply' }).click();
  await picker.waitFor({ state: 'detached' });
  await note.waitFor({ state: 'detached', timeout: 15_000 });
  assert.deepEqual(asked[1].body, { model: 'gpt-fixture', account: 'openai' });
  assert.deepEqual({ ...h.db.get('SELECT model FROM staff WHERE id=?', ada.id) }, { model: 'gpt-fixture' });
  pass('Switch model lets a session that had failed go on with the model chosen');

  // Switch model, where the session is alive: a plain switch, and no handover is offered, as the agent cannot write its
  // brief while it is stopped.
  stops.bea = told({ session: 'S-' + live });
  await mode('Team');
  await page.locator('.navigator .row', { hasText: 'Bea' }).first().click();
  await note.getByRole('button', { name: 'Switch model' }).click({ timeout: 15_000 });
  await picker.getByText('openai').click();
  await picker.getByRole('radio', { name: /gpt-fixture/ }).click();
  await picker.getByText('It goes on from where it was stopped, on this model.').waitFor();
  assert.equal(await picker.getByRole('group', { name: 'How to change' }).count(), 0, 'no handover is offered');
  await picker.getByRole('button', { name: 'Apply' }).click();
  await picker.waitFor({ state: 'detached' });
  await note.waitFor({ state: 'detached', timeout: 15_000 });
  assert.deepEqual([switched.map(one => [one.session, one.model, one.account]), handedOver, h.switchState(h.session(live)).pending?.model, asked.length], [[['S-' + live, 'gpt-fixture', 'openai']], 0, 'gpt-fixture', 2]);
  pass('Switch model on a stopped session that is alive is a plain switch, and the stop goes');
  await page.unrouteAll({ behavior: 'ignoreErrors' });   // the page may be reading as the browser closes
});
