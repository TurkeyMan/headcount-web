// The part of Claude's weekly limit that Fable used, as a second tone in the bar of the week and in words: in a real
// browser on a company read from Serve. Claude tells Fable's use against a limit of Fable's own, half the weekly one on a
// Max plan, so the part is worked out here and is shown only where that holds.
import assert from 'node:assert/strict';
import { pass, signedIn } from '../fixtures/signed-in.ts';

const DAY = 86_400_000;

await signedIn(h => {
  const now = Date.now(), iso = (at: number) => new Date(at).toISOString(), ends = iso(now + 3 * DAY);
  const account = (name: string, plan: string, week: number, more: object[]) => h.setAccountUsage(h.defineAccount({ name, provider: 'claude' }).id, { ok: true, checked_at: iso(now), plan, models: [], windows: [
    { key: 'claude:seven_day', duration_ms: 7 * DAY, label: 'Weekly', used_pct: week, resets_at: ends }, ...more] } as Parameters<typeof h.setAccountUsage>[1]);
  const fable = (used: number, resets = ends) => ({ key: 'claude:model:Fable', label: 'Fable', used_pct: used, resets_at: resets });
  account('alpha', 'max', 70.8, [fable(58.8)]);
  account('beta', 'pro', 70.8, [fable(58.8)]);            // another plan: the half is not known to hold
  account('eta', 'max-trial', 70.8, [fable(58.8)]);       // nor on a plan told by a name that only begins as Max does
  account('gamma', 'max', 70.8, [fable(58.8, iso(now + 5 * DAY))]);   // the two do not reset together
  account('zeta', 'max', 70.8, [fable(58.8, iso(now + 3 * DAY + 60_000))]);   // a minute apart is still one moment
  account('theta', 'max', 70.8, [fable(58.8, iso(now + 3 * DAY + 61_000))]);  // a second more is not
  account('delta', 'max', 70.8, []);                      // nothing is told of Fable
  account('epsilon', 'max', 30, [fable(100)]);            // more than the week holds
}, async ({ page, shot }) => {
  page.setDefaultTimeout(8000);
  const of = (name: string) => page.locator('.limits .account', { has: page.locator('.account-name', { hasText: new RegExp(`^${name}$`) }) });
  const week = (name: string) => of(name).locator('.meter', { has: page.locator('.label', { hasText: /^wk$/ }) });
  // How much of its track a part of a bar takes, in percent. The list is drawn anew now and then, and a bar that has just been replaced has no size: it is measured again.
  const wide = async (bar: ReturnType<typeof week>, part: string) => {
    for (let tries = 0; ; tries++) {
      const share = await bar.locator(part).evaluate(one => one.getBoundingClientRect().width / one.parentElement!.getBoundingClientRect().width);
      if (Number.isFinite(share) || tries === 40) return Math.round(1000 * share) / 10;
      await page.waitForTimeout(50);
    }
  };

  // On a Max plan, with both told and resetting together: Fable's part stands first in the bar, half its own figure wide.
  await week('alpha').locator('.part').waitFor({ timeout: 15_000 });
  assert.deepEqual([await wide(week('alpha'), '.fill'), await wide(week('alpha'), '.part'), await week('alpha').locator('.value').innerText()], [71, 29.4, '71%']);
  assert.match(await week('alpha').getAttribute('title') ?? '', /^Weekly, .*, about 29% by Fable, 42% by other models$/);
  const tones = await week('alpha').evaluate(bar => ['.fill', '.part'].map(part => getComputedStyle(bar.querySelector(part)!).backgroundColor));
  assert.notEqual(tones[0], tones[1], 'the part has a tone of its own');
  assert.equal(await of('alpha').locator('.meter').count(), 2, 'the limit of Fable itself stays as it was');
  await shot('fable-share');
  pass('the part of the week that Fable used stands in the bar in a second tone, and is said as about');

  // Never more than was used of the week.
  assert.deepEqual([await wide(week('epsilon'), '.fill'), await wide(week('epsilon'), '.part')], [30, 30]);
  assert.match(await week('epsilon').getAttribute('title') ?? '', /about 30% by Fable, 0% by other models$/);
  pass('the part is never more than the whole');

  // Times told a little apart for the one moment both reset: up to a minute.
  assert.deepEqual([await wide(week('zeta'), '.fill'), await wide(week('zeta'), '.part')], [71, 29.4]);
  pass('limits told to reset a minute apart are taken to reset together');

  // Where the sum does not hold, the bar is whole as before.
  for (const name of ['beta', 'eta', 'gamma', 'theta', 'delta']) {
    assert.deepEqual([await week(name).locator('.part').count(), await wide(week(name), '.fill'), (await week(name).getAttribute('title'))!.includes('Fable')], [0, 71, false], name);
  }
  pass('on another plan, where the two reset more than a minute apart, or with nothing told of Fable, the bar is not divided');

  // In words, where the limits are looked at.
  await page.locator('.navigator .row', { hasText: 'Limits over time' }).click();
  const view = page.locator('.limits-view'), weekly = view.locator('.limit', { has: page.getByRole('heading', { name: 'Weekly', exact: true }) });
  await view.getByLabel('Account').selectOption('alpha');
  await weekly.getByText('Fable used about 29% of the limit, other models 42%.').waitFor();
  await view.getByLabel('Account').selectOption('beta');
  await weekly.getByText('used now').waitFor();
  assert.equal(await weekly.getByText('Fable used').count(), 0);
  pass('it is said in words with the limits of the account');
});
