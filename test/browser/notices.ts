// The notices sent to a person: listed, opened, marked as read only when asked. And an announcement to people, a role and
// those who follow a ticket. In a real browser on a company read from Serve.
import assert from 'node:assert/strict';
import { pass, signedIn } from '../fixtures/signed-in.ts';

await signedIn((h, me) => {
  h.definePosition({ slug: 'builder', title: 'Builder', reports_to: 'manager' });
  const [ada, bo] = [['ada', 'Ada'], ['bo', 'Bo']].map(([handle, name]) => h.hire({ handle, name, kind: 'agent', position: 'builder' }));
  h.definePosition({ slug: 'checker', title: 'Checker', reports_to: 'manager' });
  h.hire({ handle: 'cy', name: 'Cy', kind: 'human', position: 'checker' });
  h.createTicket({ title: 'Errors under the field', by: me.id, assignee: 'bo' });
  h.broadcast({ by: ada.id, message: 'The test runner is down until noon.', recipients: ['@operator'] });
  h.updateTicket(1, bo.id, { status: 'blocked', now: 'Waiting for T-1 <b>words</b>' });
}, async ({ h, me, page, shot }) => {
  page.setDefaultTimeout(8000);
  const unread = () => h.inbox(me.id).length, told = (handle: string) => h.inbox(h.staff(handle).id, { broadcasts_only: true }).map(one => one.body);
  const view = page.locator('.notice-view'), rows = view.locator('.notice-row'), form = page.getByRole('dialog');

  // Opening the list and looking at it marks nothing.
  const waiting = unread(), entry = page.locator('.navigator .row', { hasText: 'Notices' });
  assert.ok(waiting >= 1);
  await entry.getByText(String(waiting), { exact: true }).waitFor();
  await entry.click();
  await rows.filter({ hasText: 'The test runner is down until noon.' }).getByText('Announcement').waitFor();
  await view.getByText(`${waiting} not read`).waitFor();
  await shot('notices');
  // It has no name to copy, as a ticket or a chat has: only its address.
  await entry.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open beside' }).waitFor();
  assert.deepEqual(await page.getByRole('menuitem', { name: /^Copy/ }).allInnerTexts(), ['Copy link']);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  assert.equal(unread(), waiting);
  await view.getByRole('button', { name: 'Mark all as read' }).click();
  await view.getByText('All read', { exact: true }).waitFor();
  assert.equal(unread(), 0);
  await entry.getByText('All read').waitFor();
  await view.getByRole('button', { name: 'Not read', exact: true }).click();
  await view.getByText('You have read them all.').waitFor();
  h.broadcast({ by: h.staff('ada').id, message: 'It is up again, see T-1.', recipients: ['@operator'] });
  await rows.filter({ hasText: 'It is up again' }).waitFor({ timeout: 20_000 });
  await rows.first().locator('.ref', { hasText: 'T-1' }).click();
  await page.locator('.view').getByRole('heading', { name: 'Errors under the field' }).waitFor();
  assert.equal(unread(), 1);
  pass('what was sent is listed and leads to what it is about, and is marked as read only when asked');

  // Those that came before the ones listed count as well, and are marked with the rest.
  await page.locator('.navigator .row', { hasText: 'Notices' }).click();
  h.markRead(me.id);
  const send = (body: string, type: string, on: number, read: boolean) => { const now = new Date().toISOString();
    h.db.run('INSERT INTO notices (staff_id,event_id,body,created_at,read_at) VALUES (?,?,?,?,?)', me.id, h.db.insert("INSERT INTO events (type,entity_type,entity_id,summary,created_at) VALUES (?,'conversation',?,'',?)", type, on, now), body, now, read ? now : null); };
  for (let i = 0; i < 65; i++) send(`Number ${i}`, 'message.posted', 0, i > 2);
  await entry.getByText('3', { exact: true }).waitFor({ timeout: 20_000 });
  await view.getByText('3 not read').waitFor();
  await view.getByRole('button', { name: 'Not read', exact: true }).click();
  await view.getByText('You have read the latest 60. Older ones are not read yet, and are not listed here.').waitFor();
  await view.getByRole('button', { name: 'Mark all as read' }).click();
  await view.getByText('You have read them all.').waitFor();
  assert.equal(unread(), 0);
  assert.equal(await view.getByRole('button', { name: 'Mark all as read' }).isDisabled(), true);
  pass('notices older than those listed are counted, and marked with the rest');

  // The names in what another company wrote are its own, also where we have the same.
  const chat = h.db.insert("INSERT INTO conversations (title,kind,created_by,created_at,updated_at) VALUES ('With Alex','chat',?,?,?)", me.id, new Date().toISOString(), new Date().toISOString());
  h.db.run("INSERT INTO peer_chats (conversation_id,link,local_staff,peer_company,peer_staff,peer_handle) VALUES (?,'link',?,'design',1,'alex')", chat, me.id);
  send('@design:alex: ask @ada about T-1 and kb:style', 'message.posted', chat, false);
  await view.getByRole('button', { name: 'All', exact: true }).click();
  const foreign = rows.filter({ hasText: 'ask @ada about T-1 and kb:style' });
  await foreign.waitFor({ timeout: 20_000 });
  assert.deepEqual(await foreign.locator('.ref').allInnerTexts(), ['Open the chat']);
  pass('what another company wrote is plain text');

  // One to a role, a person and the followers of a ticket; each gets it once, Ada too, who is all three.
  h.subscribe(h.staff('cy').id, 'ticket', 'T-1'); h.subscribe(h.staff('ada').id, 'ticket', 'T-1');
  await entry.click();
  await view.getByRole('button', { name: 'Announce…' }).click();
  await form.getByLabel('What', { exact: true }).fill('The errors are short now.');
  await form.getByRole('button', { name: 'Send it' }).click();
  await form.getByText('Choose who is to be told.').waitFor();
  await form.getByRole('checkbox', { name: 'Everyone who is Builder' }).check();
  await form.getByRole('checkbox', { name: 'Ada (@ada)' }).check();
  await form.locator('summary', { hasText: 'About a ticket' }).click();
  await form.getByLabel('Ticket', { exact: true }).selectOption('T-1');
  await form.getByLabel('Its followers').selectOption({ label: 'are told as well' });
  await shot('announce');
  await form.getByRole('button', { name: 'Send it' }).click();
  await form.waitFor({ state: 'detached' });
  for (const handle of ['ada', 'bo', 'cy']) assert.deepEqual(told(handle), ['@operator · T-1: The errors are short now.'], handle);
  pass('an announcement reaches a role, a person and those who follow a ticket, once each');
});
