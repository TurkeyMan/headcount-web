// "Check now" on a model account, in a real browser on a company read from Serve. No model client is asked anything:
// what a server tells of the account, and what it answers the check with, is played here.
import assert from 'node:assert/strict';
import { pass, signedIn } from '../fixtures/signed-in.ts';

const ELSEWHERE = 'another company on this server reads this sign-in, and its reading failed; the server\'s log says why';
const at = (seconds: number) => new Date(Date.UTC(2026, 11, 29, 11, 5, seconds)).toISOString();
const good = (when: string) => ({ ok: true, checked_at: when, identity: 'Played Org', windows: [{ key: 'claude:five_hour', label: '5-hour', used_pct: 12 }, { key: 'claude:seven_day', label: 'Weekly', used_pct: 34 }], models: [{ id: 'played-model' }] });

await signedIn(() => {}, async ({ page, shot }) => {
  page.setDefaultTimeout(8000);
  // The account as the server has it, and what it answers the next check with before keeping `then`.
  const account: any = { id: 1, name: 'claude', provider: 'claude', kind: 'default', value: null, disabled: false, note: '', default_model: null, checked_at: at(41), usage: good(at(40)) };
  let next: { refuses?: string; then: object } = { then: {} }, asked = 0;
  await page.route(url => /\/api\/(company\/[\w-]+\/)?accounts(\/refresh)?$/.test(url.pathname), async route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { accounts: [account] } });
    asked += 1; Object.assign(account, next.then);
    return next.refuses ? route.fulfill({ status: 400, json: { ok: false, error: next.refuses } }) : route.fulfill({ json: { ok: true } });
  });
  const settings = page.locator('.settings'), limits = settings.locator('.setting[data-key="checked"]'), failed = settings.locator('.setting[data-key="failed"]'), check = settings.locator('.setting[data-key="check"]');
  const line = settings.locator('.item-list .row', { hasText: 'claude' });
  const flat = async (locator: typeof limits) => (await locator.innerText()).replace(/\s+/g, ' ').trim();
  const shown = async () => ({ limits: await flat(limits.locator('.value')), time: await flat(limits.locator('.source')), failed: await failed.count() ? await flat(failed.locator('.control')) : null, said: await check.locator('[role="alert"]').count() ? await flat(check.locator('[role="alert"]')) : null });
  const open = async () => { await settings.locator('nav').getByRole('button', { name: 'Model accounts', exact: true }).click(); await line.waitFor(); const row = await flat(line); await line.click(); await limits.waitFor(); return row; };
  /** Presses Check now, which the server answers as told, and waits for the page to have taken the answer in. */
  const press = async (answer: typeof next) => {
    next = answer; const before = asked;
    await check.getByRole('button', { name: 'Check now' }).click();
    await assert.doesNotReject(page.waitForFunction(() => { const row = document.querySelector('.setting[data-key="check"]')!; return row.querySelector('[role="alert"]') || !row.querySelector('button:disabled'); }));
    assert.equal(asked, before + 1);
    return shown();
  };
  /** Nothing stands past the side of the window, and the row of the button leaves its label room. */
  const inReach = async (what: string) => {
    const out = await page.evaluate(() => [...document.querySelectorAll('.settings .pane *')].filter(one => { const box = one.getBoundingClientRect(); return box.width && box.height && box.right > Math.min(innerWidth, one.closest('.settings')!.getBoundingClientRect().right) + 1; }).map(one => `${one.tagName}.${one.getAttribute('class')}`));
    assert.deepEqual(out, [], what + ' runs out at the side');
  };

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  assert.equal(await open(), 'claude claude · fullest limit 34% used');

  // A check the server refuses at length: its words are shown whole, and can be closed.
  const long = `No new usage reading of claude came within a minute. ${ELSEWHERE}. What is shown was read a while ago, and nothing newer is known of this account.`;
  const refused = await press({ refuses: long, then: {} });
  assert.equal(refused.said, long);
  // The label keeps its one line, and Close stands within the window.
  const room = () => check.evaluate(row => ({ label: row.querySelector('.label')!.getBoundingClientRect().height < 30, close: [...row.querySelectorAll('button')].some(button => button.textContent === 'Close' && button.getBoundingClientRect().right <= innerWidth) }));
  await inReach('A long refusal'); await shot('account-check-refused-long');
  assert.deepEqual(await room(), { label: true, close: true });
  await page.setViewportSize({ width: 360, height: 780 });
  await inReach('A long refusal in a narrow window'); await shot('account-check-refused-narrow');
  assert.deepEqual(await room(), { label: true, close: true });
  assert.ok(await check.evaluate(row => row.querySelector('[role="alert"]')!.getBoundingClientRect().top >= row.querySelector('.help')!.getBoundingClientRect().bottom), 'the refusal stands under the label, with the row to itself');
  await check.getByRole('button', { name: 'Close' }).click();
  await check.getByRole('button', { name: 'Check now' }).waitFor();
  await inReach('The button in a narrow window');
  pass('a long refusal stands whole beside the button with its Close in reach, also in a narrow window');
});
