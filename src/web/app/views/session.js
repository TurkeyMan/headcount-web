// An agent's session as it ran, read as a talk with it: what was typed to it and what it said, as in any program one
// talks to a model in; what it heard and sent in chats; and the steps between, folded so the words lead. What was heard and sent in each chat is marked as one thread, so several can be followed at once.
import { el, fill } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { linked, skeleton, statePill } from '../ui/parts.js';
import { prose } from '../ui/prose.js';
import { toldOf, noticeOf } from './notices.js';
import { shellTokens, stepOf } from './steps.js';

const oneLine = text => { const line = String(text ?? '').trim().split('\n')[0]; return line.length > 140 ? line.slice(0, 140) + '…' : line; };
const clipped = (text, most = 6000) => text.length > most ? text.slice(0, most) + `\n… ${text.length - most} more characters` : text;
const APART = new Set(['said', 'rest', 'status']);   // what stands in the session itself, not among the steps
const failed = output => /\[error\]\s*$/.test(output ?? '') || /^(?:error|refused)\b/i.test(output ?? '');

/**
 * Entries gathered for reading. Each call is joined to its result and described; words sent to someone, a line on
 * where the work stands and the note left on stopping stand on their own where they were written, unless they
 * failed; each other stretch of steps becomes one group.
 */
function gathered(entries) {
  const out = [], calls = [];
  for (const entry of entries) {
    if (entry.kind === 'text') { out.push(entry); continue; }
    if (entry.kind === 'call') { const step = { kind: 'step', n: entry.n, name: entry.name, input: entry.text ?? '', output: null, live: entry.live, cut: entry.cut }; calls.push(step); out.push(step); continue; }
    const call = calls.findLast(step => step.output === null && step.name === entry.name);
    if (call) call.output = entry.text ?? ''; else out.push({ kind: 'step', n: entry.n, name: entry.name, input: '', output: entry.text ?? '', live: entry.live });
  }
  const grouped = [];
  for (const entry of out) {
    if (entry.kind !== 'step') { grouped.push(entry); continue; }
    entry.is = stepOf(entry);
    if (APART.has(entry.is.kind) && !failed(entry.output)) { grouped.push(entry); continue; }
    let steps = grouped.at(-1);
    if (steps?.kind !== 'steps' || steps.live !== !!entry.live) grouped.push(steps = { kind: 'steps', n: entry.n, live: !!entry.live, steps: [] });
    steps.steps.push(entry);
  }
  return grouped;
}

/**
 * The session face of an agent's view. `source` is a live value of
 * { id, status, turns, cost, ticket, total, entries: [{ n, kind: 'text'|'call'|'result', role, name, text, live?, cut? }], underWay, others },
 * or null where the agent has never run. Entries marked live are of a turn still running, and `underWay` is
 * { omitted } while there is one. `others` lists every session of the agent as [{ id, says }], and
 * `source.choose(id)` reads another of them. `reveal(path)`, where given, shows a file where it is kept, and
 * `peopleOf(chat)` gives the handles of the others in a chat, or nothing where that is not known.
 * Gives { root, draw }; what was unfolded stays unfolded, and stays where it was scrolled to, as the session grows.
 */
