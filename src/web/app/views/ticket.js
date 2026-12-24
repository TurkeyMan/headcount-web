// A ticket. What is true now comes first: where it is, what holds it up, and a row of tiles that sum up the rest.
// Every detail is below in a section that folds, open only where something is still to do. A tile opens its section.
// Proof of what was run is a section too, each run unfolding to the end of its log.
// In a wide pane the facts and what the ticket is tied to stand in a column at the side.
import { showPicture } from '../ui/picture-viewer.js';
import { showCode, showItem, showItemMenu, showStatuses, showTicket } from '../shell/ticket-forms.js';
import { isFree, showWorker } from '../shell/team-forms.js';
import { el, fill } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { ref, skeleton } from '../ui/parts.js';
import { inline, prose } from '../ui/prose.js';

const STATUS_TONE = { 'in progress': 'working', done: 'working', blocked: 'failed', review: 'waiting' };
const PULL_TONE = { merged: 'working', 'in review': 'waiting', open: 'waiting', failed: 'failed' };
const VERDICT = { approved: { word: 'Approved', tone: 'working' }, changes: { word: 'Changes requested', tone: 'failed' }, pending: { word: 'With the reviewer', tone: 'waiting' } };
const KINDS = [['scope', 'Scope'], ['risk', 'Risks'], ['consideration', 'Considerations'], ['check', 'Checks']];
const SHOWN_LOG = 3;   // the lines of the log shown before "show all"

const settled = item => item.state !== 'open';
const lasted = seconds => seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** How much of something is done, as a short bar. */
const progress = (done, all) => el('span', { class: 'progress' + (done === all ? ' complete' : ''), role: 'img', 'aria-label': `${done} of ${all}` },
  el('span', { class: 'fill', style: `width: ${all ? 100 * done / all : 0}%` }));

/** One item: its mark, what it says, and how it was settled. change(item), where given, is what pressing the mark does. */
const itemRow = (item, change) => el('li', { class: 'item ' + item.state },
  el(change ? 'button' : 'span', { class: 'mark', ...(change ? { title: 'Settle or change this', 'aria-haspopup': 'menu', 'aria-label': `${item.state}: ${item.text}`, onclick: event => change(item, event.currentTarget.getBoundingClientRect()) } : { role: 'img', 'aria-label': item.state }) }, item.state === 'done' ? '✓' : item.state === 'struck' ? '×' : ''),
  el('span', { class: 'item-text' }, el('span', { class: 'says' }, item.text), item.outcome ? el('span', { class: 'outcome' }, item.outcome) : null));

/** The items of one kind: those still open in sight, those settled behind a line that unfolds. `fold` makes that line. */
function itemGroup(title, items, fold, change) {
  const open = items.filter(item => !settled(item)), closed = items.filter(settled);
  return el('div', { class: 'item-group' },
    el('div', { class: 'group-head' }, el('span', { class: 'group-title' }, title), el('span', { class: 'faint' }, `${closed.length}/${items.length}`), progress(closed.length, items.length)),
    open.length ? el('ul', { class: 'items' }, open.map(item => itemRow(item, change))) : null,
    closed.length ? fold('settled:' + title, open.length ? `${closed.length} settled` : `All ${closed.length} settled`, el('ul', { class: 'items' }, closed.map(item => itemRow(item, change)))) : null);
}

