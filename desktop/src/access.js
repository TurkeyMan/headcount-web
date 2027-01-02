// Asking a company of another server for access, and checking who asks, where one person is signed in to both servers
// in this app. A page of one server is told nothing of another, so the app does this itself: it shows the companies to
// choose from, asks the person to confirm each step in a box of its own, and makes the few calls there are, each to
// the server it belongs to and through that server's own relay. A page only starts it, and is told only whether
// something was done: what came of it, it reads from its own server.
//
// Whatever the person chose is held to throughout: the window, each server and its sign-in, and the two companies. A
// record a server gives can say that it is of those two; it never leads anywhere else. No address in a record is
// connected to.

const CHAT = { ours: ['chat'], theirs: ['chat'] }, OPEN = ['asked', 'pending', 'granted', 'active'];
const sameSide = (side, pin) => side?.server === pin.server && side?.company === pin.company;
/** Whether a record a server gave is of the two companies that were chosen, each on its side. */
const fits = (told, self, other) => typeof told?.record === 'string' && sameSide(told.self, self) && sameSide(told.other, other);
const enc = encodeURIComponent;

/**
 * serving: the servers in use, by the host of their pages, each { host, relay } with relay.signedIn(). seen(of): what the
 * app keeps of a server for the sign-in it holds now, { turn, person, server, companies: [{ id, name, uid }] }, or null.
 * still(chosen): whether a server says again that it is that server with that person and that company; see companies.js.
 * It asks that server, so it comes only after the person has confirmed what is to be done.
 * ask(of, person, path, body): asks a server through its relay as that person, a POST where there is a body; gives what
 * it answered, and throws its refusal with its `code`. called(of): the host and port the person approved for a server.
 *
 * Gives { ask(flow), check(flow, request) }, each true where something was done and false where nothing was. A flow is
 * { from, company, bound(), pick(choices), confirm({ message, detail, button }), say({ message, detail }) }: the server
 * and the company of the window that asked, whether that window is still what it was, and how the person chooses,
 * confirms and is told something, in the app's own menus and boxes. What the other server refuses is said there, and
 * not to the page.
 */
