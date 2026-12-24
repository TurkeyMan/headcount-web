// How full the limits of a model account were each time they reset, of one in use and of one that was deleted. In a
// real browser on a company read from Serve.
import assert from 'node:assert/strict';
import { pass, signedIn } from '../fixtures/signed-in.ts';

const HOUR = 3_600_000, DAY = 24 * HOUR;

await signedIn((h, me) => {
  h.definePosition({ slug: 'builder', title: 'Builder', reports_to: 'manager' });
  const ada = h.hire({ handle: 'ada', name: 'Ada', kind: 'agent', position: 'builder' }), now = Date.now(), iso = (at: number) => new Date(at).toISOString();
  // Four periods of a limit of five hours went by, 80, 60, 40 and 20 percent full; one of the week is under way.
  const look = (account: number, at: number, used: number, ends: number, week: number) => h.setAccountUsage(account, { ok: true, checked_at: iso(at), models: [], windows: [
    { key: 'five', label: '5-hour', used_pct: used, resets_at: iso(ends) }, { key: 'week', label: 'Weekly', used_pct: week, resets_at: iso(now + 3 * DAY) }] } as Parameters<typeof h.setAccountUsage>[1]);
  const anthropic = h.account('anthropic').id, openai = h.account('openai').id, old = h.defineAccount({ name: 'old', provider: 'claude' }).id;
  for (const account of [anthropic, openai, old]) [80, 60, 40, 20, 10].forEach((used, index) => {
    const ends = now - (4 - index) * 5 * HOUR + HOUR;
    look(account, ends - 4 * HOUR, 1, ends, 5 + index); look(account, ends - HOUR / 2 > now ? now : ends - HOUR / 2, used, ends, 6 + index);
  });
  const session = h.db.insert("INSERT INTO sessions (staff_id,status,created_at,updated_at) VALUES (?,'done',?,?)", ada.id, iso(now), iso(now));
  h.db.run(`INSERT INTO ledger (session_id,staff_id,runtime,model,account_id,cost_usd,tokens_in,tokens_out,cache_read,cache_write,at) VALUES (?,?,'claude','claude-opus-5-5',?,1.25,1000,500,2000,0,?)`, session, ada.id, anthropic, iso(now - 7 * HOUR));
  // In one period of the other account: a turn that told its price, one that can be estimated, and one that cannot.
  for (const [model, cost] of [['gpt-6.1-sol', 0.5], ['gpt-6.1-sol', null], ['a-model-without-a-price', null]] as const)
    h.db.run(`INSERT INTO ledger (session_id,staff_id,runtime,model,account_id,cost_usd,tokens_in,tokens_out,cache_read,cache_write,at) VALUES (?,?,'codex',?,?,?,50000,4000,0,0,?)`, session, ada.id, model, openai, cost, iso(now - 7 * HOUR));
  h.deleteAccount('old', me.id);
}, async ({ page, shot }) => {
  page.setDefaultTimeout(8000);
  const view = page.locator('.limits-view'), limit = (name: string) => view.locator('.limit', { has: page.getByRole('heading', { name, exact: true }) }), pick = view.getByLabel('Account');
  await page.locator('.navigator .row', { hasText: 'Limits over time' }).click();
  await pick.selectOption('anthropic');
  await limit('5-hour').getByText('10% used now').waitFor();
  assert.match(await limit('5-hour').innerText(), /50% used on average when it reset, over 4 times/);
  assert.equal(await limit('5-hour').locator('.pile').count(), 4);
  await limit('5-hour').locator('.plot').focus();
  await page.keyboard.press('Home');
  await limit('5-hour').locator('.chart-tip').getByText('80%').waitFor();
  await limit('5-hour').locator('summary').click();
  assert.deepEqual(await limit('5-hour').locator('.figures').last().locator('tbody tr td:nth-child(2)').allInnerTexts(), ['20%', '40%', '60%', '80%']);
  await limit('5-hour').locator('tr', { hasText: '$1.25' }).waitFor();
  assert.match(await limit('Weekly').innerText(), /10% used now.*It has not been seen to reset yet\./s);
  await shot('limits');
  pass('how full each limit of an account was is shown, with what ran in each period');

  // Money told and money estimated stand side by side, and what is not known is said.
  await pick.selectOption('openai');
  await limit('5-hour').locator('summary').click();
  await limit('5-hour').getByText(/^\$0\.50 \+ ≈ \$\d+\.\d\d, 1 turn unknown$/).waitFor();
  await shot('limits-mixed');
  pass('what was told and what is estimated are not added up');

  await pick.selectOption({ label: 'old (deleted)' });
  await limit('5-hour').getByText('50% used on average').waitFor();
  assert.equal(await limit('5-hour').getByText('used now').count(), 0);
  pass('what was seen of an account stays after it is deleted');
});
