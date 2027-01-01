// The navigator: what can be opened, one list per mode. Every row names an address and behaves as any link does.
// Rows are kept short so the lists stay usable when the company is large.
import { PLAIN, el, fill, keepTyping } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { showMenu } from '../ui/menu.js';
import { avatar, inHand, meter, modelBadge, skeleton, stateTone } from '../ui/parts.js';

export const MODES = [
  { id: 'attention', title: 'Attention', icon: 'attention' },
  { id: 'team', title: 'Team', icon: 'team' },
  { id: 'chats', title: 'Chats', icon: 'chats' },
  { id: 'tickets', title: 'Tickets', icon: 'tickets' },
  { id: 'knowledge', title: 'Knowledge', icon: 'knowledge' },
];
const KIND_WORD = { decision: 'Decision', help: 'Help', chat: 'Chat', failure: 'Failure', stop: 'Stopped', notice: 'Notice' };
const KIND_ICON = { decision: 'decision', help: 'attention', chat: 'chats', failure: 'session', stop: 'shield', notice: 'tickets' };
/** Ways to narrow the team: which states each keeps. */
const TEAM_FILTERS = [
  { id: 'all', title: 'All', keeps: () => true },
  { id: 'needs', title: 'Needs you', keeps: p => ['needs_input', 'flagged', 'failed'].includes(p.state) },
  { id: 'working', title: 'Working', keeps: p => p.state === 'working' },
  { id: 'idle', title: 'Idle', keeps: p => p.kind === 'agent' && !['needs_input', 'flagged', 'failed', 'working'].includes(p.state) },
];
const TICKET_FILTERS = [
  { id: 'open', title: 'Open', keeps: t => t.status !== 'done' },
  { id: 'mine', title: 'Mine', keeps: (t, me) => t.assignee === me },
  { id: 'all', title: 'All', keeps: () => true },
];
const SHOWN_RETIRED = 30;   // those who have retired, listed before "Show all"
const SHOWN_IN_HAND = 2;   // the tickets and pull requests named on a person's row before "+n"

const count = (n, quiet) => n ? el('span', { class: 'count' + (quiet ? ' quiet' : '') }, String(n)) : null;
const section = (title, n) => el('div', { class: 'section-title' }, title, count(n, true));
/** The button on a row that opens its menu: the same menu a right-click gives. */
const more = title => el('button', { class: 'icon-button more', 'aria-label': 'More for ' + title, dataset: { more: '' } }, icon('more'));

/**
 * The navigator in `root`. isOpen(address) says whether it is open in the workspace.
 * onOpen opens an address, onJump opens search, onAttention shows what waits, onLimits opens the accounts, onFull() gives what opens the limit of agents working at once, or null where the person may not change it, onImport(pool) brings a session into a pool, onHire adds an agent, onTicket makes a ticket, onChat starts a chat, onArticle writes an article, onWorker(pool) starts a worker on something. Gives { draw(mode) }.
 */
