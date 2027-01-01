// Making and changing a ticket, its items and the places its code is in, in a real browser on a company read from Serve.
import assert from 'node:assert/strict';
import { pass, signedIn } from '../fixtures/signed-in.ts';

await signedIn((h, me) => {
  h.definePosition({ slug: 'worker', title: 'Worker', reports_to: 'manager' });
  h.hire({ handle: 'ada', name: 'Ada', kind: 'agent', position: 'worker' });
  h.hire({ handle: 'bo', name: 'Bo', kind: 'agent', position: 'worker' });
  h.defineProject({ slug: 'site', name: 'Site', by: me.id });
}, async ({ h, me, page, shot }) => {
  const row = (id: number) => h.db.get<any>('SELECT * FROM tickets WHERE id=?', id), items = (id: number) => h.itemsOf('ticket', id).map(item => [item.kind, item.text, item.state, item.outcome ?? '']);
  const form = page.getByRole('dialog'), field = (name: string) => form.getByLabel(name, { exact: true }), press = (name: string) => form.getByRole('button', { name, exact: true }).click();
  const gone = () => form.waitFor({ state: 'detached' }), ticket = page.locator('.view.ticket');
  const eventually = async (what: () => boolean, says: string) => { for (const end = Date.now() + 8000; !what();) { assert.ok(Date.now() < end, says); await page.waitForTimeout(50); } };

  // Made from the list of tickets, with its items, and opened.
  await page.getByRole('button', { name: 'Tickets', exact: true }).click();
  await page.locator('.navigator-head').getByRole('button', { name: 'New ticket' }).click();
  await field('Title').fill('Errors under the field');
  await field('Assignee').selectOption('ada');
  await field('Priority').selectOption('high');
  await field('Project').selectOption('site');
  await field('Brief').fill('An error shows where it was made.\n\n- by the field');
  await form.getByText('Items', { exact: true }).click();
  await field('In scope').fill('The sign-in form\n\nThe hire form');
  await field('Check before it is done').fill('A browser test');
  await form.getByText('More', { exact: true }).click();
  await field('Tags').fill('Forms, errors');
  await field('Due').fill('2027-01-15');
  await shot('ticket-new');
  await press('Make the ticket');
  await gone();
  await ticket.getByRole('heading', { name: 'Errors under the field' }).waitFor();
  const made = row(1);
  assert.deepEqual([made.title, made.priority, made.assignee_id, made.owner_id, made.due_at.slice(0, 10), h.project(made.project_id).slug, h.tagsOf('ticket', 1).sort()],
    ['Errors under the field', 'high', h.staff('ada').id, me.id, '2027-01-15', 'site', ['errors', 'forms']]);
  assert.deepEqual(items(1), [['scope', 'The sign-in form', 'open', ''], ['scope', 'The hire form', 'open', ''], ['check', 'A browser test', 'open', '']]);
  pass('a ticket is made with its items, and opened');

  // Only what was changed is sent. A stray click does not lose what was typed, and a refusal leaves it standing.
  await ticket.getByRole('button', { name: 'Change…' }).click();
  await field('Now').fill('Waiting for the words');
  await page.mouse.click(5, 5);
  await form.getByText('What you wrote here is not saved.').waitFor();
  await page.keyboard.press('Control+k');
  assert.equal(await field('Now').inputValue(), 'Waiting for the words');
  await field('Assignee').selectOption('bo');
  let sent: any = null;
  await page.route('**/tool/ticket_update', route => { sent = route.request().postDataJSON(); return route.fulfill({ status: 400, headers: { 'access-control-allow-origin': '*' }, json: { ok: false, error: 'Not while it rains.' } }); }, { times: 1 });
  await press('Save');
  await form.getByText('Not while it rains.').waitFor();
  assert.deepEqual(sent, { ticket: 'T-1', now: 'Waiting for the words', assignee: 'bo' });
  await press('Save');
  await gone();
  await ticket.getByText('Waiting for the words').waitFor();
  assert.deepEqual([row(1).now, row(1).assignee_id], ['Waiting for the words', h.staff('bo').id]);
  pass('what was changed is sent and nothing else; a refusal is said and nothing typed is lost');

  // An answer lost on the way back: the ticket may have been made, so making it again has to be meant.
  await page.locator('.navigator-head').getByRole('button', { name: 'New ticket' }).click();
  await field('Title').fill('Words for the errors');
  await page.route('**/tool/ticket_create', async route => { await route.fetch(); await route.abort(); }, { times: 1 });
  await press('Make the ticket');
  await form.getByText('The answer was lost').waitFor();
  await page.locator('.navigator').getByText('Words for the errors').waitFor();
  const count = () => h.db.get<any>('SELECT COUNT(*) n FROM tickets').n;
  await field('Title').press('Enter');
  assert.equal(await form.getByRole('button', { name: 'Make the ticket', exact: true }).isDisabled(), true);
  await page.waitForTimeout(500);
  assert.equal(count(), 2, 'a key pressed by habit does not make it again');
  // Nor is the way to do it lost to a try at leaving.
  await page.keyboard.press('Escape');
  await form.getByText('What you wrote here is not saved.').waitFor();
  await field('Title').fill('Words for the errors, again');
  await field('Title').press('Enter');
  await page.waitForTimeout(300);
  assert.equal(count(), 2);
  await form.getByRole('button', { name: 'Make the ticket again' }).click();
  await gone();
  assert.equal(count(), 3, 'the button that says so does');
  await page.locator('.navigator .row', { hasText: 'Errors under the field' }).click();
  pass('a lost answer is said, and the ticket is made again only by the button for that');

  // Its items are settled where they stand. Someone else works on it, so why is asked.
  const choose = async (item: string, what: string) => { await ticket.getByRole('button', { name: item }).click(); await page.getByRole('menuitem', { name: what }).click(); };
  await choose('open: The hire form', 'Change it…');
  await field('Item').fill('The form to hire with');
  await field('Why').fill('Clearer');
  await press('Save');
  await gone();
  await eventually(() => items(1).some(item => JSON.stringify(item) === JSON.stringify(['scope', 'The form to hire with', 'open', ''])), 'only its words are changed');
  await choose('open: The sign-in form', 'Done…');
  await field('Outcome').fill('Shown under each');
  await field('Why').fill('Looked at it');
  await shot('ticket-item');
  await press('Save');
  await gone();
  await choose('open: A browser test', 'Done…');
  await field('Why').fill('It is covered');
  await press('Save');
  await form.getByText('Say what shows that this check is met.').waitFor();
  await field('Outcome').fill('Runs with the others');
  await press('Save');
  await gone();
  await choose('open: The form to hire with', 'Strike it out…');
  await field('Outcome').fill('It has its own');
  await field('Why').fill('Seen in the code');
  await press('Save');
  await gone();
  await ticket.getByRole('button', { name: 'Add an item' }).click();
  await field('As').selectOption('risk');
  await field('Item').fill('Long words');
  await field('Why').fill('German');
  await press('Add');
  await gone();
  await ticket.getByRole('button', { name: 'open: Long words' }).waitFor();
  const now = items(1);
  for (const one of [['scope', 'The sign-in form', 'done', 'Shown under each'], ['check', 'A browser test', 'done', 'Runs with the others'], ['scope', 'The form to hire with', 'struck', 'It has its own'], ['risk', 'Long words', 'open', '']])
    assert.ok(now.some(item => JSON.stringify(item) === JSON.stringify(one)), JSON.stringify([one, now]));
  pass('items are added, settled and struck in place');

  // Where its code is.
  await ticket.getByText('Code', { exact: true }).click();
  await ticket.getByRole('button', { name: 'Add a branch or pull request' }).click();
  await field('Repository').fill('https://github.com/example/site');
  await field('Branch').fill('refs/heads/errors');
  await press('Add');
  await gone();
  await ticket.getByText('example/site · errors').waitFor();
  await ticket.getByRole('button', { name: /^Change where the code is/ }).click();
  await field('Pull request').fill('https://github.com/example/site/pull/7');
  await press('Save');
  await gone();
  await ticket.locator('.ref[data-address="pr/example/site#7"]').waitFor();
  assert.equal(await ticket.locator('.ref[data-address="pr/example/site#7"]').innerText(), 'site#7', 'called by its repository, as the server calls it where the project has none of its own');
  assert.deepEqual(h.codeRefs(1).map(code => [code.repo_url, code.branch, code.pr_url]), [['https://github.com/example/site', 'refs/heads/errors', 'https://github.com/example/site/pull/7']]);
  await shot('ticket-changed');
  await ticket.getByRole('button', { name: /^Change where the code is/ }).click();
  await press('Remove');
  await gone();
  await eventually(() => h.codeRefs(1).length === 0, 'it is removed');
  pass('where its code is can be added, changed and removed');

  // The status is changed from where it stands. What the server refuses is said, and done asks what came of it.
  const status = ticket.getByRole('button', { name: /^Status:/ });
  await status.click();
  await page.getByRole('menuitem', { name: 'In progress' }).click();
  await eventually(() => row(1).status === 'in_progress', 'it is in progress');
  await ticket.getByRole('button', { name: 'Status: in progress' }).click();
  await page.getByRole('menuitem', { name: 'Done…' }).click();
  await field('Result').fill('Errors show under the field.');
  await press('Mark as done');
  await form.getByText(/cannot move to done with open items/).waitFor();
  assert.equal(await field('Result').inputValue(), 'Errors show under the field.');
  await press('Cancel');
  await gone();
  await shot('ticket-refused');
  for (const item of h.itemsOf('ticket', 1).filter(item => item.state === 'open')) h.setItem(item.id, me.id, { state: 'struck', outcome: 'Not wanted', reason: 'Not wanted' });
  for (const item of h.itemsOf('ticket', 1).filter(item => item.state === 'open')) h.setItem(item.id, me.id, { state: 'done', outcome: 'Gone', reason: 'Gone' });
  await status.click();
  await page.getByRole('menuitem', { name: 'Done…' }).click();
  await field('Result').fill('Errors show under the field.');
  await press('Mark as done');
  await gone();
  await ticket.getByRole('button', { name: 'Status: done' }).waitFor();
  assert.deepEqual([row(1).status, row(1).result], ['done', 'Errors show under the field.']);
  pass('its status is changed in place, and done asks for the result');
});
