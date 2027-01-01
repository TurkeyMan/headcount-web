// What the page's address can name inside a company, and what the addresses of the client before this one named.
// The address of the page is "#/<company>/<path>": the path names one thing, as "ticket/T-12", "chat/C-5",
// "chat/C-5/812" for one post of a chat, "chat/@ada", "kb/<slug>", "pr/<owner>/<name>/<number>" or "decision/D-7".
// Only ids and slugs are read from an address or put into one, never words anyone wrote.

const ID = /^[\w@:.~-]{1,200}$/, NUMBER = /^\d{1,15}$/;
const KINDS = new Set(['chat', 'ticket', 'kb', 'pr', 'decision', 'cost', 'limits', 'stopped', 'notices']);

/**
 * The thing a path names: "chat/C-5/812" gives { address: 'chat/C-5', post: '812' }, and `post` is null where none is
 * named. Gives null for no path, and { unknown: true } for one that names nothing the page can open.
 */
export function thingIn(path) {
  if (!path) return null;
  let kind, rest;
  try { [kind, ...rest] = path.split('/').map(decodeURIComponent); } catch { return { unknown: true }; }
  if (!KINDS.has(kind) || !rest.length || !rest.every(part => ID.test(part))) return { unknown: true };
  if (kind === 'pr') return rest.length === 3 && NUMBER.test(rest[2]) ? { address: `pr/${rest[0]}/${rest[1]}#${rest[2]}`, post: null } : { unknown: true };
  if (kind === 'chat' && rest.length === 2) return NUMBER.test(rest[1]) && rest[0][0] !== '@' ? { address: 'chat/' + rest[0], post: rest[1] } : { unknown: true };
  return rest.length === 1 ? { address: kind + '/' + rest[0], post: null } : { unknown: true };
}

/** The path that names a thing, and one post of it if `post` is given: what thingIn reads back. Null for what no address can name. */
export function pathOf(address, post = null) {
  const cut = String(address).indexOf('/'), kind = String(address).slice(0, cut), id = String(address).slice(cut + 1);
  if (kind === 'pr') {
    const [, owner, name, number] = /^([^/#]+)\/([^/#]+)#(\d+)$/.exec(id) ?? [];
    return number && ID.test(owner) && ID.test(name) && NUMBER.test(number) ? `pr/${owner}/${name}/${number}` : null;
  }
  if (!KINDS.has(kind) || !ID.test(id)) return null;
  return `${kind}/${id}` + (kind === 'chat' && id[0] !== '@' && post != null && NUMBER.test(String(post)) ? '/' + post : '');
}

// Looked up by a word of the address, which anyone may have written: so in maps, which have nothing but what is put in them.
const OLD_LISTS = new Map([['team', 'team'], ['graveyard', 'team'], ['conversations', 'chats'], ['tickets', 'tickets'], ['kb', 'knowledge'], ['decisions', 'attention']]);
const OLD_PAGES = new Map([['inbox', ['notices', 'all']], ['stoppages', ['stopped', 'all']], ['burn', ['cost', 'all']]]);

/**
 * What an address of the earlier client named, from its fragment: { address, post } for a thing, as "#/tickets/T-12"
 * or "#/conversations/C-5/message/812"; { mode } for one of its lists, as "#/tickets"; null where it named only the
 * company, or a page that has no place of its own here.
 */
export function fromOld(fragment) {
  let section, id, tab, more;
  try { [section, id, tab, more] = String(fragment ?? '').replace(/^#\/?/, '').split('/').map(decodeURIComponent); } catch { return null; }
  const thing = (...parts) => { const named = thingIn(parts.map(encodeURIComponent).join('/')); return named?.address ? named : null; };
  const named = OLD_PAGES.has(section) ? thing(...OLD_PAGES.get(section))
    : !id ? null
    : section === 'team' || section === 'graveyard' ? thing('chat', '@' + id)
    : section === 'conversations' ? /^C-\d+$/.test(id) ? tab === 'message' && more ? thing('chat', id, more) ?? thing('chat', id) : thing('chat', id) : null
    : section === 'tickets' ? /^T-\d+$/.test(id) ? thing('ticket', id) : null
    : section === 'kb' ? thing('kb', id)
    : null;
  return named ?? (OLD_LISTS.has(section) ? { mode: OLD_LISTS.get(section) } : null);
}

/**
 * Where the server led here from an address of the earlier client, it says which in `was`: "/c/<id>/" for one of a
 * company, "/" for one that named none. Gives { company: id | null }; and null where the page's `search` has no
 * `was`, or another form than these two. Anyone can write a link, so nothing else is taken from it.
 */
export function cameFrom(search) {
  const was = new URLSearchParams(search).get('was');
  if (was === '/') return { company: null };
  const [, id] = /^\/c\/([^/]+)\/$/.exec(was ?? '') ?? [];
  if (!id) return null;
  try { return { company: decodeURIComponent(id) }; } catch { return null; }
}
