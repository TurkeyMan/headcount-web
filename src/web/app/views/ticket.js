// A ticket. What is true now comes first: where it is, what holds it up, and a row of tiles that sum up the rest.
// Every detail is below in a section that folds, open only where something is still to do. A tile opens its section.
// In a wide pane the facts and what the ticket is tied to stand in a column at the side.
import { el } from '../ui/dom.js';
import { ref } from '../ui/parts.js';

const STATUS_TONE = { 'in progress': 'working', done: 'working', blocked: 'failed', review: 'waiting' };
const PULL_TONE = { merged: 'working', 'in review': 'waiting' };
const VERDICT = { approved: { word: 'Approved', tone: 'working' }, changes: { word: 'Changes requested', tone: 'failed' }, pending: { word: 'With the reviewer', tone: 'waiting' } };
const KINDS = [['scope', 'Scope'], ['risk', 'Risks'], ['consideration', 'Considerations'], ['check', 'Checks']];
const SHOWN_LOG = 3;   // the lines of the log shown before "show all"

const settled = item => item.state !== 'open';
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** How much of something is done, as a short bar. */
const progress = (done, all) => el('span', { class: 'progress' + (done === all ? ' complete' : ''), role: 'img', 'aria-label': `${done} of ${all}` },
  el('span', { class: 'fill', style: `width: ${all ? 100 * done / all : 0}%` }));

/** One item: its mark, what it says, and how it was settled. */
const itemRow = item => el('li', { class: 'item ' + item.state },
  el('span', { class: 'mark', role: 'img', 'aria-label': item.state }, item.state === 'done' ? '✓' : item.state === 'struck' ? '×' : ''),
  el('span', { class: 'item-text' }, el('span', { class: 'says' }, item.text), item.outcome ? el('span', { class: 'outcome' }, item.outcome) : null));

/** The items of one kind: those still open in sight, those settled behind a line that unfolds. */
function itemGroup(title, items) {
  const open = items.filter(item => !settled(item)), closed = items.filter(settled);
  return el('div', { class: 'item-group' },
    el('div', { class: 'group-head' }, el('span', { class: 'group-title' }, title), el('span', { class: 'faint' }, `${closed.length}/${items.length}`), progress(closed.length, items.length)),
    open.length ? el('ul', { class: 'items' }, open.map(itemRow)) : null,
    closed.length ? el('details', { class: 'settled' }, el('summary', {}, open.length ? `${closed.length} settled` : `All ${closed.length} settled`), el('ul', { class: 'items' }, closed.map(itemRow))) : null);
}

