// A window as narrow as a phone's, in a real browser on a company read from Serve. It has room for one thing at a time:
// the list and what is open take turns, and so do the settings' list of pages and a page.
import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { pass, signedIn, type SignedIn } from '../fixtures/signed-in.ts';

/** Nothing may stand past the side of the window, where it cannot be reached. */
const fitsIn = async (page: Page, what: string) => assert.deepEqual(await page.evaluate(() => {
  const scrolls = (one: Element | null): boolean => !!one && (/auto|scroll/.test(getComputedStyle(one).overflowX) && one.scrollWidth > one.clientWidth && one.getBoundingClientRect().right <= innerWidth + 1 && /table|tab-list|PRE/.test(one.className + one.tagName) || scrolls(one.parentElement));
  return [...document.querySelectorAll('body *')].filter(one => { const box = one.getBoundingClientRect(); return box.width && box.height && box.right > innerWidth + 1 && !scrolls(one.parentElement); }).map(one => `${one.tagName}.${one.getAttribute('class')}`);
}), [], what + ' runs out at the side');
/** Says what each sign-in is found to be, so that none is asked for while the test runs. Claude is not signed in. */
const readSignIns = (h: SignedIn['h']) => {
  for (const { id, name } of h.db.all<{ id: number; name: string }>('SELECT id, name FROM accounts')) h.setAccountUsage(id, name === 'claude'
    ? { ok: false, error: 'Not signed in', checked_at: new Date().toISOString(), windows: [] } : { ok: true, checked_at: new Date().toISOString(), windows: [], models: [{ id: name + '-fixture' }] });
};
/** Goes through the form that adds an agent: a sign-in that is not ready, a job that is refused, and one that is made. */
const addAgent = async (page: Page, form: ReturnType<Page['locator']>, name: string) => {
  await form.getByRole('radio', { name: /^claude/i }).click();
  await form.getByRole('button', { name: 'Check again' }).waitFor();
  await fitsIn(page, 'The help for signing in');
  await form.getByRole('radio', { name: /^openai/ }).click();
  await form.getByLabel('Name', { exact: true }).fill(name);
  await form.getByLabel('Job').fill('Manager');
  await form.getByRole('button', { name: 'Add ' + name }).click();
  await form.getByRole('alert').getByText('Manager is your own job').waitFor();
  await fitsIn(page, 'A refusal');
  await form.getByLabel('Job').fill('Writer of ' + name);
  await form.getByRole('button', { name: 'Add ' + name }).click();
  await page.locator('.tab.active', { hasText: name }).waitFor({ timeout: 15_000 });
  await page.locator('.navigator').waitFor({ state: 'hidden' });
};

