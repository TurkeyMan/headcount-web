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
  const account: any = { id: 1, name: 'claude', provider: 'claude', kind: 'default', value: null, disabled: false, note: '', default_model: null, checked_at: null, usage: null };
  // `reads`: how often the server tells of the account after that check, before it can no longer be asked.
  let next: { refuses?: string; then: object; reads?: number } = { then: {} }, asked = 0, reads = Infinity;
  await page.route(url => /\/api\/(company\/[\w-]+\/)?accounts(\/refresh)?$/.test(url.pathname), async route => {
    if (route.request().method() === 'GET') return reads-- > 0 ? route.fulfill({ json: { accounts: [account] } }) : route.fulfill({ status: 500, json: { ok: false, error: 'The server cannot be asked just now.' } });
    asked += 1; Object.assign(account, next.then); reads = next.reads ?? Infinity;
    return next.refuses ? route.fulfill({ status: 400, json: { ok: false, error: next.refuses } }) : route.fulfill({ json: { ok: true } });
  });
  const settings = page.locator('.settings'), limits = settings.locator('.setting[data-key="checked"]'), failed = settings.locator('.setting[data-key="failed"]'), check = settings.locator('.setting[data-key="check"]');
  const line = settings.locator('.item-list .row', { hasText: 'claude' });
  const flat = async (locator: typeof limits) => (await locator.innerText()).replace(/\s+/g, ' ').trim();
  const local = (when: string) => page.evaluate(moment => new Date(moment).toLocaleString(), when);
  const shown = async () => ({ limits: await flat(limits.locator('.value')), time: await flat(limits.locator('.source')), failed: await failed.count() ? await flat(failed.locator('.control')) : null, said: await check.locator('[role="alert"]').count() ? await flat(check.locator('[role="alert"]')) : null });
  const open = async () => { await settings.locator('nav').getByRole('button', { name: 'Model accounts', exact: true }).click(); await line.waitFor(); const row = await flat(line); await line.click(); await limits.waitFor(); return row; };
  const again = async () => { await settings.locator('nav').getByRole('button', { name: 'Access tokens', exact: true }).click(); await limits.waitFor({ state: 'detached' }); return open(); };
  /** Presses Check now, which the server answers as told, and waits for the page to have taken the answer in. */
  const press = async (answer: typeof next) => {
    next = answer; const before = asked;
    await check.getByRole('button', { name: 'Check now' }).click();
    await assert.doesNotReject(page.waitForFunction(() => { const row = document.querySelector('.setting[data-key="check"]')!; return row.querySelector('[role="alert"]') || !row.querySelector('button:disabled'); }));
    assert.equal(asked, before + 1); reads = Infinity;
    return shown();
  };
  /** Nothing stands past the side of the window, and the row of the button leaves its label room. */
  const inReach = async (what: string) => {
    const out = await page.evaluate(() => [...document.querySelectorAll('.settings .pane *')].filter(one => { const box = one.getBoundingClientRect(); return box.width && box.height && box.right > Math.min(innerWidth, one.closest('.settings')!.getBoundingClientRect().right) + 1; }).map(one => `${one.tagName}.${one.getAttribute('class')}`));
    assert.deepEqual(out, [], what + ' runs out at the side');
  };

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  assert.equal(await open(), 'claude claude');
  assert.deepEqual(await shown(), { limits: 'Not known', time: 'Never checked', failed: null, said: null });

  // Never read, and the first check fails: the page says so itself, with the time of the check.
  assert.deepEqual(await press({ refuses: 'The usage of claude could not be read: Not signed in.', then: { checked_at: at(14), usage: { ok: false, error: 'Not signed in', checked_at: at(13) } } }),
    { limits: 'Not signed in', time: 'Checked ' + await local(at(13)), failed: null, said: null });
  assert.equal(await again(), 'claude claude · Not signed in');
  pass('a first check that fails shows at once under Limits with its time, and nothing is left beside the button');

  // It succeeds: the figures and their time.
  assert.deepEqual(await press({ then: { checked_at: at(20), usage: good(at(16)) } }), { limits: 'fullest limit 34% used', time: 'Checked ' + await local(at(16)), failed: null, said: null });
  pass('a check that succeeds shows the figures with the time they were read');

  // It fails after that: the figures stay under their own time, and the failure is told beside them with its own, at once and when the page is opened again.
  const beside = { limits: 'fullest limit 34% used', time: 'Checked ' + await local(at(16)), failed: `${ELSEWHERE} Tried ${await local(at(22))}. The limits above are older.`, said: null };
  assert.deepEqual(await press({ refuses: `The usage of claude could not be read: ${ELSEWHERE}. What is shown was read at ${at(16)}.`, then: { checked_at: at(26), usage: { ...good(at(16)), failed_probe: { at: at(22), error: ELSEWHERE } } } }), beside);
  await inReach('A failed check beside the figures'); await shot('account-check-failed-beside-figures');
  assert.equal(await again(), 'claude claude · fullest limit 34% used · last check failed');
  assert.deepEqual(await shown(), beside);
  assert.ok(!(await flat(settings)).includes(at(16).slice(0, 16)), 'no moment is shown as the server writes it');
  await page.setViewportSize({ width: 360, height: 780 });
  assert.deepEqual(await shown(), beside); await inReach('A failed check beside the figures, in a narrow window'); await shot('account-check-failed-narrow');
  await page.setViewportSize({ width: 1400, height: 900 });
  pass('a check that fails after a good one leaves the figures under their own time and tells the failure and its time beside them, also when opened again');

  // A server that notes the failure on the account, as an earlier one did, is read the same.
  Object.assign(account, { usage: good(at(16)), failed_probe: { at: at(22), error: 'Not signed in' } });
  await again();
  assert.equal((await shown()).failed, `Not signed in Tried ${await local(at(22))}. The limits above are older.`);
  // A failure from before the figures were read says nothing of them.
  Object.assign(account, { usage: { ...good(at(30)), failed_probe: { at: at(22), error: 'Not signed in' } }, failed_probe: undefined });
  assert.equal(await again(), 'claude claude · fullest limit 34% used');
  assert.deepEqual(await shown(), { limits: 'fullest limit 34% used', time: 'Checked ' + await local(at(30)), failed: null, said: null });
  pass('a failure noted on the account is told too, and one older than the figures is not');

  // It recovers: the failure is gone with the new figures.
  Object.assign(account, { usage: { ...good(at(16)), failed_probe: { at: at(22), error: ELSEWHERE } } });
  await again();
  assert.deepEqual(await press({ then: { checked_at: at(41), usage: good(at(40)) } }), { limits: 'fullest limit 34% used', time: 'Checked ' + await local(at(40)), failed: null, said: null });
  pass('a check that succeeds again takes the failure away');

  // The failure is shown from the reading that told of it. A server that can be asked once and no more is asked once: its failure is told, and no error stands in its place.
  const told = { limits: 'fullest limit 34% used', time: 'Checked ' + await local(at(40)), failed: `Not signed in Tried ${await local(at(50))}. The limits above are older.`, said: null };
  assert.deepEqual(await press({ refuses: `The usage of claude could not be read: Not signed in. What is shown was read at ${at(40)}.`, then: { usage: { ...good(at(40)), failed_probe: { at: at(50), error: 'Not signed in' } } }, reads: 1 }), told);
  // Where it cannot be asked at all how the check went, its refusal is kept, and the page stays as it was.
  const kept = `The usage of claude could not be read: Not signed in. What is shown was read at ${at(40)}.`;
  assert.deepEqual(await press({ refuses: kept, then: { usage: { ...good(at(40)), failed_probe: { at: at(55), error: 'Not signed in' } } }, reads: 0 }), { ...told, said: kept.replace(at(40), await local(at(40))) });
  await check.getByRole('button', { name: 'Close' }).click();
  pass('a failed check is shown from the reading that told of it, and where the server cannot be asked its refusal is kept');
  Object.assign(account, { usage: good(at(40)) });
  await again();

  // A server that keeps no word of a failed check: its refusal is all there is. It is shown whole, its moment as the clock here has it, and can be closed.
  const long = `No new usage reading of claude came within a minute. ${ELSEWHERE}. What is shown was read at ${at(40)}.`;
  const refused = await press({ refuses: long, then: {} });
  assert.deepEqual(refused, { limits: 'fullest limit 34% used', time: 'Checked ' + await local(at(40)), failed: null, said: long.replace(at(40), await local(at(40))) });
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
  pass('where the server keeps no word of a failed check, its refusal stands whole beside the button with its Close in reach, also in a narrow window');
});