export function createNavigator(root, { sample, isOpen, onOpen, onJump, onAttention, onLimits, onImport, onFull = () => null, onHire = null, onTicket = null, onChat = null, onArticle = null, onWorker = null }) {
  // What the person has narrowed or folded, kept while the app is open.
  const view = { team: 'all', tickets: 'open', folded: new Set(), retired: false, retiredAll: false, concluded: false };
  let mode = 'attention';
  const draw = (next = mode) => { mode = next; drawNow(); };

  /** One row for one thing, on one line or two. lead: what stands before the text. trailing: what stands after. */
  const row = ({ address, lead, title, detail, trailing }) =>
    el('div', { class: 'row' + (detail ? ' tall' : '') + (isOpen(address) ? ' open' : ''), role: 'link', tabindex: '0', dataset: { address } },
      lead, el('span', { class: 'main' }, el('span', { class: 'title truncate' }, title), detail ? el('span', { class: 'detail truncate' }, detail) : null),
      el('span', { class: 'trailing' }, trailing, more(title)));
  const filters = (list, key, counted) => el('div', { class: 'filters', role: 'group' }, list.map(one =>
    el('button', { class: 'filter', 'aria-pressed': String(view[key] === one.id), onclick: () => { view[key] = one.id; drawNow(); } }, one.title, ' ', el('span', { class: 'n' }, String(counted(one))))));

  /**
   * A person's row, in two lines. The first: who, the model badge, and what they have in hand. The second: what they
   * are doing or why they are not. What is in hand opens on its own; the rest of the row opens the chat.
   */
  function personRow(p, depth, reports) {
    const hand = inHand(p, sample.pullOf).flat(), folded = view.folded.has(p.handle);
    return el('div', { class: 'row tall person' + (isOpen('chat/@' + p.handle) ? ' open' : ''), role: 'link', tabindex: '0', dataset: { address: 'chat/@' + p.handle } },
      Array.from({ length: depth }, () => el('span', { class: 'tree-indent' })),
      reports ? el('button', { class: 'fold-toggle', 'aria-expanded': String(!folded), 'aria-label': (folded ? 'Show' : 'Hide') + ` the ${reports} under ${p.name}`,
        onclick: event => { event.stopPropagation(); if (folded) view.folded.delete(p.handle); else view.folded.add(p.handle); drawNow(); } }, icon(folded ? 'forward' : 'down')) : el('span', { class: 'fold-toggle' }),
      avatar(p, { warmth: sample.warmthOf(p) }),
      el('span', { class: 'main' },
        el('span', { class: 'title-line' }, el('span', { class: 'title truncate' }, p.name), p.model ? modelBadge(sample.modelOf(p), { working: p.state === 'working' }) : null,
          folded ? el('span', { class: 'folded-count' }, '+' + reports) : null,
          el('span', { class: 'in-hand' }, hand.slice(0, SHOWN_IN_HAND), hand.length > SHOWN_IN_HAND ? el('span', { class: 'more-in-hand' }, '+' + (hand.length - SHOWN_IN_HAND)) : null)),
        el('span', { class: 'doing truncate ' + stateTone(p.state), title: p.doing ?? p.role }, p.doing ?? p.role)),
      el('span', { class: 'trailing' }, waiting(p), more(p.name)));
  }
  /** How much waits on the reader from a person, as a count that goes there: straight to the one thing, or to a choice among several. */
  function waiting(p) {
    const items = sample.waitingFrom(p.handle);
    if (!items.length) return null;
    const label = `${items.length} waiting on you from ${p.name}`;
    if (items.length === 1) return el('button', { class: 'count', 'aria-label': label, title: items[0].title, dataset: { address: items[0].address } }, '1');
    return el('button', { class: 'count', 'aria-label': label, title: label, 'aria-haspopup': 'menu', onclick: event => {
      event.stopPropagation();
      const at = event.currentTarget.getBoundingClientRect();
      showMenu(at.left, at.bottom + 4, items.map(item => ({ label: item.title, hint: KIND_WORD[item.kind], run: () => onOpen(item.address) })));
    } }, String(items.length));
  }
  /** The chats that were concluded, behind a line that unfolds; they are read when it does. */
  function concludedChats() {
    if (!sample.concluded) return null;
    const { rows, more, failed, read } = sample.concluded.now;
    return [el('button', { class: 'row role-row retired-row', 'aria-expanded': String(view.concluded), onclick: () => { view.concluded = !view.concluded; if (view.concluded) void sample.concluded.read(); drawNow(); } },
      el('span', { class: 'fold-toggle' }, icon(view.concluded ? 'down' : 'forward')), el('span', { class: 'title truncate' }, 'Concluded')),
      view.concluded ? [failed ? el('p', { class: 'quiet retired-note' }, 'These could not be read. Close and open this to try again.') : !read ? skeleton(70, 55) : !rows.length ? el('p', { class: 'quiet retired-note' }, 'None yet.') : null,
        rows.map(c => row({ address: 'chat/' + c.id, title: c.title, detail: c.last, lead: el('span', { class: 'kind' }, icon('chats')) })),
        more ? el('button', { class: 'row more-rows', onclick: () => void sample.concluded.read(true) }, 'Show more') : null] : null];
  }

  // Naming a new agent for a pool. What the company refuses is said under the name.
  // The form is made once and kept while it is open, so what is being typed outlives the list being drawn again.
  const poolForm = pool => view.form?.pool === pool.id ? view.form.node : (view.form = { pool: pool.id, node: makePoolForm(pool) }).node;
  const makePoolForm = pool => {
    const name = el('input', { class: 'field', ...PLAIN, placeholder: 'e.g. Ada', 'aria-label': 'What to call the new agent', maxlength: 80 }), says = el('span', { class: 'refused', role: 'alert' });
    const create = el('button', { class: 'button primary', type: 'submit' }, 'Add');
    return el('form', { class: 'pool-form', onsubmit: async event => {
      event.preventDefault();
      if (!name.value.trim()) return void name.focus();
      create.disabled = true; says.textContent = '';
      try { await sample.join(pool.id, name.value.trim()); view.adding = null; drawNow(); }
      catch (error) { says.textContent = error.message; create.disabled = false; name.focus(); }
    }, onkeydown: event => { if (event.key === 'Escape') { event.stopPropagation(); view.adding = null; drawNow(); } } },
      name, create,
      sample.imports?.offered ? el('button', { class: 'link', type: 'button', onclick: () => { view.adding = null; drawNow(); onImport(pool); } }, 'Import a session…') : null,
      onWorker ? el('button', { class: 'link', type: 'button', onclick: () => { view.adding = null; drawNow(); onWorker(pool.id); } }, 'Start one on something…') : null,
      says);
  };
  const everyoneUnder = handle => sample.people.filter(p => p.reportsTo === handle).flatMap(p => [p, ...everyoneUnder(p.handle)]);

  const lists = {
    attention: () => [
      section('Waiting on you', sample.attention.length),
      sample.attention.map(item => row({ address: item.address, title: item.title, detail: item.detail, lead: el('span', { class: 'kind ' + item.kind }, icon(KIND_ICON[item.kind])) })),
      // What was only sent to them stands apart from what waits on them.
      sample.unreadNotices == null ? null : [section('Sent to you'), row({ address: 'notices/all', title: 'Notices', detail: sample.unreadNotices ? null : 'All read', trailing: count(sample.unreadNotices < sample.MOST_UNREAD ? sample.unreadNotices : sample.MOST_UNREAD + '+'), lead: el('span', { class: 'kind' }, icon('attention')) })],
      sample.watch.cost ? [section('The company'), row({ address: 'cost/all', title: 'Cost', lead: el('span', { class: 'kind' }, icon('cost')) })] : null,
      sample.watch.fullness ? row({ address: 'limits/all', title: 'Limits over time', lead: el('span', { class: 'kind' }, icon('gauge')) }) : null,
      sample.watch.stopped ? row({ address: 'stopped/all', title: 'Stopped work', trailing: count(sample.stoppedWork, true), lead: el('span', { class: 'kind' }, icon('rest')) }) : null,
    ],
    team: () => {
      // The retired may be read only once they are asked for; how many there are is always known.
      const gone = sample.retiredCount ?? sample.retired?.length;
      if (view.retired) sample.readRetired?.();
      const everyone = everyoneUnder(sample.company.me.handle), keeps = TEAM_FILTERS.find(one => one.id === view.team).keeps;
      const branch = (p, depth) => { const reports = everyoneUnder(p.handle).length; return [personRow(p, depth, reports), ...(view.folded.has(p.handle) ? [] : tree(p.handle, depth + 1))]; };
      // Under one person, those who share a role stand together under its name, in the order of the roles.
      const tree = (handle, depth) => {
        // A pool is a role agents are added to as they are needed: it keeps its heading even when empty, with a way to add one.
        const roles = new Map(), pools = (sample.pools ?? []).filter(pool => pool.under === handle), poolOf = p => pools.find(pool => pool.id === p.pool);
        for (const p of sample.people.filter(p => p.reportsTo === handle).sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0))) { const name = poolOf(p)?.title ?? p.role; roles.set(name, [...(roles.get(name) ?? []), p]); }
        for (const pool of pools) if (!roles.has(pool.title)) roles.set(pool.title, []);
        return [...roles].flatMap(([role, holders]) => {
          const pool = pools.find(one => one.title === role);
          if (!pool && (roles.size < 2 || holders.length < 2)) return holders.flatMap(p => branch(p, depth));
          const key = `role:${handle}:${role}`, folded = view.folded.has(key);
          const heading = el('button', { class: 'row role-row', 'aria-expanded': String(!folded), onclick: () => { if (folded) view.folded.delete(key); else view.folded.add(key); drawNow(); } },
            Array.from({ length: depth }, () => el('span', { class: 'tree-indent' })), el('span', { class: 'fold-toggle' }, icon(folded ? 'forward' : 'down')),
            el('span', { class: 'title truncate' }, role), el('span', { class: 'count' }, String(holders.length)));
          if (!pool || !sample.join) return [heading, ...(folded ? [] : holders.flatMap(p => branch(p, depth + 1)))];
          const adding = view.adding === pool.id;
          return [el('div', { class: 'pool-row' }, heading, el('button', { class: 'pool-add', title: `Add an agent to ${role}`, 'aria-label': `Add an agent to ${role}`, onclick: () => { view.adding = adding ? null : pool.id; drawNow(); document.querySelector('.navigator .pool-form input')?.focus(); } }, icon('plus'))),
            adding ? poolForm(pool) : null,
            ...(folded ? [] : holders.flatMap(p => branch(p, depth + 1)))];
        });
      };
      return [filters(TEAM_FILTERS, 'team', one => everyone.filter(one.keeps).length),
        sample.ready && !everyone.length ? el('p', { class: 'no-one' }, 'No agents yet.') : null,
        // Narrowed, the team is a plain list; whole, it is drawn as who reports to whom.
        view.team === 'all' ? tree(sample.company.me.handle, 0) : everyone.filter(keeps).map(p => personRow(p, 0, 0)),
        // Those who have retired are kept out of the way under a heading of their own, shut until asked for.
        view.team === 'all' && gone ? [
          el('button', { class: 'row role-row retired-row', 'aria-expanded': String(view.retired), onclick: () => { view.retired = !view.retired; if (view.retired) sample.readRetired?.({ again: true }); drawNow(); } },
            el('span', { class: 'fold-toggle' }, icon(view.retired ? 'down' : 'forward')), el('span', { class: 'title truncate' }, 'Retired'), el('span', { class: 'count' }, String(gone))),
          // A company that has run for long has retired hundreds: the latest are shown, the rest on asking.
          view.retired ? [sample.retiredFailed ? el('p', { class: 'quiet retired-note' }, 'These could not be read. Close and open this to try again.') : !sample.retired.length ? skeleton(70, 55) : null, sample.retired.slice(0, view.retiredAll ? Infinity : SHOWN_RETIRED).map(p => personRow(p, 1, 0)),
            !view.retiredAll && sample.retired.length > SHOWN_RETIRED ? el('button', { class: 'row more-rows', onclick: () => { view.retiredAll = true; drawNow(); } }, `Show all ${sample.retired.length}`) : null] : null] : null];
    },
    chats: () => [
      sample.chats.length ? section('Groups') : null,
      sample.chats.map(c => row({ address: 'chat/' + c.id, title: c.title, detail: c.peer ? 'Another company · ' + c.last : c.last, trailing: count(c.unread), lead: el('span', { class: 'kind' }, icon('chats')) })),
      section('People'),
      sample.people.filter(p => p.handle !== sample.company.me.handle).map(p => row({ address: 'chat/@' + p.handle, title: p.name, lead: avatar(p, { warmth: sample.warmthOf(p) }), trailing: count(p.unread) })),
      concludedChats(),
    ],
    tickets: () => {
      const me = sample.company.me.handle, keeps = TICKET_FILTERS.find(one => one.id === view.tickets).keeps;
      return [filters(TICKET_FILTERS, 'tickets', one => sample.tickets.filter(t => one.keeps(t, me)).length),
        sample.tickets.filter(t => keeps(t, me)).map(t => row({ address: 'ticket/' + t.id, title: t.title, lead: el('span', { class: 'id' }, t.id),
          trailing: [el('span', { class: 'status ' + t.status.replace(' ', '-') }, t.status), t.assignee ? el('span', {}, '@' + t.assignee) : null] }))];
    },
    knowledge: () => [
      section('Articles'),
      sample.articles.map(a => row({ address: 'kb/' + a.slug, title: a.title, trailing: a.updated, lead: el('span', { class: 'kind' }, icon('knowledge')) })),
    ],
  };

  /** One account's limits: its name, then a bar for each. */
  const accountLimits = account => el('span', { class: 'account' }, el('span', { class: 'account-name truncate' }, account.name), account.windows.map(meter));

  function drawNow() {
    const scrolled = root.querySelector('.navigator-body')?.scrollTop ?? 0, first = sample.attention[0], raise = sample.full ? onFull() : null;
    if (!view.adding) view.form = null;
    keepTyping(root, () => fill(root,
      el('header', { class: 'navigator-head' }, el('h1', {}, MODES.find(one => one.id === mode).title),
        mode === 'team' && onHire && sample.hiring.offered ? el('button', { class: 'icon-button', 'aria-label': 'Add an agent', title: 'Add an agent', onclick: onHire }, icon('plus')) : null,
        mode === 'chats' && onChat ? el('button', { class: 'icon-button', 'aria-label': 'New chat', title: 'New chat', onclick: onChat }, icon('plus')) : null,
        mode === 'knowledge' && onArticle ? el('button', { class: 'icon-button', 'aria-label': 'New article', title: 'New article', onclick: onArticle }, icon('plus')) : null,
        mode === 'tickets' && onTicket ? el('button', { class: 'icon-button', 'aria-label': 'New ticket', title: 'New ticket', onclick: onTicket }, icon('plus')) : null,
        el('button', { class: 'icon-button', 'aria-label': 'Search or jump to', title: 'Search or jump to (Ctrl K)', onclick: onJump }, icon('search'))),
      // What waits on the person is in sight from every mode.
      mode !== 'attention' && first ? el('button', { class: 'attention-strip', onclick: onAttention }, icon('attention'),
        el('span', { class: 'main truncate' }, el('b', {}, `${sample.attention.length} waiting`), ' · ', first.title)) : null,
      el('div', { class: 'navigator-body scroll' }, lists[mode]()),
      // So is how much of each account is used, and that no more agents can start.
      sample.full ? el('div', { class: 'full', role: 'status', title: 'Those waiting start as others finish. The limit is for the whole server' + (raise ? '.' : ', and is set as max_agents in its headcount.conf or where it is started.') }, el('span', {}, el('b', {}, 'No free place'), ' · ', sample.full), raise ? el('button', { class: 'link', onclick: raise }, 'Change the limit') : null) : null,
      el('button', { class: 'limits', 'aria-label': 'Usage limits', onclick: onLimits }, sample.accounts.map(accountLimits)),
      sample.notice ? el('div', { class: 'sample-flag' }, sample.notice) : null));
    root.querySelector('.navigator-body').scrollTop = scrolled;
  }
  return { draw };
}
