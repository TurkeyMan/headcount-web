// Where work is stopped and why agents stopped: blocked tickets, agents who said nothing, and how often each reason was
// given. In a real browser on a company read from Serve.
import assert from 'node:assert/strict';
import { pass, signedIn } from '../fixtures/signed-in.ts';

const DAY = 86_400_000;

await signedIn((h, me) => {
  h.definePosition({ slug: 'builder', title: 'Builder', reports_to: 'manager' });
  const [ada, bo] = [['ada', 'Ada'], ['bo', 'Bo']].map(([handle, name]) => h.hire({ handle, name, kind: 'agent', position: 'builder' }));
  h.createTicket({ title: 'Errors under the field', by: me.id, assignee: 'ada' });
  h.createTicket({ title: 'Name the errors', by: me.id, assignee: 'bo' });
  const [hers, his] = [[ada.id, 1], [bo.id, 2]].map(([staff, ticket]) => h.db.insert("INSERT INTO sessions (staff_id,status,ticket_id,created_at,updated_at) VALUES (?,'idle',?,?,?)", staff, ticket, new Date().toISOString(), new Date().toISOString()));
  const note = (category: string, reason: string, on: string | null, days: number, ticket: number | null = null) =>
    h.db.insert('INSERT INTO rest_notes (staff_id,session_id,ticket_id,category,reason,on_ref,turns,created_at) VALUES (?,?,?,?,?,?,0,?)', ada.id, hers, ticket, category, reason, on, new Date(Date.now() - days * DAY).toISOString());
  h.updateTicket(1, ada.id, { status: 'blocked', now: 'Waiting' });
  note('blocked', 'The words are not agreed, see T-2 <b>now</b>', '@operator', 0, 1);
  // Three weeks of notes, with none in the week between.
  for (let i = 0; i < 3; i++) note('waiting', '', '@bo', 0);
  for (let i = 0; i < 5; i++) note('done', '', null, 14);
  for (let i = 0; i < 25; i++) note('other', `The lights went out ${i}`, null, 14);
  h.db.run("INSERT INTO events (type,entity_type,entity_id,payload,summary,created_at) VALUES ('staff.silent','session',?,?,'',?)", his, JSON.stringify({ staff: bo.id, ticket: 2 }), new Date().toISOString());
}, async ({ page, shot }) => {
  page.setDefaultTimeout(8000);
  const view = page.locator('.stopped-view'), part = (name: string) => view.locator('section', { has: page.getByRole('heading', { name, exact: true }) }), entry = page.locator('.navigator .row', { hasText: 'Stopped work' });
  await entry.getByText('2', { exact: true }).waitFor();
  await entry.click();
  const blocked = part('Blocked tickets').locator('.stopped-row');
  await blocked.getByText('The words are not agreed, see T-2 <b>now</b>').waitFor();
  assert.match(await blocked.innerText(), /T-1 Errors under the field[^]*Can be settled by @operator · Held by @ada/);
  assert.match(await part('Stopped without a word').locator('.stopped-row').innerText(), /@bo on T-2 Name the errors[^]*@operator was told/);
  await shot('stopped');
  pass('what is stopped now is listed, with who can help');

  const why = part('Why agents stopped');
  assert.deepEqual((await why.locator('.legend > span').allInnerTexts()), ['Waiting on someone', 'Blocked', 'Nothing left to do', 'Needs a person', 'Something else']);
  assert.equal(await why.locator('.bar').count(), 3, 'the week in which nobody stopped stands empty');
  assert.deepEqual(await why.locator('.figures').last().locator('tbody tr').allInnerTexts().then(rows => rows.map(row => row.split(/\t/).join(' '))),
    ['Waiting on someone 3 3', 'Blocked 1 1', 'Nothing left to do 0 5', 'Needs a person 0 0', 'Something else 0 25']);
  await why.locator('.plot').focus();
  await page.keyboard.press('Home');
  assert.match(await why.locator('.chart-tip').innerText(), /Nothing left to do\s+5\s+Something else\s+25/);
  assert.equal(await part('In their own words').locator('tbody tr').count(), 20);
  await page.setViewportSize({ width: 620, height: 800 });
  assert.ok(await view.evaluate(root => root.querySelector('.view-body')!.scrollWidth <= root.querySelector('.view-body')!.clientWidth), 'nothing runs out at the side');
  await page.setViewportSize({ width: 1400, height: 900 });
  await view.getByRole('button', { name: 'Show all 25' }).click();
  assert.equal(await part('In their own words').locator('tbody tr').count(), 25);
  await blocked.locator('.ref', { hasText: 'T-1' }).click();
  await page.locator('.ticket').getByRole('heading', { name: 'Errors under the field' }).waitFor();
  pass('why agents stopped is counted by reason and week, and in their own words');
});
