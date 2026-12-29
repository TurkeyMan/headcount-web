// The companies this one may chat with, for whoever manages it, as the settings window draws them. Two companies are a
// pair once a manager of each has agreed: one invites and hands the invitation over, the other takes it up. Between two
// servers the manager who invited then enters a code that only the other one is shown, so that an invitation in the
// wrong hands pairs nobody. The invitation is a secret while it lasts: it is kept here only until it is handed over or
// over, and is never taken apart. What Serve refuses is said in its words.

const UNDER_WAY = ['invited', 'accepting', 'accepted', 'unconfirmed'];
const FAST_MS = 3000, SLOW_MS = 15_000;   // how soon the page is read again: while a pair is being made, and otherwise
const hour = iso => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const day = iso => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const messages = count => `${count} ${count === 1 ? 'message' : 'messages'}`;

/**
 * api: the company's named API. ownId: the ID the open company has on its server, which no pair may be called.
 */
export function pairsPage(api, { ownId = null, clock = () => Date.now() } = {}) {
  // said: what Serve last told. made: the invitation just made, until it is handed over. looked: one that was read and waits to be taken up.
  // lost: a pair invited whose invitation never arrived here, with the answer it was in.
  let said = null, offered = null, made = null, looked = null, lost = null;
  const load = async () => { said = await api.pairs.list(); };
  const open = () => (said?.pairs ?? []).filter(pair => pair.state !== 'ended');
  const sameCompany = (one, server, company) => one.server === server && one.company === company;
  /** What this company's people have waiting for a company, where it is certain which company that is. */
  const waitingFor = (server, company) => (said?.chats ?? []).find(one => one.certain === true && sameCompany(one, server, company)) ?? null;
  const waitingOf = pair => pair ? waitingFor(pair.peer.server, pair.peer.company) : null;
  /** The other company by what cannot be mistaken: the IDs it was invited by or is known by, as a name can be another's too. */
  const idsOf = pair => [...(pair.peer.company ? ['Company ID ' + pair.peer.company] : []), ...(pair.local || !pair.peer.server ? [] : ['Server ID ' + pair.peer.server]), ...(pair.address ? ['At ' + pair.address] : [])];
  const theirs = pair => pair.peer.title ? `${pair.peer.title} (${pair.peer.id})` : 'Not known yet';
  const releases = (chat, when) => chat?.waiting ? `${messages(chat.waiting)} written here ${chat.waiting === 1 ? 'waits' : 'wait'} for it, since ${day(chat.since)}. ${chat.waiting === 1 ? 'It is' : 'They are'} sent at once ${when}.` : 'Nothing written here waits for it.';

  const stands = pair => pair.pair === lost && pair.state === 'invited' ? 'Invited, but the invitation was lost on its way here and cannot be shown again. Withdraw it and invite once more.'
    : pair.state === 'invited' ? 'Invited. Waiting for a manager of theirs to take it up.'
    : pair.state === 'accepting' ? 'Their server has not answered yet. Take up the same invitation again.'
    : pair.state === 'accepted' ? 'Taken up. Waiting for you to enter their code.'
    : pair.state === 'unconfirmed' ? 'Waiting for their manager to enter your code.'
    : pair.trouble ? 'In use, but their server cannot be reached just now: ' + pair.trouble : 'In use';

  /**
   * A change whose answer never came is not left in doubt: the server is asked what stands, and `became(now)` tells by
   * that what came of the change. It gives what to go on with, or the words for what the person does next.
   */
  async function settled(change, became) {
    try { return await change; } catch (error) {
      if (error?.code !== 'OUTCOME_UNKNOWN') throw error;
      const now = await api.pairs.list().catch(() => null), came = now ? became(now) : 'the server does not say what stands. Look here again before you repeat it.';
      if (typeof came === 'string') throw new Error('No answer came, and ' + came);
      return came;
    }
  }
  const stateOf = (now, id) => now.pairs.find(pair => pair.pair === id)?.state ?? 'ended';

  async function invite({ company, server, name }) {
    const wanted = { company: (company ?? '').trim(), ...((server ?? '').trim() ? { server: server.trim() } : {}), ...((name ?? '').trim() ? { name: name.trim() } : {}) };
    const before = open().map(pair => pair.pair);
    // An invitation made with no answer stands on the server and its text is gone: the list then says so of it.
    const got = await settled(api.pairs.invite(wanted), now => {
      lost = now.pairs.find(pair => pair.state === 'invited' && pair.peer.company === wanted.company && !before.includes(pair.pair))?.pair ?? null;
      return lost ? null : 'no invitation was made. Invite again.';
    });
    if (!got) return;
    made = { pair: got.pair, name: wanted.name || 'the other company', text: got.invitation, until: got.until, far: Boolean(wanted.server) && wanted.server !== said?.server };
  }
  const giveUp = whose => settled(api.pairs.drop(whose), now => !now.chats.some(one => one.waiting && one.name === whose.name && (one.server ?? null) === (whose.server ?? null) && (one.company ?? null) === (whose.company ?? null))
    || 'they wait as before. Give them up again.');
  /** What is kept of a secret is dropped once it is of no use: handed over, taken up or over. */
  function forget() {
    if (made && (Date.parse(made.until) <= clock() || open().find(pair => pair.pair === made.pair)?.state !== 'invited')) made = null;
    if (looked && Date.parse(looked.until) <= clock()) looked = null;
  }
  const nameFor = from => from.id && from.id !== ownId && !open().some(pair => pair.name === from.id) ? from.id : '';

  function sections() {
    forget();
    const pairs = open(), chats = said?.chats ?? [], sure = chats.filter(one => one.certain === true), unsure = chats.filter(one => one.certain !== true);
    return [
      ...(made ? [{ title: `Invitation for ${made.name}`, about: `Give it to a manager of that company, by a way you trust: whoever holds it can take it up. It works once, until ${hour(made.until)}, and is not shown again.`
        + (made.far ? ' When they have taken it up, their page shows a code. Ask them for it and enter it here.' : ''), fields: [
        { key: 'invitation', label: 'Invitation', kind: 'info', copy: true, value: made.text },
        { key: 'made-releases', label: 'On pairing', kind: 'info', value: releases(waitingOf(pairs.find(pair => pair.pair === made.pair)), made.far ? 'when you have entered their code' : 'when they take it up') },
        { key: 'handed', label: 'When they have it', kind: 'action', button: 'Forget it here', run: () => { made = null; } }] }] : []),
      ...(looked ? [{ title: `Invitation from ${looked.from.title || 'a company'}`, about: looked.local ? 'From a company on this server.'
        : 'From a company on another server. This is what the invitation says of it: nothing is checked until their manager has entered your code.', fields: [
        { key: 'from', label: 'Company', kind: 'info', value: `${looked.from.title || 'Not named'}${looked.from.id ? ` (${looked.from.id})` : ''}` },
        { key: 'from-company', label: 'Company ID', kind: 'info', value: looked.from.company },
        ...(looked.local ? [] : [{ key: 'from-server', label: 'Server ID', kind: 'info', value: looked.from.server },
          { key: 'address', label: 'Your server connects to', help: 'To pair, and from then on to carry what is written both ways.', kind: 'info', value: looked.address }]),
        { key: 'until', label: 'Good until', kind: 'info', value: hour(looked.until) },
        { key: 'releases', label: 'On pairing', kind: 'info', value: releases(waitingFor(looked.from.server, looked.from.company), looked.local ? 'when you pair' : 'when their manager has entered your code') },
        { key: 'take', label: 'Pair with it', help: 'Its people are then written to as @name:handle. The name cannot be changed later, and a chat keeps the name it was begun under.', kind: 'form',
          add: { label: 'Pair', fields: [{ key: 'name', label: 'Call it', kind: 'text', value: nameFor(looked.from) }],
            async run({ name }) {
              await settled(api.pairs.accept({ invitation: looked.text, ...((name ?? '').trim() ? { name: name.trim() } : {}) }),
                now => ['unconfirmed', 'active'].includes(stateOf(now, looked.pair)) || 'the invitation is not taken up yet. Pair again: it is taken up only once.');
              looked = null;
            } } },
        { key: 'leave', label: 'Leave it', help: 'Nothing is taken up, and the invitation stays good until its time.', kind: 'action', button: 'Not now', run: () => { looked = null; } }] }] : []),
      ...pairs.filter(pair => pair.state === 'unconfirmed' && pair.code).map(pair => ({ title: `Tell ${pair.name} this code`, about: 'Tell it to the manager who invited you, who enters it within the hour. Until then nothing passes. Only you are shown it.', fields: [
        { key: 'code:' + pair.pair, label: 'Code', kind: 'info', copy: true, value: pair.code }] })),
      ...pairs.filter(pair => pair.state === 'accepted').map(pair => ({ title: `Confirm ${pair.name}`, about: `A server took up your invitation and says it is ${theirs(pair)}. That is only its word: another company can go by the same name. The IDs below are those you invited. Their manager is shown a code. Ask them for it yourself, by a way you trust such as a call you make, and enter it here within the hour. Do not use a code that reaches you unasked. If they have no code, somebody else took the invitation: withdraw it and invite again.`, fields: [
        { key: 'invited-company:' + pair.pair, label: 'Company ID', kind: 'info', value: pair.peer.company },
        { key: 'invited-server:' + pair.pair, label: 'Server ID', kind: 'info', value: pair.peer.server },
        ...(pair.address ? [{ key: 'invited-address:' + pair.pair, label: 'Their server is at', kind: 'info', value: pair.address }] : []),
        { key: 'confirm:' + pair.pair, label: 'Their code', kind: 'form', add: { label: 'Confirm', fields: [{ key: 'code', label: 'Code', kind: 'text', placeholder: 'ABCD-EFGH-JKLM' }],
          run: ({ code }) => settled(api.pairs.confirm(pair.pair, (code ?? '').trim()), now => stateOf(now, pair.pair) === 'active' || 'the pair is not confirmed. Enter their code again.') } },
        { key: 'releases:' + pair.pair, label: 'On pairing', kind: 'info', value: releases(waitingOf(pair), 'when you confirm') }] })),
      { title: 'Paired companies', about: 'To invite a company you need its two IDs, which a manager of it finds on this page of theirs. Its people are then written to as @name:handle.', fields: [
        { key: 'pairs', label: 'Pairs', kind: 'table', columns: [['name', 'Called'], ['company', 'Company'], ['where', 'On'], ['stands', 'State'], ['waiting', 'Waiting here']],
          rows: () => pairs.map(pair => ({ id: pair.pair, state: pair.state, name: pair.name, company: [theirs(pair), ...idsOf(pair)], where: pair.local ? 'this server' : 'another server', stands: stands(pair),
            waiting: waitingOf(pair)?.waiting ? messages(waitingOf(pair).waiting) : '' })),
          actions: row => [{ label: row.state === 'active' ? 'End' : 'Withdraw', danger: true, run: () => settled(api.pairs.end(row.id), now => stateOf(now, row.id) === 'ended' || 'it stands as before. Do that again.'),
            confirm: row.state === 'active' ? `End the pair with ${row.name}? Nothing more is sent either way until a manager of each agrees again. Their chats stay to be read.` : `Withdraw this? ${row.name} is not paired, and the invitation is over.` }],
          add: [{ label: 'Invite a company', fields: [{ key: 'company', label: 'Their company ID', kind: 'text' }, { key: 'server', label: 'Their server ID', kind: 'text', placeholder: 'Empty for a company on this server' },
              { key: 'name', label: 'Call it', kind: 'text', placeholder: 'As in @name:handle' }], run: invite },
            { label: 'Take up an invitation', fields: [{ key: 'invitation', label: 'The invitation you were given', kind: 'secret' }],
              async run({ invitation }) { const text = (invitation ?? '').trim(); looked = { ...(await api.pairs.read(text)).invitation, text }; } }] }] },
      { title: 'To be invited', about: 'A manager of the other company needs these two to invite this one. They are no secret.', fields: [
        { key: 'own-company', label: 'Company ID', kind: 'info', copy: true, value: said.company },
        { key: 'own-server', label: 'Server ID', kind: 'info', copy: true, value: said.server }] },
      ...(sure.length ? [{ title: 'Chats with other companies', about: 'How much the people of this company have written to each. Whose chats they are and what they say is not shown here. What waits is sent by itself, in the chat it was written in, once the two companies are paired.', fields: [
        { key: 'chats', label: 'Chats', kind: 'table', columns: [['name', 'Company'], ['chats', 'Chats'], ['waiting', 'Waiting'], ['paired', '']],
          rows: () => sure.map(one => ({ ...one, id: `${one.server}/${one.company}`, held: one.waiting, waiting: one.waiting ? `${messages(one.waiting)}, since ${day(one.since)}` : 'Nothing', paired: one.paired ? 'Paired' : 'Not paired' })),
          actions: row => row.paired === 'Paired' ? [] : [
            ...(pairs.some(pair => sameCompany(pair.peer, row.server, row.company)) ? [] : [{ label: 'Invite', run: () => invite({ company: row.company, server: row.server, name: row.name }) }]),
            ...(row.held ? [{ label: 'Give up what waits', danger: true, confirm: `Give up the ${messages(row.held)} waiting for ${row.name}? ${row.held === 1 ? 'It is' : 'They are'} never sent, and whoever wrote ${row.held === 1 ? 'it' : 'them'} is told.`,
              run: () => giveUp({ name: row.name, server: row.server, company: row.company }) }] : [])] }] }] : []),
      ...(unsure.length ? [{ title: 'Older chats with no company to pair', about: 'Chats from before companies were paired, with a company that cannot be told for certain now: another may have its name. Pairing sends nothing of these. What waits in them can only be given up.', fields: [
        { key: 'older', label: 'Chats', kind: 'table', columns: [['name', 'Was called'], ['chats', 'Chats'], ['waiting', 'Waiting']],
          rows: () => unsure.map(one => ({ ...one, id: 'older/' + one.name, held: one.waiting, waiting: one.waiting ? `${messages(one.waiting)}, since ${day(one.since)}` : 'Nothing' })),
          actions: row => !row.held ? [] : [{ label: 'Give up what waits', danger: true, confirm: `Give up the ${messages(row.held)} waiting under the name ${row.name}? ${row.held === 1 ? 'It is' : 'They are'} never sent, and whoever wrote ${row.held === 1 ? 'it' : 'them'} is told.`,
            run: () => giveUp({ name: row.name }) }] }] }] : []),
    ];
  }

  return { id: 'pairs', scope: 'Company', title: 'Other companies', about: 'The companies this one may chat with. A manager of each has to agree first, and either can end it.',
    load, sections: () => said ? sections() : [],
    mark: () => { forget(); return JSON.stringify([said, made?.pair, looked?.pair, lost]); },
    /** Only a server that pairs companies has this, and only for who manages the company. */
    offered: () => offered ??= api.pairs.list().then(told => { said ??= told; return true; }, () => { offered = null; return false; }),
    /** A pair being made changes by what the other manager does, and one in use by what becomes of their server. */
    again: () => !said ? null : open().some(pair => UNDER_WAY.includes(pair.state)) ? FAST_MS : SLOW_MS };
}