export function ticketView({ what, sample }) {
  const ticket = what.ticket, detail = sample.ticketDetail(ticket);
  const ticketOf = id => sample.tickets.find(one => one.id === id), pullOf = id => sample.pulls.find(one => one.id === id);
  const person = handle => ref('chat/@' + handle, '@' + handle);
  const statusPill = status => el('span', { class: 'pill ' + (STATUS_TONE[status] ?? '') }, status);

  /** A ticket this one is tied to, on one line: its reference, what it is, and where it stands. */
  const ticketRow = id => { const t = ticketOf(id); return el('div', { class: 'tied' }, ref('ticket/' + id, id), el('span', { class: 'truncate' }, t?.title ?? ''), t ? statusPill(t.status) : null); };
  const pullRow = id => { const p = pullOf(id); return el('div', { class: 'tied' }, ref('pr/' + id, '#' + id), el('span', { class: 'truncate' }, p?.title ?? ''), p ? el('span', { class: 'pill ' + (PULL_TONE[p.state] ?? '') }, p.state) : null); };

  // Sections fold. Each says in its heading what it holds, so a closed one still reads.
  const sections = {};
  const section = (key, title, digest, open, ...content) => sections[key] = el('details', { class: 'fold', open, dataset: { section: key } },
    el('summary', {}, el('span', { class: 'fold-title' }, title), el('span', { class: 'digest truncate' }, digest)), el('div', { class: 'fold-body' }, content));
  const reveal = key => { sections[key].open = true; sections[key].scrollIntoView({ block: 'nearest', behavior: 'smooth' }); sections[key].querySelector('summary').focus({ preventScroll: true }); };
  /** One thing summed up, which opens the section that has the rest. */
  const tile = (key, name, value, tone, extra) => el('button', { class: 'tile ' + (tone ?? ''), onclick: () => reveal(key) }, el('span', { class: 'tile-name' }, name), el('span', { class: 'tile-value' }, value), extra);

  const items = detail.items, openItems = items.filter(item => !settled(item));
  const groups = KINDS.map(([kind, title]) => ({ kind, title, items: items.filter(item => item.kind === kind) })).filter(group => group.items.length);
  const last = detail.rounds.at(-1), unfixed = last?.findings.filter(finding => !finding.fixed).length ?? 0;
  const pulls = detail.prs.map(pullOf).filter(Boolean);
  const holding = detail.dependsOn.filter(id => ticketOf(id)?.status !== 'done');
  const subsDone = detail.subs.filter(id => ticketOf(id)?.status === 'done').length;
  const tied = detail.dependsOn.length + detail.blocks.length + detail.subs.length + (detail.parent ? 1 : 0);

  const tiles = [
    ...groups.filter(group => group.kind !== 'consideration').map(group => {
      const done = group.items.filter(settled).length;
      return tile('items', group.title, `${done}/${group.items.length}`, group.kind === 'risk' && done < group.items.length ? 'waiting' : '', progress(done, group.items.length));
    }),
    detail.subs.length ? tile('tied', 'Sub-tickets', `${subsDone}/${detail.subs.length}`, '', progress(subsDone, detail.subs.length)) : null,
    last ? tile('review', 'Review', `Round ${detail.rounds.length}`, VERDICT[last.verdict].tone, el('span', { class: 'tile-note' }, VERDICT[last.verdict].word)) : null,
    pulls.length ? tile('pulls', plural(pulls.length, 'Pull request').replace(/^\d+ /, ''), pulls.map(p => '#' + p.id).join(' '), PULL_TONE[pulls[0].state], el('span', { class: 'tile-note' }, pulls.map(p => p.state).join(', '))) : null,
    holding.length ? tile('tied', 'Held by', holding.join(' '), 'failed', el('span', { class: 'tile-note' }, 'not done yet')) : null,
  ];

  const logLine = line => el('div', { class: 'log-line' }, el('time', {}, line.when), person(line.who), el('span', {}, line.text));
  const fact = (name, ...value) => value.flat().some(Boolean) ? [el('dt', {}, name), el('dd', {}, value)] : null;

  return el('article', { class: 'view ticket' },
    el('header', { class: 'view-head' }, el('div', { class: 'main' },
      detail.parent ? el('div', { class: 'under' }, ref('ticket/' + detail.parent, detail.parent), el('span', { class: 'faint truncate' }, ticketOf(detail.parent)?.title)) : null,
      el('h2', {}, ticket.title),
      el('div', { class: 'facts' }, el('span', { class: 'faint' }, ticket.id), statusPill(ticket.status), el('span', { class: 'priority ' + detail.priority }, detail.priority),
        ticket.assignee ? person(ticket.assignee) : el('span', { class: 'faint' }, 'Unassigned'), el('span', {}, ticket.project)))),
    el('div', { class: 'view-body scroll' }, el('div', { class: 'ticket-columns' },
      el('div', { class: 'ticket-main' },
        el('div', { class: 'now-line' }, el('b', {}, 'Now'), ticket.now),
        detail.waiting ? el('div', { class: 'held-line', role: 'link', tabindex: '0', dataset: { address: detail.waiting.address } }, el('b', {}, 'Held up'), detail.waiting.text) : null,
        tiles.some(Boolean) ? el('div', { class: 'tiles' }, tiles) : null,
        section('brief', 'Brief', detail.brief.find(line => !line.startsWith('## ')) ?? '', ticket.status === 'open',
          detail.brief.map(line => line.startsWith('## ') ? el('h3', {}, line.slice(3)) : el('p', {}, line))),
        items.length ? section('items', 'Items', openItems.length ? `${openItems.length} open of ${items.length}` : `all ${items.length} settled`, openItems.length > 0,
          groups.map(group => itemGroup(group.title, group.items))) : null,
        detail.rounds.length || detail.criteria.length ? section('review', 'Review',
          last ? `round ${detail.rounds.length}: ${VERDICT[last.verdict].word.toLowerCase()}` + (unfixed ? `, ${plural(unfixed, 'finding')} open` : '') : 'not yet requested', Boolean(last) && last.verdict !== 'approved',
          detail.rounds.map((round, index) => el('div', { class: 'round' },
            el('div', { class: 'round-head' }, el('b', {}, 'Round ' + (index + 1)), el('span', { class: 'pill ' + VERDICT[round.verdict].tone }, VERDICT[round.verdict].word), person(round.reviewer), el('time', { class: 'faint' }, round.when)),
            el('p', { class: 'quiet' }, round.note),
            round.findings.length ? el('ul', { class: 'items' }, round.findings.map(finding => itemRow({ state: finding.fixed ? 'done' : 'open', text: finding.text, outcome: finding.fixed ? 'Fixed.' : undefined }))) : null)).reverse(),
          detail.criteria.length ? el('details', { class: 'settled' }, el('summary', {}, `Every round checks ${plural(detail.criteria.length, 'criterion', 'criteria')}`),
            el('dl', { class: 'criteria' }, detail.criteria.map(criterion => [el('dt', {}, criterion.id), el('dd', {}, criterion.text)]))) : null) : null,
        detail.result ? section('result', 'Result', detail.result, true, el('p', {}, detail.result)) : null,
        section('log', 'Log', `${detail.log[0].when}: ${detail.log[0].text}`, false,
          detail.log.slice(0, SHOWN_LOG).map(logLine),
          detail.log.length > SHOWN_LOG ? el('details', { class: 'settled' }, el('summary', {}, `${detail.log.length - SHOWN_LOG} earlier`), detail.log.slice(SHOWN_LOG).map(logLine)) : null)),
      el('aside', { class: 'ticket-side' },
        pulls.length ? section('pulls', 'Pull requests', String(pulls.length), true, detail.prs.map(pullRow)) : null,
        tied ? section('tied', 'Tied to', String(tied), true,
          detail.parent ? [el('div', { class: 'group-title' }, 'Under'), ticketRow(detail.parent)] : null,
          detail.dependsOn.length ? [el('div', { class: 'group-title' }, 'Depends on'), detail.dependsOn.map(ticketRow)] : null,
          detail.blocks.length ? [el('div', { class: 'group-title' }, 'Holds up'), detail.blocks.map(ticketRow)] : null,
          detail.subs.length ? [el('div', { class: 'group-title' }, `Sub-tickets · ${subsDone}/${detail.subs.length} done`), detail.subs.map(ticketRow)] : null) : null,
        section('facts', 'Facts', '', true, el('dl', { class: 'fact-grid' },
          fact('Assignee', ticket.assignee ? person(ticket.assignee) : null), fact('Owner', person(detail.owner)), fact('Project', ticket.project), fact('Priority', detail.priority),
          fact('Label', detail.label), fact('Tags', detail.tags.map(tag => el('span', { class: 'pill' }, tag))), fact('Created', detail.created), fact('Updated', detail.updated)))))));
}
