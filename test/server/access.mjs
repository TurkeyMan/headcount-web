// Access between companies as the page of the settings does it, against Serve itself and not a stand-in: two servers
// started here from the program named on the command line, each with a company and a person who manages it. What the
// page says and does is what test/core/access.mjs holds it to; here it is seen that Serve answers as that test supposes.
// That goes for asking and granting as two, and for the one yes of a person who manages both companies.
//
// The other server has an address that servers reach it at, https://far.test:4783, which the computer this runs on has
// to lead back to itself: FAR_KEY and FAR_CERT name the key and the certificate for it. That is set up for a computer
// that is thrown away afterwards, so this is not among the tests that run everywhere.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { accessPage } from '../../src/web/app/live/access.js';
import { serverCompanies } from '../../src/web/app/live/companies.js';
import { connections, sidesHere } from '../../src/web/app/live/connections.js';
import { createCompanyClient } from '../../src/web/core/client.js';
import { loadServeAccount } from '../../src/web/core/identity.js';
import { createSession } from '../../src/web/core/session.js';

const program = resolve(process.argv[2] ?? assert.fail('Name the server program.'));
const root = mkdtempSync(join(tmpdir(), 'headcount-access-')), PUBLIC = 'https://far.test:4783', PASSWORD = 'correct horse battery';
const sleep = ms => new Promise(done => setTimeout(done, ms));
let ids = 0;
const newId = () => 'id-' + ++ids;
const storageOf = (values = new Map()) => ({ getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, String(value)); }, removeItem: key => { values.delete(key); }, keys: () => [...values.keys()] });

/** A port of this computer that nothing listens at. */
const freePort = () => new Promise(found => { const one = http.createServer().listen(0, '127.0.0.1', () => { const { port } = one.address(); one.close(() => found(port)); }); });
/**
 * Starts a server in a folder of its own, with nothing of this computer's in its surroundings, at `port` or wherever is
 * free. Started again under the same name, it finds what it kept. Gives where it answers, what it wrote, and how to stop it.
 */
function serve(name, more = {}, port = 0) {
  const folder = join(root, name);
  mkdirSync(folder, { recursive: true });
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(HARNESS|HEADCOUNT)_/.test(key)));
  const child = spawn(program, ['serve', '--attached', '--port', String(port)], { cwd: folder, env: { ...env, HARNESS_SERVE_HOME: join(folder, 'home'), ...more }, stdio: ['pipe', 'pipe', 'pipe'] });
  let wrote = '';
  const origin = new Promise((found, failed) => {
    const hear = part => { wrote += part; const at = /answering at (http:\/\/[0-9.]+:[0-9]+)/.exec(wrote); if (at) found(at[1]); };
    child.stdout.on('data', hear);
    child.stderr.on('data', hear);
    child.on('error', failed);
    child.on('exit', code => failed(new Error(`The server ${name} ended with ${code}:\n${wrote}`)));
    setTimeout(() => failed(new Error(`The server ${name} did not answer in a minute:\n${wrote}`)), 60_000).unref();
  });
  origin.catch(() => {});   // said where it is awaited
  return { name, origin, wrote: () => wrote, stop: () => new Promise(done => { if (child.exitCode !== null) return done(); child.on('exit', done); child.stdin.end('stop\n'); setTimeout(() => child.kill('SIGKILL'), 10_000).unref(); }) };
}
/** What stands before the other server as a reverse proxy does: it speaks TLS at the address servers reach it at, and passes on what it is asked. */
function door(to) {
  const passing = https.createServer({ key: readFileSync(process.env.FAR_KEY), cert: readFileSync(process.env.FAR_CERT) }, (asked, answer) => {
    const onward = http.request(to + asked.url, { method: asked.method, headers: { ...asked.headers, host: new URL(to).host } }, said => { answer.writeHead(said.statusCode, said.headers); said.pipe(answer); });
    onward.on('error', () => { answer.writeHead(502).end(); });
    asked.pipe(onward);
  });
  return new Promise(listening => { passing.listen(4783, '192.31.196.1', () => listening(passing)); });
}
/** A person who sets a server up with its first company and is signed in to it from then on, as a browser is. */
async function settingUp(origin, company) {
  const session = createSession({ fetch: (url, init) => fetch(url, init), origin, mode: 'token', newId, sameServer: true, stores: { session: storageOf(), remembered: storageOf() } });
  await session.setUp({ company, name: 'Ada', username: 'ada', password: PASSWORD });
  return session;
}
/** The page of one company's access, for the person signed in by `session`. `given` is what the settings give it: see accessPage. */
async function pageOf(session, origin, company, given) {
  const client = await createCompanyClient({ session, company: company.id, where: origin, storage: storageOf(), newId });
  return accessPage(client.api, { ownId: company.id, here: new URL(origin).host, ...given });
}

