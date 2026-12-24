// Work moved between people, on a company read from Serve: a worker started on a ticket, and an agent's work handed to another.
// No host runs here, so what an agent is asked to do stays as it was asked.
import assert from 'node:assert/strict';
import { pass, signedIn } from '../fixtures/signed-in.ts';

await signedIn((h, me) => {
  h.definePosition({ slug: 'builder', title: 'Builder', reports_to: 'manager' });
  h.definePosition({ slug: 'checker', title: 'Checker', reports_to: 'manager' });
  h.definePosition({ slug: 'hand', title: 'Hand', kind: 'worker', reports_to: 'manager', role_prompt: 'Do one thing.' });
  for (const [handle, name, position] of [['ada', 'Ada', 'builder'], ['bo', 'Bo', 'builder'], ['cy', 'Cy', 'checker']] as const) h.hire({ handle, name, kind: 'agent', position });
  h.hire({ handle: 'ed', name: 'Ed', kind: 'agent', position: 'hand' });
  for (const handle of ['ada', 'bo', 'ed']) h.db.run("UPDATE sessions SET status='idle' WHERE id=?", h.queuePrompt(h.staff(handle).id, 'Look around'));
  h.createTicket({ by: me.id, title: 'Tidy the forms' });
  h.createTicket({ by: me.id, title: 'Name the errors', assignee: 'ada' });
}, async ({ h, me, page, shot }) => {
  const dialog = page.getByRole('dialog'), field = (name: string) => dialog.getByLabel(name, { exact: true }), press = (name: string) => dialog.getByRole('button', { name, exact: true }).first().click();
  const eventually = async (what: () => boolean, says: string) => { for (const end = Date.now() + 8000; !what();) { assert.ok(Date.now() < end, says); await page.waitForTimeout(50); } };
  const roles = (handle: string) => h.seatsOf(h.staff(handle).id).map(one => one.slug).sort().join(' ');
  const person = (handle: string) => page.locator(`.navigator .row.person[data-address="chat/@${handle}"]`);
  const menu = async (handle: string, item: string) => { await person(handle).click({ button: 'right' }); await page.getByRole('menuitem', { name: item }).click(); };
  await page.getByRole('button', { name: 'Team', exact: true }).click();

  // A worker is started on a ticket that is nobody's, from the ticket.
  await page.getByRole('button', { name: 'Tickets', exact: true }).click();
  await page.locator('.navigator .row', { hasText: 'Name the errors' }).click();
  await page.getByRole('button', { name: 'Change…', exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Start a worker…' }).count(), 0, 'that one is Ada\'s');
  await page.locator('.navigator .row', { hasText: 'Tidy the forms' }).click();
  await page.getByRole('button', { name: 'Start a worker…' }).click();
  assert.equal(await field('Ticket').inputValue(), 'T-1');
  await field('What to do').fill('Only the sign-in form.');
  await dialog.getByText('What it runs on').click();
  await field('Model').selectOption({ label: 'claude-opus-fixture on anthropic' });
  await shot('start-worker');
  await press('Start');
  await dialog.waitFor({ state: 'detached' });
  await eventually(() => Boolean(h.ticket(1).assignee_id), 'the ticket is the worker\'s');
  const worker = h.db.get<any>('SELECT * FROM staff WHERE id=?', h.ticket(1).assignee_id)!;
  assert.equal(roles(worker.handle), 'hand');
  assert.equal(worker.model, 'claude-opus-fixture');
  // Or from its pool, on what is written alone.
  await page.getByRole('button', { name: 'Team', exact: true }).click();
  await page.getByRole('button', { name: 'Add an agent to Hand' }).click();
  await page.getByRole('button', { name: 'Start one on something…' }).click();
  await press('Start');
  await dialog.getByText('Choose a ticket, or write what the worker is to do.').waitFor();
  await field('What to do').fill('Count the forms.');
  await press('Start');
  await dialog.waitFor({ state: 'detached' });
  assert.equal(h.occupants(h.position('hand').id).length, 3);
  // One opened by a search is offered as well when it is not among the first the list holds.
  for (let i = 0; i < 205; i++) h.createTicket({ by: me.id, title: `Row ${i}` });
  h.createTicket({ by: me.id, title: 'Sweep the attic', priority: 'low' });
  await page.keyboard.press('Control+k');
  await page.keyboard.type('Sweep the attic');
  await page.getByRole('dialog').getByText('Sweep the attic').first().waitFor();
  await page.keyboard.press('Enter');
  await page.locator('.ticket').getByRole('heading', { name: 'Sweep the attic' }).waitFor();
  assert.equal(await page.evaluate(() => document.querySelectorAll('.navigator [data-address="ticket/T-208"]').length), 0);
  await page.getByRole('button', { name: 'Start a worker…' }).click();
  assert.equal(await field('Ticket').locator('option:checked').innerText(), 'T-208 Sweep the attic');
  await field('What to do').fill('The left half.');
  await press('Start');
  await dialog.waitFor({ state: 'detached' });
  await eventually(() => Boolean(h.ticket(208).assignee_id), 'the ticket is given to the worker');
  pass('a worker is started on a ticket, or on what is written');

  // Only one who is at work can take over; the server moves the work once the brief has arrived.
  await person('ada').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Pause Ada' }).waitFor();
  assert.equal(await page.getByRole('menuitem', { name: 'Hand over their work…' }).count(), 0, 'a standing role is not handed over so');
  await page.keyboard.press('Escape');
  await menu('ed', 'Hand over their work…');
  assert.deepEqual(await field('To').locator('option').evaluateAll(all => all.map(one => (one as HTMLOptionElement).value).filter(one => ['ada', 'bo', 'cy', 'ed'].includes(one))), ['ada', 'bo']);
  await field('To').selectOption('bo');
  await field('Note').fill('Say what the errors are called.');
  await shot('hand-over');
  await press('Hand over');
  await dialog.waitFor({ state: 'detached' });
  const asked = h.db.get<{ switch_json: string }>('SELECT * FROM sessions WHERE staff_id=?', h.staff('ed').id)!;
  assert.match(JSON.stringify(asked), /Say what the errors are called\./);
  pass('an agent is asked to hand their work to another');
});