/** A run kept as proof: what was run and how it ended; the end of its log, all that was kept of it, and its picture, one step away. */
function runRow(run, proof, fold) {
  const log = el('pre', { class: 'run-log' }, run.tail || 'It wrote nothing.');
  const whole = run.cut && proof ? el('button', { class: 'link add', onclick: async () => {
    whole.disabled = true;
    try { log.textContent = await proof.log(run.id); whole.remove(); } catch { whole.disabled = false; whole.textContent = 'The log could not be read. Try again'; }
  } }, 'Show all of the log that was kept') : null;
  const picture = run.picture && proof ? el('img', { class: 'picture', alt: 'What it looked like', title: 'Click to look closer', role: 'button', tabindex: '0',
    onclick: () => picture.src && showPicture([{ src: picture.src, name: picture.alt }], 0), onkeydown: event => { if (event.key === 'Enter') picture.click(); } }) : null;
  if (picture) proof.picture(run.id).then(url => { picture.src = url; }, () => picture.replaceWith(el('span', { class: 'faint' }, 'The picture could not be read')));
  return el('div', { class: 'run' },
    fold('run:' + run.id, [el('span', { class: 'pill ' + (run.code ? 'failed' : 'working') }, run.code ? 'exit ' + run.code : 'passed'), el('code', { class: 'truncate', title: run.command }, run.command), el('time', { class: 'faint' }, run.when)],
      el('p', { class: 'quiet' }, `@${run.by} ran this in ${run.cwd}. It took ${lasted(run.took)}.`), run.note ? el('p', {}, run.note) : null, whole, log, picture),
    run.proves ? el('div', { class: 'proves quiet' }, 'Shows: ' + run.proves) : null);
}

/**
 * The view follows the ticket, so it is drawn again when the ticket changes. What the person folded or unfolded, and how
 * far they scrolled, is kept across that.
 */
export function ticketView({ what, sample, life }) {
  const root = el('article', { class: 'view ticket' }), source = sample.watch.ticket(what.ticket.id), folded = new Map();
  const draw = () => {
    const scrolled = root.querySelector('.view-body')?.scrollTop ?? 0;
    fill(root, source.value ? ticketParts(source.value, sample, folded) : [
      el('header', { class: 'view-head' }, el('div', { class: 'main' }, el('h2', {}, what.ticket.title), el('div', { class: 'facts' }, el('span', { class: 'faint' }, what.ticket.id)))),
      el('div', { class: 'view-body' }, source.error ? el('p', { class: 'quiet' }, 'Could not read this ticket: ' + source.error.message) : skeleton(70, 92, 55, 84))]);
    const body = root.querySelector('.view-body');
    if (body) body.scrollTop = scrolled;
  };
  life.follow(source, draw);
  draw();
  return root;
}

