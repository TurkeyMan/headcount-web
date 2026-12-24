// A reference in what was written says what it stands for when it is pointed at, also where that was not read before. In a
// real browser on a company read from Serve.
import assert from 'node:assert/strict';
import { pass, signedIn } from '../fixtures/signed-in.ts';

await signedIn((h, me) => {
  h.definePosition({ slug: 'builder', title: 'Builder', reports_to: 'manager' });
  const ada = h.hire({ handle: 'ada', name: 'Ada', kind: 'agent', position: 'builder' });
  h.createTicket({ title: 'Errors under the field', by: me.id, assignee: 'ada' });
  // The list holds 200 tickets at most: this one comes after them.
  for (let i = 0; i < 205; i++) h.createTicket({ title: `Row ${i}`, by: me.id });
  h.createTicket({ title: 'Sweep the attic', by: me.id, priority: 'low' });
  h.openConversation({ by: ada.id, members: [me.handle], message: 'See T-1, T-207 and T-999, or ask @ada.' });
}, async ({ page, shot }) => {
  page.setDefaultTimeout(8000);
  await page.getByRole('button', { name: 'Team', exact: true }).click();
  await page.locator('.navigator .row.person', { hasText: 'Ada' }).click();
  const link = (name: string) => page.locator('.view .ref', { hasText: name }).first();
  const says = async (name: string, words: string) => { await link(name).hover(); await page.waitForFunction(([name, words]) => [...document.querySelectorAll<HTMLElement>('.view .ref')].find(one => one.textContent === name)?.title === words, [name, words] as const); };
  await says('T-1', 'Errors under the field · open · @ada');
  await says('T-207', 'Sweep the attic');
  await says('@ada', 'Ada · Builder');
  await link('T-999').hover();
  await page.waitForTimeout(500);
  assert.equal(await link('T-999').getAttribute('title'), null, 'one that does not exist says nothing');
  await shot('reference-titles');
  await link('T-207').click();
  await page.locator('.ticket').getByRole('heading', { name: 'Sweep the attic' }).waitFor();
  pass('a reference says what it stands for when it is pointed at');
});
