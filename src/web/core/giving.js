// Giving two companies access to each other with one yes, by a person who manages both and is signed in to each.
//
// Otherwise one company asks and a manager of the other grants. Who manages both is shown everything once and says yes
// once, and the servers are then told what they are told otherwise, each under its own sign-in: asked at the one, laid
// before the other, checked both ways where there are two servers, granted at the other. Before the yes both are only
// read. After it every step has to come out as was shown, and the first that does not ends it: what was done by then is
// a request like any other, for a manager to decide about. Nothing is tried twice.
//
// A side is one company as its own managers are answered, under one sign-in: { list(), record(request), check(request,
// terms, by), grant(request, terms, name) }, with ask({ to, permissions, name }) for the company that asks and
// deliver(record) for the other. Each gives what the server answered and throws what it refused. Whoever makes a side
// sees to it that nothing goes out under another sign-in than it was made with.

const OVER = ['refused', 'withdrawn', 'lapsed', 'ended'], CHAT = { ours: ['chat'], theirs: ['chat'] };
const sameCompany = (one, pin) => one?.server === pin.server && one?.company === pin.company;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const between = (list, peer) => list.access.filter(one => sameCompany(one?.peer, peer));
const addressOf = told => typeof told?.address === 'string' ? told.address : '';
const messages = count => `${count} ${count === 1 ? 'message' : 'messages'}`;

/** How much written in one company waits for the other, by what its server says of its chats. Null where that is not said for certain: it is never taken for nothing. */
function held(list, peer) {
  if (!Array.isArray(list.chats)) return null;
  const counts = list.chats.filter(one => one?.certain === true && sameCompany(one, peer)).map(one => one.waiting);
  return counts.every(count => Number.isSafeInteger(count) && count >= 0) ? counts.reduce((sum, count) => sum + count, 0) : null;
}

/**
 * What both servers say of the two companies before anything is asked: { us, them, addresses, waits }. `us` and `them`
 * are each company by the IDs of its server and its own. `addresses` are what each server says others reach it at,
 * { here, there } with "" for none, and null for two companies of one server. `waits` is how much written in each
 * waits for the other, { here, there }.
 *
 * them: the other company as it was chosen. us: this one where it is known beforehand, which the server then has to
 * confirm. Null where this person cannot give access for both: a server answers as it answers no manager, or as
 * another than the one chosen; something is between the two already, on either side; neither of two servers can be
 * reached; or a count is not known.
 */
export async function facts(here, there, { them, us = null }) {
  const mine = await here.list(), theirs = await there.list();
  const own = { server: mine?.server, company: mine?.company }, other = { server: them.server, company: them.company };
  if (typeof own.server !== 'string' || !own.server || typeof own.company !== 'string' || !own.company || (us && !sameCompany(own, us))) return null;
  if (!sameCompany(theirs, other) || sameCompany(own, other) || !Array.isArray(mine.access) || !Array.isArray(theirs.access)) return null;
  if ([...between(mine, other), ...between(theirs, own)].some(one => !OVER.includes(one.state))) return null;
  const addresses = own.server === other.server ? null : { here: addressOf(mine), there: addressOf(theirs) };
  if (addresses && !addresses.here && !addresses.there) return null;
  const waits = { here: held(mine, other), there: held(theirs, own) };
  return waits.here === null || waits.there === null ? null : { us: own, them: other, addresses, waits };
}

/**
 * The request as it has to be on a side until it is granted: new, of the other company, for chat both ways, and good
 * until the time it was made with. `checked` says how far this yes has brought it between two servers: false before
 * its own check of the other side, when nobody may have checked it or begun to set it up by hand, and true after.
 * Null on one server, where there is nothing to check.
 */
const fresh = (one, request, direction, peer, deadline, checked) => one?.request === request && one.direction === direction && one.state === 'asked' && !one.crossed && sameCompany(one.peer, peer)
  && same([one.permissions?.ours, one.permissions?.theirs], [CHAT.ours, CHAT.theirs]) && typeof one.terms === 'string' && typeof one.deadline === 'string' && one.deadline === deadline
  && (checked === null || (checked ? one.identity === 'checked' : one.identity !== 'checked' && !one.code && !one.code_until));

class Differs extends Error {}
const differs = what => { throw new Differs(what); };

/**
 * The person said yes to what was `shown`, which is what facts() gave. title: what the other company is called. host:
 * what the person calls its server. name: what this company calls the other.
 *
 * Gives what came of it:
 * { state: 'given', request }: granted. Whether it is in use is the servers' to say.
 * { state: 'anew', now }: the servers say something else than was shown. Nothing was sent; `now` is to be shown.
 * { state: 'gone' }: this person can no longer give access for both. Nothing was sent.
 * { state: 'stopped', why, began, request, error }: a step did not come out as shown. `began` says whether anything was
 * sent, `request` which request was made where that is known, `why` the reason in words, and `error` what was thrown.
 */