// What a person does on the page: the setting of a key, what it says, and pressing it.
const fieldsOf = page => page.sections().flatMap(section => section.fields);
const field = (page, key) => fieldsOf(page).find(one => one.key === key) ?? assert.fail(`No setting ${key} among ${fieldsOf(page).map(one => one.key).join(', ')}${fieldsOf(page).some(one => one.key === 'note') ? ' (it says: ' + field(page, 'note').value + ')' : ''}`);
const has = (page, key) => fieldsOf(page).some(one => one.key === key);
const press = async (page, key, given) => { const one = field(page, key); await (one.kind === 'form' ? one.add.run(given ?? {}) : one.run()); await page.load(); };
const add = async (page, label, given) => { const adds = [field(page, 'access').add].flat(), one = adds.find(each => each.label === label); await one.run(given); await page.load(); };
const choicesOf = page => [field(page, 'access').add].flat()[0].fields()[0].options;
const rowsOf = page => field(page, 'access').rows();
const said = (page, key) => field(page, key).value;
const act = async (page, label) => { const row = rowsOf(page)[0], one = field(page, 'access').actions(row).find(each => each.label === label) ?? assert.fail(`No ${label} among ${field(page, 'access').actions(row).map(each => each.label)}`); await one.run(); await page.load(); };
const overOf = page => has(page, 'over') ? field(page, 'over').rows().map(one => one.stands.replace(/, .*$/, '')).sort() : [];
/** Reads the pages again until `holds`, as they do by themselves while something is under way between two servers. */
async function until(what, pages, holds, seconds = 90) {
  for (const end = Date.now() + seconds * 1000; ; await sleep(1000)) {
    for (const page of pages) await page.load();
    if (holds()) return;
    if (Date.now() > end) assert.fail(`${what}: ${JSON.stringify(pages.map(page => rowsOf(page).map(one => [one.name, one.stands])))}`);
  }
}

