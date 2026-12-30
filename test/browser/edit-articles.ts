// Writing an article, changing it, reading and bringing back an earlier version, and putting it away. In a real browser on
// a company read from Serve.
import assert from 'node:assert/strict';
import { pass, signedIn } from '../fixtures/signed-in.ts';

await signedIn((h) => { h.definePosition({ slug: 'worker', title: 'Worker', reports_to: 'manager' }); h.hire({ handle: 'ada', name: 'Ada', kind: 'agent', position: 'worker' }); }, async ({ h, page, shot }) => {
  const form = page.getByRole('dialog'), field = (name: string) => form.getByLabel(name, { exact: true }), press = (name: string) => form.getByRole('button', { name, exact: true }).click(), gone = () => form.waitFor({ state: 'detached' });
  const article = page.locator('.view'), list = page.locator('.navigator'), menu = async (name: string) => { await article.getByRole('button', { name: 'More for this article' }).click(); await page.getByRole('menuitem', { name }).click(); };

  await page.locator('.rail').getByRole('button', { name: 'Knowledge', exact: true }).click();
  await page.locator('.navigator-head').getByRole('button', { name: 'New article' }).click();
  await field('Title').fill('How errors are written');
  await field('Text').fill('# The rule\n\nSay what to do.\n\n- short\n- **kind**');
  await field('Tags').fill('Words, #forms');
  await shot('article-new');
  await press('Publish');
  await gone();
  await article.getByRole('heading', { name: 'How errors are written' }).waitFor();
  assert.equal(await article.locator('.prose li strong').innerText(), 'kind');
  await list.locator('.row', { hasText: 'How errors are written' }).waitFor();
  const read = (version?: number) => h.kbRead('how-errors-are-written', version);
  assert.deepEqual([read().version, read().tags.sort()], [1, ['forms', 'words']]);
  pass('an article is written, and opened');

  // Somebody else changes it while it is being written. That is said once; saving again is meant.
  await article.getByRole('button', { name: 'Change…' }).click();
  await field('Text').fill('Say what to do, and nothing else.');
  await field('What changed').fill('Shorter');
  h.kbWrite({ by: h.staff('ada').id, slug: 'how-errors-are-written', body: 'Say what to do.\n\nAsk @ada.', note: 'Whom to ask' });
  await press('Save');
  await form.getByText('@ada changed this article while you were writing.').waitFor();
  assert.equal(read().version, 2);
  await press('Save');
  await gone();
  await article.getByText('Say what to do, and nothing else.').waitFor();
  assert.deepEqual([read().version, read().title, read().tags.sort()], [3, 'How errors are written', ['forms', 'words']]);
  // The same when it comes between the page's look at the article and its save: Serve is told which version was read, and
  // refuses. The server these tests run on does not look yet, so its answer is given for it.
  await article.getByRole('button', { name: 'Change…' }).click();
  await field('Text').fill('Say what to do, then why.');
  await page.route('**/tool/kb_write', async route => {
    h.kbWrite({ by: h.staff('ada').id, slug: 'how-errors-are-written', body: 'Between the two.' });
    assert.equal(route.request().postDataJSON().expected_version, 3);
    await route.fulfill({ status: 409, contentType: 'application/json', headers: { 'access-control-allow-origin': new URL(page.url()).origin }, body: JSON.stringify({ ok: false, error: 'This article is at version 4 now, not 3.', code: 'VERSION_CHANGED' }) });
  }, { times: 1 });
  await press('Save');
  await form.getByText('@ada changed this article while you were writing.').waitFor();
  assert.deepEqual([read().version, read().body, await field('Text').inputValue()], [4, 'Between the two.', 'Say what to do, then why.']);
  const saved = page.waitForRequest('**/tool/kb_write');
  await press('Save');
  assert.equal((await saved).postDataJSON().expected_version, 4);
  await gone();
  await article.getByText('Say what to do, then why.').waitFor();
  assert.equal(read(4).body, 'Between the two.');
  pass('it is changed, and what somebody else wrote meanwhile is not replaced unsaid');

  await menu('Earlier versions…');
  await form.getByText('@ada · just now · Whom to ask').waitFor();
  // There are more than the list has room for: the oldest is reached by scrolling within it, and none is drawn outside it.
  const versions = form.locator('.versions'), oldest = form.getByRole('button', { name: /Version 1/ });
  const within = () => oldest.evaluate(node => { const row = node.getBoundingClientRect(), list = node.parentElement!.getBoundingClientRect(); return row.top >= list.top - 1 && row.bottom <= list.bottom + 1; });
  assert.equal(await within(), false, 'the oldest version starts out of sight');
  await oldest.scrollIntoViewIfNeeded();
  assert.ok(await versions.evaluate(node => node.scrollTop > 0) && await within(), 'the list scrolls to it');
  await versions.evaluate(node => { node.scrollTop = 0; });
  await shot('article-versions');
  await form.getByRole('button', { name: /Version 1/ }).click();
  await article.getByText('Version 1 of 5').waitFor();
  await article.getByRole('heading', { name: 'The rule' }).waitFor();
  await article.getByRole('button', { name: 'Back to the latest' }).click();
  await article.getByText('Say what to do, then why.').waitFor();
  await menu('Earlier versions…');
  await form.getByRole('button', { name: /Version 1/ }).click();
  await article.getByRole('button', { name: 'Bring it back…' }).click();
  assert.equal(await field('What changed').inputValue(), 'Back to version 1');
  await shot('article-back');
  await press('Save');
  await gone();
  await article.getByRole('heading', { name: 'The rule' }).waitFor();
  assert.deepEqual([read().version, read().body, h.kbHistory('how-errors-are-written')[0].note], [6, read(1).body, 'Back to version 1']);
  assert.equal(await article.getByText('This is how it read before.').count(), 0, 'what was brought back is the latest now');
  pass('an earlier version is read and brought back');

  await menu('Archive…');
  await press('Archive');
  await gone();
  await article.getByText('It no longer turns up in lists and searches.').waitFor();
  await list.locator('.row', { hasText: 'How errors are written' }).waitFor({ state: 'detached' });
  assert.equal(read().archived, true);
  // Changing it brings it back. Archived again while that is being written, it does not come back unsaid.
  await article.getByRole('button', { name: 'Change…' }).click();
  await field('Text').fill('Still of use.');
  await press('Save');
  await gone();
  await list.locator('.row', { hasText: 'How errors are written' }).waitFor();
  await article.getByRole('button', { name: 'Change…' }).click();
  await field('Text').fill('Of use after all.');
  h.kbArchive('how-errors-are-written', h.staff('ada').id);
  await press('Save');
  await form.getByText('This article was archived while you were writing.').waitFor();
  assert.deepEqual([read().archived, read().body, await field('Text').inputValue()], [true, 'Still of use.', 'Of use after all.']);
  await press('Save');
  await gone();
  await article.getByText('Of use after all.').waitFor();
  assert.equal(read().archived, false);
  pass('it is put away, says so, and comes back when it is changed');
});
