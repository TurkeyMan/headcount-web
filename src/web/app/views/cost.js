// What work has cost: of the company, a project, a person, a ticket or one session. Money is what programs told or what
// it would come to at the prices of the makers; what was not told is said, and never counted as nothing.
import { columns, numbers, swatch, table } from '../ui/columns.js';
import { el, fill } from '../ui/dom.js';
import { ref, segments, skeleton } from '../ui/parts.js';

const SPANS = [['Hour', '1h'], ['Day', '24h'], ['Week', '7d'], ['30 days', '30d'], ['All', 'all']];
// How far back was last looked, and at what: the next cost opened starts the same.
let span = 'Week', shows = 'Cost';

export function costView({ what, sample, life }) {
  const { of } = what, root = el('article', { class: 'view cost-view' }), body = el('div', { class: 'view-body scroll' }), facts = el('div', { class: 'facts' }), heading = el('h2', {}, what.title);
  const unfolded = { '.numbers': false, '.how': false };
  let source = null, stop = null, held = null;
  const draw = () => {
    const now = source.value ?? held, late = !source.value && held;
    if (!now) return void fill(body, source.error ? el('p', { class: 'quiet' }, 'This could not be read: ' + source.error.message) : skeleton(40, 90, 90, 60));
    held = now;
    heading.textContent = now.of ? 'Cost of ' + now.of : what.title;
    fill(facts, el('span', {}, `${now.turns.toLocaleString()} ${now.turns === 1 ? 'turn' : 'turns'}`), of === 'all' ? null : [now.opens ? ref(now.opens.address, now.opens.says) : null, ref('cost/all', 'The whole company')]);
    const money = shows === 'Cost', { whole, about, series, points, says, untold } = money ? now.money : now.tokens, top = body.scrollTop;
    // A time in which nothing ran has nothing to unfold; what was unfolded before it is so again after it.
    for (const name in unfolded) unfolded[name] = body.querySelector(name)?.open ?? unfolded[name];
    const focused = body.contains(document.activeElement) && document.activeElement.matches('.plot');
    fill(body, el('div', { class: 'measured' + (late ? ' late' : '') },
      source.error ? el('p', { class: 'refused', role: 'alert' }, 'Not up to date: ' + source.error.message) : null,
      !now.turns ? el('p', { class: 'quiet' }, span === 'All' ? 'No turn has ended yet.' : 'No turn ended in this time.') : [
        el('div', { class: 'sum' }, el('div', { class: 'whole' }, el('b', {}, whole), el('span', { class: 'quiet' }, about)),
          el('dl', { class: 'parts' }, series.map(one => el('div', {}, el('dt', {}, swatch(one.colour), one.label), el('dd', {}, one.whole), one.note ? el('dd', { class: 'quiet' }, one.note) : null)))),
        untold ? el('p', { class: 'quiet untold' }, untold) : null,
        series.length ? [columns({ series, points, says, about: `${heading.textContent}, ${money ? 'in dollars' : 'in tokens'} over time` }), numbers({ series, points, says })] : null,
        now.tables.map(one => el('section', { class: 'by' }, el('h3', {}, one.title), table([one.each, 'Cost', 'Tokens', 'Turns'],
          one.rows.map(row => [row.cost ? ref(row.cost, row.name) : row.name, el('span', { title: row.more }, row.money), row.tokens, row.turns.toLocaleString()])), one.cut ? el('p', { class: 'faint' }, one.cut) : null)),
        el('details', { class: 'fold how' }, el('summary', {}, 'How this is worked out'), now.notes.map(note => el('p', { class: 'quiet' }, note)))]));
    for (const name in unfolded) { const fold = body.querySelector(name); if (fold) fold.open = unfolded[name]; }
    if (focused) body.querySelector('.plot')?.focus({ preventScroll: true });
    body.scrollTop = top;
  };
  // While another stretch of time is read, what was shown stays, faded, so the page does not jump.
  const read = () => { stop?.(); source = sample.watch.cost(of, SPANS.find(([name]) => name === span)[1]); stop = source.subscribe(draw); draw(); };
  life.until(() => stop?.());
  const spans = segments(SPANS.map(([name]) => name), name => { span = name; read(); }), kinds = segments(['Cost', 'Tokens'], name => { shows = name; draw(); });
  spans.press(span); kinds.press(shows);
  spans.setAttribute('aria-label', 'How far back'); kinds.setAttribute('aria-label', 'What to show');
  root.append(el('header', { class: 'view-head' }, el('div', { class: 'main' }, heading, facts), spans, kinds), body);
  read();
  return root;
}