const servers = [], failed = [];
let passing = null;
/** One part of it. What goes wrong in one is said, and the others are still gone through. */
const part = async (name, run) => { try { await run(); console.log('PASS ' + name); } catch (error) { failed.push(name); console.log(`FAIL ${name}\n${error.stack ?? error}`); } };
try {
  const farPort = await freePort(), nearServer = serve('near'), farFirst = serve('far', {}, farPort);
  servers.push(nearServer, farFirst);
  const [NEAR, FAR] = [await nearServer.origin, await farFirst.origin];
  const hostOf = origin => new URL(origin).host;

  // This person sets up both servers: Main on the one here, which no other server reaches, and Bell on the other, which has an address.
  const near = await settingUp(NEAR, 'Main'), far = await settingUp(FAR, 'Bell');
  // A server with an address of its own answers only who is signed in, so it is set up before it has one and then
  // started again with it, at the same port: the sign-in to it is as it was.
  await farFirst.stop();
  const farServer = serve('far', { HARNESS_PUBLIC_ORIGIN: PUBLIC }, farPort);
  servers.push(farServer);
  assert.equal(await farServer.origin, FAR);
  passing = await door(FAR);
  const [nearIs, farIs] = [(await loadServeAccount(near.fetch)).server, (await loadServeAccount(far.fetch)).server];
  assert.ok(nearIs?.id && farIs?.id && nearIs.id !== farIs.id, `Each server gives an ID of its own: ${JSON.stringify([nearIs, farIs])}`);
  const inNear = serverCompanies(near.fetch), inFar = serverCompanies(far.fetch);
  const mainIs = (await inNear.list())[0], bellIs = (await inFar.list())[0];
  assert.ok(mainIs?.uid && bellIs?.uid, `Each company has a lasting ID: ${JSON.stringify([mainIs, bellIs])}`);
  const handle = (await (await createCompanyClient({ session: near, company: mainIs.id, where: NEAR, storage: storageOf(), newId })).api.state()).me?.handle ?? 'ada';
  await inNear.add({ name: 'Lab', handle });
  const here = await inNear.list(), labIs = here.find(one => one.id !== mainIs.id);
  assert.ok(labIs?.uid, `The company added has a lasting ID: ${JSON.stringify(here)}`);
  const sessionOf = origin => ({ [NEAR]: near, [FAR]: far })[origin];
  const clientOf = (session, origin, company) => createCompanyClient({ session, company: company.id, where: origin, storage: storageOf(), newId });
  const mainClient = await clientOf(near, NEAR, mainIs), labClient = await clientOf(near, NEAR, labIs), bellClient = await clientOf(far, FAR, bellIs);
  // This person manages every company here. Somebody signed in to the other server who does not manage the company
  // there is refused what only its managers are answered: `plain` is what they can reach of it.
  const plain = reach => ({ list: reach.list, at: to => ({ ...reach.at(to), list: async () => { throw Object.assign(new Error('Only a manager of the company can do that.'), { code: 'not_manager' }); } }) });
  console.log(`near ${NEAR} is ${nearIs.id} with ${JSON.stringify(here)}; far ${FAR} is ${farIs.id} with ${JSON.stringify(bellIs)}; the person is @${handle}`);

  await part('on one server a company asks and the other grants, refuses or lets it be withdrawn', async () => {
    const main = await pageOf(near, NEAR, mainIs, { others: here.filter(one => one.id !== mainIs.id) }), lab = await pageOf(near, NEAR, labIs, { others: here.filter(one => one.id !== labIs.id) });
    assert.equal(await main.offered(), true, 'the server keeps no access between companies, or this person does not manage the company');
    await main.load();
    assert.deepEqual(choicesOf(main).map(one => one.label), [`${labIs.name} · ${hostOf(NEAR)}`]);
    const ask = async () => { await main.load(); await add(main, 'Ask a company', { to: choicesOf(main)[0].value, name: '' }); await press(main, 'ask'); await lab.load(); };
    await ask();
    assert.deepEqual(rowsOf(main).map(one => [one.where, one.stands]), [[hostOf(NEAR), 'Asked. Waiting for a manager of theirs to grant it.']]);
    assert.deepEqual(choicesOf(main), [], 'a company that is asked already is offered again');
    const request = rowsOf(lab)[0].id;
    assert.equal(said(lab, 'request:' + request), `${mainIs.name} (${mainIs.id})`);
    assert.equal(said(lab, 'who:' + request), 'A company of this server');
    assert.ok(!has(lab, 'check:' + request) && !has(lab, 'text:' + request), 'a company of the same server is to be checked or handed over as text');
    await press(lab, 'grant:' + request, { name: 'hq' });
    await main.load();
    assert.deepEqual([rowsOf(lab).map(one => [one.name, one.stands]), rowsOf(main)[0].stands], [[['hq', 'In use']], 'In use']);
    await act(main, 'End');
    await lab.load();
    assert.deepEqual([rowsOf(main), rowsOf(lab), overOf(main), overOf(lab)], [[], [], ['Ended by @' + handle], ['Ended by them']]);
    await ask();
    await act(lab, 'Refuse');
    await main.load();
    assert.deepEqual([rowsOf(main), rowsOf(lab), overOf(main), overOf(lab)], [[], [], ['Ended by @' + handle, 'Refused by them'], ['Ended by them', 'Refused by @' + handle]]);
    await ask();
    await act(main, 'Withdraw');
    await lab.load();
    assert.deepEqual([rowsOf(main), rowsOf(lab), overOf(main), overOf(lab)], [[], [], ['Ended by @' + handle, 'Refused by them', 'Withdrawn by @' + handle], ['Ended by them', 'Refused by @' + handle, 'Withdrawn by them']]);
  });

  await part('between two servers the request is carried and checked under the person\'s sign-ins, granted there, and in use once the servers have met', async () => {
    const main = await pageOf(near, NEAR, mainIs, { reach: plain(connections({ servers: [FAR], sessionOf, hostOf, own: nearIs.id })) });
    const bell = await pageOf(far, FAR, bellIs, { reach: connections({ servers: [NEAR], sessionOf, hostOf, own: farIs.id }) });
    await main.load();
    assert.deepEqual(choicesOf(main).map(one => one.label), [`${bellIs.name} · ${hostOf(FAR)}`]);
    await add(main, 'Ask a company', { to: choicesOf(main)[0].value, name: 'bell' });
    await press(main, 'ask');
    const request = rowsOf(main)[0].id;
    // The address their server gives is the person's to approve, and nothing is checked before.
    assert.match(said(main, 'route:' + request), /others reach it at https:\/\/far\.test:4783\. Yours then connects there, and nowhere else/);
    assert.equal(rowsOf(main)[0].stands, 'Asked. Their company is not checked yet.');
    await press(main, 'check:' + request);
    assert.ok(!has(main, 'note'), has(main, 'note') ? said(main, 'note') : '');
    assert.equal(rowsOf(main)[0].stands, 'Asked. Waiting for a manager of theirs to grant it.');
    assert.deepEqual(rowsOf(main)[0].company, [`${bellIs.name} (${bellIs.id})`, 'Company ID ' + bellIs.uid, 'Server ID ' + farIs.id]);
    // Granting is the other company's own act, on its own page. It first has to know who asks.
    await bell.load();
    assert.equal(said(bell, 'who:' + request), 'Not checked');
    assert.match(field(bell, 'grant:' + request).label, /though not checked/);
    const shownBefore = field(bell, 'grant:' + request);
    await press(bell, 'check:' + request);
    assert.match(said(bell, 'route:' + request), /has no address that others can reach, so it connects to yours at https:\/\/far\.test:4783/);
    await press(bell, 'check:' + request);
    assert.ok(!has(bell, 'note'), has(bell, 'note') ? said(bell, 'note') : '');
    assert.equal(said(bell, 'who:' + request), 'Checked by a manager of yours');
    // A grant names what was shown. The panel from before the check shows a request that has changed since: refused, and shown anew.
    await shownBefore.add.run({ name: 'main' });
    await bell.load();
    assert.match(said(bell, 'note'), /no longer what you were shown/);
    assert.equal(field(bell, 'grant:' + request).label, 'Grant');
    await press(bell, 'grant:' + request, { name: 'main' });
    await until('granted there, it is not in use on both sides', [main, bell], () => rowsOf(main)[0]?.stands === 'In use' && rowsOf(bell)[0]?.stands === 'In use');
    assert.equal(rowsOf(bell)[0].name, 'main');
    // Either ends it, and the other is told when the servers next meet.
    await act(main, 'End');
    await until('ended here, it is still open there', [main, bell], () => rowsOf(main).length === 0 && rowsOf(bell).length === 0);
    // Main has what came of asking the other company of its own server as well.
    assert.deepEqual([overOf(main), overOf(bell)], [['Ended by @' + handle, 'Ended by @' + handle, 'Refused by them', 'Withdrawn by @' + handle], ['Ended by them']]);
  });

  await part('with nobody signed in to both, the request goes as a text and each side is checked by the other\'s code', async () => {
    const lab = await pageOf(near, NEAR, labIs, {}), bell = await pageOf(far, FAR, bellIs, {});
    await lab.load(); await bell.load();
    assert.deepEqual([said(bell, 'own-company'), said(bell, 'own-server'), said(bell, 'own-address')], [bellIs.uid, farIs.id, PUBLIC]);
    assert.match(said(lab, 'own-address'), /No address of its own/);
    await add(lab, 'Ask a company by its IDs', { company: bellIs.uid, server: farIs.id, name: 'bell' });
    await press(lab, 'ask');
    const request = rowsOf(lab)[0].id;
    assert.ok(!has(lab, 'check:' + request), 'a check over a sign-in is offered where there is none');
    await press(lab, 'text:' + request);
    await add(bell, 'Open a request given as text', { text: said(lab, 'text:' + request) });
    assert.equal(said(bell, 'who:' + request), 'Not checked');
    await press(bell, 'grant:' + request, { name: 'lab' });
    const granted = rowsOf(bell).find(one => one.id === request).stands;
    assert.match(granted, new RegExp(`^Granted by @${handle}, but it is not known yet who asks`));
    const theirs = said(bell, 'code:' + request);
    // Only their server can be reached, so their manager hands a text back, and this side then has a code too.
    await press(bell, 'text:' + request);
    await add(lab, 'Open a request given as text', { text: said(bell, 'text:' + request) });
    const ours = said(lab, 'code:' + request);
    assert.notEqual(ours, theirs);
    await assert.rejects(press(lab, 'their-code:' + request, { code: 'ABCD-EFGH-JKLM-NPQR' }), /code/i);
    await lab.load();
    await press(lab, 'their-code:' + request, { code: theirs });
    await bell.load();
    await press(bell, 'their-code:' + request, { code: ours });
    await until('checked by both codes, it is not in use on both sides', [lab, bell], () => rowsOf(lab)[0]?.stands === 'In use' && rowsOf(bell).find(one => one.id === request)?.stands === 'In use');
  });

  // ── One yes for both companies, by the person who manages both ──

  /** How much written in a company waits for another, as its server says it to managers: in its chats with it, and on what is open between the two. */
  const waitsFor = async (client, peer) => { const told = await client.api.access.list(), of = one => one.server === peer.server && one.company === peer.company;
    return JSON.stringify([told.chats.filter(of).map(one => one.waiting), told.access.filter(one => of(one.peer) && !one.ended_at).map(one => one.waiting)]); };
  /** A side whose last step, the grant, first does `first`: for what is so while the request is open on both sides. */
  const lastly = (side, first) => ({ ...side, grant: async (...given) => { await first(); return side.grant(...given); } });
  /** The rows of a page that are with one company, by its lasting ID, and doing something about one of them. */
  const rowsWith = (page, uid) => rowsOf(page).filter(one => one.company.includes('Company ID ' + uid));
  const actOn = async (page, row, label) => { const one = field(page, 'access').actions(row).find(each => each.label === label) ?? assert.fail(`No ${label} among ${field(page, 'access').actions(row).map(each => each.label)}`); await one.run(); await page.load(); };
  /** How many notices that another company asks for access a company's manager has yet to read. One counts as read once its request needs no answer. */
  const asksUnread = async client => (await client.api.attention.inbox()).filter(one => !one.read && /asks for access to your company/.test(one.body ?? '')).length;
  const written = (client, chat, text) => client.api.conversations.get(chat).then(told => told.messages.filter(one => one.body === text).length);

  await part('on one server a manager of both companies gives access with one yes; left there, or asked by somebody else meanwhile, nothing is granted', async () => {
    const beside = sidesHere({ session: near, user: mainClient.user, host: hostOf(NEAR) }), others = here.filter(one => one.id !== mainIs.id);
    const main = await pageOf(near, NEAR, mainIs, { others, beside }), lab = await pageOf(near, NEAR, labIs, {});
    const choose = async page => { await page.load(); await add(page, 'Ask a company', { to: choicesOf(page)[0].value, name: '' }); };
    await choose(main);
    assert.ok(has(main, 'give') && !has(main, 'ask'), 'a manager of both is not asked once for both');
    assert.deepEqual([said(main, 'give-company'), said(main, 'give-where'), said(main, 'give-waiting')], [`${labIs.name} (${labIs.id})`, `${hostOf(NEAR)}, as yours`, 'Nothing written in either company waits for it.']);
    // Left there, there is no request on either side.
    await lab.load();
    const ofLab = page => rowsWith(page, labIs.uid), ofMain = () => rowsWith(lab, mainIs.uid), before = [overOf(main).length, overOf(lab).length];
    await press(main, 'give-not');
    await lab.load();
    assert.deepEqual([ofLab(main), ofMain(), [overOf(main).length, overOf(lab).length]], [[], [], before], 'leaving it made a request');
    // Somebody asks for the same between the look and the yes. The yes grants nothing then: that request waits to be granted as any other.
    const racing = await pageOf(near, NEAR, mainIs, { others, beside: company => ({ ...beside(company), list: async () => { const told = await beside(company).list(); if (!raced) { raced = true; await mainClient.api.access.ask({ to: { server: nearIs.id, company: labIs.uid }, permissions: { ours: ['chat'], theirs: ['chat'] } }); } return told; } }) });
    let raced = true;
    await choose(racing);
    raced = false;
    await press(racing, 'give');
    await lab.load();
    assert.match(said(racing, 'note'), /There was a request between the two already.*It went no further/);
    assert.deepEqual([ofLab(racing).map(one => one.stands), ofMain().map(one => one.stands)], [['Asked. Waiting for a manager of theirs to grant it.'], ['Asks for access. Not answered yet.']]);
    assert.ok(has(lab, 'grant:' + ofMain()[0].id), 'a request made by somebody else is not there to be granted');
    assert.equal(await asksUnread(labClient), 1, 'a request that waits for an answer is not among what its managers have yet to read');
    await actOn(lab, ofMain()[0], 'Refuse');
    assert.equal(await asksUnread(labClient), 0);
    // The yes asks as the one and grants as the other, and the server says that it is in use.
    await choose(main);
    await press(main, 'give');
    assert.ok(!has(main, 'note'), has(main, 'note') ? said(main, 'note') : '');
    await lab.load();
    assert.deepEqual([ofLab(main).map(one => one.stands), ofMain().map(one => one.stands)], [['In use'], ['In use']]);
    // Nothing is left for the other company's managers to answer, or to read about a request that needs no answer.
    assert.ok(!fieldsOf(lab).some(one => one.key.startsWith('grant:')), 'a request given with one yes still waits to be granted');
    assert.equal(await asksUnread(labClient), 0, 'the one yes left the other company a notice to read about a request it has answered');
    // A chat with the other company from while there is access. Once access is ended, nothing more is written in it.
    const chat = /C-\d+/.exec(await mainClient.api.conversations.open({ members: [`@${ofLab(main)[0].name}:${handle}`], message: 'with access' }))?.[0] ?? assert.fail('No chat was opened.');
    await actOn(main, ofLab(main)[0], 'End');
    await assert.rejects(mainClient.api.conversations.post({ conversation: chat, message: 'without access' }), /not paired/);
    // Given anew with one yes. While the request is open, before it is granted, writing is refused as before and nothing comes to wait on either side.
    let open = null;
    const watched = await pageOf(near, NEAR, mainIs, { others, beside: company => lastly(beside(company), async () => {
      const waits = async () => [await waitsFor(mainClient, { server: nearIs.id, company: labIs.uid }), await waitsFor(labClient, { server: nearIs.id, company: mainIs.uid })], had = await waits();
      const refused = await mainClient.api.conversations.post({ conversation: chat, message: 'while it is open' }).then(() => 'written', error => String(error.message));
      open = { refused, had, have: await waits() };
    }) });
    await choose(watched);
    await press(watched, 'give');
    assert.ok(open, 'the grant was not come to');
    assert.match(open.refused, /not paired/);
    assert.deepEqual(open.have, open.had, 'something came to wait while the request was open');
    await lab.load();
    assert.deepEqual([ofLab(watched).map(one => one.stands), ofMain().map(one => one.stands)], [['In use'], ['In use']]);
    await mainClient.api.conversations.post({ conversation: chat, message: 'with access again' });
    assert.deepEqual([await written(mainClient, chat, 'while it is open'), await written(mainClient, chat, 'with access again')], [0, 1]);
  });

  await part('between two servers one yes asks, carries, checks both ways and grants; a message held since access ended goes out once, and none is taken while the request is open', async () => {
    const reach = connections({ servers: [FAR], sessionOf, hostOf, own: nearIs.id });
    const main = await pageOf(near, NEAR, mainIs, { reach }), bell = await pageOf(far, FAR, bellIs, {});
    const choose = async page => { await page.load(); await add(page, 'Ask a company', { to: choicesOf(page).find(one => one.label.startsWith(bellIs.name)).value, name: 'bell' }); };
    await choose(main);
    assert.ok(has(main, 'give') && !has(main, 'ask'), 'a manager of both is not asked once for both');
    assert.deepEqual([said(main, 'give-company'), field(main, 'give-where').source, field(main, 'give-company').source], [`${bellIs.name} (${bellIs.id})`, 'Server ID ' + farIs.id, 'Company ID ' + bellIs.uid]);
    // Each server's own address, which is not the one the person is signed in at.
    assert.equal(said(main, 'give-route'), `Their server says that others reach it at ${PUBLIC}: yours connects there. Yours has no address that others can reach.`);
    assert.equal(said(main, 'give-waiting'), 'Nothing written in either company waits for it.');
    await bell.load();
    const withBell = page => rowsWith(page, bellIs.uid)[0], withMain = () => rowsWith(bell, mainIs.uid)[0], before = [overOf(main).length, overOf(bell).length];
    await press(main, 'give-not');
    await bell.load();
    assert.deepEqual([withBell(main), withMain(), [overOf(main).length, overOf(bell).length]], [undefined, undefined, before], 'leaving it made a request');
    const inUse = what => until(what, [main, bell], () => withBell(main)?.stands === 'In use' && withMain()?.stands === 'In use');
    await choose(main);
    await press(main, 'give');
    // Granted is not in use: that is said once the servers have met.
    assert.match(said(main, 'note'), /^Asked as your company and granted as theirs\. It is in use as soon as the two servers have met/);
    await inUse('given with one yes, it is not in use on both sides');
    assert.equal(await asksUnread(bellClient), 0, 'the one yes left the other company a notice to read about a request it has answered');
    // A chat from while there is access, whose first message gets there.
    const text = 'held until access is given anew', name = withBell(main).name, bellHandle = (await bellClient.api.state()).me?.handle ?? 'ada';
    const chat = /C-\d+/.exec(await mainClient.api.conversations.open({ members: [`@${name}:${bellHandle}`], message: 'with access' }))?.[0] ?? assert.fail('No chat was opened.');
    const there = async () => { const rows = (await bellClient.api.conversations.page({ mode: 'mine', limit: 40 })).rows; let found = []; for (const row of rows) { const told = await bellClient.api.conversations.get(row.id); if (told.messages.some(one => one.body === 'with access')) found = told.messages.map(one => one.body); } return found; };
    for (const end = Date.now() + 60_000; !(await there()).length; await sleep(1000)) assert.ok(Date.now() < end, 'the first message did not get to the other server');
    // The other server is away. What is written now waits; access is ended while it does.
    await servers.at(-1).stop();
    await mainClient.api.conversations.post({ conversation: chat, message: text });
    await actOn(main, withBell(main), 'End');
    const bellAt = { server: farIs.id, company: bellIs.uid }, mainAt = { server: nearIs.id, company: mainIs.uid };
    assert.equal(await waitsFor(mainClient, bellAt), '[[1],[]]', 'the message written while the other server was away does not wait');
    const back = serve('far', { HARNESS_PUBLIC_ORIGIN: PUBLIC }, farPort);
    servers.push(back);
    assert.equal(await back.origin, FAR);
    await until('ended here while the other server was away, it is still open there', [main, bell], () => !withBell(main) && !withMain());
    // Given anew with one yes, which says what that sends.
    let open = null;
    const watched = await pageOf(near, NEAR, mainIs, { reach: { list: reach.list, at: to => lastly(reach.at(to), async () => {
      const waits = async () => [await waitsFor(mainClient, bellAt), await waitsFor(bellClient, mainAt)], had = await waits();
      const refused = await mainClient.api.conversations.post({ conversation: chat, message: 'while it is open' }).then(() => 'written', error => String(error.message));
      open = { refused, had, have: await waits() };
    }) } });
    await choose(watched);
    assert.equal(said(watched, 'give-waiting'), `1 message written in your company waits for ${bellIs.name}. Giving access sends it at once.`);
    await press(watched, 'give');
    assert.ok(open, `the grant was not come to: ${has(watched, 'note') ? said(watched, 'note') : ''}`);
    assert.match(open.refused, /not paired/);
    assert.deepEqual(open.have, open.had, 'something came to wait while the request was open');
    await until('given anew, it is not in use on both sides', [watched, bell], () => withBell(watched)?.stands === 'In use' && withMain()?.stands === 'In use');
    // What waited gets there, once; what was refused meanwhile never does.
    for (const end = Date.now() + 60_000; !(await there()).includes(text); await sleep(1000)) assert.ok(Date.now() < end, 'the message that waited did not get to the other server');
    await sleep(3000);
    const got = await there();
    assert.deepEqual([got.filter(one => one === text).length, got.includes('while it is open')], [1, false]);
    assert.equal(await waitsFor(mainClient, bellAt), '[[0],[0]]');
  });

  if (failed.length) {
    // What each server holds now, for whoever reads why.
    for (const [name, session, company] of [['near Main', near, mainIs], ['near Lab', near, labIs], ['far Bell', far, bellIs]]) {
      const client = await createCompanyClient({ session, company: company.id, where: name, storage: storageOf(), newId });
      console.log(`--- ${name}\n${JSON.stringify(await client.api.access.list().catch(error => String(error)), null, 1)}`);
    }
  }
} catch (error) { failed.push('setting up'); console.log(`FAIL setting up\n${error.stack ?? error}`); } finally {
  passing?.close();
  passing?.closeAllConnections();
  for (const one of servers) await one.stop();
  if (failed.length) for (const one of servers) console.log(`--- what the server ${one.name} wrote\n${one.wrote().slice(-6000)}`);
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
process.exitCode = failed.length ? 1 : 0;
console.log(failed.length ? `access against the server: ${failed.length} failed` : 'access against the server: ok');
