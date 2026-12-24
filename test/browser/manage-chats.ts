// Starting a chat with several people, and changing one: who is in it, its name and tags, and what came of it. In a real
// browser on a company read from Serve.
import assert from 'node:assert/strict';
import { pass, signedIn } from '../fixtures/signed-in.ts';

await signedIn((h, me) => {
  h.definePosition({ slug: 'worker', title: 'Worker', reports_to: 'manager' });
  for (const name of ['Ada', 'Bo', 'Cy', 'Di', 'Ed', 'Flo', 'Gus', 'Hal', 'Ivy']) h.hire({ handle: name.toLowerCase(), name, kind: 'agent', position: 'worker' });
  h.concludeConversation(h.openConversation({ by: me.id, members: ['ada'], title: 'Where errors go', message: 'Under the field?' }), me.id, 'Under the field.');
}, async ({ h, me, page, shot }) => {
  const form = page.getByRole('dialog'), press = (name: string) => form.getByRole('button', { name, exact: true }).click(), gone = () => form.waitFor({ state: 'detached' });
  const chat = page.locator('.view'), rail = (name: string) => page.locator('.rail').getByRole('button', { name, exact: true }).click(), list = page.locator('.navigator');
  const eventually = async (what: () => boolean, says: string) => { for (const end = Date.now() + 8000; !what();) { assert.ok(Date.now() < end, says); await page.waitForTimeout(50); } };
  const about = (id: number) => { const c = h.conversation(id); return { title: c.title, status: c.status, summary: c.summary, agenda: c.agenda, tags: h.tagsOf('conversation', id).sort(), members: h.members(id).map(one => one.handle).sort() }; };

  await rail('Chats');
  await page.locator('.navigator-head').getByRole('button', { name: 'New chat' }).click();
  await form.getByLabel('Title', { exact: true }).fill('Words for the errors');
  await press('Start the chat');
  await form.getByText('Choose who it is with.').waitFor();
  // People are found by typing; Enter takes the one that is found and does not send the form.
  const find = form.getByLabel('Find in With');
  await find.fill('gu');
  await form.getByText('Choose who it is with.').waitFor({ state: 'detached' });
  assert.equal(await form.getByRole('checkbox').count(), 1);
  await find.press('Enter');
  assert.equal(await find.inputValue(), '');
  assert.equal(await form.getByRole('checkbox', { name: /Olive/ }).count(), 0, 'the reader is in it anyway');
  await form.getByRole('checkbox', { name: 'Ada (@ada)' }).check();
  assert.equal(await form.getByRole('checkbox', { name: 'Gus (@gus)' }).isChecked(), true);
  await form.getByLabel('First message', { exact: true }).fill('Short ones, @ada?');
  await form.getByText('More', { exact: true }).click();
  await form.getByLabel('Tags', { exact: true }).fill('words');
  await shot('chat-new');
  await press('Start the chat');
  await gone();
  await chat.getByRole('heading', { name: 'Words for the errors' }).waitFor();
  await chat.getByText('Short ones, @ada?').waitFor();
  assert.deepEqual(about(2), { title: 'Words for the errors', status: 'open', summary: null, agenda: '', tags: ['words'], members: ['ada', 'gus', 'operator'] });
  await list.locator('.row', { hasText: 'Words for the errors' }).waitFor();
  assert.match(await chat.locator('.view-head .facts').innerText(), /You and\s+(@ada\s+@gus|@gus\s+@ada)\s+words/, 'those added at once come in either order');
  pass('a chat is started with several people, and opened');

  const menu = async (name: string) => { await chat.getByRole('button', { name: 'Change this chat' }).click(); await page.getByRole('menuitem', { name }).click(); };
  await menu('Add people…');
  assert.equal(await form.getByRole('checkbox', { name: 'Ada (@ada)' }).count(), 0, 'those in it are not offered');
  await form.getByRole('checkbox', { name: 'Bo (@bo)' }).check();
  await press('Add');
  await gone();
  await chat.locator('.view-head').getByText('@bo').waitFor();
  await menu('Name and tags…');
  await form.getByLabel('Title', { exact: true }).fill('What errors say');
  await form.getByLabel('Purpose', { exact: true }).fill('One voice for all of them');
  await form.getByLabel('Tags', { exact: true }).fill('words, forms');
  await press('Save');
  await gone();
  await chat.getByRole('heading', { name: 'What errors say' }).waitFor();
  await chat.locator('.view-head').getByText('One voice for all of them').waitFor();
  assert.deepEqual(about(2), { title: 'What errors say', status: 'open', summary: null, agenda: 'One voice for all of them', tags: ['forms', 'words'], members: ['ada', 'bo', 'gus', 'operator'] });
  await shot('chat-managed');
  pass('people are added to it, and its name, purpose and tags changed');

  // Concluded, it leaves the open chats and stands with those concluded before; a word in it opens it again.
  await menu('Conclude…');
  await form.getByLabel('What came of it', { exact: true }).fill('They say what to do, not what went wrong.');
  await press('Conclude');
  await gone();
  await chat.locator('.outcome-line').getByText('They say what to do').waitFor();
  assert.equal(about(2).status, 'concluded');
  await list.locator('.row', { hasText: 'What errors say' }).waitFor({ state: 'detached' });
  await list.getByRole('button', { name: 'Concluded' }).click();
  await list.locator('.row', { hasText: 'What errors say' }).waitFor();
  await shot('chat-concluded');
  await list.locator('.row', { hasText: 'Where errors go' }).click();
  await chat.getByRole('heading', { name: 'Where errors go' }).waitFor();
  await chat.locator('.outcome-line').getByText('Under the field.').waitFor();
  await list.locator('.row', { hasText: 'What errors say' }).click();
  await chat.getByRole('heading', { name: 'What errors say' }).waitFor();
  assert.equal(await page.getByLabel('Message', { exact: true }).getAttribute('placeholder'), 'Write to What errors say');
  await page.getByLabel('Message', { exact: true }).fill('One more thing.');
  await page.getByLabel('Message', { exact: true }).press('Enter');
  await eventually(() => about(2).status === 'open', 'it is open again');
  await chat.locator('.outcome-line').waitFor({ state: 'hidden' });
  pass('it is concluded with what came of it, found again, and opened by a word');
});
