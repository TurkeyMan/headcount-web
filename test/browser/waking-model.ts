// The model an agent will wake on, where a change of model waits for its next turn: in a real browser on a company read
// from Serve. The server these tests run on tells of no such change in its state, so what it would tell is played here.
import assert from 'node:assert/strict';
import { pass, signedIn } from '../fixtures/signed-in.ts';

await signedIn(h => {
  h.definePosition({ slug: 'builder', title: 'Builder', reports_to: 'manager' });
  for (const [handle, name] of [['ada', 'Ada'], ['bea', 'Bea'], ['cy', 'Cy'], ['dee', 'Dee']]) h.hire({ handle, name, kind: 'agent', position: 'builder' });
  for (const handle of ['ada', 'bea', 'cy', 'dee']) h.setStaff(handle, { model: 'claude-opus-fixture', account: 'anthropic' });
}, async ({ page, shot }) => {
  page.setDefaultTimeout(8000);
  // What the server tells of each agent: its state, and the change that waits on it.
  const WAITS = { name: 'gpt-fixture', runtime: 'codex', account: 'openai', effort: 'high' };
  // Dee goes to another account alone, which chooses its own model: no model is named in what waits.
  const told: Record<string, { state?: string; pending?: object | null }> = { ada: { pending: WAITS }, bea: { state: 'working', pending: WAITS }, cy: {},
    dee: { pending: { name: null, runtime: 'codex', account: 'openai', effort: null } } };
  await page.route(url => url.pathname.endsWith('/state'), async route => {
    const response = await route.fetch(), given = await response.json();
    for (const [handle, { state, pending }] of Object.entries(told)) {
      const one = given.staff.find((each: any) => each.handle === handle);
      if (state) one.state = state;
      if (pending !== undefined) one.model = { ...one.model, pending };
    }
    return route.fulfill({ response, json: given });
  });
  await page.getByRole('button', { name: 'Team', exact: true }).click();
  const row = (name: string) => page.locator('.navigator .row', { hasText: name }).first(), badge = (name: string) => row(name).locator('.model-badge');
  const says = async (name: string) => [await badge(name).getAttribute('aria-label'), (await badge(name).getAttribute('class'))!.includes('waking')];

  // Asleep with a change waiting: the model, effort and account it will wake on, and in words that it comes with the next turn.
  await row('Ada').locator('.model-badge.waking').waitFor({ timeout: 15_000 });
  assert.deepEqual(await says('Ada'), ['gpt-fixture, high effort, from its next turn', true]);
  const title = (await badge('Ada').getAttribute('title'))!;
  assert.match(title, /^gpt-fixture, high effort\nAccount: openai\n/);
  assert.match(title, /From its next turn\. Until then: claude-opus-fixture( · \w+)? on anthropic/);
  const led = (name: string) => badge(name).evaluate(one => getComputedStyle(one, '::before').content);
  assert.deepEqual([await led('Ada'), await led('Cy')], ['"→"', 'none'], 'an arrow leads to the badge of what comes');
  pass('an agent that is asleep shows the model it will wake on, and says that it comes with its next turn');

  // In a turn: what it runs on now. Nothing waiting, or a server that tells nothing of it: as it was.
  assert.match((await says('Bea'))[0]!, /^claude-opus-fixture(, \w+ effort)?, working$/);
  assert.equal((await says('Bea'))[1], false);
  assert.match((await says('Cy'))[0]!, /^claude-opus-fixture(, \w+ effort)?$/);
  assert.equal((await badge('Cy').getAttribute('title'))!.includes('next turn'), false);
  pass('an agent in a turn shows the model it runs on, and one with nothing waiting is as before');

  // The head of its chat shows the same, with what it has until then beside it.
  await row('Ada').click();
  const head = page.locator('.view:visible .view-head');
  await head.locator('.pill.choice.waking', { hasText: 'gpt-fixture' }).waitFor({ timeout: 15_000 });
  assert.match(await head.locator('.pill.choice').innerText(), /gpt-fixture · high\s*on openai/);
  assert.match(await head.locator('.queued-swap').innerText(), /^From its next turn\. Until then: claude-opus-fixture( · \w+)? on anthropic$/);
  await shot('waking-model');
  pass('the head of the chat shows the model it will wake on');

  // What waits names no model, as the account it goes to chooses its own: that is said in the model's place, in the list and in the chat.
  assert.deepEqual(await says('Dee'), ['Default model, from its next turn', true]);
  assert.match((await badge('Dee').getAttribute('title'))!, /^Default model\nAccount: openai\nFrom its next turn\. Until then: claude-opus-fixture( · \w+)? on anthropic/);
  await row('Dee').click();
  await head.locator('.pill.choice.waking', { hasText: 'Default model' }).waitFor({ timeout: 15_000 });
  assert.match(await head.locator('.pill.choice').innerText(), /^Default model\s*on openai$/);
  assert.match(await head.locator('.queued-swap').innerText(), /^From its next turn\. Until then: claude-opus-fixture( · \w+)? on anthropic$/);
  pass('a change that leaves the model to the account it goes to is shown as its default model');
  await row('Ada').click();
  await head.locator('.pill.choice.waking', { hasText: 'gpt-fixture' }).waitFor({ timeout: 15_000 });

  // The turn ends with the change still waiting: the other model shows. The switch is made: it is the model it has, unmarked.
  told.bea = { state: 'idle', pending: WAITS };
  await row('Bea').locator('.model-badge.waking').waitFor({ timeout: 15_000 });
  assert.deepEqual(await says('Bea'), ['gpt-fixture, high effort, from its next turn', true]);
  told.ada = { state: 'working', pending: WAITS };
  await row('Ada').locator('.model-badge.working').waitFor({ timeout: 15_000 });
  assert.match((await says('Ada'))[0]!, /^claude-opus-fixture(, \w+ effort)?, working$/);
  await head.locator('.pill.choice', { hasText: 'claude-opus-fixture' }).waitFor();
  assert.deepEqual([await head.locator('.pill.choice.waking').count(), await head.locator('.queued-swap').innerText()], [0, 'Changes to gpt-fixture on openai at its next turn']);
  pass('the model shown changes as a turn begins and ends, and in a turn what it changes to is said beside it');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});
