// The address of the page in a real browser on a company read from Serve: it names the thing in use, opens the thing it
// names, and says so where that is gone or nothing. An address of the client before this one, which the server leads
// here with `was`, opens what it named.
import assert from 'node:assert/strict';
import { pass, signedIn } from '../fixtures/signed-in.ts';

let chat = '', post = 0;
await signedIn((h, me) => {
  h.prHeadReader = () => ({ head: 'a'.repeat(40), state: 'OPEN' });
  h.definePosition({ slug: 'worker', title: 'Worker', reports_to: 'manager' });
  h.hire({ handle: 'ada', name: 'Ada', kind: 'agent', position: 'worker' });
  const ticket = h.createTicket({ by: me.id, owner: me.handle, assignee: 'ada', title: 'Say why a sign-in failed' });
  h.saveCodeRef(ticket, me.id, { repo_url: 'https://github.com/example/site', pr_url: 'https://github.com/example/site/pull/7', title: 'Say why' });
  h.kbWrite({ by: me.id, slug: 'errors', title: 'How errors are written', body: 'Say what to do.', tags: ['words'] });
  const talk = h.openConversation({ by: me.id, members: ['ada'], title: 'About the form' });
  for (let i = 1; i <= 30; i++) h.post(talk, i % 2 ? me.id : h.staff('ada').id, `post number ${i}`);
  chat = 'C-' + talk;
  post = h.db.all<{ id: number }>('SELECT id FROM messages WHERE conversation_id=? ORDER BY id', talk)[4].id;   // "post number 5"
}, async ({ page, shot }) => {
  const base = new URL(page.url()), serve = base.hash.slice(base.hash.indexOf('?')), app = base.origin + base.pathname;
  assert.match(serve, /^\?serve=http/, 'the page is hosted apart from the server, which its address names');
  const hash = () => new URL(page.url()).hash, at = (path: string) => `#/fixture${path}${serve}`;
  const tabs = () => page.locator('.tab .title').allInnerTexts(), flat = async (of: string) => (await page.locator(of).innerText()).replace(/\s+/g, ' ').trim();
  const opened = () => page.locator('.company-mark[title="Fixture Company"]').waitFor();
  /** Loads the page anew at an address, as a link from elsewhere does. */
  const load = async (address: string) => { await page.goto('about:blank'); await page.goto(app + address); await opened(); };
  const closeAll = async () => { while (await page.locator('.tab button[data-close]').count()) await page.locator('.tab button[data-close]').first().click(); };
  const mode = () => page.locator('.rail-button[aria-pressed="true"]').getAttribute('aria-label');

  // 1. The address follows what is in use.
  assert.equal(hash(), at(''), 'with nothing open, the address names the company');
  await page.getByRole('button', { name: 'Tickets', exact: true }).click();
  await page.locator('.navigator [data-address="ticket/T-1"]').click();
  await page.locator('.view.ticket').waitFor();
  assert.equal(hash(), at('/ticket/T-1'));
  await page.getByRole('button', { name: 'Team', exact: true }).click();
  await page.locator('.navigator .row.person[data-address="chat/@ada"]').click({ modifiers: ['Control'] });
  await page.locator('.tab', { hasText: 'Ada' }).waitFor();
  assert.equal(hash(), at('/chat/@ada'), 'what was opened beside is in use now');
  await page.locator('.view.ticket').click({ position: { x: 200, y: 300 } });
  assert.equal(hash(), at('/ticket/T-1'), 'and the one gone back to after it');
  const steps = await page.evaluate(() => history.length);
  await closeAll();
  assert.equal(hash(), at(''), 'with all closed, the company again');
  assert.equal(await page.evaluate(() => history.length), steps, 'following what is in use adds no step for the Back button');
  pass('the address names the thing in use');

  // 2. Each kind of address opens its thing when the page is loaded at it, and stays as it was written.
  for (const [path, title, says] of [
    ['/ticket/T-1', 'T-1', 'Say why a sign-in failed'], [`/chat/${chat}`, 'About the form', 'post number 30'], ['/chat/@ada', 'Ada', 'post number 30'], ['/kb/errors', 'How errors are written', 'Say what to do.'],
    ['/pr/example/site/7', 'site#7', 'example/site #7'], ['/cost/all', 'Cost', 'No turn ended in this time.'], ['/notices/all', 'Notices', 'Mark all as read'], ['/stopped/all', 'Stopped work', 'No ticket is blocked.'],
  ]) {
    await load(at(path));
    await page.locator('.workspace').getByText(says, { exact: false }).first().waitFor();
    assert.deepEqual([await tabs(), hash()], [[title], at(path)], path);
    await closeAll();
  }
  // One post of a chat: the chat opens with the post marked. The address goes on naming the post, so a reload marks it again.
  await load(at(`/chat/${chat}/${post}`));
  assert.match(await flat('.pointed'), /post number 5$/);
  assert.deepEqual([await tabs(), hash()], [['About the form'], at(`/chat/${chat}/${post}`)]);
  await page.reload();
  await opened();
  assert.match(await flat('.pointed'), /post number 5$/, 'a reload marks the post again');
  assert.deepEqual([await tabs(), hash()], [['About the form'], at(`/chat/${chat}/${post}`)]);
  await shot('addresses');
  pass('each kind of address opens its thing');

  // 3. Changed in the page that is open, the address opens what it names beside what is there; the Back button returns.
  await page.evaluate(to => { location.hash = to; }, at('/ticket/T-1'));
  await page.locator('.view.ticket').waitFor();
  assert.deepEqual(await tabs(), ['T-1'], 'as a click on a link does, it takes the place of what was in use');
  await page.evaluate(to => { location.hash = to; }, at('/nothing/1'));
  await page.waitForFunction(to => location.hash === to, at('/ticket/T-1'));
  assert.deepEqual(await tabs(), ['T-1'], 'an address that names nothing changes nothing, and says again what is in use');
  await page.evaluate(to => { location.hash = to; }, at(`/chat/${chat}/${post}`));
  assert.match(await flat('.pointed'), /post number 5$/);
  assert.deepEqual([await tabs(), hash()], [['About the form'], at(`/chat/${chat}/${post}`)], 'the post it names stays in the address');
  await page.evaluate(to => { location.hash = to; }, at('/ticket/T-1'));
  await page.locator('.view.ticket').waitFor();
  assert.equal(hash(), at('/ticket/T-1'), 'until something else is in use');
  await closeAll();
  pass('an address changed in the open page opens what it names');

  // 4. What is gone, or may not be seen, says so in its place, and the company is open. What names nothing is said once.
  for (const [path, title, says] of [
    ['/ticket/T-999', 'T-999', 'Could not read this ticket: No such ticket: T-999'], ['/chat/C-999', 'C-999', 'Could not read this chat: No such conversation: C-999'],
    ['/chat/@nobody', 'nobody', 'Could not read this chat: No such staff member: nobody'], ['/kb/no-such-article', 'no-such-article', 'Could not read this article: No such knowledge base article: kb:no-such-article'],
    ['/decision/D-99', 'D-99', 'This does not wait on you. It has been answered or withdrawn, or was asked of someone else.'],
  ]) {
    await load(at(path));
    await page.locator('.workspace').getByText(says, { exact: false }).first().waitFor();
    assert.deepEqual(await tabs(), [title], path);
    await closeAll();
  }
  for (const path of ['/nothing/1', '/ticket/T-1/extra', '/ticket/%3Cb%3E', `/chat/@ada/${post}`]) {
    await load(at(path));
    await page.locator('.opening-notice').getByText('That address names nothing that can be opened here.').waitFor();
    assert.deepEqual([await tabs(), hash()], [[], at('')], path + ': the company is open, with nothing in it, and the address says so');
  }
  pass('an address of something gone says so, and one that names nothing opens the company');

  // 5. The address of a thing, or of one post, can be copied from its menu, and opens it.
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { (window as any).copied = text; } } }));
  await page.getByRole('button', { name: 'Tickets', exact: true }).click();
  await page.locator('.navigator [data-address="ticket/T-1"]').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Copy link' }).click();
  const link = await page.evaluate(() => (window as any).copied);
  assert.equal(link, app + at('/ticket/T-1'), 'the whole address of the page that opens it');
  await page.goto('about:blank'); await page.goto(link); await opened();
  await page.locator('.view.ticket').getByText('Say why a sign-in failed').first().waitFor();
  await closeAll();
  pass('the address of a thing can be copied and opens it');

  // 6. Addresses of the earlier client, as the server leads them here: each opens what it named, and `was` is gone at once.
  const old = async (was: string, fragment: string) => { await page.goto('about:blank'); await page.goto(`${app}?was=${was}${fragment}`); await opened(); };
  for (const [was, fragment, title, path] of [
    ['/c/fixture/', '#/tickets/T-1', 'T-1', '/ticket/T-1'], ['%2Fc%2Ffixture%2F', `#/conversations/${chat}`, 'About the form', `/chat/${chat}`],
    ['/c/fixture/', '#/team/ada/activity', 'Ada', '/chat/@ada'], ['/c/fixture/', '#/kb/errors', 'How errors are written', '/kb/errors'],
    ['/', '#/tickets/T-1', 'T-1', '/ticket/T-1'], ['/', '#/inbox', 'Notices', '/notices/all'],
  ]) {
    await old(was, fragment);
    await page.locator('.tab', { hasText: title }).waitFor();
    assert.deepEqual([await tabs(), hash(), new URL(page.url()).search], [[title], at(path), ''], `${was} ${fragment}`);
    await closeAll();
  }
  await old('/c/fixture/', `#/conversations/${chat}/message/${post}`);
  assert.match(await flat('.pointed'), /post number 5$/, 'a link to one post marks it');
  assert.deepEqual([hash(), new URL(page.url()).search], [at(`/chat/${chat}/${post}`), ''], 'and is put as this page names a post');
  await page.reload();
  await opened();
  assert.match(await flat('.pointed'), /post number 5$/, 'so a reload marks it again');
  assert.equal(hash(), at(`/chat/${chat}/${post}`));
  await closeAll();
  await old('/', `#/conversations/${chat}/message/${post}`);
  assert.match(await flat('.pointed'), /post number 5$/, 'the same from an address that named no company');
  assert.deepEqual([hash(), new URL(page.url()).search], [at(`/chat/${chat}/${post}`), '']);
  await closeAll();
  // One of its lists shows that list; a page with no place here, and one of no company, the company alone.
  for (const [was, fragment, shows] of [['/c/fixture/', '#/tickets', 'Tickets'], ['/', '#/kb', 'Knowledge'], ['/c/fixture/', '#/conversations', 'Chats'], ['/', '#/team', 'Team']]) {
    await old(was, fragment);
    assert.deepEqual([await mode(), await tabs(), hash(), new URL(page.url()).search], [shows, [], at(''), ''], `${was} ${fragment}`);
  }
  for (const [was, fragment] of [['/c/fixture/', '#/roles/worker'], ['/', ''], ['/c/fixture/', '#/fixture']]) {
    await old(was, fragment);
    assert.deepEqual([await tabs(), hash(), new URL(page.url()).search], [[], at(''), ''], `${was} ${fragment}`);
    assert.equal(await page.locator('.opening-notice').count(), 0, 'nothing is amiss, and nothing is said');
  }
  // A company that is not here is said, as for any address; its thing is not opened in another.
  await old('/c/elsewhere/', '#/tickets/T-1');
  await page.locator('.opening-notice').getByText('There is no company “elsewhere” here that you may open.').waitFor();
  assert.deepEqual(await tabs(), []);
  // Any other `was` is nobody's to follow: the fragment is read as this page's own, and `was` is dropped.
  await old('https://elsewhere.example/c/fixture/', at('/ticket/T-1'));
  await page.locator('.view.ticket').waitFor();
  assert.deepEqual([await tabs(), hash(), new URL(page.url()).search], [['T-1'], at('/ticket/T-1'), '']);
  await closeAll();
  await old('/c/fixture/extra/', '#/tickets/T-1');
  assert.deepEqual([await tabs(), new URL(page.url()).search], [[], ''], 'the old fragment is not read as the earlier client\'s, so it names a company "tickets", which is not here');
  await page.locator('.opening-notice').getByText('There is no company “tickets” here that you may open.').waitFor();
  pass('addresses of the earlier client open what they named');
});