/** The header and body of a ticket. `folded` remembers what the person opened and closed, by name. */
function ticketParts({ ticket, detail }, sample, folded) {
  const ticketOf = sample.ticketOf, pullOf = sample.pullOf;
  const person = handle => ref('chat/@' + handle, '@' + handle);
  const isOpen = (key, byDefault) => folded.has(key) ? folded.get(key) : byDefault;
  /** A quiet line that unfolds, such as "5 settled". */
  const fold = (key, title, ...content) => el('details', { class: 'settled', open: isOpen(key, false), ontoggle: event => folded.set(key, event.currentTarget.open) }, el('summary', {}, title), content);
  const text = words => inline(words, sample.addressOfRef);
  const statusPill = status => el('span', { class: 'pill ' + (STATUS_TONE[status] ?? '') }, status);
  // What can be changed is changed where it stands, or in a form that has all of it.
  const work = Boolean(sample.ticketWork), others = Boolean(ticket.assignee) && ticket.assignee !== sample.company.me.handle;
  const statusChoice = () => el('button', { class: 'pill choice ' + (STATUS_TONE[ticket.status] ?? ''), 'aria-haspopup': 'menu', 'aria-label': `Status: ${ticket.status}`, title: 'Change the status', onclick: event => {
    const at = event.currentTarget.getBoundingClientRect();
    showStatuses(sample, ticket.id, ticket.status, at.left, at.bottom + 4);
  } }, ticket.status, icon('down'));
  const changeItem = work ? (item, at) => showItemMenu(sample, ticket.id, item, at.left, at.bottom + 4, { others }) : null;
  const add = (says, run) => el('button', { class: 'link add', onclick: run }, icon('plus'), says);

  /** A ticket this one is tied to, on one line: its reference, what it is, and where it stands. */
  const ticketRow = id => { const t = ticketOf(id); return el('div', { class: 'tied' }, ref('ticket/' + id, id), el('span', { class: 'truncate' }, t?.title ?? ''), t ? statusPill(t.status) : null); };
  /** A place the code is in that is no pull request, or its other facts where it is one. */
  const codeRow = code => el('div', { class: 'tied code' }, icon('file'), el('span', { class: 'truncate', title: [code.repo_url, code.local_path, code.branch].filter(Boolean).join('\n') },
    code.title || [code.repo_url?.replace(/^https:\/\/(github\.com\/)?/, '') ?? code.local_path, code.branch?.replace(/^refs\/heads\//, '')].filter(Boolean).join(' · ')));
  const changeCode = code => detail.may?.code && work ? el('button', { class: 'icon-button', title: 'Change this', 'aria-label': 'Change where the code is: ' + (code.pr_label ?? code.title ?? code.branch ?? ''), onclick: () => showCode(sample, ticket.id, code) }, icon('more')) : null;
  const pullRow = id => { const p = pullOf(id); return el('div', { class: 'tied' }, ref('pr/' + id, '#' + id), el('span', { class: 'truncate' }, p?.title ?? ''), p ? el('span', { class: 'pill ' + (PULL_TONE[p.state] ?? '') }, p.state) : null); };

  // Sections fold. Each says in its heading what it holds, so a closed one still reads.
  const sections = {};
  const section = (key, title, digest, open, ...content) => sections[key] = el('details', { class: 'fold', open: isOpen(key, open), dataset: { section: key }, ontoggle: event => folded.set(key, event.currentTarget.open) },
    el('summary', {}, el('span', { class: 'fold-title' }, title), el('span', { class: 'digest truncate' }, digest)), el('div', { class: 'fold-body' }, content));
  const reveal = key => { sections[key].open = true; sections[key].scrollIntoView({ block: 'nearest', behavior: 'smooth' }); sections[key].querySelector('summary').focus({ preventScroll: true }); };
  /** One thing summed up, which opens the section that has the rest. */
  const tile = (key, name, value, tone, extra) => el('button', { class: 'tile ' + (tone ?? ''), onclick: () => reveal(key) }, el('span', { class: 'tile-name' }, name), el('span', { class: 'tile-value' }, value), extra);

  const items = detail.items, openItems = items.filter(item => !settled(item));
  const groups = KINDS.map(([kind, title]) => ({ kind, title, items: items.filter(item => item.kind === kind) })).filter(group => group.items.length);
  const { runs = [], links = [], folders = [], signedOff } = detail, failing = runs.filter(run => run.code).length;
  const last = detail.rounds.at(-1), unfixed = last?.findings.filter(finding => !finding.fixed).length ?? 0;
  const pulls = detail.prs.map(pullOf).filter(Boolean);
  const holding = detail.dependsOn.filter(id => ticketOf(id)?.status !== 'done');
  const subsDone = detail.subs.filter(id => ticketOf(id)?.status === 'done').length;
  const tied = detail.dependsOn.length + detail.blocks.length + detail.subs.length + links.length + (detail.parent ? 1 : 0) + (detail.from ? 1 : 0);

  const tiles = [
    ...groups.filter(group => group.kind !== 'consideration').map(group => {
      const done = group.items.filter(settled).length;
      return tile('items', group.title, `${done}/${group.items.length}`, group.kind === 'risk' && done < group.items.length ? 'waiting' : '', progress(done, group.items.length));
    }),
    detail.subs.length ? tile('tied', 'Sub-tickets', `${subsDone}/${detail.subs.length}`, '', progress(subsDone, detail.subs.length)) : null,
    last ? tile('review', 'Review', `Round ${last.round}`, VERDICT[last.verdict].tone, el('span', { class: 'tile-note' }, VERDICT[last.verdict].word)) : null,
    pulls.length ? tile('pulls', plural(pulls.length, 'Pull request').replace(/^\d+ /, ''), pulls.map(p => '#' + p.id).join(' '), PULL_TONE[pulls[0].state], el('span', { class: 'tile-note' }, pulls.map(p => p.state).join(', '))) : null,
    holding.length ? tile('tied', 'Held by', holding.join(' '), 'failed', el('span', { class: 'tile-note' }, 'not done yet')) : null,
  ];

  const logLine = line => el('div', { class: 'log-line' }, el('time', {}, line.when), person(line.who), el('span', {}, text(line.text)));
  const fact = (name, ...value) => value.flat().some(Boolean) ? [el('dt', {}, name), el('dd', {}, value)] : null;

  return [
    el('header', { class: 'view-head' }, el('div', { class: 'main' },
      detail.parent ? el('div', { class: 'under' }, ref('ticket/' + detail.parent, detail.parent), el('span', { class: 'faint truncate' }, ticketOf(detail.parent)?.title)) : null,
      el('h2', {}, ticket.title),
      el('div', { class: 'facts' }, el('span', { class: 'faint' }, ticket.id), work ? statusChoice() : statusPill(ticket.status), el('span', { class: 'priority ' + detail.priority }, detail.priority),
        ticket.assignee ? person(ticket.assignee) : el('span', { class: 'faint' }, 'Unassigned'), el('span', {}, ticket.project))),
      sample.teamWork && sample.pools.length && isFree(ticket) ? el('button', { class: 'button', onclick: () => showWorker(sample, { ticket }) }, 'Start a worker…') : null,
      work ? el('button', { class: 'button', onclick: () => showTicket(sample, ticket.id) }, 'Change…') : null),
    el('div', { class: 'view-body scroll' }, el('div', { class: 'ticket-columns' },
      el('div', { class: 'ticket-main' },
        ticket.now ? el('div', { class: 'now-line' }, el('b', {}, 'Now'), text(ticket.now)) : null,
        detail.waiting ? el('div', { class: 'held-line', role: 'link', tabindex: '0', dataset: { address: detail.waiting.address } }, el('b', {}, 'Held up'), detail.waiting.text) : null,
        tiles.some(Boolean) ? el('div', { class: 'tiles' }, tiles) : null,
        detail.brief.length ? section('brief', 'Brief', detail.brief.find(line => !line.startsWith('## ')) ?? '', ticket.status === 'open',
          el('div', { class: 'prose' }, prose(detail.brief.join('\n\n'), sample.addressOfRef))) : null,
        items.length || work ? section('items', 'Items', openItems.length ? `${openItems.length} open of ${items.length}` : items.length ? `all ${items.length} settled` : 'none yet', openItems.length > 0,
          groups.map(group => itemGroup(group.title, group.items, fold, changeItem)), work ? add('Add an item', () => showItem(sample, ticket.id, null, { others })) : null) : null,
        detail.rounds.length || detail.criteria.length ? section('review', 'Review',
          last ? `round ${last.round}: ${VERDICT[last.verdict].word.toLowerCase()}` + (unfixed ? `, ${plural(unfixed, 'finding')} open` : '') : 'not yet requested', Boolean(last) && last.verdict !== 'approved',
          detail.rounds.map(round => el('div', { class: 'round' },
            el('div', { class: 'round-head' }, el('b', {}, 'Round ' + round.round), el('span', { class: 'pill ' + VERDICT[round.verdict].tone }, VERDICT[round.verdict].word), person(round.reviewer), el('time', { class: 'faint' }, round.when)),
            el('p', { class: 'quiet' }, round.note),
            round.findings.length ? el('ul', { class: 'items' }, round.findings.map(finding => itemRow({ state: finding.fixed ? 'done' : 'open', text: finding.text, outcome: finding.fixed ? 'Fixed.' : undefined }))) : null)).reverse(),
          detail.criteria.length ? fold('criteria', `Every round checks ${plural(detail.criteria.length, 'criterion', 'criteria')}`,
            el('dl', { class: 'criteria' }, detail.criteria.map(criterion => [el('dt', {}, criterion.id), el('dd', {}, criterion.text)]))) : null) : null,
        runs.length ? section('proof', 'Proof', `${plural(runs.length, 'run')}` + (failing ? `, ${failing} failed` : ''), false, runs.map(run => runRow(run, sample.proof, fold))) : null,
        signedOff ? section('signed', 'Signed off', `${signedOff.reviewed ? 'after review' : 'without review'} by @${signedOff.by}`, false,
          el('p', {}, signedOff.reviewed ? 'Approved in an independent review, by ' : 'Signed off without an independent review, by ', person(signedOff.by), `, ${signedOff.when}.`), signedOff.reason ? el('p', {}, text(signedOff.reason)) : null,
          signedOff.heads.map(head => el('p', {}, el('a', { href: head.pr, target: '_blank', rel: 'noopener noreferrer' }, head.pr.replace('https://github.com/', '').replace('/pull/', '#')), ' at ', el('code', { title: head.head }, head.head.slice(0, 10))))) : null,
        detail.result ? section('result', 'Result', detail.result, true, el('p', {}, text(detail.result))) : null,
        detail.log.length ? section('log', 'Log', `${detail.log[0].when}: ${detail.log[0].text}`, false,
          detail.log.slice(0, SHOWN_LOG).map(logLine),
          detail.log.length > SHOWN_LOG ? fold('log-earlier', `${detail.log.length - SHOWN_LOG} earlier`, detail.log.slice(SHOWN_LOG).map(logLine)) : null) : null),
      el('aside', { class: 'ticket-side' },
        detail.code ? detail.code.length || detail.may.code && work ? section('pulls', 'Code', detail.code.length ? String(detail.code.length) : 'none yet', detail.code.length > 0,
          detail.code.map(code => el('div', { class: 'code-line' }, code.pr_url ? pullRow(code.pr_url.split('/').pop()) : codeRow(code), changeCode(code))), detail.may.code && work ? add('Add a branch or pull request', () => showCode(sample, ticket.id)) : null) : null
          : pulls.length ? section('pulls', 'Pull requests', String(pulls.length), true, detail.prs.map(pullRow)) : null,
        tied ? section('tied', 'Tied to', String(tied), true,
          detail.parent ? [el('div', { class: 'group-title' }, 'Under'), ticketRow(detail.parent)] : null,
          detail.dependsOn.length ? [el('div', { class: 'group-title' }, 'Depends on'), detail.dependsOn.map(ticketRow)] : null,
          detail.blocks.length ? [el('div', { class: 'group-title' }, 'Holds up'), detail.blocks.map(ticketRow)] : null,
          detail.subs.length ? [el('div', { class: 'group-title' }, `Sub-tickets · ${subsDone}/${detail.subs.length} done`), detail.subs.map(ticketRow)] : null,
          detail.from ? [el('div', { class: 'group-title' }, 'Found while doing'), ticketRow(detail.from)] : null,
          links.length ? [el('div', { class: 'group-title' }, 'Linked'), links.map(link => el('div', { class: 'tied', title: [link.title, link.note].filter(Boolean).join('\n') }, /^(T-|C-|D-|kb:)/.test(link.ref) ? ref(sample.addressOfRef(link.ref), link.ref.startsWith('kb:') ? 'Article' : link.ref) : el('span', { class: 'faint' }, link.ref),
            el('span', { class: 'truncate' }, link.title || link.note || '')))] : null) : null,
        section('facts', 'Facts', '', true, el('dl', { class: 'fact-grid' },
          fact('Assignee', ticket.assignee ? person(ticket.assignee) : null), fact('Owner', detail.owner ? person(detail.owner) : null), fact('Project', ticket.project), fact('Priority', detail.priority),
          fact('Kind', detail.kind), fact('Due', detail.due ? el('span', { class: detail.due < new Date().toLocaleDateString('sv') && !['done', 'cancelled', 'signed off'].includes(ticket.status) ? 'late' : '' }, detail.due) : null), fact('Milestone', detail.milestone),
          fact('Spent', detail.spend ? Object.assign(sample.watch.cost ? ref('cost/' + ticket.id, detail.spend.says) : el('span', {}, detail.spend.says), { title: detail.spend.more }) : null),
          fact('Issue', detail.issue ? el('a', { href: detail.issue.url, target: '_blank', rel: 'noopener noreferrer' }, detail.issue.name) : null), fact('Folders', folders.map(folder => el('code', { class: 'folder' }, folder))),
          fact('Label', detail.label), fact('Tags', detail.tags.map(tag => el('span', { class: 'pill' }, tag))), fact('Created', detail.created), fact('Updated', detail.updated))))))];
}
