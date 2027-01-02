// Asking another company for access and granting it, as the page of the settings does it: on one server, on two that
// the person is signed in to, and on two where they are not. The servers here stand in for Serve, and keep to what it
// checks: whose record a record is, the terms a check and a grant have to name, and who the other side is.
import assert from 'node:assert/strict';
import { accessPage } from '../../src/web/app/live/access.js';
import { connections, sidesHere } from '../../src/web/app/live/connections.js';

const refused = (code, words) => Object.assign(new Error(words), { code });
const until = new Date(Date.now() + 14 * 24 * 3600_000).toISOString();

/**
 * A server that keeps access between its companies and those of others. `address`: where others reach it, or "".
 * managers: the users a browser may be signed in as who manage its companies; anybody else is a member. held: how much
 * written in a company waits for another, by "company>server/company". when: what happens just before something is
 * asked of it, by the name of what is asked, for what goes on meanwhile.
 */
function serverOf(id, address, companies) {
  // tell: what a server that is wrong or lies makes of its record, of its list, of a request in it, of its chats and of what it granted; and whether it takes a request laid before it.
  const rows = [], asked = [], tell = { record: null, list: null, entry: null, chats: null, granted: null, delivered: true }, managers = new Set(), held = new Map(), when = {};
  const waitingOf = one => held.get(`${one.company}>${one.peer.server}/${one.peer.company}`) ?? (one.asks ? 0 : 3);
  const chatsOf = uid => [...held].filter(([key]) => key.startsWith(uid + '>')).map(([key, waiting]) => { const [server, company] = key.slice(uid.length + 1).split('/');
    return { name: company, server, company, certain: true, chats: 1, waiting, since: until, paired: rows.some(one => one.company === uid && one.peer.server === server && one.peer.company === company && one.state === 'active') }; });
  let keys = 0;
  const own = uid => ({ server: id, company: uid, id: companies[uid].id, title: companies[uid].title });
  const row = (uid, request) => rows.find(one => one.company === uid && one.request === request);
  const open = one => ['asked', 'pending', 'granted', 'active'].includes(one.state);
  const mine = (uid, request) => { const one = row(uid, request); if (!one) throw new Error('No such request.'); if (!open(one)) throw refused('over', 'That request is over. Ask again.'); return one; };
  const termsOf = one => JSON.stringify([one.state, one.checked, one.peerKey, one.address, one.setup]);
  const codeOf = (one, role) => `CODE-${one.request}-${role}`;
  const recordOf = one => {
    const here = { ...own(one.company), address, key: one.key }, there = { server: one.peer.server, company: one.peer.company, address: one.address, key: one.peerKey };
    return JSON.stringify({ request: one.request, role: one.asks ? 'asks' : 'grants', state: one.state, deadline: until, setup: one.setup, asks: one.asks ? here : there, grants: one.asks ? there : here });
  };
  const view = one => {
    const local = one.peer.server === id, over = !open(one), granted = one.asks ? ['pending', 'granted', 'active'].includes(one.theirState) : one.state !== 'asked';
    const knownThere = local || one.theirCheck || ['granted', 'active'].includes(one.theirState), missing = [];
    if (!over) {
      if (!granted && one.state !== 'active') missing.push('grant');
      if (!local && !one.checked) missing.push('check');
      if (!knownThere) missing.push('their_check');
      if (!missing.length && one.state !== 'active') missing.push('live');
    }
    return { request: one.request, direction: one.asks ? 'asked' : 'received', state: one.state, name: one.name || null, local,
      peer: { server: one.peer.server, company: one.peer.company, id: one.peer.id || null, title: one.peer.title || null, address: one.address || null },
      identity: local || one.checked ? 'checked' : 'claimed', permissions: { ours: ['chat'], theirs: ['chat'] }, made_at: until, deadline: until, active_at: null, ended_at: over ? new Date().toISOString() : null,
      asked_by: one.asks ? 'ada' : null, granted_by: one.grantedBy ?? null, ended_by: one.endedBy ?? null, missing,
      code: !over && !local && !knownThere && (one.setup || (!one.asks && one.state === 'granted')) ? codeOf(one, one.asks ? 'asks' : 'grants') : null,
      code_until: one.setup ? until : null, terms: over ? null : termsOf(one), crossed: null, waiting: waitingOf(one), trouble: null };
  };
  const fits = (one, rec) => {
    const them = one.asks ? rec.grants : rec.asks, us = one.asks ? rec.asks : rec.grants;
    if (rec.request !== one.request || (rec.role === 'asks') === one.asks || them.server !== one.peer.server || them.company !== one.peer.company || us.server !== id || us.company !== one.company
      || (one.asks ? us.key !== one.key : them.key !== one.peerKey || them.address !== one.address)) throw refused('mismatch', "That is not the other company's record of this request.");
    return them;
  };
  const deliver = (uid, record) => {
    const rec = JSON.parse(record);
    if (rec.role !== 'asks' || rec.grants.server !== id || rec.grants.company !== uid) throw refused('mismatch', 'This request is for another company.');
    if (!row(uid, rec.request)) rows.push({ request: rec.request, company: uid, asks: false, state: 'asked', peer: { server: rec.asks.server, company: rec.asks.company, id: rec.asks.id, title: rec.asks.title },
      address: rec.asks.address, key: 'key-' + id + '-' + ++keys, peerKey: rec.asks.key, checked: false, setup: '', name: '' });
    return true;
  };
  const check = (uid, { request, terms, record, address: approved, code }) => {
    const one = mine(uid, request);
    if (terms !== termsOf(one)) throw refused('changed', 'The request is no longer what you were shown. Look at it again before you grant it.');
    if (code !== undefined) {
      if (code !== codeOf(one, one.asks ? 'grants' : 'asks')) throw refused('wrong_code', "That is not the code the other company's manager is shown.");
    } else {
      const them = fits(one, JSON.parse(record));
      if (approved !== them.address) throw refused('bad_address', 'The other server gives another address than the one you approved.');
      if (one.asks) Object.assign(one, { peerKey: them.key, address: them.address, peer: { ...one.peer, id: them.id, title: them.title }, name: one.name || them.id });
    }
    one.checked = true;
    if (one.state === 'pending') one.state = 'granted';
    return { access: view(one) };
  };
  /** What one company's managers ask of this server, as the page's named API does. Each call is noted. */
  const api = (uid, handle) => {
    const does = (name, act) => async (...given) => { asked.push(`${companies[uid].id} ${name}`); await when[name]?.(uid, ...given); return act(...given); };
    return { access: {
      list: does('list', () => (tell.list ?? (told => told))({ server: id, company: uid, address: address || null, operations: ['chat'], access: rows.filter(one => one.company === uid).map(view).map(one => tell.entry ? tell.entry(one) : one), chats: tell.chats ? tell.chats(chatsOf(uid)) : chatsOf(uid) })),
      record: does('record', request => { const one = row(uid, request); if (one.peer.server === id) throw refused('same_server', 'Both companies are on this server: nothing has to be carried.'); const told = { record: recordOf(one), self: { server: id, company: uid, address: address || null }, other: { server: one.peer.server, company: one.peer.company, address: one.address || null } }; return tell.record ? tell.record(told) : told; }),
      ask: does('ask', ({ to, name }) => {
        const server = to.server || id, local = server === id, before = rows.find(one => one.company === uid && one.peer.server === server && one.peer.company === to.company && open(one));
        if (before) return { access: view(before), again: true };
        const request = `r-${id}-${rows.length + 1}`, made = { request, company: uid, asks: true, state: 'asked', peer: local ? own(to.company) : { server, company: to.company, id: '', title: '' }, address: '', key: local ? '' : 'key-' + id + '-' + ++keys, peerKey: '', checked: false, setup: '', name: name || (local ? companies[to.company].id : '') };
        rows.push(made);
        if (local) rows.push({ request, company: to.company, asks: false, state: 'asked', peer: own(uid), address: '', key: '', peerKey: '', checked: false, setup: '', name: '' });
        return { access: view(made), again: false };
      }),
      deliver: does('deliver', record => ({ delivered: tell.delivered && deliver(uid, record) })),
      check: does('check', (request, terms, by) => check(uid, { request, terms, ...by })),
      grant: does('grant', (request, terms, name) => {
        const one = mine(uid, request);
        if (one.asks) throw new Error('Your company asked for this. The other one has to grant it.');
        if (terms !== termsOf(one)) throw refused('changed', 'The request is no longer what you were shown. Look at it again before you grant it.');
        Object.assign(one, { name: name || one.peer.id, grantedBy: handle });
        if (one.peer.server === id) { one.state = 'active'; row(one.peer.company, request).state = 'active'; } else if (one.checked) one.state = 'granted'; else Object.assign(one, { state: 'pending', setup: 'setup-1' });
        return { access: tell.granted ? tell.granted(view(one)) : view(one) };
      }),
      end: does('end', request => {
        const one = row(uid, request), other = one.peer.server === id ? row(one.peer.company, request) : null, state = one.state === 'active' ? 'ended' : one.asks ? 'withdrawn' : 'refused';
        if (open(one)) { Object.assign(one, { state, endedBy: handle }); if (other) Object.assign(other, { state, endedBy: 'the other company' }); }
        return { access: view(one) };
      }),
      text: does('text', request => ({ text: 'hc_access_' + Buffer.from(recordOf(mine(uid, request))).toString('base64url') })),
      open: does('open', text => {
        const record = Buffer.from(text.replace(/^hc_access_/, ''), 'base64url').toString(), rec = JSON.parse(record);
        if (rec.role === 'asks') { deliver(uid, record); return { access: view(row(uid, rec.request)) }; }
        const one = mine(uid, rec.request), them = fits(one, rec);
        Object.assign(one, { peerKey: them.key, address: them.address, setup: rec.setup, peer: { ...one.peer, id: them.id, title: them.title }, theirState: rec.state });
        return { access: view(one) };
      }),
      drop: does('drop', () => ({ dropped: 0 })),
    } };
  };
  return { id, address, companies, rows, asked, api, row, view, tell, managers, held, when,
    /** What a browser asks of it, signed in as `user`: who that is, the companies, and a company's requests. */
    async answer(user, path, { method = 'GET', headers = {}, body } = {}) {
      asked.push(`${method} ${path}`);
      const json = (status, said) => new Response(JSON.stringify(said), { status, headers: { 'content-type': 'application/json' } });
      if (path === '/api/auth/me') return json(200, { id: user, username: 'pat', server: { id, name: '' } });
      if (headers['X-Headcount-User'] !== String(user)) return json(401, { error: 'Another account is signed in' });
      if (path === '/api/company-registry') return json(200, { companies: Object.entries(companies).map(([uid, one]) => ({ id: one.id, name: one.title, uid })) });
      const [, company, rest = ''] = /^\/api\/company\/([^/]+)\/access(?:\/(.+))?$/.exec(path) ?? [], uid = Object.keys(companies).find(one => companies[one].id === company);
      try {
        if (!uid) return json(404, { error: 'Unknown company' });
        // What only a manager of the company is answered.
        if (rest === '' || rest === 'check' || rest === 'grant') {
          if (!managers.has(user)) return json(403, { error: 'Only a manager of the company can do that.', code: 'not_manager' });
          const given = body ? JSON.parse(body) : {}, { access } = api(uid, 'pat');
          if (rest === '') return method === 'GET' ? json(200, await access.list()) : json(404, { error: 'Not found' });
          if (method !== 'POST') return json(404, { error: 'Not found' });
          const { request, terms, name, ...by } = given;
          return json(200, rest === 'check' ? await access.check(request, terms, by) : await access.grant(request, terms, name));
        }
        if (method === 'POST' && rest === 'deliver') return json(200, await api(uid, 'pat').access.deliver(JSON.parse(body).record));
        if (method === 'GET') return json(200, await api(uid, 'pat').access.record(rest));
      } catch (error) { return json(400, { error: error.message, ...(error.code ? { code: error.code } : {}) }); }
      return json(404, { error: 'Not found' });
    } };
}
/** The two servers meet: what each has come to is told to the other, and access begins where both are ready. */
function meet(a, b) {
  for (const ours of a.rows) {
    const theirs = b.row(ours.peer.company, ours.request);
    if (!theirs || ours.peer.server !== b.id) continue;
    Object.assign(ours, { theirState: theirs.state, theirCheck: theirs.checked }); Object.assign(theirs, { theirState: ours.state, theirCheck: ours.checked });
    const [asks, grants] = ours.asks ? [ours, theirs] : [theirs, ours];
    if (asks.state === 'asked' && grants.state === 'granted' && asks.checked && grants.checked) asks.state = grants.state = 'active';
  }
}

