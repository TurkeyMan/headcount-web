// Stopping the turn an agent is in, from its tab, on a company read from Serve. No host runs here: the test plays its part.
import assert from 'node:assert/strict';
import { pass, signedIn } from '../fixtures/signed-in.ts';

let turning = 0;
await signedIn((h, me) => {
  h.definePosition({ slug: 'worker', title: 'Worker', reports_to: 'manager' });
  const ada = h.hire({ handle: 'ada', name: 'Ada', kind: 'agent', position: 'worker' });
  h.definePosition({ slug: 'clerk', title: 'Clerk', reports_to: 'manager' });
  h.hire({ handle: 'bo', name: 'Bo', kind: 'agent', position: 'clerk' });
  turning = h.queuePrompt(ada.id, 'Tidy the forms');
  h.db.run("UPDATE sessions SET status='running' WHERE id=?", turning);
}, async ({ h, me, page, shot }) => {
  const asked = () => h.db.get<{ interrupt_by: number | null }>('SELECT interrupt_by FROM sessions WHERE id=?', turning)!.interrupt_by;
  const now = (status: string) => h.db.run('UPDATE sessions SET status=?, interrupt_by=NULL WHERE id=?', status, turning);
  const open = async (handle: string) => page.locator(`.navigator .row.person[data-address="chat/@${handle}"]`).click();
  await page.getByRole('button', { name: 'Team', exact: true }).click();
  await open('bo');
  await page.getByLabel('Message').waitFor();
  const stop = page.getByRole('button', { name: 'Stop', exact: true }), stopping = page.getByRole('button', { name: 'Stopping…' }), note = page.locator('.composer .foot');
  assert.equal(await stop.isVisible(), false, 'one that is not working has nothing to stop');

  await open('ada');
  await stop.waitFor();
  await page.getByLabel('Message').fill('Half a thought');
  await shot('stop-offered');
  await stop.click();
  await stopping.waitFor();
  assert.equal(await stopping.isDisabled(), true);
  for (let n = 0; n < 50 && !asked(); n++) await page.waitForTimeout(100);
  assert.equal(asked(), me.id);
  // It waits for as long as the turn goes on, also with the session, and is not asked for twice.
  const face = (name: string) => page.getByRole('radio', { name }).or(page.getByRole('button', { name, exact: true })).first().click();
  await face('Session');
  assert.equal(await stopping.isDisabled(), true);
  await face('Chat');
  assert.equal(await stopping.isDisabled(), true);
  now('idle');
  await note.getByText('That turn has ended. It carries on with your next message.').waitFor({ timeout: 15_000 });
  assert.equal(await stop.isVisible() || await stopping.isVisible(), false);
  assert.equal(await page.getByLabel('Message').inputValue(), 'Half a thought');
  pass('a turn is stopped from the agent\'s tab, and what was being written stays');

  // It is offered with the session as well. The turn meant is the one that was shown: where it has ended and the next has
  // begun before anything is asked of Serve, the next is left to run.
  const next = () => h.db.run('UPDATE sessions SET turns=turns+1, interrupt_by=NULL WHERE id=?', turning), requests: any[] = [];
  page.on('request', request => { if (request.url().endsWith('/tool/session_interrupt')) requests.push(request.postDataJSON()); });
  now('running');
  await face('Session');
  await stop.waitFor({ timeout: 15_000 });
  const turns = () => h.db.get<{ turns: number }>('SELECT turns FROM sessions WHERE id=?', turning)!.turns, shown = turns();
  next();
  await stop.evaluate((button: HTMLButtonElement) => button.click());
  await note.getByText('Not stopped: That turn has already ended.').waitFor();
  assert.deepEqual([asked(), requests.length, requests[0].expected_turns], [null, 1, shown]);
  await stop.waitFor();
  pass('only the turn that was shown is stopped, never the one after it');

  // While no answer comes the button waits, however long that takes, in every view of the agent, and nothing is sent twice.
  // The turn ending by itself meanwhile is not called a stop.
  await page.waitForTimeout(2600);   // the turn it is in now has been read
  let answer = () => {};
  const held = new Promise<void>(done => { answer = done; });
  await page.route('**/tool/session_interrupt', async route => { await held; await route.continue(); }, { times: 1 });
  requests.length = 0;
  await stop.click();
  await stopping.waitFor();
  await page.clock.install();
  await page.clock.fastForward(60_000);
  assert.equal(await stopping.isDisabled(), true, 'a minute later');
  await page.clock.resume();
  await face('Chat');
  assert.equal(await stopping.isDisabled(), true);
  await page.getByRole('button', { name: 'Close Ada' }).click();
  await open('ada');
  assert.equal(await stopping.isDisabled(), true, 'in a new view of the agent');
  await stopping.evaluate((button: HTMLButtonElement) => { button.disabled = false; button.click(); });
  assert.equal(requests.length, 1);
  next(); now('idle');
  await stopping.waitFor({ state: 'hidden', timeout: 15_000 });
  assert.equal(await note.getByText(/stopped|ended/i).count(), 0, 'nothing is said of a stop while none was taken up');
  answer();
  await page.waitForTimeout(1000);
  assert.equal(asked(), null);
  pass('it waits for its answer in every view, is sent once, and a turn that ends by itself is not called stopped');

  // An answer that is lost is not taken for either.
  now('running');
  await stop.waitFor({ timeout: 15_000 });
  await page.route('**/tool/session_interrupt', route => route.abort(), { times: 1 });
  await stop.click();
  await note.getByText('It is not known whether the turn was stopped.').waitFor();
  assert.equal(await stop.isEnabled(), true);
  pass('a lost answer is said');
});
