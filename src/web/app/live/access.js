// Access between this company and others, for whoever manages it, as the settings window draws it. One company asks,
// a manager of the other grants or refuses, and either ends it: the same steps whether the two are on one server or on
// two. Between two servers each side also has to know the other for who it is. Where the person is signed in to both
// in this browser, the page carries the request over and reads each server's own record of it under those sign-ins, so
// nothing is copied by hand. Otherwise the request goes as a text, and each manager tells the other a code.
//
// Whoever manages both companies, and is signed in to each, is shown all of it once and says yes once for both.
//
// Nothing is sent before the person has seen what is asked and of whom, and a grant names exactly what was shown: if
// that changed meanwhile, the server refuses and the page shows the request anew. What Serve refuses is said in its words.
import { facts, give, routeSaid, waitingSaid } from '../../core/giving.js';
import { Unbound } from './connections.js';

const OPEN = ['asked', 'pending', 'granted', 'active'], CHAT = { ours: ['chat'], theirs: ['chat'] };
// How soon the page is read again: while something is under way, and otherwise. And how long the companies of other servers are good for.
const FAST_MS = 3000, SLOW_MS = 15_000, KNOWN_MS = 60_000, SHOWN_OVER_MS = 30 * 24 * 3600_000;
const CHANGED = 'The request is no longer what you were shown. It is shown anew below: look at it again.';
const ANEW = 'Something is no longer as you were shown, and nothing was sent. It is shown anew below: look at it again.';
const hour = iso => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const day = iso => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const messages = count => `${count} ${count === 1 ? 'message' : 'messages'}`;

/**
 * api: the company's named API. ownId: the ID the open company has on its server. here: what the server of the page
 * goes by, for a person. others: the other companies of this server that the person can open, each { id, name, uid }.
 * reach: the other servers the person is signed in to (see connections.js); without it nothing is carried from here.
 * beside(company): another company of this server as its own managers are answered, under the person's sign-in here
 * (see sidesHere in connections.js); without it nobody gives access for two companies of this server at once.
 * app: the desktop app, where a page reaches no other server and the app carries for it: { several(), ask(), check(request) }.
 * several() says whether other servers are in use. ask() has the person choose a company of one of them and asks it;
 * check(request) checks the other side of a request. Each tells only whether something was done.
 */