// What a person does on the page: the setting of a key, what it says, and pressing it.
const fieldsOf = page => page.sections().flatMap(section => section.fields);
const field = (page, key) => fieldsOf(page).find(one => one.key === key) ?? assert.fail(`No setting ${key} among ${fieldsOf(page).map(one => one.key).join(', ')}`);
const has = (page, key) => fieldsOf(page).some(one => one.key === key);
const press = async (page, key, given) => { const one = field(page, key); await (one.kind === 'form' ? one.add.run(given ?? {}) : one.run()); await page.load(); };
const add = async (page, label, given) => { const adds = [field(page, 'access').add].flat(), one = adds.find(each => each.label === label); await one.run(given); await page.load(); };
const choicesOf = page => { const fields = [field(page, 'access').add].flat()[0].fields(); return fields[0].options; };
const rowsOf = page => field(page, 'access').rows();
const said = (page, key) => field(page, key).value;

// ── 1. One server ──
{
  const pc = serverOf('s-pc', '', { 'u-main': { id: 'main', title: 'Main' }, 'u-lab': { id: 'lab', title: 'Lab' } });
  const others = uid => Object.entries(pc.companies).filter(([one]) => one !== uid).map(([one, { id, title }]) => ({ id, name: title, uid: one }));
  const main = accessPage(pc.api('u-main', 'ada'), { ownId: 'main', here: 'pc.example', others: others('u-main') });
  const lab = accessPage(pc.api('u-lab', 'bob'), { ownId: 'lab', here: 'pc.example', others: others('u-lab') });
  assert.equal(await main.offered(), true);
  await main.load();
  assert.deepEqual(choicesOf(main).map(one => one.label), ['Lab · pc.example']);
  await add(main, 'Ask a company', { to: choicesOf(main)[0].value, name: '' });
  // Nothing is asked before the person has seen of whom and for what, and says so.
  assert.ok(!pc.asked.includes('main ask') && said(main, 'ask-company') === 'Lab (lab)' && /Chat, both ways/.test(said(main, 'ask-for')));
  await press(main, 'ask-not');
  assert.ok(!pc.asked.includes('main ask') && !has(main, 'ask'), 'leaving it asked all the same');
  await add(main, 'Ask a company', { to: choicesOf(main)[0].value, name: '' });
  await press(main, 'ask');
  assert.deepEqual(rowsOf(main).map(one => [one.name, one.where, one.stands]), [['lab', 'pc.example', 'Asked. Waiting for a manager of theirs to grant it.']]);
  assert.deepEqual(choicesOf(main), [], 'a company that is asked already is offered again');
  // The other company's managers see it in full at once, and grant what they are shown.
  await lab.load();
  const request = rowsOf(lab)[0].id;
  assert.equal(said(lab, 'request:' + request), 'Main (main)');
  assert.equal(said(lab, 'who:' + request), 'A company of this server');
  assert.match(said(lab, 'releases:' + request), /^3 messages written here wait/);
  assert.ok(!has(lab, 'check:' + request) && !has(lab, 'text:' + request), 'a company of the same server is checked or handed over as text');
  await press(lab, 'grant:' + request, { name: 'hq' });
  assert.deepEqual(rowsOf(lab).map(one => [one.name, one.stands]), [['hq', 'In use']]);
  await main.load();
  assert.equal(rowsOf(main)[0].stands, 'In use');
  await field(main, 'access').actions(rowsOf(main)[0]).find(one => one.label === 'End').run();
  await main.load(); await lab.load();
  assert.deepEqual([rowsOf(main), rowsOf(lab)], [[], []]);
  assert.match(field(lab, 'over').rows()[0].stands, /^Ended/);
  // Asked again, the other company refuses; and asked once more, the one that asked withdraws. Each is named for what it is, and is final.
  const act = async (page, label) => { const row = rowsOf(page)[0], one = field(page, 'access').actions(row).find(each => each.label === label) ?? assert.fail(`No ${label} among ${field(page, 'access').actions(row).map(each => each.label)}`); await one.run(); };
  const overOf = page => field(page, 'over').rows().map(one => one.stands.replace(/, .*$/, '')).sort();
  const again = async () => { await main.load(); await add(main, 'Ask a company', { to: choicesOf(main)[0].value, name: '' }); await press(main, 'ask'); await lab.load(); };
  await again();
  await act(lab, 'Refuse');
  await main.load(); await lab.load();
  assert.deepEqual([rowsOf(main), rowsOf(lab)], [[], []]);
  assert.deepEqual([overOf(main), overOf(lab)], [['Ended by @ada', 'Refused by them'], ['Ended by them', 'Refused by @bob']]);
  await again();
  await act(main, 'Withdraw');
  await main.load(); await lab.load();
  assert.deepEqual([rowsOf(main), rowsOf(lab)], [[], []]);
  assert.deepEqual([overOf(main), overOf(lab)], [['Ended by @ada', 'Refused by them', 'Withdrawn by @ada'], ['Ended by them', 'Refused by @bob', 'Withdrawn by them']]);
  console.log('PASS on one server a company asks and the other grants, refuses or lets it be withdrawn, and nothing is asked before the person says so');
}

