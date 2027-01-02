// A company read from Serve, in the shape the interface draws from: the same shape as the sample company.
// It follows the company's shared state, its tickets and its chats, and turns what Serve gives into that shape;
// `revision` counts the changes, so what shows the company can draw again.
import { createKnowledgeSearch } from '../../core/knowledge-search.js';
import { ago, resetsAt, when } from '../../core/format.js';
import { handleFromName, restLine, startLine, STATE_LABEL, WAIT_WHY } from '../../core/staff.js';
import { createStore } from '../ui/store.js';
import { fullnessOf } from './fullness.js';
import { answered, followed, lacks, pullId, pullLabel, pullName, pullShape } from './pull.js';
import { stoppedOf } from './stopped.js';
import { burnScope, costOf, spendOf } from './spend.js';

const bare = handle => handle ? handle.replace(/^@/, '') : null;
const statusWord = status => status.replace(/_/g, ' ');

/** The address a reference such as "T-425", "@riley", "C-88", "C-88:412" (one post of it), "kb:deploy-process" or "D-14" opens. */
export const addressOfRef = ref => ref[0] === '@' ? 'chat/' + ref : ref.startsWith('T-') ? 'ticket/' + ref : ref.startsWith('C-') ? 'chat/' + ref.split(':')[0]
  : ref.startsWith('D-') ? 'decision/' + ref : ref.startsWith('kb:') ? 'kb/' + ref.slice(3) : ref;

// What a model is drawn with: its maker gives the colour, its family the sign. Both are read from its name.
const SIGNS = ['fable', 'opus', 'sonnet', 'haiku', 'astra', 'sol', 'terra', 'luna', 'carbon', 'neon', 'hydrogen'];
const MAKER_OF_RUNTIME = { claude: 'anthropic', codex: 'openai', gemini: 'google' };
const makerOf = (name, runtime) => /claude|fable|opus|sonnet|haiku/.test(name) ? 'anthropic' : /gpt|codex|astra|sol\b|terra|luna/.test(name) ? 'openai'
  : /gemini|carbon|neon|hydrogen/.test(name) ? 'google' : MAKER_OF_RUNTIME[runtime] ?? 'anthropic';

const WARMTH = { warm: 'warm', cold: 'cold', likely_warm: 'unsure', unknown: 'unknown' };
const MAKERS = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini' };   // whose models agents can run on
const WINDOW_SHORT = { '5-hour': '5h', Weekly: 'wk', 'Weekly, Opus': 'wk Opus', 'Weekly, Sonnet': 'wk Sonnet' };
const VERDICT = { pass: 'approved', changes_requested: 'changes' };

// Claude tells what Fable used against a limit of Fable's own. On a Max plan that limit is half the weekly one and is taken
// from it, so each point of Fable's is half a point of the week. Anthropic does not send this with the figures.
const FABLE_OF_WEEK = 0.5;
// The two limits reset at one moment, yet the times told for it have been seen about a second apart, as 05:59:59.983Z
// and 06:00:00.983Z. Up to a minute apart they are taken as one moment; further apart they are two.
const RESET_TOGETHER_MS = 60_000;
const sameTime = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) <= RESET_TOGETHER_MS;
/** The two limits of an account that one bar can show together, where it has both and they reset together: { week, fable }, or null. */
const fablePair = windows => {
  const week = windows.find(w => w.key === 'claude:seven_day'), fable = windows.find(w => /^claude:model:.*fable/i.test(w.key ?? ''));
  return week?.used_pct != null && fable?.used_pct != null && sameTime(week.resets_at, fable.resets_at) ? { week, fable } : null;
};
/**
 * How much of the weekly limit Fable used, in points of that limit and never more than was used of it. Null where that
 * cannot be worked out: where the two limits are not both told and resetting together, or on any plan but the one Serve
 * tells as `max`. A plan told by another name, be it one of Max, is not known to keep the half.
 */
const fableOfWeek = (windows, plan) => {
  const pair = plan === 'max' ? fablePair(windows) : null;
  return pair ? Math.max(0, Math.min(pair.week.used_pct, pair.fable.used_pct * FABLE_OF_WEEK)) : null;
};

/** The prompt an agent was given, by its headings, in the order it reads them: [{ title, note, text }]. */
function promptParts(prompt) {
  if (!prompt) return [];
  const parts = [];
  for (const line of prompt.split('\n')) {
    const heading = /^#{1,2}\s+(.+)$/.exec(line);
    if (heading || !parts.length) parts.push({ title: heading ? heading[1] : 'Opening', lines: [] });
    if (!heading) parts.at(-1).lines.push(line);
  }
  return parts.map(part => ({ title: part.title, text: part.lines.join('\n').trim() })).filter(part => part.text || part.title !== 'Opening')
    .map(part => ({ ...part, note: part.text ? `${part.text.split(/\s+/).length} words` : 'a heading only' }));
}

/** How strong a model is among its maker's, by its name: the strongest first in a list, then the newest of each kind. */
const STRENGTH = [/mythos|fable/, /opus|ultra|\bpro\b|-pro/, /sonnet|codex|gpt-[\d.]+$|gemini-[\d.]+$/, /haiku|flash|\bmini\b/, /\blite\b|\bnano\b/];   // whole words: "gemini" is not "mini"
const VARIANT = ['max', 'xhigh', 'high', 'medium', 'low', 'minimal'];
function strength(id) {
  const name = id.toLowerCase(), last = STRENGTH.findLastIndex(kind => kind.test(name));
  return last < 0 ? 2.5 : STRENGTH.length - last;
}
/** Orders two models strongest first: by kind, then the newer version, then the variant that thinks harder ("-high" before "-low"). */
export function byStrength(a, b) {
  const version = id => Number(/\d+(\.\d+)?/.exec(id)?.[0] ?? 0);
  const variant = id => { const at = VARIANT.findIndex(word => new RegExp(`(^|[^a-z])${word}([^a-z]|$)`).test(id.toLowerCase())); return at < 0 ? VARIANT.indexOf('medium') : at; };
  return strength(b.id) - strength(a.id) || version(b.id) - version(a.id) || variant(a.id) - variant(b.id) || a.id.localeCompare(b.id);
}

/** How far the badge fills for an effort, on its scale of four. */
const EFFORT_FILL = { minimal: 1, low: 1, medium: 2, high: 3, xhigh: 4, max: 4 };

// A provider can move an agent to another model by itself. What Serve tells of that is read here and nowhere else:
// { from, to, by, reason, text, detail, lasts }, on the agent as `model_moved` and as an entry of that kind in the record
// of its session. `text` says it in the server's words and `detail` is what the provider said, if anything. The server
// does not always know which model it was moved from, and then `from` is null.
const movedOf = given => given && typeof given.to === 'string' && given.to && (given.from == null || typeof given.from === 'string') && given.from !== given.to
  ? { from: given.from || null, to: given.to, by: given.by ?? null, reason: given.reason ?? null, text: given.text ?? '', detail: given.detail ?? null, lasts: given.lasts === 'turn' ? 'turn' : 'session' } : null;
// A provider's safeguards can stop a session, which then waits for a person. What Serve tells of that is read here and
// nowhere else: { provider, kind, message, link, at, doing, session }, on the agent as `provider_stop` and, for those who
// answer to the reader, with `staff` in the state's `provider_stops`. What the provider said is its own words and stays
// plain text; its link is kept only where it is an https address.
const wordOf = given => typeof given === 'string' && given.trim() ? given.trim() : null;
// What Serve tells of a change of model that waits on an agent: what it will really run on, { name, runtime, account,
// effort }, each null where it is left to a default. Null where nothing waits.
const IN_A_TURN = ['working', 'pausing'];
const DEFAULT_MODEL = 'Default model';   // what stands for the model where the change leaves it to the account it goes to
const pendingOf = given => given && typeof given === 'object' ? { name: wordOf(given.name), runtime: wordOf(given.runtime), account: wordOf(given.account), effort: wordOf(given.effort) } : null;
function httpsOf(given) { try { return new URL(given).protocol === 'https:' ? given.trim() : null; } catch { return null; } }
function stopOf(given) {
  const told = given && typeof given === 'object' ? given : {}, provider = wordOf(told.provider), doing = told.doing;
  return { provider, says: 'Stopped by ' + (provider ?? 'its provider'), kind: wordOf(told.kind), message: wordOf(told.message), link: httpsOf(told.link), at: wordOf(told.at), session: wordOf(told.session),
    doing: wordOf(doing) ?? (doing && typeof doing === 'object' ? wordOf([doing.ticket, doing.title].filter(one => typeof one === 'string').join(' ')) : null) };
}
/** An entry of a session's record as the views take it. One that tells of such a move stands where it happened, as text. */
function entryOf(entry) {
  const moved = entry.kind === 'model_moved' ? movedOf(entry) : null;
  return moved ? { ...entry, kind: 'text', text: entry.text ?? '', moved } : { ...entry, text: entry.text ?? '' };
}

/** A live value seen through `shape`: the same notices, the value turned into what a view draws. */
function shaped(source, shape) {
  let from, made;
  return {
    get value() { if (source.value === undefined) return undefined; if (from !== source.value) { from = source.value; made = shape(from); } return made; },
    get error() { return source.error; },
    get loaded() { return source.loaded; },
    subscribe: listener => source.subscribe(() => listener()),
    refresh: () => source.refresh?.(),
  };
}

/**
 * client: a company client from the core (see core/client.js). name: what the company is called. memory: { read(key),
 * write(key, value) }, what this device keeps for the person in this company. files: the files of the
 * server's computer, where that is this one, else null: folders(person, session) gives those a session works in, and
 * reveal(person, session, path) shows a file inside one in its folder and says whether it is there.
 * Gives the company, and `stop()` to end its reading.
 */
