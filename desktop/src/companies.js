// The companies of every server in use, for the one list at the company button. The app reads them itself, each
// server's through that server's own relay, and keeps them here. What another server has for the person is theirs with
// that server: no page is told any of it. A page may ask for the list to be shown, in a menu of the app's own, and no more.

/** How long what a server said is shown without its having said it again. */
const SHOWN_MS = 5 * 60_000;
const text = (value, most) => typeof value === 'string' && value.length > 0 && value.length <= most;
/** Words as a menu shows them: on Windows and Linux a menu takes "&" for the mark of a key. */
const plain = words => words.replace(/&/g, '&&');

/**
 * serving: the servers in use, by the host of their pages. Each is { host, relay } at least, the relay giving signedIn():
 * which sign-in it holds, a number that is another after each sign-in and sign-out, or null for none. read(of): asks a
 * server, with its own sign-in, who is signed in and which companies they may open: { person, server, companies }, where
 * `server` is the ID it gives itself or null, and `companies` are { id, name }. It throws where the server did not say.
 * called(of): { name, address }: what a server calls itself, '' for nothing, and the host and port the person approved.
 *
 * Gives { look(of), has(of), forget(host), list(from), still(chosen) }.
 * look asks a server, and keeps what it said for the sign-in it was asked with. What it fails to say, it has no longer.
 * forget drops what is kept of a host, and what is on its way.
 * list gives what the menu shows, the server of `from` first: [{ of, label, own, seen, companies }], with `companies` null
 * for a server that has nothing to show now: none is named for a sign-in that is over, or was not asked of late. `seen`
 * is what is kept of the server that the companies are from, or null: what a choice among them is held against.
 * still says whether a company chosen from the list, { of, seen, company }, may be gone to: see there.
 */
export function createCompanies({ serving, read, called, now = () => Date.now() }) {
  const known = new Map(), asked = new Map();
  const inUse = (of, turn) => serving.get(of.host) === of && of.relay.signedIn() === turn;
  const shown = of => { const has = known.get(of.host); return has && has.of === of && inUse(of, has.turn) && now() - has.at <= SHOWN_MS ? has : null; };
  const again = host => { const count = (asked.get(host) ?? 0) + 1; asked.set(host, count); return count; };

  async function look(of) {
    const turn = of.relay.signedIn(), mine = again(of.host);
    let said = null;
    if (turn !== null) try { said = await read(of); } catch { /* it has nothing to show */ }
    // An answer that comes after a later question, or after what was kept was dropped, says nothing.
    if (asked.get(of.host) !== mine) return;
    if (!said || !inUse(of, turn)) return void known.delete(of.host);
    known.set(of.host, { of, turn, at: now(), person: said.person, server: said.server,
      // The ID a company has for good is kept where the server gives one: the app needs it to ask that company for access.
      companies: said.companies.filter(one => text(one?.id, 200) && text(one.name, 200)).map(({ id, name, uid }) => ({ id, name, ...(text(uid, 200) ? { uid } : {}) })) });
  }

  /** What each server is called in the list: as it calls itself where no other here is called the same, else with the host and port the person approved. */
  function labels(all) {
    const of = new Map(all.map(one => [one, called(one)]));
    return new Map(all.map(one => {
      const { name, address } = of.get(one);
      return [one, !name ? address : all.some(other => other !== one && of.get(other).name === name) ? `${name} · ${address}` : name];
    }));
  }

  return {
    look,
    /** What is kept of a server for the sign-in it holds now: { turn, person, server, companies }, or null. For the app alone. */
    has: shown,
    forget(host) { known.delete(host); again(host); },
    list(from) {
      const all = [...serving.values()], label = labels(all);
      return [from, ...all.filter(one => one !== from)].filter(one => serving.get(one.host) === one).map(of => {
        const has = shown(of);
        return { of, label: label.get(of), own: of === from, seen: has, companies: has?.companies ?? null };
      });
    },
    /**
     * A choice was made in a list that may have stood open for a while. `seen` is what was kept of the server when the
     * list was made: what that server said to one person under one sign-in, and the company was named to them alone. The
     * choice holds only if the server is in use still with that sign-in, nothing kept of it since is of another server or
     * person, and it says again, asked now, that it is that server and that person, and that the company is theirs to
     * open. Where it says otherwise, what is kept of it is dropped.
     */
    async still({ of, seen, company }) {
      const same = has => has.person === seen.person && has.server === seen.server;
      /** Whether this is still the list's sign-in, and what is kept now, if anything, was said to the same person by the same server. */
      const holds = () => { const has = known.get(of.host); return inUse(of, seen.turn) && (!has || has.of === of && same(has)); };
      if (!seen || seen.of !== of || !holds() || !seen.companies.some(one => one.id === company)) return false;
      let said = null;
      try { said = await read(of); } catch { /* it does not say */ }
      if (!holds()) return false;
      if (!said || !same(said)) { known.delete(of.host); return false; }
      return said.companies.some(one => one?.id === company);
    },
  };
}

/**
 * The list as a menu, in the form Electron takes. listed: what list() gave. shown: the company the window shows. adds:
 * whether its page offers to add a company. choose(what) is told what was chosen: { company } of the window's own server,
 * { of, seen, company } of another, as list() gave them, { go: of } for a server that has nothing to show, or { act }: 'new', 'another',
 * 'sign-out' or 'leave'.
 */
export function menuOf(listed, { shown, adds, choose }) {
  const servers = listed.flatMap(({ of, label, own, seen, companies }) => [
    { label: plain(label), enabled: false },
    ...(companies ?? []).map(one => own ? { label: plain(one.name), type: 'checkbox', checked: one.id === shown, click: () => choose({ company: one.id }) }
      : { label: plain(one.name), click: () => choose({ of, seen, company: one.id }) }),
    // A server that names no company is still gone to: to sign in there, or to see what is the matter with it.
    ...(own || companies?.length ? [] : [{ label: 'Go to this server', click: () => choose({ go: of }) }]),
  ]);
  return [...servers, { type: 'separator' },
    ...(adds ? [{ label: 'New company…', click: () => choose({ act: 'new' }) }] : []),
    { label: 'Another server…', click: () => choose({ act: 'another' }) },
    { type: 'separator' },
    { label: 'Sign out', click: () => choose({ act: 'sign-out' }) },
    { label: 'Sign out and change server…', click: () => choose({ act: 'leave' }) }];
}