export function sessionFace(source, { addressOf, labelOf, reveal, peopleOf }) {
  const root = el('div', { class: 'session' }), open = new Set();
  let drawn = null;
  const fold = (key, summary, body, kind) => el('details', { class: kind, open: open.has(key) ? '' : null, dataset: { key } },
    el('summary', {}, summary), open.has(key) ? body() : el('div', { dataset: { later: '' } }));
  const refs = text => linked(text, addressOf, labelOf);
  // Each chat heard from or sent to is a thread. A thread keeps one of a few lanes at the edge, taken as it first
  // appears, and one tone with it; pointing at any of its posts picks out the rest, and a click on its name holds that.
  let lanes = new Map(), held = null;
  const LANES = 4;
  const threaded = (key, sent, label, body) => {
    if (!lanes.has(key)) lanes.set(key, lanes.size % LANES);
    return el('div', { class: (sent ? 'sent' : 'heard') + ' threaded lane-' + lanes.get(key), dataset: { thread: key } }, el('span', { class: 'label' }, label), body);
  };
  const chip = (key, says) => el('button', { class: 'thread-chip', type: 'button', title: 'Pick out this thread', dataset: { hold: key } }, says);
  const pick = key => { for (const node of root.querySelectorAll('[data-thread]')) node.classList.toggle('same', key !== null && node.dataset.thread === key); root.classList.toggle('picking', key !== null); };
  root.addEventListener('pointerover', event => { if (held === null) pick(event.target.closest?.('[data-thread]')?.dataset.thread ?? null); });
  root.addEventListener('pointerleave', () => { if (held === null) pick(null); });
  root.addEventListener('click', event => { const key = event.target.closest?.('[data-hold]')?.dataset.hold; if (key !== undefined) { held = held === key ? null : key; pick(held); } });
  // What is typed into the session is the other side of what the agent says in it: it stands across from it, as the
  // person's turn does wherever one talks to a model. Who typed it is named where that is known.
  const typed = (key, from, text) => {
    const long = text.length > 1500;
    return el('div', { class: 'asked', dataset: { key } }, from ? el('span', { class: 'label' }, refs(from)) : null,
      long ? fold(key, oneLine(text), () => scrolls(key + ':in', el('div', { class: 'prose' }, prose(clipped(text, 20000), addressOf, labelOf))), 'told-fold') : el('div', { class: 'prose' }, prose(text, addressOf, labelOf)));
  };
  const heard = (item, n, at) => threaded(item.chat, false,
    [icon('chats'), el('span', { class: 'way', title: 'Heard from' }, '←'), el('b', {}, refs(item.from)), [item.mention ? 'mentioned it in' : 'in', el('span', { class: 'subject' }, refs(item.chat + ':' + item.post)), item.title ? chip(item.chat, item.title) : chip(item.chat, 'thread'), item.urgent ? el('span', { class: 'urgent' }, 'urgent') : null]],
    [item.before?.length ? fold(`before:${n}:${at}`, `${item.before.length} ${item.before.length === 1 ? 'post' : 'posts'} before it`, () => el('div', { class: 'before' }, item.before.map(line => el('p', {}, refs(line)))), 'told-fold') : null,
      el('div', { class: 'prose' }, prose(item.text, addressOf, labelOf))]);
  /**
   * What the agent was told, where the company wrote it: posts heard and words typed stand in the session, and every
   * other notice is a row of one folded list, each with its first line and the rest behind it.
   */
  // A handover is an act, not words said in the session: a row of its own kind, with the brief or note under it.
  const handover = (item, key) => {
    const says = item.what === 'asked' ? ['Handover asked by', el('b', {}, refs(item.by)), item.to ? ['to', el('span', { class: 'subject' }, refs(item.to))] : null]
      : item.what === 'cancelled' ? ['Handover called off by', el('b', {}, refs(item.by))]
      : item.what === 'taken' ? ['Taken over from', el('span', { class: 'subject' }, item.from)]
      : ['Handover from', el('b', {}, refs(item.from)), 'asked by', el('b', {}, refs(item.by))];
    const long = item.text.length > 1500, words = () => el('div', { class: 'prose' }, prose(clipped(item.text, 20000), addressOf, labelOf));
    return el('div', { class: 'handover ' + item.what, dataset: { key } }, el('span', { class: 'label' }, icon('handover'), says),
      item.text ? (long ? fold(key, item.what === 'asked' ? 'Their note' : 'The brief', () => scrolls(key + ':in', words()), 'told-fold') : words()) : null,
      item.waiting ? fold(key + ':waiting', 'What was waiting for it', () => scrolls(key + ':w', el('div', { class: 'prose' }, prose(clipped(item.waiting, 20000), addressOf, labelOf))), 'told-fold') : null);
  };
  const told = (entry, read) => {
    const out = [], rows = [];
    read.items.forEach((item, at) => {
      if (item.kind === 'handover') return out.push(handover(item, `handover:${entry.n}:${at}`));
      if (item.kind === 'heard') return out.push(heard(item, entry.n, at));
      if (item.kind === 'typed') return out.push(typed(`typed:${entry.n}:${at}`, item.from, item.text));
      if (!rows.length) out.push(rows);   // the list stands where its first notice came
      if (item.kind === 'unread') return rows.push(...item.chats.map(chat => ({ icon: 'chats', line: [el('span', { class: 'subject' }, refs(chat.chat)), el('span', { class: 'truncate' }, chat.title), el('span', { class: 'faint' }, `${chat.unread} unread, not addressed to it`)] })));
      rows.push({ icon: item.about, line: [item.urgent ? el('span', { class: 'urgent' }, 'urgent') : null, el('span', { class: 'truncate' }, refs(item.text))], more: item.more, key: `notice:${entry.n}:${at}` });
    });
    if (!rows.length) return out;
    const list = () => el('div', { class: 'notice-list' }, rows.map(row => row.more
      ? fold(row.key, [icon(row.icon), row.line], () => scrolls(row.key + ':in', el('div', { class: 'notice-more' }, refs(clipped(row.more, 4000)))), 'notice')
      : el('div', { class: 'notice' }, icon(row.icon), row.line)),
      fold('raw:' + entry.n, 'As it was sent', () => scrolls(`raw:${entry.n}:in`, el('pre', {}, clipped(read.raw))), 'told-fold raw'));
    out[out.indexOf(rows)] = fold('notices:' + entry.n, [icon('attention'), el('b', {}, 'Notifications'), el('span', { class: 'faint' }, String(rows.length))], list, 'notices');
    return out;
  };
  // What scrolls inside a step is told apart by where it stands, so it can be put back after a redraw.
  const scrolls = (key, node) => { node.dataset.scroll = key; return node; };
  const copy = (event, path) => {
    event.preventDefault(); event.stopPropagation();
    const button = event.currentTarget;
    Promise.resolve(navigator.clipboard?.writeText(path)).then(() => { button.classList.add('copied'); setTimeout(() => button.classList.remove('copied'), 1200); }, () => {});
  };
  const pathOf = path => [el('button', { class: 'path', type: 'button', title: 'Copy the path', onclick: event => copy(event, path) }, path),
    reveal ? el('button', { class: 'link', type: 'button', onclick: event => { event.preventDefault(); event.stopPropagation(); reveal(path); } }, 'Reveal') : null];
  const fields = list => el('dl', { class: 'fields' }, list.flatMap(field => [el('dt', {}, field.name), el('dd', {}, clipped(field.value, 3000))]));
  const result = step => step.output === null ? el('p', { class: 'faint' }, 'No result yet.') : step.output ? scrolls(`step:${step.n}:out`, el('pre', { class: 'result' }, clipped(step.output))) : null;
  const command = (is, key) => scrolls(key, el('pre', { class: 'command' }, shellTokens(clipped(is.command), is.language).map(token => token.kind ? el('span', { class: 'sh-' + token.kind }, token.text) : token.text)));

  const stepRow = step => {
    const is = step.is, key = 'step:' + step.n, cut = step.cut ? el('span', { class: 'faint' }, 'cut') : null;
    if (is.kind === 'shell') return fold(key, [icon('session'), is.label ? el('b', {}, is.label) : null, el('code', { class: 'truncate' }, oneLine(is.command)), cut],
      () => el('div', {}, command(is, key + ':in'), result(step)), 'step ran');
    if (is.kind === 'file') return fold(key, [icon('file'), el('b', {}, is.label), is.paths.slice(0, 3).map(pathOf), is.paths.length > 3 ? el('span', { class: 'faint' }, `and ${is.paths.length - 3} more`) : null, cut],
      () => el('div', {}, is.paths.length > 3 ? el('div', {}, is.paths.slice(3).map(pathOf)) : null, is.patch ? scrolls(key + ':in', el('pre', {}, clipped(is.patch))) : null, result(step)), 'step filed');
    if (is.kind === 'headcount') return fold(key, [icon(is.icon), el('b', {}, is.label), is.subject ? el('span', { class: 'subject' }, refs(is.subject)) : null, el('span', { class: 'truncate' }, is.gist), cut],
      () => el('div', {}, is.fields.length ? fields(is.fields) : null, result(step)), 'step ours');
    // Words that could not be sent, or a note that was refused, are steps like any other.
    if (APART.has(is.kind)) return fold(key, [icon({ said: 'chats', rest: 'rest', status: 'gauge' }[is.kind]), el('b', {}, { said: 'Not sent', rest: 'Note refused', status: 'Status refused' }[is.kind]), el('span', { class: 'truncate' }, oneLine(is.text))],
      () => el('div', {}, el('pre', {}, clipped(is.text)), result(step)), 'step');
    return fold(key, [el('b', {}, is.label), el('code', { class: 'truncate' }, oneLine(is.gist)), cut],
      () => el('div', {}, is.fields?.length ? fields(is.fields) : step.input ? scrolls(key + ':in', el('pre', {}, clipped(step.input))) : null, result(step)), 'step');
  };

  const draw = force => {
    const session = source.value;
    if (session === undefined) { drawn = null; return fill(root, source.error ? el('p', { class: 'quiet' }, 'Could not read the session: ' + source.error.message) : skeleton(70, 92, 55, 84, 40)); }
    if (!session) { drawn = null; return fill(root, el('p', { class: 'quiet' }, 'This agent has not run a session yet.')); }
    // Reading again what has not changed leaves the page as it stands.
    const last = session.entries.at(-1), now = JSON.stringify([session.id, session.status, session.turns, session.cost, session.ticket, session.total, session.entries.length, last?.n, last?.text.length, session.underWay, session.others, session.arriving?.map(one => [one.id, one.waiting])]);
    if (!force && now === drawn) return;
    drawn = now;
    lanes = new Map();
    // Whom a post sent to a chat was for: the others in the chat where the company knows them, else those heard in it here.
    const heardIn = new Map();
    for (const entry of session.entries) if (entry.kind === 'text' && entry.role !== 'assistant') for (const item of toldOf(entry.text)?.items ?? []) if (item.kind === 'heard') heardIn.set(item.chat, (heardIn.get(item.chat) ?? new Set()).add(item.from));
    const forWhom = chat => { const known = peopleOf?.(chat); return (known?.length ? known.map(handle => '@' + String(handle).replace(/^@/, '')) : [...(heardIn.get(chat) ?? [])]).join(', '); };
    const places = new Map([...root.querySelectorAll('[data-scroll]')].map(node => [node.dataset.scroll, [node.scrollTop, node.scrollLeft]]));
    let liveSaid = false;
    const underWay = entry => entry.live && !liveSaid && (liveSaid = true) ? el('p', { class: 'under-way' }, 'This turn is under way.',
      session.underWay?.omitted ? el('span', { class: 'faint' }, `${session.underWay.omitted} earlier ${session.underWay.omitted === 1 ? 'entry' : 'entries'} of it not shown`) : null) : null;
    fill(root,
      el('div', { class: 'session-line' },
        // Where the agent has run more than once, the session read is chosen here; the one in progress comes first.
        session.others?.length > 1 && source.choose ? el('select', { class: 'field session-pick', 'aria-label': 'Session', onchange: event => { open.clear(); source.choose(event.target.value); } },
          session.others.map(one => el('option', { value: one.id, selected: one.id === session.id }, one.says))) : el('b', {}, session.id),
        statePill(session.status), el('span', {}, `${session.turns} ${session.turns === 1 ? 'turn' : 'turns'}`),
        session.cost ? el('span', {}, session.cost) : null,
        session.ticket ? el('span', { class: 'ref', role: 'link', tabindex: '0', dataset: { address: 'ticket/' + session.ticket } }, session.ticket) : null),
      session.total > session.entries.length ? el('p', { class: 'faint' }, `The last ${session.entries.filter(entry => !entry.live).length} of ${session.total} entries.`) : null,
      // Some programs hand a turn over only once it ends, so a session in its first turn has nothing to show yet.
      session.entries.length === 0 ? el('p', { class: 'quiet' }, session.status === 'working' ? 'It is working on its first turn. With some programs, what a turn did shows here only once the turn ends.' : 'Nothing is recorded for this session yet.') : null,
      gathered(session.entries).map(entry => {
        const first = underWay(entry);
        if (entry.kind === 'steps') {
          const names = new Map();
          for (const step of entry.steps) names.set(step.is.group, (names.get(step.is.group) ?? 0) + 1);
          return [first, fold('steps:' + entry.n, [icon('session'), el('b', {}, 'Actions'), el('span', { class: 'faint' }, String(entry.steps.length)),
            el('span', { class: 'truncate' }, [...names].map(([name, times]) => times > 1 ? `${name} ×${times}` : name).join(', '))],
            () => el('div', { class: 'step-list' }, entry.steps.map(stepRow)), 'steps')];
        }
        if (entry.kind === 'step' && entry.is.kind === 'said') return [first, threaded(entry.is.to, true,
          [icon('chats'), el('span', { class: 'way', title: 'Sent to' }, '→'), /^C-\d+$/.test(entry.is.to) && forWhom(entry.is.to) ? [el('b', {}, refs(forWhom(entry.is.to))), 'in'] : null, el('span', { class: 'subject' }, refs(/^[a-z0-9][a-z0-9_-]*(, [a-z0-9][a-z0-9_-]*)*$/.test(entry.is.to) ? entry.is.to.split(', ').map(one => '@' + one).join(', ') : entry.is.to)), /^C-\d+$/.test(entry.is.to) ? chip(entry.is.to, 'thread') : null],
          el('div', { class: 'prose' }, prose(entry.is.text, addressOf, labelOf)))];
        if (entry.kind === 'step' && entry.is.kind === 'status') return [first, el('div', { class: 'status-note', dataset: { key: 'status:' + entry.n } },
          icon('gauge'), el('span', {}, refs(entry.is.text)), entry.is.why ? el('span', { class: 'subject' }, refs(entry.is.why)) : null)];
        if (entry.kind === 'step') return [first, el('div', { class: 'rested', dataset: { key: 'rest:' + entry.n } },
          el('span', { class: 'label' }, icon('rest'), 'Rested', entry.is.why ? [': ', refs(entry.is.why)] : null), entry.is.text ? el('div', {}, refs(entry.is.text)) : null)];
        if (entry.role === 'assistant') return [first, el('div', { class: 'said prose', dataset: { key: 'said:' + entry.n } }, prose(entry.text, addressOf, labelOf))];
        const read = toldOf(entry.text);
        if (read) return [first, told(entry, read)];
        return [first, typed('told:' + entry.n, null, entry.text)];
      }),
      // What has not reached the record stands after it: in full once taken, faint while it waits for the agent. An
      // agent that is not running can have a great many waiting, so the first few stand and the rest go behind a fold.
      session.arriving?.length ? (() => {
        const shownOf = one => {
          const item = one.typed ? null : noticeOf(one.text), key = 'arriving:' + one.id; const mark = item?.urgent ? el('span', { class: 'urgent' }, 'urgent') : null;
          const shown = one.typed ? typed(key, one.from, one.text) : item.kind === 'handover' ? handover(item, key) : item.kind === 'heard' ? heard(item, 'arriving', one.id)
            : item.more ? fold(key, [icon(item.about), mark, el('span', { class: 'truncate' }, refs(item.text))], () => scrolls(key + ':in', el('div', { class: 'notice-more' }, refs(clipped(item.more, 4000)))), 'notice')
            : el('div', { class: 'notice' }, icon(item.about), mark, el('span', { class: 'truncate' }, refs(item.text)));
          shown.classList.add(one.waiting ? 'waiting' : 'taken');
          shown.title = one.waiting ? 'Not yet given to the agent' : 'Given to the agent; not yet in its record';
          return shown;
        };
        const waiting = session.arriving.filter(one => one.waiting), rest = waiting.slice(5);
        return el('div', { class: 'arriving' }, session.arriving.filter(one => !one.waiting).map(shownOf),
          waiting.length ? el('p', { class: 'arriving-line' }, waiting.length === 1 ? 'One waits for the agent to take it in.' : `${waiting.length}${session.arrivingMore ? ' or more' : ''} wait for the agent to take them in.`) : null,
          waiting.slice(0, 5).map(shownOf),
          rest.length ? fold('arriving:rest', `${rest.length} more waiting`, () => el('div', { class: 'arriving' }, rest.map(shownOf)), 'told-fold') : null);
      })() : null);
    pick(held);
    for (const node of root.querySelectorAll('[data-scroll]')) { const [top, left] = places.get(node.dataset.scroll) ?? [0, 0]; if (top) node.scrollTop = top; if (left) node.scrollLeft = left; }
  };
  // A fold is filled when first opened, so a long session costs only what is read.
  root.addEventListener('toggle', event => {
    const fold = event.target;
    if (fold.open) open.add(fold.dataset.key); else open.delete(fold.dataset.key);
    if (fold.open && fold.querySelector(':scope > [data-later]')) draw(true);
  }, true);
  return { root, draw: () => draw(), source };
}
