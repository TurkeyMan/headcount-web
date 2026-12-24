// What a ticket holds besides its text, in a real browser on a company read from Serve: proof of what was run, what it cost,
// who signed it off, when it is due, and what it is linked to.
import assert from 'node:assert/strict';
import { recordCommand } from '#headcount/command-results.ts';
import { pass, signedIn } from '../fixtures/signed-in.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC', 'base64');
await signedIn((h, me) => {
  h.definePosition({ slug: 'worker', title: 'Worker', reports_to: 'manager' });
  const ada = h.hire({ handle: 'ada', name: 'Ada', kind: 'agent', position: 'worker' });
  const first = h.createTicket({ by: me.id, title: 'Where it was found' });
  const id = h.createTicket({ by: me.id, title: 'Errors under the field', assignee: 'ada', kind: 'issue', due_at: '2020-02-03', origin_ticket: first, workdirs: ['D:\\Work\\site'], items: [{ kind: 'check', text: 'The suite passes' }] });
  const check = h.itemsOf('ticket', id)[0].id, at = (seconds: number) => new Date(Date.now() - 600_000 + seconds * 1000).toISOString();
  recordCommand(h, { by: ada.id, ticket: id, command: 'npm test', cwd: 'D:\\Work\\site', exit_code: 1, started_at: at(0), ended_at: at(5), output: 'one failed' });
  recordCommand(h, { by: ada.id, ticket: id, item: check, command: 'npm test -- --all', cwd: 'D:\\Work\\site', exit_code: 0, started_at: at(10), ended_at: at(130),
    output: 'the very first line\n' + 'a line of the log\n'.repeat(600) + 'all passed', note: 'On the last commit.', screenshot: { name: 'end.png', bytes: PNG } });
  const session = h.db.insertSession(`INSERT INTO sessions (staff_id,status,created_at,updated_at) VALUES (?,'ended',?,?)`, ada.id, at(0), at(0));
  h.db.run(`INSERT INTO ledger (session_id,staff_id,ticket_id,conversation_ids,runtime,model,cost_usd,tokens_in,tokens_out,cache_read,cache_write,at) VALUES (?,?,?,'[]','claude','claude-opus',1.5,1200,3400,2000000,100000,?)`, session, ada.id, id, at(0));
  h.db.run(`INSERT INTO ledger (session_id,staff_id,ticket_id,conversation_ids,runtime,model,cost_usd,tokens_in,tokens_out,cache_read,cache_write,at) VALUES (?,?,?,'[]','codex','some-model',NULL,1000,600,0,0,?)`, session, ada.id, id, at(0));
  h.setItem(check, me.id, { state: 'done', outcome: 'It does', reason: 'Seen' });
}, async ({ h, me, page, shot }) => {
  const ticket = page.locator('.view.ticket'), section = (key: string) => ticket.locator(`.fold[data-section="${key}"]`);
  const fact = async (name: string) => (await section('facts').locator('dt', { hasText: new RegExp(`^${name}$`) }).locator('xpath=following-sibling::dd[1]').innerText()).trim();
  await page.getByRole('button', { name: 'Tickets', exact: true }).click();
  await page.locator('.navigator .row', { hasText: 'Errors under the field' }).click();
  await ticket.getByRole('heading', { name: 'Errors under the field' }).waitFor();

  assert.deepEqual([await fact('Kind'), await fact('Due'), await fact('Spent'), await fact('Folders')], ['issue', '2020-02-03', '$1.50', 'D:\\Work\\site']);
  assert.equal(await section('facts').locator('.late').count(), 1);
  assert.match(await section('facts').getByText('$1.50').getAttribute('title') ?? '', /^2 turns\.\n2k tokens in, 4k out, 2\.1M from or to the cache\.\n1 of them told no price/);
  assert.match(await section('tied').innerText(), /Found while doing\s+T-1\s+Where it was found/i);
  assert.doesNotMatch(await section('tied').innerText(), /V-\d/);
  assert.equal(await section('brief').count(), 0);
  pass('when it is due, what it cost, where it is worked on and where it was found are said');

  // Proof says how each run ended, and unfolds to its log and picture.
  assert.equal((await section('proof').locator('.digest').innerText()).trim(), '2 runs, 1 failed');
  await section('proof').locator('summary').first().click();
  const run = section('proof').locator('.run').first();
  assert.match(await run.innerText(), /passed\s+npm test -- --all[\s\S]*Shows: The suite passes/);
  await run.locator('summary').click();
  assert.match(await run.innerText(), /@ada ran this in D:\\Work\\site\. It took 2 min\.[\s\S]*On the last commit\./);
  assert.doesNotMatch(await run.locator('pre').innerText(), /the very first line/);
  await run.getByRole('button', { name: 'Show all of the log that was kept' }).click();
  await page.waitForFunction(() => document.querySelector('.run pre')!.textContent!.startsWith('the very first line'));
  await page.waitForFunction(() => document.querySelector<HTMLImageElement>('.run img.picture')!.naturalWidth === 10);
  await shot('ticket-proof');
  assert.match(await section('proof').locator('.run').nth(1).innerText(), /exit 1\s+npm test/);
  pass('what was run to prove it is shown, with its log and its picture');

  h.updateTicket(2, me.id, { status: 'in_progress' });
  h.signOffTicket(h.staff('ada').id, 2, 'One word was changed');
  await section('signed').locator('.digest').getByText('without review by @ada').waitFor();
  await section('signed').locator('summary').click();
  await section('signed').getByText('One word was changed').waitFor();
  await shot('ticket-signed');
  pass('who signed it off, and why it had no review, is said');
});
