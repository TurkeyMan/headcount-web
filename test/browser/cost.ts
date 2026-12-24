// What work has cost: of the company, and from there of a project, a person, a ticket and a session; in money and in
// tokens; with what was not told said. In a real browser on a company read from Serve.
import assert from 'node:assert/strict';
import { pass, signedIn } from '../fixtures/signed-in.ts';

await signedIn((h, me) => {
  h.definePosition({ slug: 'builder', title: 'Builder', reports_to: 'manager' });
  const [ada, bo, cy] = [['ada', 'Ada'], ['bo', 'Bo'], ['cy', 'Cy']].map(([handle, name]) => h.hire({ handle, name, kind: 'agent', position: 'builder' }));
  h.defineProject({ by: me.id, slug: 'web', name: 'The website' });
  const ticket = h.createTicket({ title: 'Errors under the field', by: me.id, assignee: 'ada', project: 'web' });
  const key = h.defineAccount({ name: 'paid', provider: 'claude', kind: 'api_key_env', value: 'NO_SUCH_KEY' }), plan = h.account('openai');
  const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const session = (staff: number, on: number | null) => h.db.insert("INSERT INTO sessions (staff_id,status,ticket_id,created_at,updated_at) VALUES (?,'done',?,?,?)", staff, on, at(0), at(0));
  const [hers, his, mixed] = [session(ada.id, ticket), session(bo.id, null), session(cy.id, null)];
  const turn = (of: number, staff: number, on: number | null, runtime: string, model: string, account: number | null, minutes: number, cost: number | null, tokens: (number | null)[]) =>
    h.db.run(`INSERT INTO ledger (session_id,staff_id,ticket_id,runtime,model,account_id,cost_usd,tokens_in,tokens_out,cache_read,cache_write,at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      of, staff, on, runtime, model, account, cost, ...tokens, at(minutes));
  // Hers cost 40 × 0.25 = $10 on a key, and as many turns of Codex; his told a price and no tokens, or neither.
  for (let i = 0; i < 40; i++) {
    turn(hers, ada.id, ticket, 'claude', 'claude-opus-5-5', key.id, 5 + i * 137, 0.25, [2000, 800, 40_000, 1000]);
    turn(hers, ada.id, ticket, 'codex', 'gpt-6.1-sol', plan.id, 9 + i * 131, null, [50_000, 4000, 200_000, 0]);
  }
  turn(his, bo.id, null, 'claude', 'claude-opus-5-5', null, 3, 0.75, [null, null, null, null]);
  turn(his, bo.id, null, 'claude', 'claude-opus-5-5', null, 60 * 24 * 20, null, [null, null, null, null]);
  // Of Cy, some hours ago, money of every kind: spent on a key, covered by a plan, told by another program, estimated, and none.
  turn(mixed, cy.id, null, 'claude', 'claude-opus-5-5', key.id, 300, 2, [1000, 100, 0, 0]);
  turn(mixed, cy.id, null, 'claude', 'claude-opus-5-5', h.account('anthropic').id, 301, 3, [1000, 100, 0, 0]);
  turn(mixed, cy.id, null, 'pi', 'some-model', null, 302, 1.5, [1000, 100, 0, 0]);
  turn(mixed, cy.id, null, 'codex', 'gpt-6.1-sol', plan.id, 303, null, [50_000, 4000, 0, 0]);
  turn(mixed, cy.id, null, 'codex', 'a-model-without-a-price', plan.id, 304, null, [1000, 100, 0, 0]);
}, async ({ h, page, shot }) => {
  page.setDefaultTimeout(8000);
  const view = page.locator('.cost-view'), parts = view.locator('.parts > div'), tip = view.locator('.chart-tip'), plot = view.locator('.plot');
  const by = (name: string) => view.locator('.by', { has: page.getByRole('heading', { name }) });

  await page.locator('.navigator .row', { hasText: 'Cost' }).click();
  await view.getByRole('heading', { name: 'Cost', exact: true }).waitFor();
  await parts.filter({ hasText: 'Claude' }).getByText('$15.75').waitFor();
  assert.match(await parts.filter({ hasText: 'Claude' }).innerText(), /\$12\.00 on an API key, \$3\.00 covered by a plan, \$0\.75 on an account no longer known/);
  assert.match(await parts.filter({ hasText: 'Codex' }).innerText(), /≈ \$\d/);
  assert.match(await view.locator('.whole').innerText(), /^≈ \$\d+\.\d\d/);
  assert.match(await view.locator('.facts').innerText(), /86 turns/);
  await shot('cost');
  pass('the cost of the company is shown with its parts, and what each of them stands for');

  // Pointing at a column says its numbers, and so do the arrows; the same numbers are in a table.
  await plot.hover({ position: { x: 400, y: 60 } });
  await tip.getByText(/\d turns?/).waitFor();
  await shot('cost-column');
  await plot.focus();
  await page.keyboard.press('End');
  assert.match(await tip.innerText(), /Claude\s+\$1\.00|Claude\s+\$[\d.]+/);
  const last = await tip.locator('b').innerText();
  await page.keyboard.press('ArrowLeft');
  assert.notEqual(await tip.locator('b').innerText(), last);
  await view.locator('summary', { hasText: 'The numbers' }).click();
  assert.ok(await view.locator('.numbers tbody tr').count() > 5);
  await view.getByRole('button', { name: 'Tokens' }).click();
  await parts.filter({ hasText: 'From the cache' }).getByText('9.6M').waitFor();
  await view.getByText('1 of 86 turns told no tokens, so there were more than this.').waitFor();
  await shot('cost-tokens');
  // Neither a narrow window nor a dark scheme takes anything out of reach.
  await page.setViewportSize({ width: 620, height: 800 });
  assert.ok(await view.evaluate(root => root.querySelector('.view-body')!.scrollWidth <= root.querySelector('.view-body')!.clientWidth), 'nothing runs out at the side');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'midnight'; });
  await shot('cost-narrow');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'slate'; });
  await page.setViewportSize({ width: 1400, height: 900 });
  await view.getByRole('button', { name: 'Cost', exact: true }).click();
  await view.getByRole('button', { name: 'All', exact: true }).click();
  await view.getByText('2 of 87 turns told no price and could not be estimated, so it cost more than this.').waitFor();
  pass('a column says its numbers to the pointer and the keyboard, and what was not told is said');

  // Down from the company: the project, its ticket, the person, and the session.
  await by('By person').locator('tr', { hasText: '@bo' }).getByText('unknown').waitFor();
  await by('By project').locator('.ref', { hasText: 'The website' }).click();
  await view.getByRole('heading', { name: 'Cost of The website' }).waitFor();
  await by('By ticket').locator('.ref', { hasText: 'Errors under the field' }).click();
  await view.getByRole('heading', { name: 'Cost of T-1 Errors under the field' }).waitFor();
  assert.match(await parts.filter({ hasText: 'Claude' }).innerText(), /\$10\.00\s+On an API key/);
  await by('By person').locator('.ref', { hasText: '@ada' }).click();
  await view.getByRole('heading', { name: 'Cost of @ada' }).waitFor();
  await view.locator('.facts .ref', { hasText: 'The whole company' }).click();
  await view.getByRole('heading', { name: 'Cost', exact: true }).waitFor();
  // Money of several kinds is called a mixed total, and each kind stands beside it with its own amount.
  await by('By person').locator('tr', { hasText: '@cy' }).getByText(/^\$5\.00 \+ ≈ \$\d+\.\d\d$/).waitFor();
  await by('By person').locator('.ref', { hasText: '@cy' }).click();
  await view.getByRole('heading', { name: 'Cost of @cy' }).waitFor();
  assert.match(await view.locator('.whole').innerText(), /^≈ \$\d+\.\d\d\s+A mixed total: spent on an API key, covered by a plan, estimated at API prices, told by pi$/);
  assert.match(await parts.filter({ hasText: 'Claude' }).innerText(), /\$5\.00\s+\$2\.00 on an API key, \$3\.00 covered by a plan/);
  assert.match(await parts.filter({ hasText: 'Codex' }).innerText(), /≈ \$\d+\.\d\d\s+At API prices, for 1 of 2 turns/);
  assert.match(await parts.last().innerText(), /^pi\s+\$1\.50\s+As it told it/);
  await view.getByText('1 of 5 turns told no price and could not be estimated, so it cost more than this.').waitFor();
  // A time in which nothing ran has nothing to unfold; what was unfolded before it is so again after it.
  const folds = view.locator('details');
  for (const name of ['The numbers', 'How this is worked out']) await view.locator('summary', { hasText: name }).click();
  assert.match(await view.locator('.numbers tbody tr').first().innerText(), /\$5\.00\s+≈ \$\d+\.\d\d\s+\$1\.50/);
  await shot('cost-mixed');
  await view.getByRole('button', { name: 'Hour', exact: true }).click();
  await view.getByText('No turn ended in this time.').waitFor();
  assert.equal(await folds.count(), 0);
  await view.getByRole('button', { name: 'Week', exact: true }).click();
  await view.locator('.whole').waitFor();
  assert.equal(await view.locator('details[open]').count(), 2);
  await view.getByRole('button', { name: 'All', exact: true }).click();
  await view.locator('.facts .ref', { hasText: 'The whole company' }).click();
  await view.getByRole('heading', { name: 'Cost', exact: true }).waitFor();
  pass('money of several kinds is called a mixed total, and a time with nothing in it can be looked at and left');
  // From the ticket and from the agent, to theirs.
  await page.keyboard.press('Control+k');
  await page.keyboard.type('Errors under');
  await page.keyboard.press('Enter');
  await page.locator('.ticket .fact-grid .ref', { hasText: '$' }).click();
  await view.getByRole('heading', { name: 'Cost of T-1 Errors under the field' }).waitFor();
  await view.locator('.facts .ref', { hasText: 'Open the ticket' }).click();
  await page.locator('.ticket').getByRole('heading', { name: 'Errors under the field' }).waitFor();
  assert.equal(h.ticket(1).title, 'Errors under the field');
  pass('the cost of each project, ticket and person is one step from the last');
});