await signedIn((h, me) => {
  h.definePosition({ slug: 'worker', title: 'Worker', reports_to: 'manager' });
  const [ada] = ['Ada', 'Bo'].map(name => h.hire({ handle: name.toLowerCase(), name, kind: 'agent', position: 'worker' }));
  h.createTicket({ by: me.id, title: 'A ticket with a title long enough to need more than one line', brief: 'Say `npm test -- a-long-command-that-does-not-break` first.', assignee: 'ada' });
  for (let i = 0; i < 40; i++) h.openConversation({ by: ada.id, members: ['operator'], title: `Chat number ${i}`, message: 'Hello' });
}, async ({ h, page, shot }) => {
  const list = page.locator('.navigator'), work = page.locator('.workspace'), rail = (name: string) => page.locator('.rail').getByRole('button', { name, exact: true }).click();
  const row = (text: string) => list.locator('.row').filter({ hasText: text }).first();
  const fits = (what: string) => fitsIn(page, what);
  const only = async (shown: typeof list, hidden: typeof list) => { await shown.waitFor(); await hidden.waitFor({ state: 'hidden' }); };

  await page.setViewportSize({ width: 360, height: 780 });
  await only(list, work);
  await rail('Team'); await row('Ada').click();
  await only(work, list);
  const composer = page.locator('.composer textarea');
  await composer.fill('Half a thought');
  await fits('A chat'); await shot('narrow-chat');
  await rail('Team');
  await only(list, work);
  await fits('The team');
  await row('Ada').click();   // it is open already
  await only(work, list);
  assert.equal(await composer.inputValue(), 'Half a thought');
  await composer.fill('Hello Ada'); await composer.press('Enter');
  await page.locator('.message').filter({ hasText: 'Hello Ada' }).waitFor();
  pass('the list and what is open take turns, and what was typed stays');

  await rail('Chats');
  const chats = list.locator('.scroll').first(); await chats.evaluate(one => { one.scrollTop = 500; });
  const from = await chats.evaluate(one => one.scrollTop); assert.ok(from > 0);
  await list.locator('.row[data-address]').nth(22).click(); await only(work, list);
  await rail('Chats'); await only(list, work);
  assert.equal(await chats.evaluate(one => one.scrollTop), from);
  pass('a list is found where it was left');

  await rail('Tickets'); await row('A ticket with').click(); await only(work, list);
  await fits('A ticket'); await shot('narrow-ticket');
  // Two panes side by side in a wide window are one here: the one in use.
  await page.setViewportSize({ width: 1400, height: 900 });
  await list.waitFor(); await work.waitFor();
  await rail('Team'); await row('Bo').click({ button: 'right' }); await page.getByRole('menuitem', { name: /beside/i }).first().click();
  await page.locator('.stack:visible').nth(1).waitFor();
  await page.setViewportSize({ width: 360, height: 780 });
  assert.equal(await page.locator('.stack:visible').count(), 1);
  await fits('One of two panes');
  while (await page.locator('.stack:visible .tab').count()) await page.locator('.stack:visible').getByRole('button', { name: /^Close/ }).first().click();
  await only(list, work);
  pass('of two panes the one in use is shown, and with nothing open the list is');

  for (const [mode, name] of [['Chats', 'New chat'], ['Tickets', 'New ticket']]) {
    await rail(mode); await list.getByRole('button', { name, exact: true }).click(); await page.locator('form.import').waitFor();
    await fits(name); await shot('narrow-' + name.toLowerCase().replaceAll(' ', '-')); await page.keyboard.press('Escape'); await page.locator('form.import').waitFor({ state: 'detached' });
  }
  await rail('Team'); await row('Ada').click({ button: 'right' });
  await page.getByRole('menuitem').first().waitFor(); await fits('A menu'); await page.keyboard.press('Escape');
  await row('Ada').click(); await page.getByRole('button', { name: 'Change model and effort' }).click();
  await page.locator('.model-picker').waitFor(); await fits('The choice of a model'); await shot('narrow-model'); await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k'); await page.locator('.palette').waitFor(); await fits('The search'); await page.keyboard.press('Escape');
  pass('the forms, menus and search fit');

  readSignIns(h);
  await rail('Team'); await list.getByRole('button', { name: 'Add an agent', exact: true }).click();
  await addAgent(page, page.getByRole('dialog', { name: 'Add an agent' }), 'Ivy');
  pass('an agent is added');

  await page.locator('.rail').getByRole('button', { name: 'Settings', exact: true }).click();
  const nav = page.locator('.settings nav'), pane = page.locator('.settings .pane');
  await only(nav, pane);
  await page.keyboard.press('Escape'); await page.locator('.settings').waitFor({ state: 'detached' });
  await page.locator('.rail').getByRole('button', { name: 'Settings', exact: true }).click();
  for (const name of (await nav.locator('.row:visible').allInnerTexts())) {
    await nav.getByRole('button', { name, exact: true }).click(); await only(pane, nav);
    await page.waitForTimeout(150); await fits('Settings, ' + name); await shot('narrow-set-' + name.toLowerCase().replaceAll(' ', '-'));
    await pane.getByRole('button', { name: 'All settings' }).click(); await only(nav, pane);
  }
  await nav.getByRole('button', { name: 'Guidance', exact: true }).click();
  await pane.locator('textarea').first().fill('Be kind.');
  await pane.getByRole('button', { name: 'All settings' }).click();
  await pane.locator('.save-bar.insist').waitFor(); await nav.waitFor({ state: 'hidden' });
  await pane.locator('.save-bar').getByRole('button', { name: 'Discard' }).click();
  await pane.getByRole('button', { name: 'All settings' }).click();
  const ground = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await nav.getByLabel('Find a setting').fill('colours');
  await pane.locator('.item-list .row').first().click();
  await only(pane, nav);
  await pane.getByLabel('Theme').selectOption({ index: 2 });
  await page.waitForFunction(was => getComputedStyle(document.body).backgroundColor !== was, ground);
  await page.getByRole('button', { name: 'Close settings' }).locator('visible=true').click();
  await page.locator('.settings').waitFor({ state: 'detached' });
  pass('the settings show their list or a page, and do not leave a change behind');
});

// A company with no agents opens on the form that adds the first.
await signedIn(h => {
  for (const provider of ['claude', 'codex'] as const) h.defineAccount({ name: provider, provider });
  readSignIns(h);
}, async ({ h, page, shot }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const form = page.locator('.workspace-first form');
  await form.getByRole('heading', { name: 'Add your first agent' }).waitFor();
  await page.locator('.navigator').waitFor({ state: 'hidden' });
  await form.getByRole('radio', { name: /^openai/ }).waitFor();
  await fitsIn(page, 'The first agent'); await shot('narrow-first-agent');
  await addAgent(page, form, 'Ada');
  assert.equal(h.staff('ada').name, 'Ada');
  await page.getByLabel('Message').fill('Hello');
  pass('the first agent of a company is added');
});
