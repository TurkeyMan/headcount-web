// Where work is stopped now, and why agents stopped: tickets that are blocked and who can help, agents who stopped without a
// word, and how often each reason was given.
import { columns, legend, numbers, table } from '../ui/columns.js';
import { el, fill } from '../ui/dom.js';
import { linked, ref, skeleton } from '../ui/parts.js';

const SHOWN = 20;   // reasons in their own words, before the rest

export function stoppedView({ sample, life }) {
  const source = sample.watch.stopped(), root = el('article', { class: 'view stopped-view' }), body = el('div', { class: 'view-body scroll' }), facts = el('div', { class: 'facts' });
  let all = false;
  const person = handle => ref('chat/@' + handle, '@' + handle);
  const row = (since, first, title, ...rest) => el('li', { class: 'stopped-row' }, el('time', {}, since), el('div', {}, el('p', {}, first, ' ', title), rest.filter(Boolean).map(one => el('p', { class: 'quiet' }, one))));
  const draw = () => {
    const now = source.value, open = body.querySelector('.numbers')?.open, top = body.scrollTop;
    if (!now) return void fill(body, source.error ? el('p', { class: 'quiet' }, 'This could not be read: ' + source.error.message) : skeleton(80, 65, 75));
    const { series, points } = now.weeks, stopped = points.some(point => Object.keys(point.values).length);
    fill(facts, `${now.blocked.length} ${now.blocked.length === 1 ? 'ticket' : 'tickets'} blocked`, el('span', {}, '·'), `${now.silent.length} ${now.silent.length === 1 ? 'agent' : 'agents'} silent`);
    fill(body, el('div', { class: 'measured' }, source.error ? el('p', { class: 'refused', role: 'alert' }, 'Not up to date: ' + source.error.message) : null,
      el('section', {}, el('h3', {}, 'Blocked tickets'), now.blocked.length ? el('ul', { class: 'stopped-list' }, now.blocked.map(one => row(one.since, ref('ticket/' + one.ticket, one.ticket), one.title,
        one.why ? linked(one.why, sample.addressOfRef) : 'No reason was given.', one.asks || one.assignee ? [one.asks ? ['Can be settled by ', linked(one.asks, sample.addressOfRef)] : null, one.asks && one.assignee ? ' · ' : null, one.assignee ? ['Held by ', person(one.assignee)] : null] : null))) : el('p', { class: 'quiet' }, 'No ticket is blocked.')),
      el('section', {}, el('h3', {}, 'Stopped without a word'), now.silent.length ? el('ul', { class: 'stopped-list' }, now.silent.map(one => row(one.since, person(one.who), one.ticket ? ['on ', ref('ticket/' + one.ticket, one.ticket), ' ', one.title] : null, one.told ? [person(one.told), ' was told'] : 'Their manager was told')))
        : el('p', { class: 'quiet' }, 'Every agent who stopped with work in hand has said why.')),
      el('section', {}, el('h3', {}, 'Why agents stopped'), !stopped ? el('p', { class: 'quiet' }, 'No agent has left a note on stopping yet.') : [
        legend(series), columns({ series, points, says: now.weeks.says, whole: true, about: 'How often each reason was given, week by week' }), numbers({ ...now.weeks, first: 'Week' }),
        table(['Reason', 'Last 7 days', 'In all'], now.reasons)],
        el('p', { class: 'quiet' }, `Agents who stopped with work in hand were asked why ${now.asked.total.toLocaleString()} times, ${now.asked.week.toLocaleString()} of them in the last 7 days. ${now.unanswered.total.toLocaleString()} did not answer, ${now.unanswered.week.toLocaleString()} of them in the last 7 days.`)),
      now.others.length ? el('section', {}, el('h3', {}, 'In their own words'), table(['Something else', 'Last 7 days', 'In all'], (all ? now.others : now.others.slice(0, SHOWN)).map(([reason, ...counts]) => [linked(reason, sample.addressOfRef), ...counts])),
        !all && now.others.length > SHOWN ? el('button', { class: 'link', type: 'button', onclick: () => { all = true; draw(); } }, `Show all ${now.others.length}`) : null) : null));
    if (open) body.querySelector('.numbers').open = true;
    body.scrollTop = top;
  };
  root.append(el('header', { class: 'view-head' }, el('div', { class: 'main' }, el('h2', {}, 'Stopped work'), facts)), body);
  life.follow(source, draw);
  draw();
  return root;
}
