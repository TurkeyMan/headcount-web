// Search over the whole company from the palette, in a real browser on a company read from Serve: articles, chats and
// tickets that are not on any list here, by a word in them or a tag.
import assert from 'node:assert/strict';
import { pass, signedIn } from '../fixtures/signed-in.ts';

await signedIn((h, me) => {
  h.definePosition({ slug: 'worker', title: 'Worker', reports_to: 'manager' });
  const [ada, bo] = ['Ada', 'Bo'].map(name => h.hire({ handle: name.toLowerCase(), name, kind: 'agent', position: 'worker' }));
  h.kbWrite({ by: me.id, slug: 'errors', title: 'How errors are written', body: 'Say what to do. A walrus never blames the reader.', tags: ['words'] });
  h.kbWrite({ by: me.id, slug: 'colours', title: 'Colours', body: 'Few.', tags: ['looks'] });
  h.openConversation({ by: ada.id, members: ['bo'], title: 'Between the two of them', message: 'Is the walrus still in the footer?' });
  const id = h.createTicket({ by: me.id, title: 'Old footer', brief: 'The walrus goes.' });
  h.updateTicket(id, me.id, { status: 'cancelled' });
  void bo;
}, async ({ page, shot }) => {
  const palette = page.locator('.palette'), input = palette.getByLabel('Search'), found = () => palette.locator('.row .title').allInnerTexts();
  await page.keyboard.press('Control+k');
  await input.fill('walrus');
  await palette.getByText('Looking through everything written…').waitFor();
  await palette.getByText('Looking through everything written…').waitFor({ state: 'detached' });
  assert.deepEqual(await found(), ['How errors are written', 'Between the two of them', 'Old footer']);
  await palette.getByText('Say what to do. A walrus never blames the reader.').waitFor();
  await shot('find-anything');
  await input.press('ArrowDown');
  await input.press('Enter');
  await page.locator('.view').getByRole('heading', { name: 'Between the two of them' }).waitFor();
  await page.locator('.view').getByText('Is the walrus still in the footer?').waitFor();
  pass('a word is found in articles, in what others said, and in tickets, and what was found opens');

  await page.keyboard.press('Control+k');
  await input.fill('#looks');
  await palette.getByText('Looking through everything written…').waitFor({ state: 'detached' });
  await palette.locator('.row').first().waitFor();
  assert.deepEqual(await found(), ['Colours']);
  // What is known here is not listed twice, and what matches nothing says so once all has been looked through.
  await input.fill('Colours');
  await page.waitForTimeout(1200);
  assert.deepEqual(await found(), ['Colours']);
  await input.fill('no such thing');
  await palette.getByText('Nothing matches.').waitFor();
  pass('a tag finds what has it; nothing is listed twice');
});