// ── 2. Two servers the person is signed in to ──
const pc = serverOf('s-pc', '', { 'u-main': { id: 'main', title: 'Main' } }), linux = serverOf('s-linux', 'https://linux.example', { 'u-kestrel': { id: 'kestrel', title: 'Kestrel' }, 'u-other': { id: 'other', title: 'Other' } });
const signedIn = { 'https://linux.example': { server: linux, signIn: 'l-1', user: 7 }, 'http://127.0.0.1:4780': { server: pc, signIn: 'p-1', user: 3 } };
const sessionOf = origin => ({ hasCredentials: () => signedIn[origin].signIn !== null, heldSignIn: () => signedIn[origin].signIn, fetch: (path, init) => signedIn[origin].server.answer(signedIn[origin].user, path, init) });
const hostOf = origin => new URL(origin).host;
// The page of Main on the PC reaches Linux, and the page of Kestrel on Linux reaches the PC.
const fromPc = connections({ servers: ['https://linux.example'], sessionOf, hostOf, own: 's-pc' }), fromLinux = connections({ servers: ['http://127.0.0.1:4780'], sessionOf, hostOf, own: 's-linux' });
const main = accessPage(pc.api('u-main', 'ada'), { ownId: 'main', here: '127.0.0.1:4780', reach: fromPc });
const kestrel = accessPage(linux.api('u-kestrel', 'ada'), { ownId: 'kestrel', here: 'linux.example', others: [{ id: 'other', name: 'Other', uid: 'u-other' }], reach: fromLinux });
// As a company is chosen its server is asked once for what it answers to managers only. This person manages none of
// the companies over there (see 8 for one who does), so it refuses, and the request is one to ask and be granted there.
// That look is left out of what is counted as sent.
const LOOK = /^GET \/api\/company\/[^/]+\/access$/;
const sentTo = server => server.asked.filter(one => /access/.test(one) && !LOOK.test(one));
{
  await main.load();
  assert.deepEqual(choicesOf(main).map(one => one.label), ['Kestrel · linux.example', 'Other · linux.example']);
  await add(main, 'Ask a company', { to: choicesOf(main)[0].value, name: 'birds' });
  assert.match(said(main, 'ask-where'), /linux\.example, which you are signed in to/);
  assert.match(said(main, 'ask-how'), /Under your sign-in to linux\.example/);
  // Left before it is confirmed, nothing was sent to either server: the other was only looked at, once.
  await press(main, 'ask-not');
  assert.deepEqual([pc.asked.filter(one => one !== 'main list'), sentTo(linux), linux.asked.filter(one => LOOK.test(one))], [[], [], ['GET /api/company/kestrel/access']], 'something was sent before the person confirmed');

  // Confirmed, the request is made here, laid before the other company there, and their server's own record of it is read.
  await add(main, 'Ask a company', { to: choicesOf(main)[0].value, name: 'birds' });
  await press(main, 'ask');
  const request = pc.rows[0].request;
  assert.deepEqual(pc.asked.filter(one => one !== 'main list'), ['main ask', 'main record']);
  assert.deepEqual(sentTo(linux), ['POST /api/company/kestrel/access/deliver', `GET /api/company/kestrel/access/${request}`]);
  // The address their server gives is the person's to approve, and nothing is checked before.
  assert.match(said(main, 'route:' + request), /others reach it at https:\/\/linux\.example\. Yours then connects there, and nowhere else/);
  assert.equal(pc.rows[0].checked, false);
  await press(main, 'check-not:' + request);
  assert.equal(pc.rows[0].checked, false);
  assert.equal(rowsOf(main)[0].stands, 'Asked. Their company is not checked yet.');
  // Taken up again from the request, it is laid before them once more, which changes nothing there.
  await press(main, 'check:' + request);
  assert.equal(linux.rows.length, 1);
  assert.equal(field(main, 'check:' + request).button, 'Approve and check');
  await press(main, 'check:' + request);
  assert.deepEqual([pc.rows[0].checked, pc.rows[0].address, pc.rows[0].peerKey], [true, 'https://linux.example', linux.rows[0].key]);
  assert.equal(rowsOf(main)[0].stands, 'Asked. Waiting for a manager of theirs to grant it.');
  assert.deepEqual(rowsOf(main)[0].company, ['Kestrel (kestrel)', 'Company ID u-kestrel', 'Server ID s-linux']);
  console.log('PASS between two servers the request is carried and checked under the person\'s own sign-ins, after they confirmed each step');

  // Granting is the other company's own act, on its own page. It first has to know who asks.
  await kestrel.load();
  assert.equal(said(kestrel, 'who:' + request), 'Not checked');
  assert.match(field(kestrel, 'grant:' + request).label, /though not checked/);
  assert.equal(field(kestrel, 'check:' + request).button, 'Check at 127.0.0.1:4780…');
  pc.asked.length = 0;
  await press(kestrel, 'check:' + request);
  assert.deepEqual(pc.asked, [`GET /api/company/main/access/${request}`, 'main record'], 'more was asked of the other server than its record of the request');
  assert.match(said(kestrel, 'route:' + request), /has no address that others can reach, so it connects to yours at https:\/\/linux\.example/);
  assert.equal(linux.rows[0].checked, false);
  // The request changes under the panel, as when another manager checked meanwhile. Once the page has read it again,
  // what was read at the other server for the request as it was no longer stands to be approved: not in a panel drawn
  // since, and not by the one that stood there before. The check is begun again.
  const shown = field(kestrel, 'check:' + request);
  linux.rows[0].setup = 'moved';
  await kestrel.load();
  assert.match(said(kestrel, 'note'), /no longer what you were shown/);
  assert.ok(!has(kestrel, 'route:' + request), 'what was read for the request as it was stands to be approved still');
  linux.asked.length = 0;
  await shown.run(); await kestrel.load();
  assert.deepEqual([linux.rows[0].checked, linux.asked.includes('kestrel check')], [false, false], 'a panel from before the request changed had it checked');
  // Before the page has read it again, the check names the request as it was shown, and the server refuses that.
  await press(kestrel, 'check:' + request);
  const old = field(kestrel, 'check:' + request);
  linux.rows[0].setup = '';
  await old.run(); await kestrel.load();
  assert.deepEqual([linux.rows[0].checked, linux.asked.includes('kestrel check')], [false, true]);
  assert.match(said(kestrel, 'note'), /no longer what you were shown/);
  await press(kestrel, 'check:' + request);
  await press(kestrel, 'check:' + request);
  assert.equal(linux.rows[0].checked, true);
  // Only now is the checked request there to be granted, with what waits for it. A grant names what was shown.
  assert.equal(said(kestrel, 'who:' + request), 'Checked by a manager of yours');
  assert.equal(field(kestrel, 'grant:' + request).label, 'Grant');
  const stale = field(kestrel, 'grant:' + request);
  linux.rows[0].address = 'https://elsewhere.example';
  await kestrel.load();
  await stale.add.run({ name: 'pc' }); await kestrel.load();
  assert.equal(linux.rows[0].state, 'asked', 'a grant of what had changed went through');
  assert.match(said(kestrel, 'note'), /no longer what you were shown/);
  linux.rows[0].address = '';
  await kestrel.load();
  await press(kestrel, 'grant:' + request, { name: 'pc' });
  assert.equal(linux.rows[0].state, 'granted');
  assert.ok(!has(kestrel, 'note'));
  // Until the two servers have met, this one does not know that the other side has checked it.
  assert.equal(rowsOf(kestrel)[0].stands, 'Granted. Waiting for their manager to check your company.');
  meet(pc, linux);
  await main.load(); await kestrel.load();
  assert.deepEqual([rowsOf(main)[0].stands, rowsOf(kestrel)[0].stands, rowsOf(kestrel)[0].name], ['In use', 'In use', 'pc']);
  console.log('PASS the other company checks who asks before it grants, and a check or grant of what has changed is refused and shown anew');
}