export async function give(here, there, shown, { name = '', title = 'Their company', host = 'their server' } = {}) {
  const { us, them, addresses, waits } = shown, far = Boolean(addresses), untouched = far ? false : null;
  let request = null, began = false;
  try {
    // Both servers are read again, as before the person was asked: what they say has to be what was shown.
    const now = await facts(here, there, { us, them }).catch(() => null);
    if (!now) return { state: 'gone' };
    if (!same(now, shown)) return { state: 'anew', now };

    began = true;
    const asked = await here.ask({ to: { server: them.server, company: them.company }, permissions: CHAT, ...(name ? { name } : {}) });
    request = typeof asked?.access?.request === 'string' && asked.access.request ? asked.access.request : null;
    if (!request) differs('The server did not say which request it made.');
    // Only a request made by this yes is granted with it. One that was there already is somebody else's, and waits as it did.
    const deadline = asked.access.deadline;
    if (asked.again !== false || !fresh(asked.access, request, 'asked', them, deadline, untouched) || Boolean(asked.access.local) === far) differs('There was a request between the two already, or the server made another than was asked for.');
    if (far) {
      const ours = await here.record(request);
      // What is laid before them names the address this server gave for itself, as was shown, or it is not laid before them.
      if (!fits(ours, us, them) || addressOf(ours.self) !== addresses.here) differs("This server's record of the request is not of the company you chose, or names another address than you were shown.");
      if ((await there.deliver(ours.record))?.delivered !== true) differs(`${title} has asked your company for the same, and that request goes first.`);
    }
    // The request lies with both now, and has to be on each side as it was made: nobody has checked it, granted it or
    // changed it meanwhile. What waits for it either way cannot grow from here on, and has to be what was shown.
    const mine = (await here.list())?.access?.find?.(one => one?.request === request), theirs = (await there.list())?.access?.find?.(one => one?.request === request);
    if (!fresh(mine, request, 'asked', them, deadline, untouched) || mine.terms !== asked.access.terms || !fresh(theirs, request, 'received', us, deadline, untouched)) differs('The request is not on both sides as it was made.');
    if (mine.waiting !== waits.here || theirs.waiting !== waits.there) differs('What waits to be sent is no longer what you were shown.');
    let terms = theirs.terms;
    if (far) {
      // Each server is told who the other is by the other's own record, read under the sign-in to it. The address in a
      // record has to be the one that server gave for itself before: no record leads anywhere else.
      const told = await there.record(request);
      if (!fits(told, them, us) || addressOf(told.self) !== addresses.there) differs(`What ${host} keeps of this request is not of these two companies, or names another address than you were shown.`);
      const checked = (await here.check(request, mine.terms, { record: told.record, address: addresses.there }))?.access;
      if (!fresh(checked, request, 'asked', them, deadline, true)) differs('Your server did not take their company for checked.');
      const ours = await here.record(request);
      if (!fits(ours, us, them) || addressOf(ours.self) !== addresses.here) differs("This server's record of the request names another address than you were shown.");
      const known = (await there.check(request, terms, { record: ours.record, address: addresses.here }))?.access;
      if (!fresh(known, request, 'received', us, deadline, true)) differs('Their server did not take your company for checked.');
      terms = known.terms;
    }
    // Granted is what their server says it is: on one server it is in use with that, between two once they have met.
    const granted = (await there.grant(request, terms, ''))?.access;
    if (granted?.request !== request || !['granted', 'active'].includes(granted.state)) differs('Their server did not say that it is granted.');
    return { state: 'given', request };
  } catch (error) {
    const why = error instanceof Differs ? error.message : error?.code === 'OUTCOME_UNKNOWN' ? 'No answer came to one step, so it is not known whether it was done.' : `${error?.message || 'Something went wrong'}.`.replace(/\.\.$/, '.');
    return { state: 'stopped', why, began, request, error };
  }
}

/** Whether a record a server gave is of the two companies, each on its side. A record can say that they are; it never says who else to go to. */
function fits(told, self, other) {
  return typeof told?.record === 'string' && sameCompany(told.self, self) && sameCompany(told.other, other);
}

/** How the two servers meet, as a person is told it. Each address is what that server says of itself. */
export function routeSaid({ here, there }) {
  return [there ? `Their server says that others reach it at ${there}: yours connects there.` : 'Their server has no address that others can reach.',
    here ? `Yours says that others reach it at ${here}: theirs connects there.` : 'Yours has no address that others can reach.'].join(' ');
}

/** What giving access sends at once, each way by itself. title: what the other company is called. */
export function waitingSaid({ here, there }, title) {
  const waiting = (count, whose, forWhom) => count ? `${messages(count)} written in ${whose} ${count === 1 ? 'waits' : 'wait'} for ${forWhom}` : null;
  const release = [waiting(here, 'your company', title), waiting(there, title, 'yours')].filter(Boolean);
  return release.length ? `${release.join(', and ')}. Giving access sends ${here + there === 1 ? 'it' : 'them'} at once.` : 'Nothing written in either company waits for it.';
}
