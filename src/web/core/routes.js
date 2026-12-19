/** Where things live in the client: the hash route for a reference, a member or a conversation. */

/** The route segments of a location hash, decoded: "#/team/sam/chat" gives ["team", "sam", "chat"]. */
export const hashParts = hash => String(hash || '').replace(/^#\/?/, '').split('/').map(decodeURIComponent);

/** The route a reference opens: @handle, D-n, T-n, C-n, C-n:m (one post) or kb:slug. */
export const refHref = ref => ref[0] === '@' ? '#/team/' + ref.slice(1)
  : /^D-\d+$/.test(ref) ? '#/decisions'
  : ref.startsWith('T-') ? '#/tickets/' + ref
  : ref.startsWith('C-') ? '#/conversations/' + ref.replace(':', '/message/')
  : '#/kb/' + ref.slice(3);

/** A deleted worker leaves the tombstone @deleted-worker-<id>; it names no person and has no page. */
export const isDeletedRef = ref => /^@deleted-worker-\d+$/.test(ref || '');

export const isConversationId = id => /^C-[1-9]\d*$/.test(id || '');

/** The full page of a message destination: a worker's activity or a conversation. */
export const destinationRoute = destination => destination.kind === 'worker'
  ? '#/team/' + encodeURIComponent(destination.id) + '/activity'
  : '#/conversations/' + destination.id;

/** The route that opens a message destination in a pane beside the others. */
export const paneRoute = destination => destination.kind === 'worker'
  ? '#/team/' + encodeURIComponent(destination.id) + '/pane'
  : '#/conversations/' + destination.id + '/pane';