export function accessPage(api, { ownId = null, here = 'this server', others = [], reach = null, beside = null, app = null, clock = () => Date.now() } = {}) {
  // said: what Serve last told. known: the companies of other servers, and when they were asked. step: what the person is in the middle of.
  // note: what stopped the last thing, until the next is begun. looking: the request that is shown whatever its state.
  let said = null, offered = null, known = { at: -Infinity, companies: [], twice: [] }, step = null, note = null, looking = null;
  const all = () => said?.access ?? [], open = () => all().filter(one => OPEN.includes(one.state)), found = request => all().find(one => one.request === request) ?? null;
  const load = async () => {
    said = await api.access.list();
    if (reach && clock() - known.at > KNOWN_MS) known = { at: clock(), ...await reach.list().catch(() => ({ companies: [], twice: [] })) };
    // What a step was about may be over by now, or another's.
    if (step?.request && !OPEN.includes(found(step.request)?.state)) step = null;
    if (step?.kind === 'check') undo(step);
  };

  const far = one => !one.local, misses = (one, what) => (one.missing ?? []).includes(what);
  const titleOf = one => one.peer.title || one.name || 'A company';
  const called = one => one.peer.title ? `${one.peer.title}${one.peer.id ? ` (${one.peer.id})` : ''}` : 'Not known yet';
  /** The connection of the person's to the company a request is with: only one that goes by both its IDs. */
  const wayTo = one => far(one) ? known.companies.find(to => to.server.id === one.peer.server && to.company.uid === one.peer.company) ?? null : null;
  const where = one => one.local ? here : wayTo(one)?.host ?? (one.peer.address || 'another server');
  const idsOf = one => [...(one.peer.company ? ['Company ID ' + one.peer.company] : []), ...(far(one) && one.peer.server ? ['Server ID ' + one.peer.server] : [])];
  const allows = one => { const ours = one.permissions?.ours ?? [], theirs = one.permissions?.theirs ?? []; return ours.includes('chat') && theirs.includes('chat') && ours.length + theirs.length === 2
    ? 'Chat, both ways: the people of each company can write to those of the other.' : `Yours may: ${ours.join(', ') || 'nothing'}. Theirs may: ${theirs.join(', ') || 'nothing'}.`; };
  const releases = (count, when) => count ? `${messages(count)} written here ${count === 1 ? 'waits' : 'wait'} for it, and ${count === 1 ? 'is' : 'are'} sent at once ${when}.` : 'Nothing written here waits for it.';
  const sameCompany = (one, server, company) => one.server === server && one.company === company;

  function stands(one) {
    const by = one.ended_by === 'the other company' ? ' by them' : one.ended_by === 'another request' ? ', for another request between the two' : !one.ended_by || one.ended_by === 'time' ? '' : ' by @' + one.ended_by;
    if (!OPEN.includes(one.state)) return `${{ refused: 'Refused', withdrawn: 'Withdrawn', lapsed: 'Not answered in time' }[one.state] ?? 'Ended'}${one.state === 'lapsed' ? '' : by}${one.ended_at ? ', ' + day(one.ended_at) : ''}`;
    const told = one.state === 'active' ? misses(one, 'live') ? 'In use here. Their server has still to say the same.' : 'In use'
      : one.direction === 'received' ? one.state === 'asked' ? 'Asks for access. Not answered yet.'
        : one.state === 'pending' ? `Granted${one.granted_by ? ' by @' + one.granted_by : ''}, but it is not known yet who asks${one.code_until ? `. That has to be checked by ${hour(one.code_until)}` : ''}.`
        : misses(one, 'their_check') ? 'Granted. Waiting for their manager to check your company.' : 'Granted. It begins when the two servers next meet.'
      : misses(one, 'grant') ? misses(one, 'check') ? 'Asked. Their company is not checked yet.' : 'Asked. Waiting for a manager of theirs to grant it.'
      : misses(one, 'check') ? 'Granted there. It begins once you have checked their company.'
      : misses(one, 'their_check') ? 'Granted there. Waiting for their manager to check your company.' : 'Granted there. It begins when the two servers next meet.';
    return [told, one.crossed ? 'They have asked for the same themselves.' : null, one.trouble].filter(Boolean).join(' ');
  }

  /** A change whose answer never came is not repeated blindly: what stands is read again, and the person is told to look. */
  async function sure(change) {
    try { return await change; } catch (error) {
      if (error?.code !== 'OUTCOME_UNKNOWN') throw error;
      note = 'No answer came to that. What stands is shown below: look before you do it again.';
      return null;
    }
  }

  // ── carrying a request, and reading the other server's record of it ──

  const own = () => ({ server: said.server, company: said.company }), pinOf = to => ({ server: to.server.id, company: to.company.uid });
  /** Whether a record a server gave is of the two companies that were chosen, each on its side. A record can say that they are; it never says who else to go to. */
  const fits = (told, self, other) => typeof told?.record === 'string' && sameCompany(told.self ?? {}, self.server, self.company) && sameCompany(told.other ?? {}, other.server, other.company);
  /**
   * What the other company's server keeps of a request, read there under the person's sign-in: { record, address }, the
   * address being the one other servers reach it at, or "". A request of this company's own is first laid before the
   * other, which changes nothing where it lies already. Null where the other has asked for the same and that goes first.
   */
  async function readThere(one, to) {
    const there = reach.at(to);
    if (one.direction === 'asked') {
      const ours = await api.access.record(one.request);
      if (!fits(ours, own(), pinOf(to))) throw new Error(`This server's record of the request is not of the company you chose. Nothing was sent to ${to.host}.`);
      if (!(await there.deliver(ours.record)).delivered) return null;
    }
    const theirs = await there.record(one.request);
    if (!fits(theirs, pinOf(to), own())) throw new Error(`What ${to.host} keeps of this request is not of these two companies. Nothing was checked.`);
    return { record: theirs.record, address: typeof theirs.self.address === 'string' ? theirs.self.address : '' };
  }
  /** Says to this server who the other side is. `terms` are those of the request as it was shown, which go along. */
  async function check(request, terms, by) {
    try { await sure(api.access.check(request, terms, by)); } catch (error) {
      if (error?.code !== 'changed') throw error;
      note = CHANGED;
    }
    step = null;
  }
  /**
   * What was read at the other server stands to be approved only as it was read: for the request as it was then, between
   * the same two companies, and while the sign-in it was read under is the one held. Where any of that is no longer so,
   * the step ends and the person is told: they begin the check again, and see what is read then. Says whether it ended.
   */
  function undo(checking) {
    const current = step === checking, held = reach.at(checking.to).bound(), one = found(checking.request), pin = pinOf(checking.to);
    if (current && held && one?.terms === checking.terms && sameCompany(own(), checking.own.server, checking.own.company) && sameCompany(one.peer, pin.server, pin.company)) return false;
    // A sign-in that changed ends it, and the servers are asked anew who is signed in. A panel that stood there from before says only that it is old.
    if (current) { step = null; if (!held) known.at = -Infinity; }
    note = current && !held ? new Unbound(checking.to.host).message : CHANGED;
    return true;
  }
  /** The person approved what was read at the other server. The check names the request as it was when that was read, and nothing newer. */
  async function approve(checking) {
    note = null;
    if (!undo(checking)) await check(checking.request, checking.terms, { record: checking.record, address: checking.address });
  }
  /** Begins the check of a request over the person's sign-in to the other server. The address found there is theirs to approve first. */
  async function toCheck(one, to) {
    note = null; looking = one.request;
    try {
      const theirs = await readThere(one, to);
      if (!theirs) { step = null; note = `${titleOf(one)} has asked your company for the same, and that request goes first. Answer it here.`; return; }
      step = { kind: 'check', request: one.request, terms: one.terms, own: own(), to, ...theirs };
    } catch (error) {
      step = null;
      // A sign-in that changed ends it, and the servers are asked anew who is signed in. Anything else ends it too: the request stands as it did, and is shown.
      if (error instanceof Unbound) known.at = -Infinity;
      note = error instanceof Unbound ? error.message : `${error.message} The request stands as before.`;
    }
  }

  async function ask() {
    const { to, ids, name } = step;
    note = null;
    const got = await sure(api.access.ask({ to: to ? { server: to.here ? said.server : to.server.id, company: to.company.uid } : ids, permissions: CHAT, ...(name ? { name } : {}) }));
    step = null;
    if (!got) return;
    looking = got.access.request;
    // On this server the request lies before the other company by now. To another it is carried, where the person chose a connection to it.
    if (!far(got.access) || !to || to.here) return;
    await toCheck(got.access, to);
    // With no address to approve there is nothing more to ask the person: the other server connects to this one.
    if (step?.kind === 'check' && !step.address) await approve(step);
  }

  // ── giving: one yes for both companies, by who manages both (see core/giving.js) ──

  const sideOf = to => to.here ? beside?.(to.company) ?? null : reach?.at(to) ?? null;
  /** Begins asking a company that was chosen: as its manager too, where the person is one. Both servers are read for that, and nothing is sent. */
  async function begin(to, name) {
    note = null;
    const side = sideOf(to), shown = side ? await facts(api.access, side, { them: to.here ? { server: said.server, company: to.company.uid } : pinOf(to) }).catch(() => null) : null;
    step = shown ? { kind: 'give', to, name, side, shown } : { kind: 'ask', to, ids: null, name };
  }
  /** The person said yes. What comes of it is told as it is: nothing is said to be in use that the server does not say is. */
  async function yes() {
    const giving = step, { to, side, name } = giving;
    if (giving.busy) return;
    giving.busy = true; note = null;
    const came = await give(api.access, side, giving.shown, { name, title: to.company.name, host: to.host }).finally(() => { giving.busy = false; });
    if (step !== giving) return;
    step = came.state === 'anew' ? { ...giving, shown: came.now } : null;
    if (came.request) looking = came.request;
    if (came.error instanceof Unbound) known.at = -Infinity;
    note = came.state === 'anew' ? ANEW
      : came.state === 'gone' ? 'By what the servers say now, you can no longer give access for both companies at once. Nothing was sent. Begin again to see what can be done.'
      : came.state === 'stopped' ? `${came.why} ${came.began ? 'It went no further. A request that was made by then is one like any other: what stands is shown below, for you to decide about.' : 'Nothing was sent.'}`
      // Between two servers it is in use once they have met. That is theirs to say, and is shown as they say it.
      : to.here ? null : 'Asked as your company and granted as theirs. It is in use as soon as the two servers have met: the state below says when.';
  }

  function givingPanel() {
    const { to, name, shown: { us, them, addresses, waits } } = step, theirs = to.company.name;
    return { title: `Give ${theirs} and your company access to each other`, about: 'You manage both companies and are signed in to each, so your one yes asks as yours and grants as theirs. Nothing is sent until then. Either company can end it at any time.', fields: [
      { key: 'give-company', label: 'Their company', kind: 'info', value: `${theirs} (${to.company.id})`, source: 'Company ID ' + them.company },
      { key: 'give-where', label: 'On', kind: 'info', value: to.here ? `${here}, as yours` : `${to.server.name ? to.server.name + ', ' : ''}${to.host}, which you are signed in to`, source: to.here ? null : 'Server ID ' + them.server },
      { key: 'give-yours', label: 'Your company', kind: 'info', value: `${ownId ?? us.company}, on ${here}`, source: 'Company ID ' + us.company },
      { key: 'give-for', label: 'Each may', kind: 'info', value: allows({ permissions: CHAT }) },
      ...(addresses ? [{ key: 'give-route', label: 'How the servers meet', kind: 'info', alert: true, value: routeSaid(addresses),
        source: 'Each address is what that server says of itself, read under your sign-in to it. It need not be the address you are signed in at. No other address is connected to.' }] : []),
      { key: 'give-waiting', label: 'On giving', kind: 'info', alert: waits.here + waits.there > 0, value: waitingSaid(waits, theirs) },
      { key: 'give-until', label: 'If it does not get through', kind: 'info', value: 'What was done by then stays as a request, which expires within 14 days.' },
      ...(name ? [{ key: 'give-name', label: 'You call it', kind: 'info', value: name, help: 'Its people are written to as @name:handle.' }] : []),
      { key: 'give', label: 'Give access', kind: 'action', button: 'Give access', primary: true, run: yes },
      { key: 'give-not', label: 'Leave it', help: 'Nothing is sent.', kind: 'action', button: 'Not now', run: () => { if (!step.busy) step = null; } }] };
  }

  const endOf = one => one.state === 'active' ? { label: 'End', confirm: `End the access between ${titleOf(one)} and your company? Nothing more is sent either way until one asks again and the other grants it. Their chats stay to be read.` }
    : one.direction === 'received' ? { label: 'Refuse', confirm: `Refuse ${titleOf(one)}? It is final: they would have to ask again.` }
    : { label: 'Withdraw', confirm: `Withdraw your request to ${titleOf(one)}? It is final: you would have to ask again.` };
  const end = one => sure(api.access.end(one.request));

  // ── what is drawn ──

  /** The companies that can be asked without an ID being typed: those of this server, and those of the servers the person is signed in to. */
  const choices = () => [...others.filter(one => one.uid && one.uid !== said?.company && !open().some(has => has.local && has.peer.company === one.uid)).map(one => ({ here: true, host: here, company: one })),
    ...known.companies.filter(to => !open().some(has => sameCompany(has.peer, to.server.id, to.company.uid)))];
  const keyOf = to => `${to.here ? '' : to.origin}\n${to.company.uid}`;

  function asking() {
    const { to, ids, name } = step;
    return { title: `Ask ${to ? to.company.name : 'a company'} for access`, about: 'Nothing is sent until you ask. A manager of theirs then grants or refuses it, and either company can end it at any time.', fields: [
      ...(to ? [{ key: 'ask-company', label: 'Their company', kind: 'info', value: `${to.company.name} (${to.company.id})` },
        { key: 'ask-where', label: 'On', kind: 'info', value: to.here ? `${here}, as yours` : `${to.server.name ? to.server.name + ', ' : ''}${to.host}, which you are signed in to` }]
        : [{ key: 'ask-company', label: 'Their company ID', kind: 'info', value: ids.company }, { key: 'ask-where', label: 'Their server ID', kind: 'info', value: ids.server || `${said.server} (this server)` }]),
      { key: 'ask-yours', label: 'Your company', kind: 'info', value: `${ownId ?? said.company}, on ${here}` },
      { key: 'ask-for', label: 'Asked for', kind: 'info', value: allows({ permissions: CHAT }) },
      ...(name ? [{ key: 'ask-name', label: 'You call it', kind: 'info', value: name, help: 'Its people are written to as @name:handle.' }] : []),
      ...(to && !to.here ? [{ key: 'ask-how', label: 'How it gets there', kind: 'info', value: `Under your sign-in to ${to.host}: the request is laid before them there, and what their server keeps of it is read for the check.` }]
        : to ? [] : [{ key: 'ask-how', label: 'How it gets there', kind: 'info', value: 'If that is another server, you hand the request to a manager of theirs as a text, which this page then gives you.' }]),
      { key: 'ask', label: 'Ask', kind: 'action', button: 'Ask', primary: true, run: ask },
      { key: 'ask-not', label: 'Leave it', kind: 'action', button: 'Not now', run: () => { step = null; } }] };
  }

  /** Everything about one request, with what the person can do about it now. */
  function panel(one) {
    const id = one.request, live = OPEN.includes(one.state), to = wayTo(one), checking = step?.kind === 'check' && step.request === id ? step : null;
    const toGrant = one.direction === 'received' && one.state === 'asked', unchecked = live && far(one) && misses(one, 'check');
    // A code can be entered once a setup by hand is under way, or the other side has granted without one.
    const byCode = unchecked && Boolean(one.code || one.code_until || (one.direction === 'asked' && !misses(one, 'grant')));
    const text = step?.kind === 'text' && step.request === id ? step.text : null;
    return { title: one.direction === 'received' ? `${titleOf(one)} asks for access` : `Your request to ${titleOf(one)}`,
      about: !live ? null : one.identity === 'checked' || one.local ? null : 'It is on another server, and what is said of it here is only its word until a manager of yours has checked it.', fields: [
      { key: 'request:' + id, label: 'Company', kind: 'info', value: called(one), source: idsOf(one).join(' · ') || null },
      { key: 'on:' + id, label: 'On', kind: 'info', value: one.local ? `${here}, as yours` : to ? `${to.server.name ? to.server.name + ', ' : ''}${to.host}, which you are signed in to` : 'Another server, which you are not signed in to here',
        source: far(one) && one.peer.address ? 'Other servers reach it at ' + one.peer.address : null },
      ...(live ? [{ key: 'who:' + id, label: 'Who it is', kind: 'info', value: one.local ? 'A company of this server' : one.identity === 'checked' ? 'Checked by a manager of yours' : 'Not checked' }] : []),
      { key: 'for:' + id, label: one.direction === 'received' ? 'It asks for' : 'Asked for', kind: 'info', value: allows(one) },
      { key: 'stands:' + id, label: 'State', kind: 'info', value: stands(one), source: live && one.state !== 'active' && one.deadline ? 'Good until ' + day(one.deadline) : null },
      ...(checking ? [
        { key: 'route:' + id, label: 'How the servers meet', kind: 'info', alert: true, value: checking.address ? `Their server says that others reach it at ${checking.address}. Yours then connects there, and nowhere else, for this request.`
          : `Their server has no address that others can reach, so it connects to yours${said.address ? ' at ' + said.address : ''}.`,
          source: `Read at ${checking.to.host} under your sign-in. Your server compares what theirs keeps of this request with what it holds itself.` },
        ...(one.state === 'pending' ? [{ key: 'completes:' + id, label: 'Mind', kind: 'info', alert: true, value: `${one.granted_by ? '@' + one.granted_by : 'A manager of yours'} has granted this already. Checking now completes that grant.` }] : []),
        { key: 'check:' + id, label: 'Check', help: checking.address ? 'Only if that address is theirs.' : null, kind: 'action', button: checking.address ? 'Approve and check' : 'Check', primary: true, run: () => approve(checking) },
        { key: 'check-not:' + id, label: 'Leave it', help: 'Nothing is checked. The request stays as it is.', kind: 'action', button: 'Not now', run: () => { step = null; } }]
        : unchecked && to ? [{ key: 'check:' + id, label: 'Check who it is', help: one.direction === 'asked' ? 'The request is laid before them there first, which changes nothing where it lies already.' : 'What their server keeps of this request is read there.',
          kind: 'action', button: `Check at ${to.host}…`, primary: !toGrant, run: () => toCheck(one, to) }]
        : unchecked && app?.several() ? [{ key: 'check:' + id, label: 'Check who it is', help: 'Over your sign-in to their server in this app, where you have one. The app asks you to confirm.',
          kind: 'action', button: 'Check over my sign-in…', primary: !toGrant, run: async () => { note = null; looking = id; if (!await app.check(id)) note = 'Nothing was checked. Where you are not signed in to their server in this app, ask their manager for the code.'; } }] : []),
      ...(one.code ? [{ key: 'code:' + id, label: 'Your code', help: `Tell it to their manager yourself, by a way you trust. They enter it on their page${one.code_until ? ' by ' + hour(one.code_until) : ''}.`, kind: 'info', copy: true, value: one.code }] : []),
      ...(byCode ? [{ key: 'their-code:' + id, label: 'Their code', help: 'Their page shows their manager a code. Ask them for it yourself, by a way you trust such as a call you make. Do not use one that reaches you unasked.', kind: 'form',
        add: { label: 'Check', fields: [{ key: 'code', label: 'Code', kind: 'text', placeholder: 'ABCD-EFGH-JKLM-NPQR' }], run: ({ code }) => check(id, one.terms, { code: (code ?? '').trim() }) } }] : []),
      ...(toGrant ? [{ key: 'releases:' + id, label: 'On granting', kind: 'info', value: releases(one.waiting, 'when access begins') },
        { key: 'grant:' + id, label: unchecked ? 'Grant, though not checked' : 'Grant', kind: 'form',
          help: unchecked ? 'Nothing passes yet. It starts an hour in which each manager tells the other the code their page shows, and it begins when both have.'
            : far(one) ? 'It begins when the two servers next meet. Until then you can still refuse it.' : 'It begins at once.',
          add: { label: 'Grant', fields: [{ key: 'name', label: 'Call it', kind: 'text', value: one.name || (one.peer.id && one.peer.id !== ownId && !open().some(has => has.name === one.peer.id) ? one.peer.id : ''), placeholder: 'As in @name:handle' }],
            async run({ name }) {
              note = null;
              try { await sure(api.access.grant(id, one.terms, (name ?? '').trim())); } catch (error) { if (error?.code !== 'changed') throw error; note = CHANGED; }
            } } }] : []),
      ...(live && far(one) ? text ? [{ key: 'text:' + id, label: 'As text', help: 'Give it to a manager of theirs, who opens it on this page of their company. It holds no secret, and allows nothing by itself.', kind: 'info', copy: true, value: text }]
        : [{ key: 'text:' + id, label: 'By hand', help: 'For a manager of theirs who is not signed in to both servers.', kind: 'action', button: 'Show it as text', run: async () => { step = { kind: 'text', request: id, text: (await api.access.text(id)).text }; } }] : []),
      ...(live ? [{ key: 'end:' + id, label: endOf(one).label, kind: 'action', button: endOf(one).label, danger: true, confirm: endOf(one).confirm, run: () => end(one) }] : []),
      ...(looking === id && !toGrant ? [{ key: 'close:' + id, label: 'Done here', kind: 'action', button: 'Close', run: () => { looking = null; if (step?.request === id) step = null; } }] : [])] };
  }

  function sections() {
    const now = open(), chats = said.chats ?? [], certain = chats.filter(one => one.certain === true), unsure = chats.filter(one => one.certain !== true);
    const over = all().filter(one => !OPEN.includes(one.state) && (!one.ended_at || clock() - Date.parse(one.ended_at) < SHOWN_OVER_MS)).reverse().slice(0, 10);
    // A request that waits for an answer here is always shown in full, and so is the one the person is at.
    const shown = all().filter(one => (one.direction === 'received' && one.state === 'asked') || one.request === looking || one.request === step?.request);
    const askFor = ({ company, server, name }) => { note = null; step = { kind: 'ask', to: null, ids: { company: (company ?? '').trim(), server: (server ?? '').trim() }, name: (name ?? '').trim() }; };
    return [
      ...(note ? [{ fields: [{ key: 'note', label: 'Mind', kind: 'info', alert: true, value: note }] }] : []),
      ...(step?.kind === 'ask' ? [asking()] : step?.kind === 'give' ? [givingPanel()] : []),
      ...shown.map(panel),
      { title: 'Companies with access', about: 'Each was asked for by a manager of one company and granted by a manager of the other. The people of a company here are written to as @name:handle.', fields: [
        { key: 'access', label: 'Companies', kind: 'table', columns: [['name', 'Called'], ['company', 'Company'], ['where', 'On'], ['stands', 'State'], ['waiting', 'Waiting here']],
          rows: () => now.map(one => ({ id: one.request, name: one.name || '', company: [called(one), ...idsOf(one)], where: where(one), stands: stands(one), waiting: one.waiting ? messages(one.waiting) : '' })),
          actions: row => [{ label: 'Open', run: () => { looking = row.id; } }, { ...endOf(found(row.id)), danger: true, run: () => end(found(row.id)) }],
          add: [{ label: 'Ask a company', none: 'You can open no other company, here or on another server you are signed in to. Ask one by its IDs.',
              fields: () => [{ key: 'to', label: 'Company', kind: 'choice', options: choices().map(to => ({ value: keyOf(to), label: `${to.company.name} · ${to.host}` })) }, { key: 'name', label: 'Call it', kind: 'text', placeholder: 'As in @name:handle' }],
              run({ to, name }) { const chosen = choices().find(one => keyOf(one) === to); if (!chosen) throw new Error('That company is no longer among those you can open. Choose again.'); return begin(chosen, (name ?? '').trim()); } },
            { label: 'Ask a company by its IDs', fields: [{ key: 'company', label: 'Their company ID', kind: 'text' }, { key: 'server', label: 'Their server ID', kind: 'text', placeholder: 'Empty for a company on this server' },
              { key: 'name', label: 'Call it', kind: 'text', placeholder: 'As in @name:handle' }], run: askFor },
            { label: 'Open a request given as text', fields: [{ key: 'text', label: 'The text you were given', kind: 'text' }],
              async run({ text }) { note = null; const got = await sure(api.access.open((text ?? '').trim())); if (got) looking = got.access.request; } }] },
        ...(app?.several() ? [{ key: 'ask-elsewhere', label: 'On another server', help: 'The app shows the companies you can open on the other servers you are signed in to, and asks you to confirm.',
          kind: 'action', button: 'Ask a company of another server…', run: async () => { note = null; await app.ask(); } }] : []),
        ...(known.twice.length ? [{ key: 'twice', label: 'Left out', kind: 'info', value: `${known.twice.join(' and ')} go by one server ID, so it cannot be told which is meant. Nothing is carried to either.` }] : [])] },
      { title: 'To be asked by its IDs', about: 'A manager of another company who cannot choose this one from a list needs these two to ask it. They are no secret.', fields: [
        { key: 'own-company', label: 'Company ID', kind: 'info', copy: true, value: said.company },
        { key: 'own-server', label: 'Server ID', kind: 'info', copy: true, value: said.server },
        { key: 'own-address', label: 'Other servers reach it at', kind: 'info', value: said.address || 'No address of its own: this server connects to the other one', source: said.address ? null : 'Two servers of which neither can be reached by the other can have no access' }] },
      ...(over.length ? [{ title: 'No longer in use', about: 'What was refused, withdrawn or ended of late. None of it comes back: a company asks again.', fields: [
        { key: 'over', label: 'Requests', kind: 'table', columns: [['name', 'Called'], ['company', 'Company'], ['stands', 'What became of it']],
          rows: () => over.map(one => ({ id: one.request, name: one.name || '', company: [called(one), ...idsOf(one)], stands: stands(one) })), actions: [] }] }] : []),
      ...(certain.length ? [{ title: 'Chats with other companies', about: 'How much the people of this company have written to each. Whose chats they are and what they say is not shown here. What waits is sent by itself, in the chat it was written in, once there is access.', fields: [
        { key: 'chats', label: 'Chats', kind: 'table', columns: [['name', 'Company'], ['chats', 'Chats'], ['waiting', 'Waiting'], ['paired', '']],
          rows: () => certain.map(one => ({ ...one, id: `${one.server}/${one.company}`, held: one.waiting, waiting: one.waiting ? `${messages(one.waiting)}, since ${day(one.since)}` : 'Nothing', paired: one.paired ? 'Has access' : 'No access' })),
          actions: row => row.paired === 'Has access' ? [] : [
            ...(now.some(one => sameCompany(one.peer, row.server, row.company)) ? [] : [{ label: 'Ask', run: () => askFor({ company: row.company, server: row.server === said.server ? '' : row.server, name: row.name }) }]),
            ...(row.held ? [{ label: 'Give up what waits', danger: true, confirm: `Give up the ${messages(row.held)} waiting for ${row.name}? ${row.held === 1 ? 'It is' : 'They are'} never sent, and whoever wrote ${row.held === 1 ? 'it' : 'them'} is told.`,
              run: () => sure(api.access.drop({ name: row.name, server: row.server, company: row.company })) }] : [])] }] }] : []),
      ...(unsure.length ? [{ title: 'Older chats with no company to ask', about: 'Chats from before companies had access to each other, with a company that cannot be told for certain now: another may have its name. Nothing of these is ever sent. What waits in them can only be given up.', fields: [
        { key: 'older', label: 'Chats', kind: 'table', columns: [['name', 'Was called'], ['chats', 'Chats'], ['waiting', 'Waiting']],
          rows: () => unsure.map(one => ({ ...one, id: 'older/' + one.name, held: one.waiting, waiting: one.waiting ? `${messages(one.waiting)}, since ${day(one.since)}` : 'Nothing' })),
          actions: row => !row.held ? [] : [{ label: 'Give up what waits', danger: true, confirm: `Give up the ${messages(row.held)} waiting under the name ${row.name}? ${row.held === 1 ? 'It is' : 'They are'} never sent, and whoever wrote ${row.held === 1 ? 'it' : 'them'} is told.`,
            run: () => sure(api.access.drop({ name: row.name })) }] }] }] : []),
    ];
  }

  return { id: 'access', scope: 'Company', title: 'Other companies', about: 'The companies this one has access to, and that have access to it. One asks, a manager of the other grants it, and either can end it.',
    load, sections: () => said ? sections() : [],
    mark: () => JSON.stringify([said, step, note, looking, known.companies.map(keyOf), known.twice]),
    /** Only a server that keeps access between companies has this, and only for who manages the company. */
    offered: () => offered ??= api.access.list().then(told => { said ??= told; return true; }, () => { offered = null; return false; }),
    /** Shows one request in full whatever its state, as for a notice about it. The setting to point at is `request:` and its ID. */
    look(request) { looking = request; },
    /** A request under way changes by what the other manager does and by the two servers meeting; one in use by what becomes of their server. */
    again: () => !said ? null : open().some(one => (one.missing ?? []).length) ? FAST_MS : SLOW_MS };
}
