// What shows when a provider moved an agent to another model by itself: in a real browser on a company read from Serve.
// The server these tests run on tells none of it, so what it would tell is played here.
import assert from 'node:assert/strict';
import { recordsFor } from '#headcount/records.ts';
import { pass, signedIn } from '../fixtures/signed-in.ts';

let ada: { id: number };
await signedIn(h => {
  h.definePosition({ slug: 'builder', title: 'Builder', reports_to: 'manager' });
  ada = h.hire({ handle: 'ada', name: 'Ada', kind: 'agent', position: 'builder' });
}, async ({ h, page, shot }) => {
  page.setDefaultTimeout(8000);
  const at = new Date().toISOString();
  h.db.run(`INSERT INTO sessions (staff_id,status,runtime,sdk_session_id,created_at,updated_at) VALUES (?,?,?,?,?,?)`, ada.id, 'idle', 'gemini', 'fixture-record', at, at);
  const sid = h.db.get<{ id: number }>('SELECT max(id) AS id FROM sessions')!.id;
  recordsFor(h.context).appendGemini(sid, 'fixture-record', [{ role: 'user', kind: 'text', text: 'Build the form.' }, { role: 'assistant', kind: 'text', text: 'The form is built.' }]);

  // What the server tells: of the agent, and in the record of its session.
  const OPUS = 'claude-opus-fixture', SONNET = 'claude-sonnet-fixture';
  // In the record a move stands right before the first thing the other model says; one told of `late` stands after all else.
  let ofAgent: object | null = null, inSession: { late?: boolean }[] = [];
  await page.route(url => url.pathname.endsWith('/state'), async route => {
    const response = await route.fetch(), given = await response.json(), agent = given.staff.find((one: any) => one.handle === 'ada');
    agent.model = { ...agent.model, name: ofAgent ? SONNET : OPUS, runtime: 'claude' };
    if (ofAgent) agent.model_moved = ofAgent;
    return route.fulfill({ response, json: given });
  });
  await page.route(url => /\/session\/[^/]+\/record$/.test(url.pathname), async route => {
    const response = await route.fetch(), given = await response.json();
    const moves = inSession.map(({ late, ...entry }) => ({ late, entry: { role: 'host', kind: 'model_moved', name: 'model_moved', ...entry } })), first = given.entries[0].n;
    given.entries.splice(given.entries.length - 1, 0, ...moves.filter(one => !one.late).map(one => one.entry));
    given.entries.push(...moves.filter(one => one.late).map(one => one.entry));
    given.entries.forEach((entry: { n: number }, index: number) => { entry.n = first + index; });   // each entry's number counts its place
    return route.fulfill({ response, json: given });
  });
  const view = page.locator('.view', { has: page.locator('.composer') }), choice = view.getByRole('button', { name: 'Change model and effort' }), note = view.locator('.moved-note');
  const inList = page.locator('.navigator .row', { hasText: 'Ada' }).first().locator('.model-badge'), told = view.locator('.session .status-note.moved');
  const marked = async (locator: typeof choice) => (await locator.getAttribute('class'))!.split(' ').includes('moved');
  await page.getByRole('button', { name: 'Team', exact: true }).click();
  await page.locator('.navigator .row', { hasText: 'Ada' }).first().click();
  await view.getByRole('button', { name: 'Session', exact: true }).click();

  // A server that tells nothing of it: all is as it was.
  await view.locator('.session .said', { hasText: 'The form is built.' }).waitFor({ timeout: 15_000 });
  await choice.getByText(OPUS).waitFor();
  assert.deepEqual([await marked(choice), await marked(inList), await note.count(), await told.count()], [false, false, 0, 0]);
  pass('nothing shows where the server tells of no move');

  // Moved for the session: the choice of model stands out, says from what, to what and why under it, and the session says it where it happened.
  const SAFEGUARDS = 'Moved from claude-opus-fixture to claude-sonnet-fixture: Claude\'s safeguards flagged a request';
  const moved = { from: OPUS, to: SONNET, by: 'claude', reason: 'safeguards', text: 'Claude moved this session to another model.', detail: 'This request was flagged. See https://example.test/why', at, session: 'S-' + sid };
  ofAgent = moved;
  inSession = [{ ...moved, lasts: 'session' }];
  await note.getByText(SAFEGUARDS, { exact: true }).waitFor({ timeout: 15_000 });
  await choice.getByText(SONNET).waitFor();
  await told.getByText(SAFEGUARDS, { exact: true }).waitFor({ timeout: 15_000 });
  assert.deepEqual([await marked(choice), await marked(inList), await told.count()], [true, true, 1]);
  assert.match((await inList.getAttribute('title'))!, /Claude's safeguards flagged a request/, 'the badge in the list says it too');
  assert.equal(await view.locator('.session').getByText('moved this session').count(), 0, 'it is said once, and not as a step or as something told to the agent');
  await told.getByText('This request was flagged. See https://example.test/why').waitFor();
  const [line, under] = [await told.locator('span').first().boundingBox(), await told.locator('.subject').boundingBox()];
  assert.ok(under!.y >= line!.y + line!.height - 1, 'what the provider said stands under the line, however long it is');
  assert.equal(await note.getAttribute('title'), 'This request was flagged. See https://example.test/why', 'what the provider said is there for whoever asks');
  // It stands where it happened: after what was asked, and before what the other model answered.
  const down = async (locator: typeof told) => (await locator.boundingBox())!.y, session = view.locator('.session');
  const [asked, notice, answered] = [await down(session.getByText('Build the form.').first()), await down(told), await down(session.locator('.said', { hasText: 'The form is built.' }))];
  assert.ok(asked < notice && notice < answered, `the notice stands between what was asked and the answer: ${[asked, notice, answered]}`);
  await shot('model-moved');
  pass('a move for the session marks the choice of model, says why under it, and is said in the session');

  // The server does not always know which model it was moved from: the move is shown all the same, by the model it is on now.
  const UNKNOWN = 'Moved to claude-sonnet-fixture: the model chosen was overloaded';
  ofAgent = { ...moved, from: null, reason: 'overload', detail: null };
  inSession = [{ ...moved, lasts: 'session' }, { ...moved, late: true, from: null, reason: 'overload', detail: null, lasts: 'session' }];
  await note.getByText(UNKNOWN, { exact: true }).waitFor({ timeout: 15_000 });
  await told.getByText(UNKNOWN, { exact: true }).waitFor({ timeout: 15_000 });
  assert.deepEqual([await marked(choice), await marked(inList), await told.count()], [true, true, 2]);
  pass('a move from a model the server does not know is shown by the model it is on now');

  // A reason this page does not know is said in the server's own words.
  ofAgent = { from: OPUS, to: SONNET, by: 'codex', reason: 'other', text: 'Codex moved this session to another model: a reason not heard of before.', detail: null };
  await note.getByText('Codex moved this session to another model: a reason not heard of before.', { exact: true }).waitFor({ timeout: 15_000 });
  pass('a reason not known here is said in the server\'s words');

  // Someone chose again, so the server tells of no move any more. A model that answered for one turn only is said in the session and nowhere else.
  ofAgent = null;
  inSession = [{ ...moved, lasts: 'session' }, { late: true, text: 'Another model answered this turn.', from: OPUS, to: SONNET, by: 'claude', reason: 'overload', detail: null, lasts: 'turn' }];
  await told.getByText('Answered by claude-sonnet-fixture in place of claude-opus-fixture for one turn: claude-opus-fixture was overloaded', { exact: true }).waitFor({ timeout: 15_000 });
  await note.waitFor({ state: 'detached' });
  await choice.getByText(OPUS).waitFor();
  assert.deepEqual([await marked(choice), await marked(inList), await told.count()], [false, false, 2]);
  assert.ok(await down(session.locator('.said', { hasText: 'The form is built.' })) < await down(told.last()), 'what came after the answer stands after it');
  pass('once someone chooses again the mark goes; an answer by another model for one turn is said in the session only');
  await page.unrouteAll({ behavior: 'ignoreErrors' });   // the page may be reading as the browser closes
});