export function createAccess({ serving, seen, still, ask, called }) {
  /** The other servers the person is signed in to, each by the ID it gives itself. One whose ID another here has too is left out: it cannot be told which is meant. */
  function others(from) {
    const all = [...serving.values()].map(of => ({ of, has: seen(of) })).filter(one => one.has?.server);
    const once = id => all.filter(one => one.has.server === id).length === 1;
    return all.filter(one => one.of !== from && once(one.has.server));
  }
  /** What a flow holds to: its window, and each server still in use under the sign-in it was begun with. */
  const holds = (flow, turns) => flow.bound() && turns.every(([of, turn]) => serving.get(of.host) === of && of.relay.signedIn() === turn);
  const route = (their, title, mine) => their ? `${title}'s server says that others reach it at ${their}. Yours then connects there, and nowhere else, for this request.`
    : `${title}'s server has no address that others can reach, so it connects to yours${mine ? ' at ' + mine : ''}.`;

  /**
   * Checks the other side of a request of `from`'s company over the person's sign-in to the server `to`, where the
   * company `theirs` is. `one` is the request as this server lists it for its managers. A request this company made is
   * first laid before the other, which changes nothing where it lies already.
   */
  async function over(flow, { one, own, person, to, theirs, turns, address }) {
    const path = `/api/company/${enc(flow.company)}/access`, there = `/api/company/${enc(theirs.id)}/access`, title = theirs.name;
    const pins = [{ server: own.server, company: own.company }, { server: to.has.server, company: theirs.uid }];
    if (one.direction === 'asked') {
      const ours = await ask(flow.from, person, `${path}/${enc(one.request)}`);
      if (!fits(ours, pins[0], pins[1]) || !holds(flow, turns)) return;
      if ((await ask(to.of, to.has.person, `${there}/deliver`, { record: ours.record }))?.delivered !== true || !holds(flow, turns)) return;
    }
    const told = await ask(to.of, to.has.person, `${there}/${enc(one.request)}`);
    if (!fits(told, pins[1], pins[0]) || !holds(flow, turns)) return;
    const their = typeof told.self.address === 'string' ? told.self.address : '';
    // The way the two servers meet is the person's to approve, unless the other only connects to this one.
    if (their || one.direction === 'received') {
      const completes = one.state === 'pending' ? '\n\nA manager of yours has granted this already. Checking now completes that grant.' : '';
      if (!await flow.confirm({ message: `Check ${title} for this request?`, detail: route(their, title, address) + completes, button: their ? 'Approve and check' : 'Check' }) || !holds(flow, turns)) return;
    }
    // A request that is no longer what was shown is refused there. The page then shows it anew.
    await ask(flow.from, person, `${path}/check`, { request: one.request, terms: one.terms, record: told.record, address: their }).catch(error => { if (error?.code !== 'changed') throw error; });
  }

  /** Does the part that asks the servers. What stops it is said by the app: it may be the other server's words, which are not the page's to hear. */
  const carried = (flow, act) => act().then(() => true, async error => { await flow.say({ message: 'That did not go through', detail: String(error?.message ?? 'The server did not answer.').slice(0, 500) }); return true; });

  return {
    async ask(flow) {
      const mine = seen(flow.from), own = mine?.companies.find(one => one.id === flow.company);
      if (!mine?.server || !own?.uid) return false;
      const choices = others(flow.from).flatMap(to => to.has.companies.filter(one => one.uid).map(theirs => ({ to, theirs, label: theirs.name, under: called(to.of) })));
      if (!choices.length) return flow.say({ message: 'No company to ask', detail: 'The app knows of no company that you can open on another server just now. Go to that server from the list of companies first, or ask a company by its IDs.' }).then(() => false);
      const chosen = await flow.pick(choices);
      if (!chosen || !choices.includes(chosen)) return false;
      const { to, theirs } = chosen, turns = [[flow.from, mine.turn], [to.of, to.has.turn]];
      if (!holds(flow, turns)) return false;
      const detail = [`Your company: ${own.name}, on ${called(flow.from)}`, `Their company: ${theirs.name}, on ${called(to.of)}`, 'Asked for: chat, both ways', '',
        `The request is laid before them under your sign-in to ${called(to.of)}, and what their server keeps of it is read there. A manager of theirs then grants or refuses it.`].join('\n');
      if (!await flow.confirm({ message: `Ask ${theirs.name} for access?`, detail, button: 'Ask' }) || !holds(flow, turns)) return false;
      // Confirmed, each server is asked again who is signed in and whether the company is theirs, as the list and the
      // question may have stood open for a while: this one first, and the other only where this one still holds.
      if (!await still({ of: flow.from, seen: mine, company: flow.company }) || !holds(flow, turns)) return false;
      if (!await still({ of: to.of, seen: to.has, company: theirs.id }) || !holds(flow, turns)) return false;
      return carried(flow, async () => {
        const made = await ask(flow.from, mine.person, `/api/company/${enc(flow.company)}/access/ask`, { to: { server: to.has.server, company: theirs.uid }, permissions: CHAT });
        const one = made?.access;
        if (!one || one.local || !sameSide(one.peer, { server: to.has.server, company: theirs.uid }) || !holds(flow, turns)) return;
        const list = await ask(flow.from, mine.person, `/api/company/${enc(flow.company)}/access`);
        if (!holds(flow, turns)) return;
        await over(flow, { one, own: { server: mine.server, company: own.uid }, person: mine.person, to, theirs, turns, address: typeof list?.address === 'string' ? list.address : '' });
      });
    },
    async check(flow, request) {
      const mine = seen(flow.from), own = mine?.companies.find(one => one.id === flow.company);
      if (!mine?.server || !own?.uid || typeof request !== 'string' || !/^[0-9a-f-]{36}$/.test(request)) return false;
      // The ID only says which of this company's own requests is meant. Its server says whether there is such a one for its managers, still to be checked.
      const list = await ask(flow.from, mine.person, `/api/company/${enc(flow.company)}/access`).catch(() => null);
      const one = list?.server === mine.server && list.company === own.uid && Array.isArray(list.access) ? list.access.find(each => each?.request === request) : null;
      if (!one || one.local || !OPEN.includes(one.state) || !(one.missing ?? []).includes('check')) return false;
      const to = others(flow.from).find(each => each.has.server === one.peer?.server), theirs = to?.has.companies.find(each => each.uid === one.peer.company);
      if (!theirs) return false;
      const turns = [[flow.from, mine.turn], [to.of, to.has.turn]];
      // Nothing is asked of the other server before the person has said so, here.
      if (!await flow.confirm({ message: `Check ${theirs.name} over your sign-in to ${called(to.of)}?`, button: 'Read it',
        detail: `This request names ${theirs.name}, a company you can open on ${called(to.of)}. What that server keeps of the request is read there under your sign-in, and your server compares it with what it holds.` }) || !holds(flow, turns)) return false;
      if (!await still({ of: to.of, seen: to.has, company: theirs.id }) || !holds(flow, turns)) return false;
      return carried(flow, () => over(flow, { one, own: { server: mine.server, company: own.uid }, person: mine.person, to, theirs, turns, address: typeof list.address === 'string' ? list.address : '' }));
    },
  };
}
