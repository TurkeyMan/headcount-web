// Access between companies as the page of the settings does it, against Serve itself and not a stand-in: two servers
// started here from the program named on the command line, each with a company and a person who manages it. What the
// page says and does is what test/core/access.mjs holds it to; here it is seen that Serve answers as that test supposes.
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
import { connections } from '../../src/web/app/live/connections.js';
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
    const main = await pageOf(near, NEAR, mainIs, { reach: connections({ servers: [FAR], sessionOf, hostOf, own: nearIs.id }) });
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
