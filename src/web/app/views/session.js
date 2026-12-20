// An agent's session as it ran: what it was told, what it said, and the steps between, folded so the words lead.
import { el, fill } from '../ui/dom.js';
import { skeleton, statePill } from '../ui/parts.js';
import { prose } from '../ui/prose.js';

const oneLine = text => { const line = String(text ?? '').trim().split('\n')[0]; return line.length > 140 ? line.slice(0, 140) + '…' : line; };
const clipped = (text, most = 6000) => text.length > most ? text.slice(0, most) + `\n… ${text.length - most} more characters` : text;

/** Entries gathered for reading: each stretch of calls and results becomes one group of steps. */
function gathered(entries) {
  const out = [];
  for (const entry of entries) {
    if (entry.kind === 'text') { out.push(entry); continue; }
    let steps = out.at(-1);
    if (steps?.kind !== 'steps') out.push(steps = { kind: 'steps', n: entry.n, steps: [] });
    if (entry.kind === 'call') steps.steps.push({ n: entry.n, name: entry.name, input: entry.text ?? '', output: null });
    else { const call = steps.steps.findLast(step => step.output === null && step.name === entry.name); if (call) call.output = entry.text ?? ''; else steps.steps.push({ n: entry.n, name: entry.name, input: '', output: entry.text ?? '' }); }
  }
  return out;
}

/**
 * The session face of an agent's view. `source` is a live value of
 * { id, status, turns, cost, ticket, total, entries: [{ n, kind: 'text'|'call'|'result', role, name, text }], others }, or null
 * where the agent has never run. `others` lists every session of the agent as [{ id, says }], and `source.choose(id)` reads
 * another of them. Gives { root, draw }; what was unfolded stays unfolded as the session grows.
 */
export function sessionFace(source, { addressOf, labelOf }) {
  const root = el('div', { class: 'session' }), open = new Set();
  const fold = (key, summary, body, kind) => el('details', { class: kind, open: open.has(key) ? '' : null, dataset: { key } },
    el('summary', {}, summary), open.has(key) ? body() : el('div', { dataset: { later: '' } }));
  const draw = () => {
    const session = source.value;
    if (session === undefined) return fill(root, source.error ? el('p', { class: 'quiet' }, 'Could not read the session: ' + source.error.message) : skeleton(70, 92, 55, 84, 40));
    if (!session) return fill(root, el('p', { class: 'quiet' }, 'This agent has not run a session yet.'));
    fill(root,
      el('div', { class: 'session-line' },
        // Where the agent has run more than once, the session read is chosen here; the one in progress comes first.
        session.others?.length > 1 && source.choose ? el('select', { class: 'field session-pick', 'aria-label': 'Session', onchange: event => { open.clear(); source.choose(event.target.value); } },
          session.others.map(one => el('option', { value: one.id, selected: one.id === session.id }, one.says))) : el('b', {}, session.id),
        statePill(session.status), el('span', {}, `${session.turns} ${session.turns === 1 ? 'turn' : 'turns'}`),
        session.cost ? el('span', {}, session.cost) : null,
        session.ticket ? el('span', { class: 'ref', role: 'link', tabindex: '0', dataset: { address: 'ticket/' + session.ticket } }, session.ticket) : null),
      session.total > session.entries.length ? el('p', { class: 'faint' }, `The last ${session.entries.length} of ${session.total} entries.`) : null,
      // Some programs hand a turn over only once it ends, so a session in its first turn has nothing to show yet.
      session.entries.length === 0 ? el('p', { class: 'quiet' }, session.status === 'working' ? 'It is working on its first turn. With some programs, what a turn did shows here only once the turn ends.' : 'Nothing is recorded for this session yet.') : null,
      gathered(session.entries).map(entry => {
        if (entry.kind === 'steps') {
          const names = new Map();
          for (const step of entry.steps) names.set(step.name, (names.get(step.name) ?? 0) + 1);
          return fold('steps:' + entry.n, [el('b', {}, `${entry.steps.length} ${entry.steps.length === 1 ? 'step' : 'steps'}`),
            el('span', { class: 'truncate' }, [...names].map(([name, times]) => times > 1 ? `${name} ×${times}` : name).join(', '))],
            () => el('div', { class: 'step-list' }, entry.steps.map(step => fold('step:' + step.n, [el('b', {}, step.name), el('code', { class: 'truncate' }, oneLine(step.input))],
              () => el('div', {}, step.input ? el('pre', {}, clipped(step.input)) : null, step.output === null ? el('p', { class: 'faint' }, 'No result yet.') : el('pre', { class: 'result' }, clipped(step.output))), 'step'))), 'steps');
        }
        if (entry.role === 'assistant') return el('div', { class: 'said prose', dataset: { key: 'said:' + entry.n } }, prose(entry.text, addressOf, labelOf));
        const long = entry.text.length > 500;
        return el('div', { class: 'told', dataset: { key: 'told:' + entry.n } }, el('span', { class: 'label' }, 'Told'),
          long ? fold('told:' + entry.n, oneLine(entry.text), () => el('pre', {}, clipped(entry.text)), 'told-fold') : el('pre', {}, entry.text));
      }));
  };
  // A fold is filled when first opened, so a long session costs only what is read.
  root.addEventListener('toggle', event => {
    const fold = event.target;
    if (fold.open) open.add(fold.dataset.key); else open.delete(fold.dataset.key);
    if (fold.open && fold.querySelector(':scope > [data-later]')) draw();
  }, true);
  return { root, draw, source };
}
