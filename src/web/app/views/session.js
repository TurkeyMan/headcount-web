// An agent's session as it ran: what it was told, what it said and sent, and the steps between, folded so the words lead.
import { el, fill } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { linked, skeleton, statePill } from '../ui/parts.js';
import { prose } from '../ui/prose.js';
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
 * `source.choose(id)` reads another of them. `reveal(path)`, where given, shows a file where it is kept.
 * Gives { root, draw }; what was unfolded stays unfolded, and stays where it was scrolled to, as the session grows.
 */
export function sessionFace(source, { addressOf, labelOf, reveal }) {
  const root = el('div', { class: 'session' }), open = new Set();
  let drawn = null;
  const fold = (key, summary, body, kind) => el('details', { class: kind, open: open.has(key) ? '' : null, dataset: { key } },
    el('summary', {}, summary), open.has(key) ? body() : el('div', { dataset: { later: '' } }));
  const refs = text => linked(text, addressOf, labelOf);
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
    const last = session.entries.at(-1), now = JSON.stringify([session.id, session.status, session.turns, session.cost, session.ticket, session.total, session.entries.length, last?.n, last?.text.length, session.underWay, session.others]);
    if (!force && now === drawn) return;
    drawn = now;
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
          return [first, fold('steps:' + entry.n, [el('b', {}, `${entry.steps.length} ${entry.steps.length === 1 ? 'step' : 'steps'}`),
            el('span', { class: 'truncate' }, [...names].map(([name, times]) => times > 1 ? `${name} ×${times}` : name).join(', '))],
            () => el('div', { class: 'step-list' }, entry.steps.map(stepRow)), 'steps')];
        }
        if (entry.kind === 'step' && entry.is.kind === 'said') return [first, el('div', { class: 'sent', dataset: { key: 'sent:' + entry.n } },
          el('span', { class: 'label' }, icon('chats'), 'Sent to ', refs(/^[a-z0-9][a-z0-9_-]*(, [a-z0-9][a-z0-9_-]*)*$/.test(entry.is.to) ? entry.is.to.split(', ').map(one => '@' + one).join(', ') : entry.is.to)),
          el('div', { class: 'prose' }, prose(entry.is.text, addressOf, labelOf)))];
        if (entry.kind === 'step' && entry.is.kind === 'status') return [first, el('div', { class: 'status-note', dataset: { key: 'status:' + entry.n } },
          icon('gauge'), el('span', {}, refs(entry.is.text)), entry.is.why ? el('span', { class: 'subject' }, refs(entry.is.why)) : null)];
        if (entry.kind === 'step') return [first, el('div', { class: 'rested', dataset: { key: 'rest:' + entry.n } },
          el('span', { class: 'label' }, icon('rest'), 'Rested', entry.is.why ? [': ', refs(entry.is.why)] : null), entry.is.text ? el('div', {}, refs(entry.is.text)) : null)];
        if (entry.role === 'assistant') return [first, el('div', { class: 'said prose', dataset: { key: 'said:' + entry.n } }, prose(entry.text, addressOf, labelOf))];
        const long = entry.text.length > 500;
        return [first, el('div', { class: 'told', dataset: { key: 'told:' + entry.n } }, el('span', { class: 'label' }, 'Told'),
          long ? fold('told:' + entry.n, oneLine(entry.text), () => scrolls(`told:${entry.n}:in`, el('pre', {}, clipped(entry.text))), 'told-fold') : el('pre', {}, entry.text))];
      }));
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