export function createLiveCompany({ client, name, memory, files = null }) {
  const revision = createStore(0);
  const state = client.watch.state(), ticketPage = client.watch.tickets({}), chatPage = client.watch.conversations({ mode: 'mine', status: 'open' });
  // The articles changed most recently; finding any other is a search.
  const articlePage = client.watch.custom('articles', signal => client.api.knowledge.search({ tags: [], types: ['articles'] }, signal), 30000);
  let sessionWatches = 0;
  let people = [], retired = [], retiredCount = 0, pools = [], attention = [], accounts = [], tickets = [], chats = [], decisions = [], articles = [], me = '', full = null, allRoles = [], unread = null, stopped = null;
  const pulls = new Map(), seenTickets = new Map(), seenDecisions = new Map();   // what has been read stays describable after it leaves the lists

  const ticketFrom = t => ({ id: t.ref, title: t.title, status: statusWord(t.status), assignee: bare(t.assignee), project: t.project ? t.project.replace(/^P:/, '') : '', now: t.now ?? '',
    priority: t.priority, kind: t.kind });
  const seen = summary => { if (summary) seenTickets.set(summary.ref, ticketFrom(summary)); return summary?.ref ?? null; };
  /**
   * Notes a pull request the server named, and gives what it is known by here (see pullId). `known` holds what that place
   * told of it: { label, title, state, ticket, age }; what it did not tell stays as it was known before, and a title
   * GitHub itself gave (`titled`) stays over one a ticket noted.
   */
  const pullFrom = (url, known = {}) => {
    const id = pullId(url), before = pulls.get(id), { repo, number } = pullName(id);
    pulls.set(id, { id, url, repo, number, label: known.label || before?.label || pullLabel(id), title: before?.titled ? before.title : known.title || before?.title || '', titled: before?.titled ?? false, state: known.state ?? before?.state ?? 'unknown',
      ticket: known.ticket ?? before?.ticket ?? null, read: known.age == null ? before?.read ?? null : new Date(Date.now() - known.age * 1000).toISOString() });
    return id;
  };

  /** What a person is doing or why they are not, in one line. */
  function doing(p) {
    if (p.start_error) return 'Could not start: ' + startLine(p.start_error);
    if (p.state === 'flagged') return stopOf(p.provider_stop).says;
    if (p.state === 'queued' && full) return `Waiting for a free place (${full})`;
    const wait = p.waiting?.[0];
    if (wait) return `Waiting on ${wait.who} ${WAIT_WHY[wait.why] ?? ''} ${wait.ref}`.replace(/\s+/g, ' ');
    if (p.rest && p.state !== 'working') return restLine(p.rest);
    return p.now || (p.kind === 'agent' ? STATE_LABEL[p.state] ?? p.state : null);
  }

  // Those who have retired are not among what is read all the time. They are read once someone looks for them, and again
  // when anyone has come or gone since. An older server sends them with the rest, and is asked for nothing more.
  const away = { rows: [], asOf: null, tried: null, wanted: false, reading: null }, ending = new AbortController();
  let apart = false, asOf = null;   // whether they are missing from the state, and what the company was when it was read
  const lookForRetired = () => {
    // Each version of the team is asked about once, whether or not that went well: what fails is drawn, and drawing asks again.
    if (!away.wanted || !apart || away.tried === asOf) return away.reading;
    return away.reading ??= (async now => {
      away.tried = now;
      let failed = null;
      try { away.rows = await client.api.staff.retired(ending.signal); away.asOf = now; } catch (error) { failed = error; }
      away.reading = null;
      if (ending.signal.aborted) return;
      // One that failed is tried again when anyone comes or goes, also while it was under way, or on asking.
      if (failed) { trouble.set('retired', `Not up to date (retired): ${failed.message}`); lookForRetired(); } else { trouble.delete('retired'); readState(state.value); countUnread(); }
      draw();
    })(asOf);
  };
  /** Asks for those who have retired, from now on. Resolves once they have been read, where that is still to be done. again: also when that failed before. */
  const readRetired = async ({ again = false } = {}) => { away.wanted = true; if (again && !away.reading && away.asOf !== asOf) away.tried = null; await lookForRetired(); };

  function readState(s) {
    me = s.me; unread = s.unread ?? null; stopped = s.stopped ?? null;
    allRoles = s.org.map(role => ({ id: role.slug, title: role.title }));
    // A server that runs no agents, or an older one, does not say how many it can run at a time.
    full = s.places?.taken >= s.places?.of ? `${s.places.taken} of ${s.places.of} agents working` : null;
    const active = s.staff.filter(p => p.status !== 'retired');
    // Who reports to whom follows the roles: a person reports to whoever holds the role their own role reports to.
    const holder = slug => active.find(p => p.positions.some(position => position.slug === slug))?.handle ?? null;
    const managerOf = p => {
      for (const position of p.positions) {
        const above = s.org.find(role => role.slug === position.slug)?.reports_to, who = above ? holder(above) : null;
        if (who && who !== p.handle) return who;
      }
      return p.handle === me ? null : me;   // nobody is left out of the team: without a manager, they stand under the reader
    };
    pools = s.org.filter(role => role.kind === 'worker').map(role => ({ id: role.slug, title: role.title, under: (role.reports_to && holder(role.reports_to)) || me }));
    // One its provider stopped: what is told of it on the agent, and which session it is from either place.
    const waiting = new Map((s.provider_stops ?? []).map(one => [bare(one.staff), stopOf(one)]));
    const stopNow = p => { const stop = stopOf(p.provider_stop); return { ...stop, session: stop.session ?? waiting.get(p.handle)?.session ?? null, since: stop.at ? ago(stop.at) : null }; };
    const shapeOf = p => {
      // A change of model that waits for the agent's next turn. In a turn it runs on what it has, and is shown so; at
      // any other time it is shown as it will wake, and `until` holds what it has until then. Older servers tell none.
      const next = p.kind === 'agent' && !IN_A_TURN.includes(p.state) ? pendingOf(p.model?.pending) : null;
      const model = next ? next.name ?? DEFAULT_MODEL : p.model?.name ?? null;
      const prs = (p.pr_links ?? []).map(link => pullFrom(link.url, { label: link.label, state: link.stale ? 'unknown' : link.state, ticket: p.ticket, age: link.age_seconds }));
      return { handle: p.handle, name: p.display || p.name || p.handle, role: p.positions.map(position => position.title).join(', '), kind: p.kind,
        rank: Math.max(0, s.org.findIndex(role => role.slug === p.positions[0]?.slug)), pool: p.positions.find(position => position.kind === 'worker')?.slug ?? null,
        state: p.kind === 'human' ? 'human' : p.state === 'queued' && full ? 'crowded' : p.state, reportsTo: managerOf(p), unread: 0,
        model, runtime: (next ?? p.model)?.runtime ?? null, account: (next ? next.account : p.account) ?? null, effort: (next ? next.effort : p.effort) ?? null, usualEffort: next ? null : p.default_effort ?? null, planned: !next && p.model?.source === 'default',
        until: next ? { model: p.model?.name ?? null, account: p.account ?? null, effort: p.effort ?? null } : null,
        // In a turn the change still waits, and is said beside what it runs on: { model, account }.
        changing: !next && p.kind === 'agent' && pendingOf(p.model?.pending) ? (to => ({ model: to.name, account: to.account }))(pendingOf(p.model.pending)) : null,
        // Serve reckons warmth from the end of the last turn, so it goes cold during a long one; a turn in progress keeps the cache warm.
        warmth: p.kind !== 'agent' ? null : p.state === 'working' ? 'warm' : WARMTH[p.warmth?.state] ?? 'none',
        moved: p.kind === 'agent' ? movedOf(p.model_moved) : null, stop: p.kind === 'agent' && p.state === 'flagged' ? stopNow(p) : null,
        live: Boolean(p.live), doing: doing(p), bound: p.ticket && p.live !== false ? [p.ticket] : [], tickets: [], prs };
    };
    people = active.map(shapeOf);
    // Those who have retired stand apart from the team, the latest first.
    const along = s.staff.filter(p => p.status === 'retired');
    retiredCount = s.retired ?? along.length;
    apart = retiredCount > 0 && !along.length;
    asOf = [retiredCount, ...active.map(p => p.handle)].join(' ');
    lookForRetired();
    // Serve counts what it keeps of a deleted agent too, so once the retired have been read they are counted here.
    if (apart && away.asOf === asOf) retiredCount = away.rows.length;
    retired = (apart ? away.rows.filter(p => !active.some(one => one.handle === p.handle)) : along).sort((a, b) => (b.finished_at ?? '').localeCompare(a.finished_at ?? '') || b.handle.localeCompare(a.handle))
      .map(p => ({ ...shapeOf(p), state: 'retired', reportsTo: null, warmth: null, tickets: [],
        doing: [p.admin_retired ? 'Retired by a person' : 'Finished', p.finished_at ? ago(p.finished_at) : null].filter(Boolean).join(' ') }));
    decisions = s.decisions.map(d => ({ id: d.id, kind: d.kind === 'assistance' ? 'help' : 'decision', from: bare(d.from), ticket: d.ticket, chat: d.side_chat, question: d.question, choices: d.options,
      blocked: ago(d.asked_at).replace(' ago', ''), workingOn: d.working_on, context: d.context, whyYours: d.why_yours, card: d.card }));
    for (const decision of decisions) seenDecisions.set(decision.id, decision);
    attention = [
      ...s.decisions.map(d => ({ kind: d.kind === 'assistance' ? 'help' : 'decision', address: 'decision/' + d.id, who: bare(d.from), title: d.question,
        detail: [`Asked ${ago(d.asked_at)}`, d.ticket].filter(Boolean).join(' · ') })),
      ...[...waiting].filter(([who]) => who).map(([who, stop]) => ({ kind: 'stop', address: 'chat/@' + who, who, title: `${(p => p?.display || p?.name || who)(active.find(p => p.handle === who))} was stopped by ${stop.provider ?? 'its provider'}`,
        detail: [stop.doing, stop.at ? ago(stop.at) : null].filter(Boolean).join(' · ') || 'This may be a false alarm' })),
      ...active.filter(p => p.start_error || p.state === 'failed').map(p => ({ kind: 'failure', address: 'chat/@' + p.handle, who: p.handle,
        title: `${p.display || p.name} could not start`, detail: p.start_error ? startLine(p.start_error) : 'The last session failed' })),
    ];
    told = s;
    accounts = accountsOf(s);
    if (!stopPlans && s.accounts.some(account => fablePair(account.windows))) stopPlans = planList.subscribe(() => {
      if (!planList.value) return;
      plans = new Map((planList.value.accounts ?? planList.value).map(one => [one.name, one.usage?.plan ?? null]));
      accounts = accountsOf(told);
      draw();
    });
  }
  // The plan of an account is told with the accounts and not with the state. It is asked for only where a bar could be
  // divided by it, and seldom. Where it cannot be read the bar is drawn whole.
  const planList = client.watch.custom('plans', signal => client.api.accounts.list(signal), 600_000);
  let plans = new Map(), told = null, stopPlans = null;
  const accountsOf = s => s.accounts.map(account => {
    const fable = fableOfWeek(account.windows, plans.get(account.name));
    return { name: account.name, error: account.error, windows: account.windows.filter(w => w.used_pct != null).map(w => {
      const left = w.resets_at ? Date.parse(w.resets_at) - Date.now() : null, used = Math.round(w.used_pct);
      return { label: w.label, short: WINDOW_SHORT[w.label] ?? w.label, used,
        elapsed: left != null && w.duration_ms ? Math.max(0, Math.min(100, Math.round(100 * (1 - left / w.duration_ms)))) : null,
        resets: resetsAt(w.resets_at),
        part: fable != null && w.key === 'claude:seven_day' ? { name: 'Fable', used: Math.min(used, Math.round(fable)), width: fable } : null };
    }) };
  });

  // Serve's state changes in ways that draw the same; only a change in what is drawn counts.
  // What cannot be read, or cannot be made sense of, is said in the navigator and leaves the last good picture standing.
  let drawn = '', trouble = new Map();
  const got = new Set();   // what has been read at least once
  const reading = (name, source, read) => source.subscribe(() => {
    try {
      if (source.error) trouble.set(name, `Not up to date (${name}): ${source.error.message}`); else trouble.delete(name);
      if (source.value) { read(source.value); got.add(name); }
    } catch (error) { trouble.set(name, `Could not show the ${name}: ${error.message}`); console.error(error); }
    draw();
  });
  // What a person has in hand is the ticket their session is on, then the tickets given to them that are under way.
  // A session that was not started from a ticket is on none, so without the second its holder would seem idle.
  const UNDER_WAY = ['in progress', 'review', 'blocked'];
  const hands = () => { for (const p of people) p.tickets = [...new Set([...p.bound, ...tickets.filter(t => t.assignee === p.handle && UNDER_WAY.includes(t.status)).map(t => t.id)])]; };
  const draw = () => { hands(); const now = JSON.stringify([people, full, allRoles, unread, retired, retiredCount, attention, accounts, decisions, tickets, chats, articles, [...trouble.values()], [...got]]); if (now !== drawn) { drawn = now; revision.set(n => n + 1); } };
  // Serve keeps no mark of what a person has read, so the count of messages read in each chat is kept here, in this
  // browser. What is there the first time starts as read, and so does an older chat that comes into the list later. A chat
  // made since has a higher number than any known before and starts as unread; that of a decision does not, as the
  // decision itself waits on the person. One that is open is being read.
  const openChats = new Map();
  let chatRows = [], readUpTo = memory.read('read') ?? {};   // nothing kept, or storage is closed: every chat starts as read
  const directOf = handle => chatRows.find(c => c.members.length === 2 && c.members.map(bare).includes(handle) && c.members.map(bare).includes(bare(me)))?.id;
  const STARTED = 'C-0', numberOf = id => Number(id.slice(2));   // no chat has this number: it says that counting has begun
  function countUnread() {
    const before = JSON.stringify(readUpTo), beingRead = new Set([...openChats.keys()].map(id => id.startsWith('@') ? directOf(id.slice(1)) : id));
    const newest = STARTED in readUpTo ? Math.max(...Object.keys(readUpTo).map(numberOf)) : Infinity;
    for (const c of chatRows) {
      readUpTo[c.id] ??= numberOf(c.id) > newest && c.kind !== 'decision' ? 0 : c.messages;
      if (beingRead.has(c.id) || readUpTo[c.id] > c.messages) readUpTo[c.id] = c.messages;
    }
    if (JSON.stringify(readUpTo) !== before) memory.write('read', readUpTo);   // where that fails, counts last while the page does
    chats = chatRows.map(c => ({ id: c.id, title: c.title, peer: !!c.cross_company, members: c.members.map(bare), last: c.summary ?? `${c.messages} messages`, unread: c.messages - readUpTo[c.id] }));
    for (const person of people) person.unread = chats.find(c => c.id === directOf(person.handle))?.unread ?? 0;
  }
  const stops = [
    reading('company', state, s => { readState(s); countUnread(); }),
    reading('tickets', ticketPage, page => { tickets = page.tickets.map(ticketFrom); }),
    reading('chats', chatPage, page => { chatRows = page.rows; countUnread(); if (!(STARTED in readUpTo)) { readUpTo[STARTED] = 0; countUnread(); } }),
    reading('articles', articlePage, page => { articles = page.articles.map(row => ({ slug: row.ref.replace(/^kb:/, ''), title: row.title, tags: row.tags, updated: ago(row.updated_at) })); }),
  ];

  /** Who a handle is. One that is not on the team may have retired, so those are looked through too, and drawn once read. */
  const personOf = handle => {
    const known = people.find(p => p.handle === handle) ?? retired.find(p => p.handle === handle);
    if (!known && handle && !handle.includes(':')) readRetired();
    return known;
  };
  // The roles the reader holds.
  const mine = () => state.value?.staff.find(p => p.handle === me)?.positions ?? [];
  // Serve tells roles apart by the slug made from the title, so "Release-Scribe" is the job "Release Scribe".
  let roles = null;   // as last read for the form that adds an agent; what is read all the time does not tell one from another made in its place
  const jobNamed = job => {
    const all = roles ?? state.value?.org ?? [];
    return all.find(one => one.title.toLowerCase() === job.toLowerCase()) ?? all.find(one => one.slug === handleFromName(job));
  };
  /** An account as something an agent can be put on. It is ready once its maker has said what models it gives. */
  const signIn = one => {
    const usage = one.usage, given = usage?.models ?? [], models = given.filter(model => !model.alias_of);
    // A model that was chosen for it, or is its maker's own choice, counts only while it is among those it offers.
    const model = [one.default_model, usage?.default_model].find(id => id && given.some(each => each.id === id)) ?? models.find(each => each.default)?.id ?? [...models].sort(byStrength)[0]?.id ?? null;
    const ready = usage ? Boolean(usage.ok && model) : null, used = Math.max(-1, ...(usage?.windows ?? []).map(window => window.used_pct ?? -1));
    return { id: one.id, name: one.name, maker: one.provider, title: one.name === one.provider ? MAKERS[one.provider] ?? one.name : one.name, ready, model, command: one.sign_in ?? null,
      says: ready === null ? 'Not read yet' : !ready ? usage.error ?? 'It offers no models' : [given.find(each => each.id === model)?.name ?? model, used >= 0 ? `${Math.round(used)}% used` : null].filter(Boolean).join(' · ') };
  };

  const titles = new Map();   // of tickets known by no more than that
  const ticketOf = id => tickets.find(one => one.id === id) ?? seenTickets.get(id) ?? null;
  /** A pull request by the name it has here. A bare number, as a tab kept from before they had such names, is the one pull request of that number, if there is one. */
  const pullOf = id => pulls.get(id) ?? (/^\d+$/.test(id) ? (same => same.length === 1 ? same[0] : null)([...pulls.values()].filter(one => one.number === id)) : null);
  /** One that no list has told of, as in a tab kept through a reload: its name says its repository and number, and so where it is. Null for a name that says neither. */
  const pullNamed = id => { const { repo, number } = pullName(id); return repo ? { id, url: `https://github.com/${repo}/pull/${number}`, repo, number, label: pullLabel(id), title: '', titled: false, state: 'unknown', ticket: null, read: null } : null; };
  /**
   * What the server tells of a pull request beyond its state (see pullShape), with `at`, when it was asked. GitHub is
   * asked each time, which takes a moment and can be refused: so only when its tab opens or the reader asks `again`,
   * never on a timer. A tab opened twice within two minutes is told what the first was, and one opened while another
   * still waits for GitHub waits with it. What it says of the title and state is kept, so the lists show it too.
   */
  const pullsRead = new Map(), pullsAsked = new Map();
  async function readPull(id, { again = false } = {}) {
    const last = pullsRead.get(id);
    if (!pulls.has(id)) { const named = pullNamed(id); if (!named) throw new Error('This pull request is not known here.'); pulls.set(id, named); }
    if (last && !again && Date.now() - Date.parse(last.at) < 120_000) return last;
    if (!pullsAsked.has(id)) pullsAsked.set(id, askPull(id).finally(() => pullsAsked.delete(id)));
    return pullsAsked.get(id);
  }
  async function askPull(id) {
    const known = pulls.get(id);
    // A server from before it could be asked such a thing has no answer to give: that is nothing told, not a refusal.
    const part = asked => asked.then(answered, error => lacks(error) ? null : { refused: error.message });
    const github = first => part(followed(first, operation => client.api.pulls.read(operation, ending.signal), { signal: ending.signal }));   // no longer than the company is open
    const [about, checks, talk] = await Promise.all([github(client.api.pulls.get(known.url)), github(client.api.pulls.checks(known.url)), part(client.api.pulls.comments(known.url))]);
    const told = { ...pullShape({ about, checks, talk }), at: new Date().toISOString() };
    // Where GitHub's own title was not told, the ticket it belongs to may have noted one.
    const noted = told.about?.title || known.title || !known.ticket ? null
      : await client.api.tickets.get(known.ticket).then(t => t.code_refs?.find(reference => reference.pr_url && pullId(reference.pr_url) === id)?.title ?? null, () => null);
    if (told.state || told.about?.title || noted) pulls.set(id, { ...pulls.get(id), title: told.about?.title || known.title || noted, titled: Boolean(told.about?.title) || known.titled,
      ...(told.state ? { state: told.state, read: told.at } : {}) });
    pullsRead.set(id, told);
    return told;
  }
  /** The outcome of a change to a ticket. Either way the ticket is read again: a change whose answer was lost may have been made. */
  const thenRead = (id, change) => change.finally(() => { if (id) client.watch.ticket(id).refresh?.(); ticketPage.refresh?.(); });

  /** A ticket as Serve gives it, as { ticket, detail } (see sample/ticket-detail.js for the detail). */
  function ticketShape(t) {
    const subs = t.items.filter(item => item.sub).map(item => seen(item.sub));
    const holder = people.find(p => p.handle === bare(t.assignee) && p.tickets.includes(t.ref)), wait = state.value?.staff.find(p => p.handle === holder?.handle)?.waiting?.[0];
    const review = t.review;
    return { ticket: ticketFrom(t), detail: {
      priority: t.priority, owner: bare(t.owner), label: t.label, tags: t.tags, parent: seen(t.parent), created: ago(t.created_at), updated: ago(t.updated_at),
      brief: t.brief ? t.brief.split(/\n{2,}/).flatMap(block => block.startsWith('## ') && block.includes('\n') ? [block.slice(0, block.indexOf('\n')), block.slice(block.indexOf('\n') + 1)] : [block]) : [],
      items: t.items.map(item => ({ id: item.id, kind: item.kind, text: item.text, state: item.state, outcome: item.outcome ?? undefined })),
      criteria: review?.criteria.map(criterion => ({ id: criterion.id, text: criterion.text })) ?? [],
      rounds: review ? [{ round: review.round, reviewer: bare(review.reviewer), verdict: review.result ? VERDICT[review.result.verdict] ?? 'pending' : 'pending',
        when: review.submitted_at ? ago(review.submitted_at) : '', note: review.result?.summary ?? 'With the reviewer.',
        findings: (review.result?.findings ?? []).map(finding => ({ text: `${finding.priority} · ${finding.location}: ${finding.change}`, fixed: false })) }] : [],
      prs: t.code_refs.filter(reference => reference.pr_url).map(reference => pullFrom(reference.pr_url, { label: reference.pr_label, title: reference.title, ticket: t.ref })),
      code: t.code_refs.map(reference => reference.pr_url ? { ...reference, pull: pullId(reference.pr_url) } : reference), may: { code: !!t.can_edit_code_refs },
      kind: t.kind === 'task' ? null : t.kind, due: t.due_at?.slice(0, 10), milestone: t.milestone, from: seen(t.origin), folders: t.workdirs ?? [], spend: spendOf(t.spend),
      issue: t.forge_issue ? { url: t.forge_issue.issue_url, name: t.forge_issue.issue_url.replace('https://github.com/', '').replace('/issues/', '#') } : null,
      // What a run left in the vault is linked as well, and stands with the run already.
      links: (t.links ?? []).filter(link => !/^Command result R-\d+$/.test(link.note ?? '')).map(link => ({ ref: link.ref, title: link.title ?? '', note: link.note })),
      signedOff: t.sign_off ? { by: bare(t.sign_off.by), when: ago(t.sign_off.at), reviewed: t.sign_off.mode !== 'author', reason: t.sign_off.reason, heads: t.sign_off.heads ?? [] } : null,
      runs: (t.command_results ?? []).map(run => ({ id: run.id, command: run.command, code: run.exit_code, cwd: run.cwd, by: bare(run.by), when: ago(run.ended_at), took: Math.round((Date.parse(run.ended_at) - Date.parse(run.started_at)) / 1000),
        proves: t.items.find(item => item.id === run.item_id)?.text, note: run.note, tail: run.tail, cut: run.original_bytes > run.tail.length, picture: !!run.screenshot_mime })),
      dependsOn: t.depends_on.map(seen), blocks: [], subs,
      waiting: wait ? { address: addressOfRef(wait.chat ?? wait.ref), text: `@${holder.handle} is waiting on ${wait.who} ${WAIT_WHY[wait.why] ?? ''} ${wait.ref}${wait.title ? ': ' + wait.title : ''}` } : undefined,
      result: t.result || undefined,
      log: t.log.entries.map(entry => ({ when: ago(entry.at), who: bare(entry.by), text: entry.body })).reverse(),
    } };
  }

  /** The messages of a chat with one person: the chat is found through the person, and there may be none yet. */
  const directChat = handle => client.watch.custom('direct:' + handle, async signal => {
    const person = await client.api.staff.get(handle, signal);
    return person.dm ? { ...await client.api.conversations.get(person.dm, {}, signal), id: person.dm } : { id: null, messages: [] };
  }, 2500);
  const pictureUrls = new Map();
  const stopsAsked = new Map();   // the turns asked to stop here, by key: each a promise of the answer, until it is there
  const fileAt = async path => { const response = await client.fetchFile(path); if (!response.ok) throw new Error('HTTP ' + response.status); return response; };
  const pictureAt = path => {
    if (!pictureUrls.has(path)) {
      pictureUrls.set(path, fileAt(path).then(async response => URL.createObjectURL(await response.blob())));
      pictureUrls.get(path).catch(() => pictureUrls.delete(path));
    }
    return pictureUrls.get(path);
  };
  const firsts = new Map();   // the last message on its way to a person whose chat is not known yet
  // A chat with someone of another company says so, and how what was last sent to them fares; what they wrote is marked,
  // since the names and numbers in it are their company's.
  const messagesOf = conversation => {
    // A chat that is not among the open ones the reader is in is known once it has been read.
    if (conversation.id && !chats.some(one => one.id === conversation.id)) {
      const seen = { id: conversation.id, title: conversation.title, peer: !!conversation.cross_company, members: conversation.members.map(bare), unread: 0 };
      if (JSON.stringify(seenChats.get(seen.id)) !== JSON.stringify(seen)) { seenChats.set(seen.id, seen); queueMicrotask(() => revision.set(n => n + 1)); }
    }
    return { ...chatFacts(conversation), whole: !(conversation.total_messages > conversation.messages.length), peer: !!conversation.cross_company, delivery: conversation.delivery ?? null,
      // Whether more can be written to the other company ('open', 'apart' while the two are not paired, 'closed' once it refused the chat and why), and how many messages still wait to go.
      sending: conversation.sending ?? null, refused: conversation.refused ?? null, waiting: conversation.waiting ?? null, certain: conversation.certain ?? null,
    messages: conversation.messages.map(message => ({ id: message.id, from: bare(message.author), when: when(message.at), text: message.body, afar: String(message.author).includes(':') })) };
  };
  const chatFacts = conversation => conversation.id ? { about: { title: conversation.title, agenda: conversation.agenda ?? '', tags: conversation.tags ?? [], members: conversation.members.map(bare), concluded: conversation.status === 'concluded', summary: conversation.summary ?? '' } } : {};
  const seenChats = new Map();
  const NOTICES = 60, MOST_UNREAD = 50;   // as many as Serve gives, and as far as it counts those not read
  const noticeList = () => client.watch.custom('notices', signal => client.api.attention.inbox({}, signal), 15000);
  const articleShape = article => ({ title: article.title, tags: article.tags, updated: ago(article.updated_at), by: bare(article.updated_by), body: article.body, version: article.version, archived: article.archived });
  const watchArticle = slug => client.watch.custom('article:' + slug, signal => client.api.knowledge.read('kb:' + slug, signal), 15000);
  const thenReadArticle = (slug, change) => change.finally(() => { if (slug) watchArticle(slug).refresh?.(); articlePage.refresh?.(); });
  const thenReadChat = (id, change) => change.finally(() => { if (id) client.watch.conversation(id).refresh?.(); chatPage.refresh?.(); });
  // The chats that were concluded are read when they are asked for, a page at a time.
  const ended = { rows: [], next: null, more: false, failed: false, read: false };
  async function readConcluded(further = false) {
    try {
      const page = await client.api.conversations.page({ mode: 'mine', status: 'concluded', limit: 40, ...(further ? { cursor: ended.next } : {}) });
      const rows = page.rows.map(row => ({ id: row.id, title: row.title, last: row.summary ?? '' }));
      Object.assign(ended, { rows: further ? [...ended.rows, ...rows] : rows, next: page.nextCursor, more: page.hasMore, failed: false, read: true });
    } catch { ended.failed = true; }
    revision.set(n => n + 1);
  }

  const company = {
    company: { get name() { return name; }, me: { get handle() { return me; } } },
    get people() { return people; }, get retired() { return retired; }, get retiredCount() { return retiredCount; }, readRetired,
    /** Whether those who have retired could not be read. */
    get retiredFailed() { return trouble.has('retired'); },
    /** The handle of the person with a number, retired or not, or null where neither the state nor the retired read so far has them. */
    handleOf: number => (state.value?.staff.find(one => one.id === number) ?? away.rows.find(one => one.id === number))?.handle ?? null,
    get pools() { return pools; }, get roles() { return allRoles; },
    /** How many notices the reader has not read, older ones than those listed too, or null where the server does not say. It counts no further than MOST_UNREAD. */
    get unreadNotices() { return unread; }, NOTICES, MOST_UNREAD,
    /** How many tickets are blocked and agents silent, or null where the server does not say. */
    get stoppedWork() { return stopped; },
    get attention() { return attention; }, get accounts() { return accounts; }, get tickets() { return tickets; },
    get chats() { return chats; }, get decisions() { return decisions; }, get pulls() { return [...pulls.values()]; },
    get articles() { return articles; },
    /** Whether all that can wait on the reader has been read: until then, nothing waiting only means nothing known. */
    get ready() { return got.has('company') && got.has('chats'); },
    /** How many agents work, in words, while the server can run no more of them and the next has to wait; else null. */
    get full() { return full; },
    revision, addressOfRef, ticketOf, pullOf, readPull,
    /** Said in the navigator while something cannot be read. */
    get notice() { return [...trouble.values()].join(' · ') || null; },

    /** What there is to draw of what a person runs on. Effort and account are said where Serve gives them; `planned` is what a next session would use. */
    modelOf(person) {
      if (!person.model) return null;
      const lower = person.model.toLowerCase();
      return { name: person.model, key: SIGNS.find(sign => lower.includes(sign)) ?? 'gauge', maker: makerOf(lower, person.runtime), old: false,
        // Left to the model, the effort is the model's default where that is known, so the badge shows it all the same.
        effort: EFFORT_FILL[person.effort ?? person.usualEffort] ?? 0, effortName: person.effort ?? person.usualEffort, account: person.account, planned: person.planned, moved: person.moved ?? null, until: person.until ?? null,
        used: (windows => windows?.length ? Math.max(...windows.map(w => w.used)) : null)(accounts.find(one => one.name === person.account)?.windows) };
    },
    warmthOf: person => person.warmth,

    /** Adds a named agent to a pool. Its handle is made from the name; Serve refuses one that is taken. */
    async join(pool, name) {
      const handle = handleFromName(name);
      if (!handle) throw new Error('The name needs a letter or a digit to make a handle from.');
      await client.api.staff.hire({ handle, name, kind: 'agent', position: pool });
      await client.watch.state().refresh?.();
    },
    /** Pauses an agent, or lets it carry on. `now` stops a turn that has not ended by itself. */
    async pause(handle, paused, { now } = {}) { await client.api.staff.pause(handle, paused, { now }); await client.watch.state().refresh?.(); },
    /** Moving work between people, for the forms in shell/team-forms.js. */
    teamWork: {
      efforts: Object.keys(EFFORT_FILL),
      /** Every model on every account that offers it: { value, label }, where value says both. */
      models: async () => (await client.api.accounts.modelOptions()).models.toSorted(byStrength).flatMap(model => model.accounts.map(account => ({ value: JSON.stringify([account, model.id]), label: `${model.name || model.id} on ${account}` }))),
      async handOver(handle, to, note) { await client.api.staff.handOver(handle, to, note); await state.refresh?.(); },
      /** Gives the handle of the worker. */
      async start(request) { const { worker } = await client.api.staff.spawnWorker(request); await Promise.all([state.refresh?.(), ticketPage.refresh?.()]); return bare(worker); },
    },
    /** Retires an agent for good. Serve refuses while they have work in hand, and says what. */
    async retire(handle) { await client.api.staff.retire(handle); await client.watch.state().refresh?.(); },
    /** Brings back one who has retired, to their pool, without starting a turn. */
    async restore(handle) { await client.api.staff.restore(handle); await client.watch.state().refresh?.(); },
    /** Deletes an agent and their records, retiring them first; gives { left } naming what could not be removed or found. */
    async remove(handle) {
      const done = await client.api.staff.delete(handle);
      away.rows = away.rows.filter(p => p.handle !== handle);   // the count of the retired does not always tell of it
      await client.watch.state().refresh?.();
      readState(state.value); draw();
      return { left: [...(done?.files_failed ?? []), ...(done?.native_unresolved ?? [])] };
    },

    /**
     * Adding an agent with a job of its own (see shell/hire.js). The job becomes a role that answers to the reader's, and
     * is told what it runs on, so whoever joins it later runs on the same.
     */
    hiring: {
      get offered() { return !!state.value && state.value.worker_controls !== false; },
      jobs: () => (state.value?.org ?? []).filter(role => !mine().some(own => own.slug === role.slug)).map(role => role.title),
      async accounts() {
        const [given, read] = await Promise.all([client.api.accounts.list(), client.api.roles.list()]), all = given.accounts ?? given;
        roles = read;
        const usable = all.filter(one => one.runnable !== false && !one.disabled && !one.parent_account);
        return { accounts: usable.map(signIn), makers: Object.entries(MAKERS).filter(([maker]) => !all.some(one => one.provider === maker))
          .map(([maker, title]) => ({ name: null, maker, title, ready: null, says: 'Uses the sign-in of the computer the server runs on', command: null })) };
      },
      async check(one) {
        const name = one.name ?? (await client.api.accounts.define({ name: one.maker, provider: one.maker, kind: 'default' })).name;
        const failed = await client.api.accounts.refresh(name).then(() => null, error => error), read = await this.accounts();
        // Why there is no reading is kept with the account; only what is not is said here.
        if (failed && read.accounts.find(each => each.name === name)?.ready !== false) throw failed;
        return read;
      },
      joins(job) {
        const role = jobNamed(job);
        return role && !mine().some(own => own.slug === role.slug) ? { id: role.id, title: role.title } : null;
      },
      async run({ name, job, joins, account }) {
        const handle = handleFromName(name), slug = handleFromName(job);
        if (!handle) throw new Error('The name needs a letter or a digit to make a handle from.');
        if (!slug) throw new Error('The job needs a letter or a digit in it.');
        // Both are looked at before anything is made, as a job made for an agent that is then refused would be left over.
        const [read, taken] = await Promise.all([client.api.roles.list(), client.api.staff.get(handle).then(() => true, () => false)]);
        roles = read;
        const role = jobNamed(job);
        if (role && mine().some(own => own.slug === role.slug)) throw new Error(`${role.title} is your own job. Give the agent another.`);
        if (role?.id !== joins?.id) throw new Error(role ? `The job ${role.title} has been made in the meantime. Add ${name} again to join it.` : `The job ${job} is no longer there. Choose what ${name} runs on to make it.`);
        if (taken) throw new Error(`@${handle} is taken. Choose another name.`);
        // One made between that look and this is not given other models: the server is told that there is to be none.
        if (!role) try { await client.api.roles.define({ slug, title: job, kind: 'standing', ...(mine()[0] ? { reports_to: mine()[0].slug } : {}), worker_model_pairs: [{ account_id: account.id, model: account.model }], expected_model_choices_version: '' }); }
        catch (error) {
          if (error.code !== 'VERSION_CHANGED') throw error;
          roles = await client.api.roles.list().catch(() => roles);
          throw new Error(`The job ${job} has been made in the meantime. Add ${name} again to join it.`);
        }
        try { await client.api.staff.hire({ handle, name, kind: 'agent', position: role?.slug ?? slug }); }
        catch (error) {
          [roles] = await Promise.all([client.api.roles.list().catch(() => roles), state.refresh?.()]);
          // The new job stays: Serve does not say which role it made, so another's could be deleted in its place.
          throw role ? error : new Error(`${error.message} The job ${job} had been made for ${name} by then.`, { cause: error });
        }
        await state.refresh?.();
        return handle;
      },
    },

    /**
     * Bringing in a session another program holds on this machine. Serve answers a listing from what it last read and
     * says whether it is reading again; an older Serve gives only the rows, once it has read them.
     */
    imports: {
      get offered() { return !!state.value?.can_import_session; },
      accounts: () => client.api.sessionImport.accounts(),
      async list(account, { q, fresh } = {}) {
        const answer = await client.api.sessionImport.list(account, { q, groupTitles: !q, cache: true, refresh: fresh });
        return Array.isArray(answer) ? { sessions: answer, refreshing: false, error: null }
          : { sessions: answer.sessions, refreshing: !!answer.refreshing && !answer.refresh_error, error: answer.refresh_error ?? null };
      },
      /** What Claude Code remembers of the folder of a session: { scope, scopes, rows }, compared with what is in `scope`, or in the first of them. */
      memories: (role, account, session, scope) => client.api.sessionImport.memories({ account, cwd: session.cwd, position: role, ...(scope ? { scope } : {}) }),
      /** Gives the handle of the new agent, and why the memories, { scope, keys }, did not come with it if they did not. */
      async run(role, name, account, session, memories) {
        const handle = handleFromName(name);
        if (!handle) throw new Error('The name needs a letter or a digit to make a handle from.');
        const made = await client.api.sessionImport.run({ position: role, name, handle, account,
          id: session.id, profile: session.profile, cwd: session.cwd, launch: session.launch, ...(memories ? { memories } : {}) });
        await state.refresh?.();
        return { handle: bare(made.worker), missed: made.memories?.error ?? null };
      },
    },

    /** The whole of one memory: { text, summary, updated, by, at }, where `at` is another each time it is changed. */
    async memory(one) { const read = await client.api.memory.get(one.from, one.key); return { text: read.value, summary: read.summary, updated: ago(read.updated_at), by: bare(read.updated_by), at: read.updated_at }; },
    /** Memories are written and deleted. `from` is whose they are: "@handle", a role's id or "P:" and a project's. */
    memoryWork: {
      list: async from => (await client.api.memory.list(from)).entries,
      /** was: the `at` it was read with, or null where there is to be none yet. Serve refuses with code 'VERSION_CHANGED' where that is no longer so. */
      save: ({ from, was, ...memory }) => client.api.memory.set({ scope: from, ...memory, expected_updated_at: was ?? '' }),
      delete: (from, key) => client.api.memory.delete(from, key),
      /** What Claude Code remembers of folders on the server's computer, to be brought into a project. A folder is { folder, path, count }, with a path where the project works in it. */
      claude: {
        get offered() { return !!state.value?.can_import_session; },
        accounts: async () => (await client.api.sessionImport.accounts()).filter(one => one.provider === 'claude'),
        folders: async (account, from) => (await client.api.claudeMemories.folders(account, from.replace(/^P:/, ''))).folders,
        preview: async (account, folder, from) => (await client.api.claudeMemories.preview(account, folder, from)).rows,
        take: (account, folder, from, keys) => client.api.claudeMemories.import(account, folder, from, keys),
      },
    },

    /** Says a chat is open and being read, by its id or "@handle"; gives the function that says it no longer is. */
    reading(id) {
      openChats.set(id, (openChats.get(id) ?? 0) + 1);
      countUnread(); draw();
      return () => { if (openChats.get(id) > 1) openChats.set(id, openChats.get(id) - 1); else openChats.delete(id); };
    },

    /**
     * What can be chosen for an agent to run on, as the model picker draws it (see shell/model-picker.js). Read when asked:
     * the accounts and models Serve lists, the session in progress and anything already queued for it. A change to a
     * running session is queued by Serve for its next turn; without a session the choice is saved for the next one.
     */
    async modelChoices(person) {
      // What each account's maker says of its models, for the default effort of each; only a manager may read it.
      const [detail, options, makers] = await Promise.all([client.api.staff.get(person.handle), client.api.accounts.modelOptions(), client.api.accounts.list().then(given => given.accounts ?? given, () => [])]);
      const usualOf = (account, model) => makers.find(one => one.name === account)?.usage?.models?.find(one => one.id === model)?.default_effort ?? null;
      const active = detail.active, queue = active ? detail.sessions.find(one => one.id === active.session)?.switching : null;
      // One whose session failed when its provider stopped it has no live session to switch: another model goes with the ask
      // to go on. What is chosen is told apart from what that session ran on, which need not be what is saved for the agent.
      const failed = !active && person.stop?.session ? detail.sessions?.find(one => one.id === person.stop.session) ?? { id: person.stop.session } : null;
      const current = active ? { account: active.account, model: active.model, effort: active.effort?.value ?? null }
        : failed?.model ? { account: failed.account ?? null, model: failed.model, effort: failed.effort?.value ?? null } : { account: detail.resolved.account, model: detail.resolved.model, effort: detail.effort ?? null };
      const usual = active?.effort?.default_effort ?? person.usualEffort ?? null;
      const names = [...new Set([...accounts.map(one => one.name), ...options.models.flatMap(model => model.accounts)])].filter(name => options.models.some(model => model.accounts.includes(name)));
      const providerOf = id => options.models.find(model => model.id === id)?.provider ?? null;
      const target = to => `${to.model ?? 'its default model'}${to.account ? ' on ' + to.account : ''}`;
      const same = chosen => chosen.account === current.account && chosen.model === current.model;
      // A stopped session goes on by a plain switch. A handover waits for a brief from the agent, which it cannot write while it is stopped.
      const goesOn = { kind: 'kept', says: 'It goes on from where it was stopped, on this model.' };
      const path = chosen => same(chosen)
        ? chosen.effort === current.effort ? { kind: 'none' } : failed ? goesOn : { kind: 'kept', says: active ? 'Applies on the next turn in this session. Nothing is lost.' : 'Saved. It applies from its next session.' }
        : person.stop ? goesOn
        : !active ? { kind: 'kept', says: 'Saved. It applies from its next session.' }
        : options.agy_same_sign_in?.[current.account]?.includes(chosen.account) ? { kind: 'kept', says: 'Applies on the next turn in this session. Conversation context is kept.' } : { kind: 'choose' };
      return {
        current, restLabel: 'More models', path,
        queued: queue?.pending ? `A swap to ${target(queue.pending)} is queued for its next turn.` : queue?.handover ? `A handover to ${target(queue.handover)} is waiting for the agent's brief.` : null,
        accounts: names.map(name => ({ name, fullest: (windows => windows?.length ? Math.max(...windows.map(w => w.used)) : null)(accounts.find(one => one.name === name)?.windows),
          models: options.models.filter(model => model.accounts.includes(name)).sort(byStrength).map(model => ({ name: model.id, title: model.name || model.id,
            note: model.uses ? `${model.uses} ${model.uses === 1 ? 'turn' : 'turns'} this week` : '', rest: !model.uses && !(name === current.account && model.id === current.model),
            efforts: model.effort_by_account?.[name] ?? [], usual: usualOf(name, model.id) ?? (name === current.account && model.id === current.model ? usual : null) })) })),
        badge: (account, model, effort) => company.modelOf({ model, runtime: providerOf(model), account, effort, usualEffort: usualOf(account, model) ?? (account === current.account && model === current.model ? usual : null) }),
        async cancel() { await client.api.sessions.cancelSwitch(active.session); state.refresh?.(); client.watch.staff(person.handle).refresh?.(); },
        async apply(chosen) {
          if (failed) await client.api.sessions.goOn(failed.id, { model: chosen.model, account: chosen.account, ...(chosen.effort ? { effort: chosen.effort } : {}) });
          else if (!active) await client.api.staff.update({ handle: person.handle, model: chosen.model, account: chosen.account, effort: chosen.effort });
          else if (same(chosen)) await client.api.sessions.setEffort(active.session, chosen.effort, { model: active.model, account: active.account });
          else {
            const request = { session: active.session, model: chosen.model, account: chosen.account, ...(chosen.effort ? { effort: chosen.effort } : {}) };
            await (path(chosen).kind === 'choose' && chosen.how === 'handover' ? client.api.sessions.handOver(request) : client.api.sessions.switchModel(request));
          }
          state.refresh?.(); client.watch.staff(person.handle).refresh?.();
        },
      };
    },
    waitingFrom: handle => attention.filter(item => item.who === handle),
    /** Lets the session of one its provider stopped go on from where it was, and gives what the server says of that. Only a person may. */
    async goOn(person) {
      const detail = person.stop?.session ? null : await client.api.staff.get(person.handle), session = person.stop?.session ?? detail.active?.session ?? detail.sessions?.[0]?.id;
      if (!session) throw new Error('there is no session to go on with');
      try { return (await client.api.sessions.goOn(session)).told ?? ''; }
      finally { state.refresh?.(); client.watch.staff(person.handle).refresh?.()?.catch?.(() => {}); }
    },

    watch: {
      ticket: id => shaped(client.watch.ticket(id), ticketShape),
      chat: id => shaped(id.startsWith('@') ? directChat(id.slice(1)) : client.watch.conversation(id), messagesOf),
      article: slug => shaped(watchArticle(slug),
        articleShape),
      // The session in progress, else the latest, until another of the agent's sessions is chosen. Each watch has its
      // own choice, so two views of one agent can read different sessions.
      session(handle) {
        let chosen = null;
        const status = row => row.status === 'running' ? 'working' : row.status;
        // The folders of a session are asked for once, and the session does not wait for them.
        const folders = new Map();
        const foldersOf = id => {
          if (files && !folders.has(id)) { folders.set(id, []); files.folders(handle, id).then(found => { folders.set(id, found); if (found.length) source.refresh?.(); }, () => folders.delete(id)); }
          return folders.get(id) ?? [];
        };
        const source = client.watch.custom(`session-of:${handle}:${++sessionWatches}`, async signal => {
          const person = await client.api.staff.get(handle, signal);
          const row = person.sessions.find(one => one.id === chosen) ?? person.sessions.find(one => one.id === person.active?.session) ?? person.sessions[0];
          return row ? { row, rows: person.sessions, folders: foldersOf(row.id), record: await client.api.sessions.record(row.id, { tail: 300 }, signal),
            // A Serve from before notices could be listed has none to give; the session reads the same without them.
            notices: await client.api.sessions.notices(row.id, {}, signal).catch(() => ({})) } : { row: null };
        }, 2500);
        return Object.assign(shaped(source, ({ row, rows, folders, record, notices: { notices = [], more } = {} }) => row ? { id: row.id, model: row.model ?? null, began: row.created_at ? ago(row.created_at) : null, status: status(row), turns: row.turns, cost: row.cost_usd ? '$' + row.cost_usd.toFixed(2) : null,
          ticket: row.ticket, total: record.total, folders,
          // A turn still running is read apart from what is saved, and follows it: its entries are known by their own keys.
          entries: [...record.entries.map(entryOf), ...(record.live?.entries ?? []).map(entry => ({ ...entryOf(entry), n: 'live:' + entry.key, live: true, cut: !!entry.truncated }))],
          underWay: record.live ? { omitted: record.live.omitted ?? 0 } : null,
          // What the record does not show yet: a notice still waiting for the agent, and one it has taken that is not
          // written down yet. One the record shows, or showed before it was cut short, is left to the record.
          // Some programs never say where a notice landed; one taken that long ago is in the record already.
          arrivingMore: !!more,
          arriving: notices.filter(one => one.state === 'waiting' || (one.entry == null && one.live_key == null && !one.compacted && Date.now() - Date.parse(one.received_at) < 120_000))
            .map(one => ({ id: one.id, typed: one.kind === 'typed', from: one.from ?? null, text: (one.urgent && one.kind !== 'typed' ? '(URGENT) ' : '') + (one.text ?? ''), waiting: one.state === 'waiting' })),
          others: rows.map(one => ({ id: one.id, says: [one.id, status(one), one.ticket, one.imported ? 'imported' : null].filter(Boolean).join(' · ') })) } : null),
          { choose(id) { chosen = id; return source.refresh?.(); }, reveal: (id, path) => files.reveal(handle, id, path),
            // An earlier session, read once to be put above the one read: it has ended, so it is not followed.
            async read(id) {
              const person = await client.api.staff.get(handle), row = person.sessions.find(one => one.id === id);
              if (!row) throw new Error('That session is no longer listed');
              const [record, folders] = await Promise.all([client.api.sessions.record(id, { tail: 300 }), files?.folders(handle, id).catch(() => [])]);
              return { id, model: row.model ?? null, began: row.created_at ? ago(row.created_at) : null, status: status(row), turns: row.turns, cost: row.cost_usd ? '$' + row.cost_usd.toFixed(2) : null,
                ticket: row.ticket, total: record.total, folders, entries: record.entries.map(entryOf), underWay: null };
            } });
      },
      /** What was sent to the reader, newest first: [{ id, text, at, when, read, urgent, announced, afar, chat, access }]. `access` is the request for access it is about. Reading it marks nothing. */
      notices: () => shaped(noticeList(), rows => rows.map(one => ({ id: one.id, text: one.body, at: new Date(one.created_at).toLocaleString(), when: ago(one.created_at), read: !!one.read, urgent: !!one.urgent,
        announced: one.type === 'notice.broadcast', afar: !!one.cross_company, chat: one.origin?.type === 'conversation' ? 'C-' + one.origin.id : null,
        access: one.target?.type === 'access' && typeof one.target.id === 'string' ? one.target.id : null }))),
      /** What work has cost, over "1h", "24h", "7d", "30d" or "all": of "all" the company, or of "P:web", "@riley", "T-12" or "S-7". See spend.js for what it gives. */
      cost: (of, window) => shaped(client.watch.custom(`cost:${of}:${window}`, signal => client.api.cost.burn({ ...burnScope(of), window }, signal), 30000), burn => costOf(burn, addressOfRef)),
      /** How full the limits of an account were each time they reset; see fullness.js for what it gives. */
      fullness: account => shaped(client.watch.custom('fullness:' + account, signal => client.api.accounts.history(account, signal), 60000), fullnessOf),
      /** The same of the accounts that were deleted, all of them at once. */
      goneAccounts: () => shaped(client.watch.custom('fullness of those gone', signal => client.api.accounts.usageHistory(signal), 60000), all => all.map(fullnessOf)),
      /** Where work is stopped and why agents stopped; see stopped.js for what it gives. */
      stopped: () => shaped(client.watch.custom('stopped', signal => client.api.host.stoppages(signal), 15000), stoppedOf),
      activity: handle => shaped(client.watch.staffActivity(handle), activity => activity.events.map(event => ({ at: when(event.at), text: event.summary }))),
      /** The turn an agent is in, or null: { key, of, session, turns, stopping }. The key is that turn's alone. */
      turn: handle => shaped(client.watch.staff(handle), person => {
        const row = person.sessions.find(one => one.id === person.active?.session && one.status === 'running');
        return row ? { key: `${row.id}:${row.turns}`, of: handle, session: row.id, turns: row.turns, stopping: !!row.interrupting } : null;
      }),
      /** Why an agent that failed did, in words, or null. */
      failure: handle => shaped(client.watch.staff(handle), person => person.state === 'failed' ? person.start_error?.reason ?? person.sessions[0]?.error ?? null : null),
      /** A change of model waiting on an agent's session, or null: { says, cancel() }. */
      queued: handle => shaped(client.watch.staff(handle), person => {
        const session = person.active?.session, queue = session ? person.sessions.find(one => one.id === session)?.switching : null;
        const target = to => `${to.model ?? 'its default model'}${to.account ? ' on ' + to.account : ''}`;
        const says = queue?.pending ? `Changes to ${target(queue.pending)} at its next turn` : queue?.handover ? `Hands over to ${target(queue.handover)} once its brief is written` : null;
        return says ? { says, async cancel() { await client.api.sessions.cancelSwitch(session); await client.watch.staff(handle).refresh?.(); state.refresh?.(); } } : null;
      }),
      context: handle => shaped(client.watch.staff(handle), person => ({
        prompt: promptParts(person.system_prompt),
        places: [{ scope: 'Personal', from: '@' + bare(handle) }, ...person.context.positions.map(position => ({ scope: 'Role: ' + position.title, from: position.slug })),
          ...person.context.projects.map(project => ({ scope: 'Project: ' + project.name, from: 'P:' + project.slug }))],
        memories: [...person.context.personal.map(memory => ({ scope: 'Personal', from: '@' + bare(handle), key: memory.key, summary: memory.summary })),
          ...person.context.positions.flatMap(position => position.notes.map(memory => ({ scope: 'Role: ' + position.title, from: position.slug, key: memory.key, summary: memory.summary }))),
          ...person.context.projects.flatMap(project => project.notes.map(memory => ({ scope: 'Project: ' + project.name, from: 'P:' + project.slug, key: memory.key, summary: memory.summary })))] })),
    },

    /** Marks every notice as read. */
    readNotices: () => client.api.attention.markInboxRead().finally(() => Promise.all([state.refresh?.(), noticeList().refresh?.()])),
    /** Tells many at once: { message, recipients, delivery, ticket? }, where a recipient is "@handle", "@[role]" or "#T-1" for those who follow it. */
    announce: notice => client.api.attention.broadcast(notice),
    /** Chats that were concluded: { rows, more, failed, read }, once read(further) has asked for them. */
    concluded: { get now() { return ended; }, read: readConcluded },
    /** What can be done with a chat besides talking in it. open gives the id of the new one. */
    chatWork: {
      open: async chat => /C-\d+/.exec(await thenReadChat(null, client.api.conversations.open(chat)))?.[0],
      add: (id, people) => thenReadChat(id, client.api.conversations.invite(id, people)),
      edit: (id, changes) => thenReadChat(id, client.api.conversations.edit(id, changes)),
      conclude: (id, summary) => thenReadChat(id, client.api.conversations.conclude(id, summary)).then(() => { if (ended.read) void readConcluded(); }),
    },
    /** Articles are written, read as they were, and put away. write gives the slug, new where it is given none. */
    articleWork: {
      read: async (slug, version) => articleShape(await (version ? client.api.knowledge.version('kb:' + slug, version) : client.api.knowledge.read('kb:' + slug))),
      write: ({ slug, ...article }) => thenReadArticle(slug, client.api.knowledge.write({ ...(slug ? { slug: 'kb:' + slug } : {}), ...article })).then(written => written?.slug?.replace(/^kb:/, '') ?? slug),
      versions: async slug => (await client.api.knowledge.history('kb:' + slug)).map(one => ({ version: one.version, by: bare(one.author), when: ago(one.created_at), note: one.note })),
      archive: slug => thenReadArticle(slug, client.api.knowledge.archive('kb:' + slug)),
    },
    /** Making and changing tickets, for the forms in shell/ticket-forms.js. People go by their handles here, and a status by Serve's word for it. */
    ticketWork: {
      projects: async () => (given => given.projects ?? given)(await client.api.projects.list()).map(project => ({ value: project.slug, label: project.name })),
      async read(id) {
        const t = await client.api.tickets.get(id);
        return { title: t.title, now: t.now, status: t.status, assignee: bare(t.assignee), priority: t.priority, project: t.project?.replace(/^P:/, ''), brief: t.brief, result: t.result, label: t.label, kind: t.kind,
          owner: bare(t.owner), due: t.due_at, tags: t.tags, issue: t.forge_issue?.issue_url, may: { code: !!t.can_edit_code_refs } };
      },
      /** Gives the id of the new ticket. */
      create: async ticket => /^T-\d+/.exec(await thenRead(null, client.api.tickets.create(ticket)))?.[0],
      change: (id, changes) => thenRead(id, client.api.tickets.update({ ticket: id, ...changes })),
      addItem: (id, item) => thenRead(id, client.api.tickets.addItem({ on: id, ...item })),
      setItem: (id, item, changes) => thenRead(id, client.api.tickets.setItem({ item, ...changes })),
      saveCode: (id, code, fields) => thenRead(id, code ? client.api.tickets.updateCodeRef({ ticket: id, reference: code.id, version: code.version, ...fields }) : client.api.tickets.addCodeRef({ ticket: id, ...fields })),
      removeCode: (id, code) => thenRead(id, client.api.tickets.removeCodeRef(id, code.id, code.version)),
    },

    /**
     * Stops a turn, as watch.turn gave it, and no later one. The agent goes idle and carries on with its next message.
     * Resolves once Serve has taken it up; whether the turn then ended by that or by itself is not known.
     */
    stop(turn) {
      if (!stopsAsked.has(turn.key)) stopsAsked.set(turn.key, (async () => {
        // Once Serve has answered and been read again, what it says of the turn holds.
        try { await client.api.sessions.interrupt(turn.session, turn.turns); }
        finally { state.refresh?.(); await client.watch.staff(turn.of).refresh?.()?.catch?.(() => {}); stopsAsked.delete(turn.key); revision.set(n => n + 1); }
      })());
      revision.set(n => n + 1);
      return stopsAsked.get(turn.key);
    },
    /** Whether a turn is being stopped, or asked to be, here or elsewhere. */
    isStopping: turn => turn.stopping || stopsAsked.has(turn.key),

    /** Types `text` straight into an agent's live session. */
    async tell(handle, text) {
      const session = (await client.api.staff.get(handle)).active?.session;
      if (!session) throw new Error('there is no live session to type into');
      return client.api.sessions.input(session, text);
    },

    /** A picture posted in a message, by the number in its mark: a promise of an address an image can show. Read once and kept. */
    picture: id => pictureAt(client.api.files.attachment('A-' + id)),
    /** What a run kept as proof on a ticket left behind, by its number: the picture taken of it, as `picture`, and the log as kept. */
    proof: { picture: id => pictureAt(client.api.files.commandScreenshot(id)), log: async id => (await fileAt(client.api.files.commandLog(id))).text() },
    /** The posts of a chat around one of them, for a post older than the latest that are read. */
    async chatAround(id, post) {
      const chat = id.startsWith('@') ? (await client.api.staff.get(id.slice(1))).dm : id;
      if (!chat) throw new Error('there is no chat with them yet');
      return messagesOf(await client.api.conversations.get(chat, { aroundId: Number(post), before: 8, after: 8 })).messages;
    },

    /** Says `text` in a chat, with any pictures [{ name, data }]; `id` is a chat's id or "@handle". A first message to a person opens their chat. */
    async send(id, text, images = []) {
      const message = { message: text, ...(images.length ? { images } : {}) };
      if (!id.startsWith('@')) return client.api.conversations.post({ conversation: id, ...message });
      const chat = directChat(id.slice(1)).value?.id;
      if (chat && !firsts.has(id)) return client.api.conversations.post({ conversation: chat, ...message });
      // Until their chat is known, each message waits for the one before, which may be opening it: two at once would open two.
      const before = firsts.get(id), mine = (async () => {
        await before?.catch(() => {});
        const { dm } = await client.api.staff.get(id.slice(1));
        return dm ? client.api.conversations.post({ conversation: dm, ...message }) : client.api.conversations.open({ members: [id.slice(1)], ...message });
      })();
      firsts.set(id, mine);
      try { return await mine; } finally { if (firsts.get(id) === mine) firsts.delete(id); }
    },

    /** Whether an answer sent as the page went has arrived after all: the decision no longer waits. */
    async reached({ decision }) {
      return !(await client.api.state(undefined, { retired: false })).decisions.some(one => one.id === decision);
    },

    /** Answers a decision or a request for help: the choice by its place in the list, and a note. Serve refuses it if the request changed since it was read. */
    answer(id, { choice, note }) {
      const decision = decisions.find(one => one.id === id);
      return client.api.attention.answer({ request: id, ...(choice === null ? {} : { choice: String.fromCharCode(97 + choice) }), ...(note ? { answer: note } : {}), expected_card: decision.card });
    },

    /** Reads the title of a ticket not met before, so that describe() can say it. */
    async learn(address) {
      const [kind, id] = address.split('/');
      if (kind !== 'ticket' || ticketOf(id) || titles.has(id)) return;
      titles.set(id, (await client.api.refLabels([id]))[id]?.title ?? id);
    },

    /** What an address stands for; see the sample company. Something not read yet is described by its address alone. */
    describe(address) {
      const kind = address.slice(0, address.indexOf('/')), id = address.slice(address.indexOf('/') + 1);
      if (kind === 'chat' && id.startsWith('@')) {
        const person = personOf(id.slice(1)) ?? { handle: id.slice(1), name: id.slice(1), role: '', kind: 'human', state: 'human', tickets: [], prs: [] };
        return { kind: 'chat', icon: 'chats', title: person.name, subtitle: person.role, unread: 0, person };
      }
      if (kind === 'chat') {
        const chat = chats.find(one => one.id === id) ?? seenChats.get(id) ?? { id, title: id, members: [] };
        // A chat of two is that person's too, so it offers all that their own does. Under the title Serve gives a chat nobody named, it goes by them.
        const other = !chat.peer && chat.members.length === 2 && chat.members.includes(bare(me)) && personOf(chat.members.find(one => one !== bare(me)));
        if (other) return { kind: 'chat', icon: 'chats', title: [`@${bare(me)} ↔ @${other.handle}`, `@${other.handle} ↔ @${bare(me)}`].includes(chat.title) ? other.name : chat.title, subtitle: other.role, unread: chat.unread, chat, person: other };
        return { kind: 'chat', icon: 'chats', title: chat.title, subtitle: chat.peer ? `With @${chat.members.find(one => one.includes(':')) ?? 'someone'}, of another company` : `${chat.members.length} people`, unread: 0, chat }; }
      if (kind === 'ticket') { const ticket = ticketOf(id) ?? { id, title: titles.get(id) ?? id, status: '', assignee: null, project: '', now: '' }; return { kind: 'ticket', icon: 'tickets', title: `${ticket.id} ${ticket.title}`, short: ticket.id, ticket }; }
      if (kind === 'pr') { const pull = pullOf(id) ?? pullNamed(id); if (pull) return { kind: 'pull', icon: 'pull', title: [pull.label, pull.title].filter(Boolean).join(' '), short: pull.label, pull }; }
      if (kind === 'kb') { const article = articles.find(one => one.slug === id) ?? { slug: id, title: id, tags: [] }; return { kind: 'article', icon: 'knowledge', title: article.title, article }; }
      if (kind === 'cost') { const name = id === 'all' ? null : id[0] === '@' ? personOf(id.slice(1))?.name ?? id : id.replace(/^P:/, ''); return { kind: 'cost', icon: 'cost', title: name ? 'Cost of ' + name : 'Cost', of: id }; }
      if (kind === 'limits') return { kind: 'limits', icon: 'gauge', title: 'Limits over time' };
      if (kind === 'stopped') return { kind: 'stopped', icon: 'rest', title: 'Stopped work' };
      if (kind === 'notices') return { kind: 'notices', icon: 'attention', title: 'Notices' };
      if (kind === 'decision') { const decision = seenDecisions.get(id) ?? { id, question: id }; return { kind: 'decision', icon: 'decision', title: `${decision.id} Decision`, short: decision.id, decision }; }
      return { kind: 'missing', icon: 'more', title: address };
    },

    /**
     * Looks through every article, chat and ticket of the company for `text`, and in what was said in the chats the reader
     * may read; a word that starts with # is a tag. Calls show(entries, busy) as it finds some, entries as `everything`
     * gives them with a `detail`. Gives a way to stop.
     */
    search(text, show) {
      const words = text.split(/\s+/), tags = words.filter(word => /^#./.test(word)).map(word => word.slice(1)), query = words.filter(word => !word.startsWith('#')).join(' ').trim(), stopping = new AbortController();
      let written = { rows: {}, running: true }, said = [], saying = Boolean(query) && !tags.length;
      const entry = (group, row) => ({ address: addressOfRef(row.ref), title: row.title, hint: row.ref.startsWith('kb:') ? row.tags.join(', ') : row.ref, group, detail: row.snippet?.replace(/\s+/g, ' ') });
      const tell = () => {
        if (stopping.signal.aborted) return;
        const { articles = [], conversations = [], tickets = [] } = written.rows, has = new Set(conversations.map(row => row.ref));
        show([...articles.map(row => entry('Knowledge', row)), ...[...conversations, ...said.filter(row => !has.has(row.ref))].map(row => entry('Chats', row)), ...tickets.map(row => entry('Tickets', row))].slice(0, 200), written.running || saying);
      };
      const looking = createKnowledgeSearch((_, request) => client.api.knowledge.search(request, stopping.signal), now => { written = now; tell(); });
      void looking.start({ query: query || undefined, tags, types: [] });
      if (saying) client.api.conversations.page({ mode: 'discover', query, limit: 40 }, stopping.signal).then(page => { said = page.rows.map(row => ({ ref: row.id, title: row.title, snippet: row.summary })); }, () => {}).then(() => { saying = false; tell(); });
      return () => { looking.dispose(); stopping.abort(); };
    },

    /** Everything that can be searched for, as { address, title, hint, group }. */
    everything: () => [
      ...people.filter(p => p.handle !== me).map(p => ({ address: 'chat/@' + p.handle, title: p.name, hint: p.role, group: 'People' })),
      ...chats.map(chat => ({ address: 'chat/' + chat.id, title: chat.title, hint: chat.id, group: 'Chats' })),
      ...tickets.map(ticket => ({ address: 'ticket/' + ticket.id, title: ticket.title, hint: ticket.id, group: 'Tickets' })),
      ...articles.map(article => ({ address: 'kb/' + article.slug, title: article.title, hint: article.tags.join(', '), group: 'Knowledge' })),
    ],
  };
  return { company, stop: () => {
    ending.abort();
    for (const stop of stops.splice(0)) stop();
    stopPlans?.();
    for (const url of pictureUrls.values()) url.then(made => URL.revokeObjectURL(made), () => {});
    pictureUrls.clear();
  } };
}