// ── 3. A sign-in, a company or a server that is no longer the one chosen ends it ──
{
  await field(main, 'access').actions(rowsOf(main)[0]).find(one => one.label === 'End').run();
  linux.rows.length = 0; pc.rows.length = 0;
  await main.load();
  // Another person signs in to the other server after the company was chosen: nothing goes there.
  await add(main, 'Ask a company', { to: choicesOf(main)[0].value, name: '' });
  signedIn['https://linux.example'].signIn = 'l-2';
  linux.asked.length = 0;
  await press(main, 'ask');
  assert.deepEqual(sentTo(linux), [], 'the request went to a server under another sign-in than it was begun with');
  assert.match(said(main, 'note'), /Your sign-in to linux\.example is no longer the one this was begun with/);
  assert.equal(rowsOf(main)[0].stands, 'Asked. Their company is not checked yet.');
  // Asked anew who is signed in, the page goes on under the sign-in that is there now.
  await main.load();
  const request = rowsOf(main)[0].id;
  // A server that says the record is of another company than the one chosen is not believed.
  const honest = linux.answer;
  linux.answer = async (user, path, init) => { const told = await honest(user, path, init); if (init?.method === 'POST' || !path.endsWith(request)) return told; const body = await told.json(); return new Response(JSON.stringify({ ...body, self: { ...body.self, company: 'u-other' } }), { status: 200 }); };
  await press(main, 'check:' + request);
  assert.match(said(main, 'note'), /What linux\.example keeps of this request is not of these two companies\. Nothing was checked/);
  assert.ok(!has(main, 'route:' + request) && pc.rows[0].checked === false);
  linux.answer = honest;
  // Nor is this server's own record, where it is of another company than the one chosen: nothing goes to the other server then.
  pc.tell.record = told => ({ ...told, other: { ...told.other, company: 'u-other' } });
  linux.asked.length = 0;
  await press(main, 'check:' + request);
  assert.match(said(main, 'note'), /This server's record of the request is not of the company you chose\. Nothing was sent to linux\.example/);
  assert.deepEqual(sentTo(linux), []);
  pc.tell.record = null;
  // The account changes between the two answers of the other server: the second is refused, and nothing is checked.
  await press(main, 'close:' + request);
  linux.answer = async (user, path, init) => { const told = await honest(user, path, init); if (init?.method === 'POST') signedIn['https://linux.example'].user = 8; return told; };
  assert.ok(!has(main, 'check:' + request));
  await field(main, 'access').actions(rowsOf(main)[0]).find(one => one.label === 'Open').run();
  await field(main, 'check:' + request).run();
  linux.answer = honest; signedIn['https://linux.example'].user = 7;
  await main.load();
  assert.match(said(main, 'note'), /Your sign-in to linux\.example is no longer the one this was begun with/);
  assert.ok(!has(main, 'route:' + request) && pc.rows[0].checked === false, 'a record read as another account was taken');
  // The sign-in to the other server is replaced while its address stands to be approved. What was read under the one
  // before is not used: this server is told nothing, whether the page has asked again who is signed in or not.
  for (const readAgain of [false, true]) {
    await main.load();
    await press(main, 'check:' + request);
    const standing = field(main, 'check:' + request);
    assert.equal(standing.button, 'Approve and check');
    signedIn['https://linux.example'].signIn += '+';
    pc.asked.length = 0;
    if (readAgain) { await main.load(); assert.ok(!has(main, 'route:' + request), 'an address read under the sign-in before stands to be approved still'); }
    await standing.run();
    assert.deepEqual([pc.asked.includes('main check'), pc.rows[0].checked, has(main, 'route:' + request)], [false, false, false], 'a check went out with what was read under another sign-in');
    assert.match(said(main, 'note'), readAgain ? /no longer what you were shown/ : /Your sign-in to linux\.example is no longer the one this was begun with/);
  }
  // Nor is it used where the request is, by then, with another company than the one it was read at.
  await main.load();
  await press(main, 'check:' + request);
  pc.rows[0].peer.company = 'u-other';
  await main.load();
  assert.ok(!has(main, 'route:' + request) && /no longer what you were shown/.test(said(main, 'note')), 'what was read at one company stands to be approved for a request with another');
  pc.rows[0].peer.company = 'u-kestrel';
  // Begun again under the sign-in that is there now, it is read anew and checked.
  await main.load();
  await press(main, 'check:' + request);
  await press(main, 'check:' + request);
  assert.equal(pc.rows[0].checked, true);
  console.log('PASS a changed sign-in or a record of another company stops it, and nothing more is sent');
}

// ── 4. Two servers that go by one ID are not told apart, and neither is offered ──
{
  const twin = serverOf('s-linux', 'https://twin.example', { 'u-kestrel': { id: 'kestrel', title: 'Kestrel' } });
  signedIn['https://twin.example'] = { server: twin, signIn: 't-1', user: 1 };
  const both = connections({ servers: ['https://linux.example', 'https://twin.example'], sessionOf, hostOf, own: 's-pc' });
  assert.deepEqual(await both.list(), { companies: [], twice: ['linux.example', 'twin.example'] });
  const same = connections({ servers: ['https://linux.example'], sessionOf, hostOf, own: 's-linux' });
  assert.deepEqual(await same.list(), { companies: [], twice: ['linux.example'] }, 'a second address of the page\'s own server is offered');
  signedIn['https://twin.example'].signIn = null;
  twin.asked.length = 0;
  assert.equal((await both.list()).companies.length, 2);
  assert.deepEqual(twin.asked, [], 'a server with no sign-in here was asked');
  console.log('PASS servers that go by one ID are left out, and one with no sign-in is asked nothing');
}

// ── 5. Nobody signed in to both: the request goes as a text, and each manager tells the other a code ──
{
  const far = serverOf('s-far', 'https://far.example', { 'u-north': { id: 'north', title: 'North' } });
  const near = serverOf('s-near', '', { 'u-south': { id: 'south', title: 'South' } });
  const south = accessPage(near.api('u-south', 'ada'), { ownId: 'south', here: 'near.example' }), north = accessPage(far.api('u-north', 'bob'), { ownId: 'north', here: 'far.example' });
  await south.load(); await north.load();
  assert.equal(said(north, 'own-company'), 'u-north');
  assert.match(said(south, 'own-address'), /No address of its own/);
  await add(south, 'Ask a company by its IDs', { company: 'u-north', server: 's-far', name: 'north' });
  assert.deepEqual([said(south, 'ask-company'), said(south, 'ask-where')], ['u-north', 's-far']);
  await press(south, 'ask');
  const request = near.rows[0].request;
  assert.ok(!has(south, 'check:' + request), 'a check over a sign-in is offered where there is none');
  await press(south, 'text:' + request);
  const text = said(south, 'text:' + request);
  assert.match(text, /^hc_access_/);
  // Their manager opens it, and sees that nothing of it is checked. Granting starts the hour of the codes.
  await add(north, 'Open a request given as text', { text });
  assert.equal(said(north, 'who:' + request), 'Not checked');
  assert.match(said(north, 'on:' + request), /which you are not signed in to here/);
  await press(north, 'grant:' + request, { name: 'south' });
  assert.match(rowsOf(north)[0].stands, /^Granted by @bob, but it is not known yet who asks/);
  const theirs = said(north, 'code:' + request);
  // Only their server can be reached, so their manager hands a text back, and this side then has a code too.
  await press(north, 'text:' + request);
  await add(south, 'Open a request given as text', { text: said(north, 'text:' + request) });
  const ours = said(south, 'code:' + request);
  assert.notEqual(ours, theirs);
  await assert.rejects(press(south, 'their-code:' + request, { code: 'nonsense' }), /not the code/);
  await press(south, 'their-code:' + request, { code: theirs });
  await press(north, 'their-code:' + request, { code: ours });
  assert.deepEqual([near.rows[0].checked, far.rows[0].checked, far.rows[0].state], [true, true, 'granted']);
  meet(near, far);
  await south.load(); await north.load();
  assert.deepEqual([rowsOf(south)[0].stands, rowsOf(north)[0].stands], ['In use', 'In use']);
  console.log('PASS with nobody signed in to both, the request goes as a text and each side is checked by the other\'s code');

  // A notice about a request shows it in full, whatever has become of it.
  await press(north, 'end:' + request);
  await press(north, 'close:' + request);
  assert.ok(!has(north, 'request:' + request));
  north.look(request);
  assert.equal(said(north, 'request:' + request), 'South (south)');
  assert.match(said(north, 'stands:' + request), /^Ended by @bob/);
  console.log('PASS a request is shown in full when it is asked for by its ID');
}

// ── 6. A grant given before the check says that the check completes it ──
for (const readAgain of [false, true]) {
  const a = serverOf('s-a', 'https://a.example', { 'u-a': { id: 'a', title: 'A' } }), b = serverOf('s-b', 'https://b.example', { 'u-b': { id: 'b', title: 'B' } });
  signedIn['https://a.example'] = { server: a, signIn: 'a-1', user: 1 };
  const ofA = accessPage(a.api('u-a', 'ada'), { ownId: 'a', here: 'a.example' });
  const ofB = accessPage(b.api('u-b', 'bob'), { ownId: 'b', here: 'b.example', reach: connections({ servers: ['https://a.example'], sessionOf, hostOf, own: 's-b' }) });
  await ofA.load(); await ofB.load();
  await add(ofA, 'Ask a company by its IDs', { company: 'u-b', server: 's-b', name: '' });
  await press(ofA, 'ask');
  const request = a.rows[0].request;
  await press(ofA, 'text:' + request);
  await add(ofB, 'Open a request given as text', { text: said(ofA, 'text:' + request) });
  await press(ofB, 'check:' + request);
  assert.ok(!has(ofB, 'completes:' + request));
  // Another manager grants meanwhile, pending the check, while the address stands to be approved. What was read before
  // does not complete that grant: the panel as it stood names the request as it was, which the server refuses, and once
  // the page has read again the panel is gone and sends nothing. Begun again, the panel says what checking now does.
  const before = field(ofB, 'check:' + request);
  await b.api('u-b', 'carol').access.grant(request, b.view(b.rows[0]).terms, 'a');
  if (readAgain) { await ofB.load(); assert.ok(!has(ofB, 'route:' + request), 'what was read before the grant stands to be approved still'); }
  b.asked.length = 0;
  await before.run(); await ofB.load();
  assert.equal(b.rows[0].state, 'pending', 'a check made on what was shown before completed a grant given since');
  assert.equal(b.asked.includes('b check'), !readAgain);
  assert.match(said(ofB, 'note'), /no longer what you were shown/);
  await press(ofB, 'check:' + request);
  assert.equal(said(ofB, 'completes:' + request), '@carol has granted this already. Checking now completes that grant.');
  await press(ofB, 'check:' + request);
  assert.equal(b.rows[0].state, 'granted');
}
console.log('PASS a check that completes a grant says so first, and one made on what was shown before it does not');
// ── 7. In the desktop app the page reaches no other server: the app carries, and the page is told only that it did ──
{
  const a = serverOf('s-a', 'https://a.example', { 'u-a': { id: 'a', title: 'A' } }), told = [];
  let several = false, done = true;
  const app = { several: () => several, ask: async (...given) => { told.push(['ask', ...given]); return done; }, check: async (...given) => { told.push(['check', ...given]); return done; } };
  const ofA = accessPage(a.api('u-a', 'ada'), { ownId: 'a', here: 'a.example', app });
  await ofA.load();
  assert.ok(!has(ofA, 'ask-elsewhere'), 'with one server in use the app has nothing to offer');
  several = true;
  await ofA.load();
  // The page names nothing: whom to ask is chosen in the app.
  await press(ofA, 'ask-elsewhere');
  assert.deepEqual(told, [['ask']]);
  // A request between two servers that is not checked yet: the app is told which one of this company's is meant, and no more.
  await add(ofA, 'Ask a company by its IDs', { company: 'u-b', server: 's-b', name: '' });
  await press(ofA, 'ask');
  const request = a.rows[0].request, sent = a.asked.length;
  assert.equal(field(ofA, 'check:' + request).button, 'Check over my sign-in…');
  await press(ofA, 'check:' + request);
  assert.deepEqual(told.at(-1), ['check', request]);
  assert.ok(!has(ofA, 'note'));
  done = false;
  await press(ofA, 'check:' + request);
  assert.match(said(ofA, 'note'), /^Nothing was checked\./);
  assert.deepEqual(a.asked.slice(sent).filter(one => !/ list$/.test(one)), [], 'the page itself sent something for a check the app makes');
  console.log('PASS in the desktop app the page has the app ask and check, names only its own request, and sends nothing itself');
}
// ── 8. Who manages both companies of one server says yes once for both ──
{
  const made = () => {
    const pc = serverOf('s-pc', '', { 'u-main': { id: 'main', title: 'Main' }, 'u-lab': { id: 'lab', title: 'Lab' } }), signed = { signIn: 's-1', user: 5 };
    const session = { origin: 'https://pc.example', hasCredentials: () => signed.signIn !== null, heldSignIn: () => signed.signIn, fetch: (path, init) => pc.answer(signed.user, path, init) };
    pc.held.set('u-main>s-pc/u-lab', 0); pc.held.set('u-lab>s-pc/u-main', 0);
    const main = accessPage(pc.api('u-main', 'ada'), { ownId: 'main', here: 'pc.example', others: [{ id: 'lab', name: 'Lab', uid: 'u-lab' }], beside: sidesHere({ session, user: '5', host: 'pc.example' }) });
    const choose = async () => { await main.load(); await add(main, 'Ask a company', { to: choicesOf(main)[0].value, name: '' }); };
    return { pc, signed, main, choose, posts: () => pc.asked.filter(one => /^POST /.test(one) || / (ask|grant|check|deliver)$/.test(one)) };
  };
  {
    // A member of the other company who does not manage it is shown what to ask, as ever.
    const { pc, main, choose, posts } = made();
    await choose();
    assert.ok(has(main, 'ask') && !has(main, 'give'), 'somebody who does not manage the other company is offered to give access for it');
    await press(main, 'ask-not');
    // Its manager is shown both companies, what each may do and what waits, and nothing is sent before the yes.
    pc.managers.add(5);
    pc.held.set('u-lab>s-pc/u-main', 2);
    await choose();
    assert.ok(has(main, 'give') && !has(main, 'ask'));
    assert.deepEqual([said(main, 'give-company'), said(main, 'give-where'), said(main, 'give-yours')], ['Lab (lab)', 'pc.example, as yours', 'main, on pc.example']);
    assert.match(said(main, 'give-for'), /Chat, both ways/);
    assert.equal(said(main, 'give-waiting'), '2 messages written in Lab wait for yours. Giving access sends them at once.');
    assert.match(said(main, 'give-until'), /expires within 14 days/);
    assert.ok(!has(main, 'give-route'), 'a route is shown between two companies of one server');
    await press(main, 'give-not');
    assert.deepEqual([posts(), pc.rows, has(main, 'give')], [[], [], false], 'leaving it sent something');
    // The yes asks as the one and grants as the other, and the server says it is in use.
    await choose();
    pc.asked.length = 0;
    await press(main, 'give');
    assert.deepEqual(posts(), ['main ask', 'POST /api/company/lab/access/grant', 'lab grant']);
    assert.deepEqual([pc.rows.map(one => one.state), rowsOf(main).map(one => one.stands), has(main, 'note')], [['active', 'active'], ['In use'], false]);
    console.log('PASS on one server a manager of both companies gives access with one yes, and nobody else is offered it');
  }
  {
    // Somebody else asks for the same while the panel stands. Theirs is the request then, and it waits to be granted as any other.
    const { pc, main, choose, posts } = made();
    pc.managers.add(5);
    await choose();
    pc.when.ask = () => { delete pc.when.ask; return pc.api('u-main', 'eve').access.ask({ to: { company: 'u-lab' } }); };
    pc.asked.length = 0;
    await press(main, 'give');
    assert.deepEqual([posts().filter(one => /grant/.test(one)), pc.rows.map(one => one.state)], [[], ['asked', 'asked']], 'a request made by somebody else was granted by the yes');
    assert.match(said(main, 'note'), /There was a request between the two already.*It went no further/);
    // So does one the other company made meanwhile: then nothing is asked at all.
    const other = made();
    other.pc.managers.add(5);
    await other.choose();
    await other.pc.api('u-lab', 'eve').access.ask({ to: { company: 'u-main' } });
    other.pc.asked.length = 0;
    await press(other.main, 'give');
    assert.deepEqual([other.posts(), other.pc.rows.map(one => one.state), has(other.main, 'give')], [[], ['asked', 'asked'], false]);
    assert.match(said(other.main, 'note'), /can no longer give access for both companies at once\. Nothing was sent/);
    assert.ok(has(other.main, 'grant:' + other.pc.rows[0].request), 'the request of the other company is not there to be granted');
    // What waits is more than was shown once the request is made: it is not granted.
    const more = made();
    more.pc.managers.add(5);
    await more.choose();
    more.pc.when.ask = () => { more.pc.held.set('u-lab>s-pc/u-main', 1); };
    await press(more.main, 'give');
    assert.deepEqual(more.pc.rows.map(one => one.state), ['asked', 'asked']);
    assert.match(said(more.main, 'note'), /What waits to be sent is no longer what you were shown/);
    // The sign-in is another by the time of the yes, or is no manager's any more: nothing is sent.
    for (const change of [one => { one.signed.signIn = 's-2'; }, one => { one.pc.managers.delete(5); }]) {
      const late = made();
      late.pc.managers.add(5);
      await late.choose();
      change(late);
      late.pc.asked.length = 0;
      await press(late.main, 'give');
      assert.deepEqual([late.posts(), late.pc.rows], [[], []], 'a yes was acted on under a sign-in or a role that had changed');
      assert.match(said(late.main, 'note'), /Nothing was sent/);
    }
    console.log('PASS the yes grants only the request it made itself, and only as long as all is as was shown');
  }
}

// ── 9. The same between two servers, each under the person's own sign-in to it ──
{
  // The person is signed in to B at one address. Other servers reach B at another, which only B itself says.
  const HERE = 'u-a>s-b/u-b', THERE = 'u-b>s-a/u-a';
  const made = ({ address = 'https://a.example', wrap = api => api } = {}) => {
    const a = serverOf('s-a', address, { 'u-a': { id: 'a', title: 'A' } }), b = serverOf('s-b', 'https://peer.b.example', { 'u-b': { id: 'b', title: 'B' } });
    signedIn['https://b.example'] = { server: b, signIn: 'b-1', user: 2 };
    b.managers.add(2); a.held.set(HERE, 0); b.held.set(THERE, 0);
    const page = accessPage(wrap(a.api('u-a', 'ada')), { ownId: 'a', here: 'a.example', reach: connections({ servers: ['https://b.example'], sessionOf, hostOf, own: 's-a' }) });
    const choose = async () => { await page.load(); await add(page, 'Ask a company', { to: choicesOf(page)[0].value, name: 'bee' }); };
    const sent = () => [a.asked.filter(one => !/ list$/.test(one)), b.asked.filter(one => /^POST /.test(one)).map(one => one.replace(/^.*\//, ''))];
    return { a, b, page, choose, sent, clear: () => { a.asked.length = 0; b.asked.length = 0; }, states: () => [a.rows.map(one => one.state), b.rows.map(one => one.state)] };
  };
  const stopped = async (one, why, rest = /It went no further/) => { assert.match(said(one.page, 'note'), why); assert.match(said(one.page, 'note'), rest); assert.ok(!has(one.page, 'give'), 'the panel stands though it stopped'); };
  {
    const { a, b, page, choose, sent, clear, states } = made();
    a.held.set(HERE, 2); b.held.set(THERE, 1);
    await choose();
    // One panel says it all: the companies, each server, the address each gives for itself, and what waits each way.
    assert.deepEqual([said(page, 'give-company'), said(page, 'give-where'), field(page, 'give-where').source, field(page, 'give-company').source], ['B (b)', 'b.example, which you are signed in to', 'Server ID s-b', 'Company ID u-b']);
    assert.equal(said(page, 'give-route'), 'Their server says that others reach it at https://peer.b.example: yours connects there. Yours says that others reach it at https://a.example: theirs connects there.');
    assert.equal(said(page, 'give-waiting'), '2 messages written in your company wait for B, and 1 message written in B waits for yours. Giving access sends them at once.');
    assert.equal(said(page, 'give-name'), 'bee');
    // Left there, neither server was sent anything: both were only read.
    await press(page, 'give-not');
    assert.deepEqual([sent(), states()], [[[], []], [[], []]], 'leaving it sent something');
    // The yes makes every call a manager of either company makes otherwise, in their order, and each once.
    await choose();
    clear();
    const yes = field(page, 'give');
    await Promise.all([yes.run(), yes.run()]);
    await page.load();
    const request = a.rows[0].request;
    assert.deepEqual(sent(), [['a ask', 'a record', 'a check', 'a record'], ['deliver', 'check', 'grant']]);
    assert.deepEqual(b.asked.filter(one => /^(GET|POST) /.test(one)), ['GET /api/company/b/access', 'POST /api/company/b/access/deliver', 'GET /api/company/b/access', `GET /api/company/b/access/${request}`, 'POST /api/company/b/access/check', 'POST /api/company/b/access/grant']);
    assert.deepEqual([states(), a.rows[0].checked, b.rows[0].checked, a.rows[0].address, b.rows[0].address], [[['asked'], ['granted']], true, true, 'https://peer.b.example', 'https://a.example']);
    // It is said to be in use when the servers say so, and not before.
    assert.match(said(page, 'note'), /^Asked as your company and granted as theirs\. It is in use as soon as the two servers have met/);
    assert.notEqual(rowsOf(page)[0].stands, 'In use');
    meet(a, b);
    await page.load();
    assert.deepEqual([rowsOf(page)[0].stands, rowsOf(page)[0].name], ['In use', 'bee']);
    console.log('PASS between two servers one yes asks, carries, checks both ways and grants, each under the sign-in to that server');

    // Ended with a message held, it is given anew the same way, and the panel says what that sends.
    await press(page, 'end:' + request);
    b.rows[0].state = 'ended';
    a.held.set(HERE, 1); b.held.set(THERE, 0);
    await choose();
    assert.equal(said(page, 'give-waiting'), '1 message written in your company waits for B. Giving access sends it at once.');
    await press(page, 'give');
    meet(a, b);
    await page.load();
    assert.deepEqual([states(), rowsOf(page).map(one => one.stands)], [[['ended', 'active'], ['ended', 'active']], ['In use']]);
    console.log('PASS access that was ended with a message held is given anew with one yes, which says what it sends');
  }
  {
    // What waits changed between the panel and the yes: nothing is sent, and the panel is shown anew with what is so now.
    const one = made();
    one.b.held.set(THERE, 1);
    await one.choose();
    one.b.held.set(THERE, 4);
    one.clear();
    await press(one.page, 'give');
    assert.deepEqual([one.sent(), one.states()], [[[], []], [[], []]]);
    assert.match(said(one.page, 'note'), /nothing was sent\. It is shown anew below/);
    assert.equal(said(one.page, 'give-waiting'), '4 messages written in B wait for yours. Giving access sends them at once.');
    await press(one.page, 'give');
    assert.deepEqual(one.states(), [['asked'], ['granted']]);

    // Once the request lies with both, what waits either way has to be exactly what was shown: not more, not less, and not
    // the same in all but the other way round. Then neither is checked and nothing is granted.
    for (const [here, there] of [[2, 2], [2, 0], [1, 2]]) {
      const moved = made();
      moved.a.held.set(HERE, 2); moved.b.held.set(THERE, 1);
      await moved.choose();
      moved.b.when.deliver = () => { moved.a.held.set(HERE, here); moved.b.held.set(THERE, there); };
      moved.clear();
      await press(moved.page, 'give');
      assert.deepEqual([moved.sent(), moved.states()], [[['a ask', 'a record'], ['deliver']], [['asked'], ['asked']]], `what waited went from 2 and 1 to ${here} and ${there}, and it went on`);
      await stopped(moved, /What waits to be sent is no longer what you were shown/);
      // What is left is a request like any other: shown in full, to be withdrawn here or granted there.
      assert.ok(has(moved.page, 'end:' + moved.a.rows[0].request));
    }
    // A count a server does not give for certain is never taken for nothing: then there is no yes for both.
    for (const unknown of [chats => chats.map(chat => ({ ...chat, waiting: null })), () => undefined]) {
      const dim = made();
      dim.b.tell.chats = unknown;
      await dim.choose();
      assert.ok(has(dim.page, 'ask') && !has(dim.page, 'give'), 'a count that is not known was taken for none');
    }
    // Nor is there one where the other server answers as another company than the one chosen.
    const else_ = made();
    else_.b.tell.list = told => ({ ...told, company: 'u-else' });
    await else_.choose();
    assert.ok(has(else_.page, 'ask') && !has(else_.page, 'give'), 'a server that answers as another company was taken for the one chosen');
    console.log('PASS what waits is shown each way and has to stay exactly so, and a count that is not known is never taken for none');
  }
  {
    // Each of these ends it where it is. What was done by then is a request like any other, and nothing is tried again.
    const cases = {
      'a request somebody else made meanwhile': { set: one => { one.a.when.ask = () => { delete one.a.when.ask; return one.a.api('u-a', 'eve').access.ask({ to: { server: 's-b', company: 'u-b' } }); }; },
        sent: [['a ask', 'a ask'], []], states: [['asked'], []], why: /There was a request between the two already/ },   // theirs, then the person's, which makes none
      'the other company having asked for the same': { set: one => { one.b.tell.delivered = false; }, sent: [['a ask', 'a record'], ['deliver']], states: [['asked'], []], why: /B has asked your company for the same/ },
      'a sign-in to the other server that is replaced': { set: one => { one.b.when.deliver = () => { signedIn['https://b.example'].signIn = 'b-2'; }; }, sent: [['a ask', 'a record'], ['deliver']], states: [['asked'], ['asked']], why: /Your sign-in to b\.example is no longer the one this was begun with/, rest: /It went no further/ },
      'no longer managing the other company': { set: one => { one.b.when.deliver = () => { one.b.managers.delete(2); }; }, sent: [['a ask', 'a record'], ['deliver']], states: [['asked'], ['asked']], why: /Only a manager of the company can do that/ },
      'their company checked here by somebody else before this yes came to it': { set: one => { one.a.tell.entry = entry => ({ ...entry, identity: 'checked' }); }, sent: [['a ask', 'a record'], ['deliver']], states: [['asked'], ['asked']], why: /The request is not on both sides as it was made/ },
      'this company checked there by somebody else before this yes came to it': { set: one => { one.b.tell.entry = entry => ({ ...entry, identity: 'checked' }); }, sent: [['a ask', 'a record'], ['deliver']], states: [['asked'], ['asked']], why: /The request is not on both sides as it was made/ },
      'a setup by hand begun meanwhile': { set: one => { one.b.tell.entry = entry => ({ ...entry, code_until: until }); }, sent: [['a ask', 'a record'], ['deliver']], states: [['asked'], ['asked']], why: /The request is not on both sides as it was made/ },
      'terms here that are no longer those the request was made with': { set: one => { one.a.tell.entry = entry => ({ ...entry, terms: entry.terms + ' since' }); }, sent: [['a ask', 'a record'], ['deliver']], states: [['asked'], ['asked']], why: /The request is not on both sides as it was made/ },
      'another deadline there than here': { set: one => { one.b.tell.entry = entry => ({ ...entry, deadline: '2030-01-01T00:00:00.000Z' }); }, sent: [['a ask', 'a record'], ['deliver']], states: [['asked'], ['asked']], why: /The request is not on both sides as it was made/ },
      'a record of this server that is of another company': { set: one => { one.a.tell.record = told => ({ ...told, other: { ...told.other, company: 'u-else' } }); }, sent: [['a ask', 'a record'], []], states: [['asked'], []], why: /This server's record of the request is not of the company you chose/ },
      'a record of this server that names another address, before it is laid before them': { set: one => { one.a.tell.record = told => ({ ...told, self: { ...told.self, address: 'https://elsewhere.example' } }); }, sent: [['a ask', 'a record'], []], states: [['asked'], []], why: /names another address than you were shown/ },
      'a record of theirs that is of another company': { set: one => { one.b.tell.record = told => ({ ...told, self: { ...told.self, company: 'u-else' } }); }, sent: [['a ask', 'a record'], ['deliver']], states: [['asked'], ['asked']], why: /What b\.example keeps of this request is not of these two companies/ },
      'a record of theirs that names another address': { set: one => { one.b.tell.record = told => ({ ...told, self: { ...told.self, address: 'https://elsewhere.example' } }); }, sent: [['a ask', 'a record'], ['deliver']], states: [['asked'], ['asked']], why: /names another address than you were shown/ },
      'a record of this server that names another address, once theirs is checked': { set: one => { let read = 0; one.a.tell.record = told => ++read < 2 ? told : { ...told, self: { ...told.self, address: 'https://elsewhere.example' } }; }, sent: [['a ask', 'a record', 'a check', 'a record'], ['deliver']], states: [['asked'], ['asked']], why: /This server's record of the request names another address/ },
      'a check that leaves their company unchecked': { wrap: api => ({ access: { ...api.access, check: async (...given) => { const got = await api.access.check(...given); return { access: { ...got.access, identity: 'claimed' } }; } } }), sent: [['a ask', 'a record', 'a check'], ['deliver']], states: [['asked'], ['asked']], why: /Your server did not take their company for checked/ },
      'a record their server does not know for this one\'s': { set: one => { let read = 0; one.a.tell.record = told => { if (++read < 2) return told; const record = JSON.parse(told.record); return { ...told, record: JSON.stringify({ ...record, asks: { ...record.asks, key: 'forged' } }) }; }; }, sent: [['a ask', 'a record', 'a check', 'a record'], ['deliver', 'check']], states: [['asked'], ['asked']], why: /not the other company's record of this request/ },
      'a grant another manager gave before anything was checked, which a check would complete': { set: one => { one.b.when.list = () => { if (!one.b.rows[0]) return; delete one.b.when.list; return one.b.api('u-b', 'carol').access.grant(one.b.rows[0].request, one.b.view(one.b.rows[0]).terms, ''); }; }, sent: [['a ask', 'a record'], ['deliver']], states: [['asked'], ['pending']], why: /The request is not on both sides as it was made/ },
      'a grant another manager gave meanwhile, which a check would complete': { set: one => { one.b.when.check = () => { delete one.b.when.check; return one.b.api('u-b', 'carol').access.grant(one.b.rows[0].request, one.b.view(one.b.rows[0]).terms, ''); }; }, sent: [['a ask', 'a record', 'a check', 'a record'], ['deliver', 'check']], states: [['asked'], ['pending']], why: /no longer what you were shown/ },
      'terms that changed before the grant': { set: one => { one.b.when.grant = () => { one.b.rows[0].setup = 'moved'; }; }, sent: [['a ask', 'a record', 'a check', 'a record'], ['deliver', 'check', 'grant']], states: [['asked'], ['asked']], why: /no longer what you were shown/ },
      'a grant their server does not say it took': { set: one => { one.b.tell.granted = entry => ({ ...entry, state: 'asked' }); }, sent: [['a ask', 'a record', 'a check', 'a record'], ['deliver', 'check', 'grant']], states: [['asked'], ['granted']], why: /Their server did not say that it is granted/ },
      'no answer to a step': { wrap: api => ({ access: { ...api.access, ask: async (...given) => { await api.access.ask(...given); throw Object.assign(new Error('No answer'), { code: 'OUTCOME_UNKNOWN' }); } } }), sent: [['a ask'], []], states: [['asked'], []], why: /No answer came to one step, so it is not known whether it was done/ },
    };
    for (const [name, { set = () => {}, wrap, sent, states, why, rest }] of Object.entries(cases)) {
      const one = made({ wrap });
      await one.choose();
      set(one);
      one.clear();
      await press(one.page, 'give');
      assert.deepEqual([one.sent(), one.states()], [sent, states], `${name} did not end it where it should`);
      await stopped(one, why, rest);
      // Nothing is tried again by itself: the page reads what stands, and sends no more.
      one.clear();
      await one.page.load(); await one.page.load();
      assert.deepEqual(one.sent(), [[], []], `${name}: something was sent again`);
    }
    // A sign-in that is gone or another by the time of the yes: nothing is sent at all.
    const late = made();
    await late.choose();
    signedIn['https://b.example'].signIn = null;
    late.clear();
    await press(late.page, 'give');
    assert.deepEqual([late.sent(), late.states()], [[[], []], [[], []]]);
    assert.match(said(late.page, 'note'), /can no longer give access for both companies at once\. Nothing was sent/);
    // Two servers of which neither says where it is reached have no yes for both.
    const apart = made({ address: '' });
    apart.b.address = '';
    const lone = serverOf('s-b', '', { 'u-b': { id: 'b', title: 'B' } });
    lone.managers.add(2); signedIn['https://b.example'].server = lone;
    await apart.choose();
    assert.ok(has(apart.page, 'ask') && !has(apart.page, 'give'));
    console.log('PASS anything that is not as shown ends it where it is: what was done stays a request like any other, and nothing is tried again');
  }
}
console.log('access: ok');
